import { z } from 'zod'
import { businessToday } from '@/lib/dates'
import {
  purchasePayableMinor,
  purchaseTotals,
  landedUnitCost,
  lineTotalMinor,
  toBaseCents,
  unitPriceToUsd,
  weightedAverageCost,
} from '@/lib/money'
import { addQty, subQty } from '@/lib/qty'
import { newId } from '@/lib/utils'
import { enqueue } from '../outbox'
import { rateOn } from '../rates'
import {
  db,
  LANDED_KINDS,
  PAYMENT_METHODS,
  PO_TERMS,
  type LocalPoLine,
  type LocalPurchaseOrder,
  type PoStatus,
  type ShortAction,
} from '../schema'
import { readSettings } from '../settings'
import { syncNow } from '../sync'
import type { Actor } from './deliveries'

// Mirrors supabase/migrations/0006_purchasing.sql so that offline use fails the same way.

const isOffice = (actor: Actor): boolean => actor.role === 'owner' || actor.role === 'office'

async function getOrder(id: string): Promise<LocalPurchaseOrder> {
  const po = await db.purchaseOrders.get(id)
  if (!po) throw new Error('po_not_found')
  return po
}

async function labelOf(po: { number: string | null; supplier_id: string }): Promise<string> {
  return po.number ?? (await db.suppliers.get(po.supplier_id))?.name ?? ''
}

/** Quantity of a line that is still expected. */
export function outstandingQty(line: Pick<LocalPoLine, 'qty_ordered' | 'qty_received' | 'qty_cancelled'>): number {
  return Math.max(subQty(subQty(line.qty_ordered, line.qty_cancelled), line.qty_received), 0)
}

function owedFields(
  po: Pick<LocalPurchaseOrder, 'currency' | 'fx_rate' | 'status'>,
  payableMinor: number,
  paidMinor: number,
): Pick<LocalPurchaseOrder, 'payable_minor' | 'paid_minor' | 'owed_minor' | 'owed_base_cents'> {
  const open = po.status !== 'draft' && po.status !== 'cancelled'
  const owed = open ? payableMinor - paidMinor : 0
  return {
    payable_minor: payableMinor,
    paid_minor: paidMinor,
    owed_minor: owed,
    owed_base_cents: toBaseCents(Math.max(owed, 0), po.currency, po.fx_rate),
  }
}

// ---------------------------------------------------------------------------
// create_purchase_order (FR-PO1, FR-PO5) — owner, office
// ---------------------------------------------------------------------------
const supplierPaymentSchema = z.object({
  id: z.uuid(),
  method: z.enum(PAYMENT_METHODS),
  amount_minor: z.number().int().positive(),
  note: z.string().trim().max(200).nullable().optional(),
})
export type SupplierPaymentInput = z.infer<typeof supplierPaymentSchema>

export const purchaseOrderInputSchema = z.object({
  id: z.uuid(),
  supplier_id: z.uuid(),
  expected_date: z.iso.date().nullable(),
  terms: z.enum(PO_TERMS),
  currency: z.enum(['USD', 'KHR']),
  note: z.string().trim().max(500).nullable(),
  /** false = save as draft; true = save & send (status ordered). */
  send: z.boolean(),
  lines: z
    .array(
      z.object({
        id: z.uuid(),
        product_id: z.uuid(),
        qty: z.number().positive(),
        unit_price_minor: z.number().int().nonnegative(),
      }),
    )
    .min(1),
  landed: z.array(z.object({ kind: z.enum(LANDED_KINDS), amount_minor: z.number().int().nonnegative() })),
  /** Amount paid now; only together with send. */
  payment: supplierPaymentSchema.nullable(),
})
export type PurchaseOrderInput = z.infer<typeof purchaseOrderInputSchema>

/** Save a new purchase order, or a draft again, on this device and queue it for the server. */
export async function savePurchaseOrder(input: PurchaseOrderInput, actor: Actor): Promise<string> {
  const payload = purchaseOrderInputSchema.parse(input)
  if (!isOffice(actor)) throw new Error('forbidden')
  if (payload.payment && !payload.send) throw new Error('payment_needs_send')
  if (new Set(payload.landed.map((cost) => cost.kind)).size !== payload.landed.length) throw new Error('invalid_landed')

  const key = newId()
  const now = new Date().toISOString()
  const { khrRoundingStep: step } = await readSettings()

  await db.transaction('rw', [db.purchaseOrders, db.suppliers, db.products, db.rates, db.outbox], async () => {
    const existing = await db.purchaseOrders.get(payload.id)
    if (existing && existing.status !== 'draft') throw new Error('po_not_draft')
    const supplier = await db.suppliers.get(payload.supplier_id)
    if (!supplier || !supplier.active) throw new Error('supplier_not_found')

    // A document keeps the rate in force when it was created.
    const orderDate = existing?.order_date ?? businessToday(new Date(now))
    const rate = existing?.fx_rate ?? (await rateOn(orderDate))
    if (rate == null) throw new Error('no_exchange_rate')

    if (payload.currency === 'KHR') {
      if (payload.lines.some((line) => line.unit_price_minor % step !== 0)) throw new Error('khr_price_step')
      if (payload.landed.some((cost) => cost.amount_minor % step !== 0)) throw new Error('khr_amount_step')
      if (payload.payment && payload.payment.amount_minor % step !== 0) throw new Error('khr_amount_step')
    }
    const landedMinor = payload.landed.reduce((sum, cost) => sum + cost.amount_minor, 0)
    const totals = purchaseTotals(
      payload.lines.map((line) => ({ qty: line.qty, unitPriceMinor: line.unit_price_minor })),
      landedMinor,
      payload.currency,
      rate,
      step,
    )
    if (landedMinor > 0 && totals.subtotalMinor === 0) throw new Error('invalid_landed')
    const paidNow = payload.payment?.amount_minor ?? 0
    if (paidNow > totals.totalMinor) throw new Error('overpayment')

    const status: PoStatus = payload.send ? 'ordered' : 'draft'
    const lines: LocalPoLine[] = []
    for (const [index, line] of payload.lines.entries()) {
      if (!(await db.products.get(line.product_id))) throw new Error('product_not_found')
      lines.push({
        id: line.id,
        product_id: line.product_id,
        qty_ordered: line.qty,
        qty_received: 0,
        qty_cancelled: 0,
        sort: index,
        unit_price_minor: line.unit_price_minor,
        line_total_minor: lineTotalMinor(line.qty, line.unit_price_minor),
        landed_unit_cost: landedUnitCost(
          line.unit_price_minor,
          payload.currency,
          rate,
          totals.subtotalMinor,
          landedMinor,
        ),
      })
    }

    await db.purchaseOrders.put({
      id: payload.id,
      number: existing?.number ?? null, // assigned by the server only
      supplier_id: payload.supplier_id,
      order_date: orderDate,
      expected_date: payload.expected_date,
      terms: payload.terms,
      currency: payload.currency,
      fx_rate: rate,
      status,
      short_action: null,
      note: payload.note,
      created_by: existing ? existing.created_by : actor.id,
      created_at: existing?.created_at ?? now,
      updated_at: existing?.updated_at ?? now,
      subtotal_minor: totals.subtotalMinor,
      landed_minor: landedMinor,
      rounding_minor: totals.roundingMinor,
      total_minor: totals.totalMinor,
      ...owedFields({ currency: payload.currency, fx_rate: rate, status }, totals.totalMinor, paidNow),
      lines,
      landed: payload.landed.filter((cost) => cost.amount_minor > 0),
      payments: payload.payment
        ? [
            {
              id: payload.payment.id,
              paid_at: now,
              method: payload.payment.method,
              amount_minor: payload.payment.amount_minor,
              note: payload.payment.note ?? null,
            },
          ]
        : [],
      receipts: [],
      pending: 1,
    })

    await enqueue({
      id: key,
      rpc: 'create_purchase_order',
      args: {
        p_idempotency_key: key,
        p_payload: { ...payload, expected_total_minor: totals.totalMinor },
      },
      table: 'purchaseOrders',
      rowId: payload.id,
      created: !existing,
      label: existing?.number ?? supplier.name,
    })
  })
  void syncNow()
  return payload.id
}

// ---------------------------------------------------------------------------
// send_purchase_order / cancel_purchase_order — owner, office
// ---------------------------------------------------------------------------
export async function sendPurchaseOrder(poId: string, actor: Actor): Promise<void> {
  if (!isOffice(actor)) throw new Error('forbidden')
  await db.transaction('rw', [db.purchaseOrders, db.suppliers, db.outbox], async () => {
    const po = await getOrder(poId)
    if (po.status === 'cancelled') throw new Error('po_cancelled')
    if (po.status !== 'draft') return
    await db.purchaseOrders.update(poId, {
      status: 'ordered',
      ...owedFields({ ...po, status: 'ordered' }, po.payable_minor ?? 0, po.paid_minor ?? 0),
      pending: 1,
    })
    await enqueue({
      id: newId(),
      rpc: 'send_purchase_order',
      args: { p_id: poId },
      table: 'purchaseOrders',
      rowId: poId,
      created: false,
      label: await labelOf(po),
    })
  })
  void syncNow()
}

/** Only before anything was received or paid. */
export async function cancelPurchaseOrder(poId: string, actor: Actor): Promise<void> {
  if (!isOffice(actor)) throw new Error('forbidden')
  await db.transaction('rw', [db.purchaseOrders, db.suppliers, db.outbox], async () => {
    const po = await getOrder(poId)
    if (po.status === 'cancelled') return
    if ((po.status !== 'draft' && po.status !== 'ordered') || po.receipts.length > 0 || (po.payments?.length ?? 0) > 0) {
      throw new Error('po_cannot_cancel')
    }
    await db.purchaseOrders.update(poId, {
      status: 'cancelled',
      ...owedFields({ ...po, status: 'cancelled' }, po.payable_minor ?? 0, po.paid_minor ?? 0),
      pending: 1,
    })
    await enqueue({
      id: newId(),
      rpc: 'cancel_purchase_order',
      args: { p_id: poId },
      table: 'purchaseOrders',
      rowId: poId,
      created: false,
      label: await labelOf(po),
    })
  })
  void syncNow()
}

// ---------------------------------------------------------------------------
// receive_goods (FR-PO7..PO9, FR-S3) — owner, office, warehouse. A field flow: works offline.
// ---------------------------------------------------------------------------
export const receiveGoodsInputSchema = z.object({
  receipt_id: z.uuid(),
  /** Lines left out received nothing. */
  lines: z.array(
    z.object({
      po_line_id: z.uuid(),
      qty_received: z.number().nonnegative(),
      note: z.string().trim().max(200).nullable().optional(),
    }),
  ),
  /** What to do if anything is still missing afterwards. */
  short_action: z.enum(['backorder', 'close_short']),
  note: z.string().trim().max(500).nullable(),
})
export type ReceiveGoodsInput = z.infer<typeof receiveGoodsInputSchema>

/** What a receipt does to an order: the new lines and the status it ends in. */
export function applyReceipt(
  po: Pick<LocalPurchaseOrder, 'lines'>,
  received: ReadonlyMap<string, number>,
  shortAction: ShortAction,
): { lines: LocalPoLine[]; short: boolean; status: PoStatus; anyReceived: boolean } {
  let anyReceived = false
  let lines = po.lines.map((line) => {
    const qty = received.get(line.id) ?? 0
    if (qty > 0) anyReceived = true
    return qty > 0 ? { ...line, qty_received: addQty(line.qty_received, qty) } : line
  })
  const short = lines.some((line) => outstandingQty(line) > 0)
  let status: PoStatus = 'received'
  if (short && shortAction === 'close_short') {
    lines = lines.map((line) =>
      outstandingQty(line) > 0 ? { ...line, qty_cancelled: subQty(line.qty_ordered, line.qty_received) } : line,
    )
    status = 'closed_short'
  } else if (short) {
    status = 'partially_received'
  }
  return { lines, short, status, anyReceived }
}

/**
 * Receive goods against a purchase order: stock goes up, the average cost is re-weighted with
 * the landed unit cost, and a short delivery is back-ordered or closed as chosen.
 */
export async function receiveGoods(
  poId: string,
  input: ReceiveGoodsInput,
  actor: Actor & { name?: string | null },
): Promise<void> {
  const payload = receiveGoodsInputSchema.parse(input)
  if (!isOffice(actor) && actor.role !== 'warehouse') throw new Error('forbidden')
  const key = newId()
  const now = new Date().toISOString()
  const { khrRoundingStep: step } = await readSettings()

  await db.transaction('rw', [db.purchaseOrders, db.suppliers, db.products, db.outbox], async () => {
    const po = await getOrder(poId)
    if (po.status !== 'ordered' && po.status !== 'partially_received') throw new Error('po_not_receivable')

    const received = new Map<string, number>()
    for (const line of payload.lines) {
      if (received.has(line.po_line_id) || !po.lines.some((l) => l.id === line.po_line_id)) {
        throw new Error('invalid_line')
      }
      received.set(line.po_line_id, line.qty_received)
    }
    const notes = new Map(payload.lines.map((line) => [line.po_line_id, line.note ?? null]))

    const result = applyReceipt(po, received, payload.short_action)
    if (!result.anyReceived && !(result.short && payload.short_action === 'close_short')) {
      throw new Error('nothing_received')
    }

    // Stock and cost, as far as this user can see them; the next pull brings the server's figures.
    for (const line of po.lines) {
      const qty = received.get(line.id) ?? 0
      if (qty <= 0) continue
      const product = await db.products.get(line.product_id)
      if (!product) continue
      const onHand = addQty(product.on_hand, qty)
      const available = subQty(onHand, product.reserved)
      const costs =
        product.avg_cost != null && line.landed_unit_cost != null && line.unit_price_minor != null
          ? {
              avg_cost: weightedAverageCost(product.on_hand, product.avg_cost, qty, line.landed_unit_cost),
              last_buy_cost: unitPriceToUsd(line.unit_price_minor, po.currency, po.fx_rate),
            }
          : {}
      await db.products.update(product.id, {
        on_hand: onHand,
        available,
        is_low: product.active && available < product.reorder_level,
        ...costs,
        pending: 1,
      })
    }

    const seesMoney = po.payable_minor != null && po.landed_minor != null
    const money = seesMoney
      ? owedFields(
          { ...po, status: result.status },
          purchasePayableMinor(
            result.lines.map((line) => ({
              qtyOrdered: line.qty_ordered,
              qtyReceived: line.qty_received,
              qtyCancelled: line.qty_cancelled,
              unitPriceMinor: line.unit_price_minor ?? 0,
            })),
            po.landed_minor ?? 0,
            po.currency,
            step,
          ),
          po.paid_minor ?? 0,
        )
      : {}

    await db.purchaseOrders.update(poId, {
      status: result.status,
      short_action: result.short ? payload.short_action : po.short_action,
      lines: result.lines,
      receipts: [
        ...po.receipts,
        {
          id: payload.receipt_id,
          received_at: now,
          received_by_name: actor.name ?? null,
          short_action: result.short ? payload.short_action : null,
          note: payload.note,
          lines: po.lines
            .filter((line) => (received.get(line.id) ?? 0) > 0 || outstandingQty(line) > 0)
            .map((line) => {
              const qty = received.get(line.id) ?? 0
              return {
                po_line_id: line.id,
                qty_received: qty,
                short_qty: Math.max(subQty(outstandingQty(line), qty), 0),
                note: notes.get(line.id) ?? null,
              }
            }),
        },
      ],
      ...money,
      pending: 1,
    })

    await enqueue({
      id: key,
      rpc: 'receive_goods',
      args: {
        p_idempotency_key: key,
        p_po_id: poId,
        p_lines: payload.lines.map((line) => ({
          po_line_id: line.po_line_id,
          qty_received: line.qty_received,
          note: line.note ?? null,
        })),
        p_short_action: payload.short_action,
        p_receipt_id: payload.receipt_id,
        p_received_at: now,
        p_note: payload.note,
      },
      table: 'purchaseOrders',
      rowId: poId,
      created: false,
      label: await labelOf(po),
    })
  })
  void syncNow()
}

// ---------------------------------------------------------------------------
// pay_supplier (FR-PO10) — owner, office. Partial or full, in the PO currency.
// ---------------------------------------------------------------------------
export async function paySupplier(poId: string, input: SupplierPaymentInput, actor: Actor): Promise<void> {
  const payment = supplierPaymentSchema.parse(input)
  if (!isOffice(actor)) throw new Error('forbidden')
  const key = newId()
  const now = new Date().toISOString()
  const { khrRoundingStep: step } = await readSettings()

  await db.transaction('rw', [db.purchaseOrders, db.suppliers, db.outbox], async () => {
    const po = await getOrder(poId)
    if (po.status === 'draft' || po.status === 'cancelled') throw new Error('po_not_open')
    if (po.payable_minor == null || po.paid_minor == null) throw new Error('forbidden')
    if (po.currency === 'KHR' && payment.amount_minor % step !== 0) throw new Error('khr_amount_step')
    if (po.paid_minor + payment.amount_minor > po.payable_minor) throw new Error('overpayment')

    await db.purchaseOrders.update(poId, {
      payments: [
        ...(po.payments ?? []),
        { id: payment.id, paid_at: now, method: payment.method, amount_minor: payment.amount_minor, note: payment.note ?? null },
      ],
      ...owedFields(po, po.payable_minor, po.paid_minor + payment.amount_minor),
      pending: 1,
    })
    await enqueue({
      id: key,
      rpc: 'pay_supplier',
      args: {
        p_idempotency_key: key,
        p_po_id: poId,
        p_payload: {
          id: payment.id,
          method: payment.method,
          amount_minor: payment.amount_minor,
          paid_at: now,
          note: payment.note ?? null,
        },
      },
      table: 'purchaseOrders',
      rowId: poId,
      created: false,
      label: await labelOf(po),
    })
  })
  void syncNow()
}
