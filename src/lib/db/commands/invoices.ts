import { z } from 'zod'
import { businessToday, dueDateFor } from '@/lib/dates'
import {
  invoiceStatusFor,
  invoiceTotals,
  lineTotalMinor,
  overpayTolerance,
  paymentInInvoiceCurrency,
  toBaseCents,
  type Currency,
} from '@/lib/money'
import { addQty, subQty } from '@/lib/qty'
import { newId } from '@/lib/utils'
import { enqueue } from '../outbox'
import { rateOn } from '../rates'
import {
  db,
  INVOICE_TERMS,
  PAYMENT_METHODS,
  type LocalInvoice,
  type LocalInvoiceLine,
  type LocalPayment,
} from '../schema'
import { readSettings } from '../settings'
import { syncNow } from '../sync'

const currency = z.enum(['USD', 'KHR'])

export const paymentInputSchema = z.object({
  id: z.uuid(),
  method: z.enum(PAYMENT_METHODS),
  /** The currency actually handed over. A mixed payment is several entries. */
  currency,
  amount_minor: z.number().int().positive(),
})
export type PaymentInput = z.infer<typeof paymentInputSchema>

// ---------------------------------------------------------------------------
// create_invoice (FR-I1..I10) — owner, office, sales
// ---------------------------------------------------------------------------
export const invoiceInputSchema = z.object({
  id: z.uuid(),
  customer_id: z.uuid(),
  invoice_date: z.iso.date(),
  terms: z.enum(INVOICE_TERMS),
  currency,
  /** In the invoice currency. */
  discount_minor: z.number().int().min(0),
  note: z.string().trim().min(1).max(500).nullable(),
  lines: z
    .array(
      z.object({
        id: z.uuid(),
        product_id: z.uuid(),
        qty: z.number().positive(),
        /** In the invoice currency. */
        unit_price_minor: z.number().int().min(0),
      }),
    )
    .min(1),
  payments: z.array(paymentInputSchema),
})
export type InvoiceInput = z.infer<typeof invoiceInputSchema>

function isLow(active: boolean, available: number, reorderLevel: number): boolean {
  return active && available < reorderLevel
}

interface AppliedPayments {
  rows: LocalPayment[]
  paidMinor: number
}

/** Local mirror of SQL apply_payments(): validates, converts and totals the new payments. */
async function buildPayments(
  invoiceId: string,
  invoiceCurrency: Currency,
  totalMinor: number,
  alreadyPaidMinor: number,
  payments: PaymentInput[],
  paidAt: string,
): Promise<AppliedPayments> {
  if (payments.length === 0) return { rows: [], paidMinor: alreadyPaidMinor }

  const { khrRoundingStep: step } = await readSettings()
  const rate = await rateOn(businessToday(new Date(paidAt)))
  if (rate == null) throw new Error('no_exchange_rate')

  let paidMinor = alreadyPaidMinor
  const rows = payments.map((payment): LocalPayment => {
    if (payment.currency === 'KHR' && payment.amount_minor % step !== 0) {
      throw new Error('khr_amount_step')
    }
    const money = { amountMinor: payment.amount_minor, currency: payment.currency }
    const inInvoice = paymentInInvoiceCurrency(money, invoiceCurrency, rate, step)
    paidMinor += inInvoice
    return {
      id: payment.id,
      invoice_id: invoiceId,
      paid_at: paidAt,
      method: payment.method,
      currency: payment.currency,
      amount_minor: payment.amount_minor,
      fx_rate: rate,
      base_cents: toBaseCents(payment.amount_minor, payment.currency, rate),
      amount_in_invoice_currency_minor: inInvoice,
      note: null,
      created_at: paidAt,
      pending: 1,
    }
  })

  if (paidMinor > totalMinor + overpayTolerance(invoiceCurrency, rate, step)) {
    throw new Error('overpayment')
  }
  return { rows, paidMinor }
}

export interface CreateInvoiceOptions {
  /** Signed-in user; shown as the creator until the server row arrives. */
  createdBy: string | null
}

/**
 * Save an invoice on this device and queue it for the server (works offline). The invoice
 * has no number until the server assigns one ("Pending number").
 */
export async function createInvoice(input: InvoiceInput, { createdBy }: CreateInvoiceOptions): Promise<string> {
  const payload = invoiceInputSchema.parse(input)
  const key = newId()
  const now = new Date().toISOString()

  const { khrRoundingStep: step } = await readSettings()
  // The document keeps the rate in force on its date.
  const rate = await rateOn(payload.invoice_date)
  if (rate == null) throw new Error('no_exchange_rate')
  if (payload.invoice_date > businessToday()) throw new Error('invalid_date')
  if (payload.currency === 'KHR' && payload.lines.some((l) => l.unit_price_minor % step !== 0)) {
    throw new Error('khr_price_step')
  }

  const totals = invoiceTotals(
    payload.lines.map((l) => ({ qty: l.qty, unitPriceMinor: l.unit_price_minor })),
    payload.discount_minor,
    payload.currency,
    rate,
    step,
  )
  if (payload.discount_minor > totals.subtotalMinor) throw new Error('invalid_discount')

  const paid = await buildPayments(payload.id, payload.currency, totals.totalMinor, 0, payload.payments, now)
  const balanceMinor = totals.totalMinor - paid.paidMinor

  await db.transaction(
    'rw',
    [db.invoices, db.invoiceLines, db.payments, db.products, db.customers, db.outbox],
    async () => {
      const customer = await db.customers.get(payload.customer_id)
      if (!customer) throw new Error('customer_not_found')

      const lines: LocalInvoiceLine[] = []
      for (const [index, line] of payload.lines.entries()) {
        const product = await db.products.get(line.product_id)
        if (!product) throw new Error('product_not_found')

        // FR-S6: saving reserves the quantity; on hand is unchanged until delivery.
        const reserved = addQty(product.reserved, line.qty)
        const available = subQty(product.on_hand, reserved)
        await db.products.update(product.id, {
          reserved,
          available,
          is_low: isLow(product.active, available, product.reorder_level),
          pending: 1,
        })
        lines.push({
          id: line.id,
          invoice_id: payload.id,
          product_id: line.product_id,
          qty: line.qty,
          unit_price_minor: line.unit_price_minor,
          line_total_minor: lineTotalMinor(line.qty, line.unit_price_minor),
          unit_cost_snapshot: product.avg_cost,
          sort: index,
          created_at: now,
        })
      }

      const invoice: LocalInvoice = {
        id: payload.id,
        number: null, // assigned by the server only
        customer_id: payload.customer_id,
        invoice_date: payload.invoice_date,
        terms: payload.terms,
        due_date: dueDateFor(payload.invoice_date, payload.terms),
        currency: payload.currency,
        fx_rate: rate,
        subtotal_minor: totals.subtotalMinor,
        discount_minor: totals.discountMinor,
        rounding_minor: totals.roundingMinor,
        total_minor: totals.totalMinor,
        total_base_cents: totals.totalBaseCents,
        status: invoiceStatusFor(totals.totalMinor, paid.paidMinor),
        over_credit_limit: false,
        note: payload.note,
        void_reason: null,
        created_by: createdBy,
        created_at: now,
        updated_at: now,
        paid_minor: paid.paidMinor,
        balance_minor: balanceMinor,
        balance_base_cents: toBaseCents(Math.max(balanceMinor, 0), payload.currency, rate),
        pending: 1,
      }
      await db.invoices.add(invoice)
      await db.invoiceLines.bulkAdd(lines)
      await db.payments.bulkAdd(paid.rows)

      await enqueue({
        id: key,
        rpc: 'create_invoice',
        args: {
          p_idempotency_key: key,
          p_payload: {
            ...payload,
            // What the customer was told; the server refuses the invoice if its own total differs.
            expected_total_minor: totals.totalMinor,
            paid_at: now,
          },
        },
        table: 'invoices',
        rowId: payload.id,
        created: true,
        label: customer.name,
        createdRows: [
          { table: 'invoiceLines', ids: lines.map((l) => l.id) },
          { table: 'payments', ids: paid.rows.map((p) => p.id) },
        ],
      })
    },
  )
  void syncNow()
  return payload.id
}

// ---------------------------------------------------------------------------
// import_open_invoice (data import) — owner, office
// ---------------------------------------------------------------------------
export const openInvoiceInputSchema = z.object({
  id: z.uuid(),
  customer_id: z.uuid(),
  invoice_date: z.iso.date(),
  /** Null: due on the invoice date. */
  due_date: z.iso.date().nullable(),
  currency,
  /** What the customer still owes, in the invoice currency. */
  amount_minor: z.number().int().positive(),
  /** The invoice number in the previous system. */
  reference: z.string().trim().min(1).max(120).nullable(),
})
export type OpenInvoiceInput = z.infer<typeof openInvoiceInputSchema>

/**
 * Bring in an unpaid invoice from the previous system as an opening balance: no lines, no
 * stock, never delivered, not a sale in the reports. It takes payments like any invoice.
 */
export async function importOpenInvoice(input: OpenInvoiceInput, { createdBy }: CreateInvoiceOptions): Promise<string> {
  const payload = openInvoiceInputSchema.parse(input)
  const key = newId()
  const now = new Date().toISOString()

  const { khrRoundingStep: step } = await readSettings()
  if (payload.currency === 'KHR' && payload.amount_minor % step !== 0) throw new Error('khr_amount_step')
  if (payload.invoice_date > businessToday()) throw new Error('invalid_date')
  if (payload.due_date != null && payload.due_date < payload.invoice_date) throw new Error('invalid_date')
  // The rate in force on the invoice date; when the app has no rate that old, today's.
  const rate = (await rateOn(payload.invoice_date)) ?? (await rateOn())
  if (rate == null) throw new Error('no_exchange_rate')

  await db.transaction('rw', [db.invoices, db.customers, db.outbox], async () => {
    const customer = await db.customers.get(payload.customer_id)
    if (!customer) throw new Error('customer_not_found')

    const invoice: LocalInvoice = {
      id: payload.id,
      number: null, // assigned by the server only
      customer_id: payload.customer_id,
      invoice_date: payload.invoice_date,
      terms: 'on_receipt',
      due_date: payload.due_date ?? payload.invoice_date,
      currency: payload.currency,
      fx_rate: rate,
      subtotal_minor: payload.amount_minor,
      discount_minor: 0,
      rounding_minor: 0,
      total_minor: payload.amount_minor,
      total_base_cents: toBaseCents(payload.amount_minor, payload.currency, rate),
      status: 'unpaid',
      over_credit_limit: false,
      note: payload.reference,
      void_reason: null,
      created_by: createdBy,
      created_at: now,
      updated_at: now,
      paid_minor: 0,
      balance_minor: payload.amount_minor,
      balance_base_cents: toBaseCents(payload.amount_minor, payload.currency, rate),
      is_opening: true,
      pending: 1,
    }
    await db.invoices.add(invoice)
    await enqueue({
      id: key,
      rpc: 'import_open_invoice',
      args: { p_idempotency_key: key, p_payload: payload },
      table: 'invoices',
      rowId: payload.id,
      created: true,
      label: customer.name,
    })
  })
  void syncNow()
  return payload.id
}

// ---------------------------------------------------------------------------
// record_payment (FR-I13) — owner, office, sales (own invoices)
// ---------------------------------------------------------------------------
export const recordPaymentSchema = z.object({
  invoice_id: z.uuid(),
  payments: z.array(paymentInputSchema).min(1),
})
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>

export async function recordPayment(input: RecordPaymentInput): Promise<void> {
  const payload = recordPaymentSchema.parse(input)
  const key = newId()
  const now = new Date().toISOString()

  const invoice = await db.invoices.get(payload.invoice_id)
  if (!invoice) throw new Error('invoice_not_found')
  if (invoice.status === 'void') throw new Error('invoice_void')

  const paid = await buildPayments(
    invoice.id,
    invoice.currency,
    invoice.total_minor,
    invoice.paid_minor,
    payload.payments,
    now,
  )
  const balanceMinor = invoice.total_minor - paid.paidMinor

  await db.transaction('rw', [db.invoices, db.payments, db.customers, db.outbox], async () => {
    const customer = await db.customers.get(invoice.customer_id)
    await db.payments.bulkAdd(paid.rows)
    await db.invoices.update(invoice.id, {
      paid_minor: paid.paidMinor,
      balance_minor: balanceMinor,
      balance_base_cents: toBaseCents(Math.max(balanceMinor, 0), invoice.currency, invoice.fx_rate),
      status: invoiceStatusFor(invoice.total_minor, paid.paidMinor),
      pending: 1,
    })
    await enqueue({
      id: key,
      rpc: 'record_payment',
      args: {
        p_idempotency_key: key,
        p_invoice_id: invoice.id,
        p_payments: payload.payments,
        p_paid_at: now,
      },
      table: 'invoices',
      rowId: invoice.id,
      created: false,
      label: invoice.number ?? customer?.name ?? '',
      createdRows: [{ table: 'payments', ids: paid.rows.map((p) => p.id) }],
    })
  })
  void syncNow()
}

// ---------------------------------------------------------------------------
// void_invoice — owner. Releases the reservations. Not possible once money was taken.
// ---------------------------------------------------------------------------
export const voidInvoiceSchema = z.object({
  invoice_id: z.uuid(),
  reason: z.string().trim().min(1).max(200),
})
export type VoidInvoiceInput = z.infer<typeof voidInvoiceSchema>

export async function voidInvoice(input: VoidInvoiceInput): Promise<void> {
  const payload = voidInvoiceSchema.parse(input)
  const key = newId()

  await db.transaction(
    'rw',
    [db.invoices, db.invoiceLines, db.payments, db.products, db.tripLines, db.outbox],
    async () => {
      const invoice = await db.invoices.get(payload.invoice_id)
      if (!invoice) throw new Error('invoice_not_found')
      if (invoice.status === 'void') throw new Error('invoice_void')
      if ((await db.payments.where('invoice_id').equals(invoice.id).count()) > 0) {
        throw new Error('invoice_has_payments')
      }
      // FR-I15: an invoice on a truck cannot be voided; cancel the trip first.
      const riding = await db.tripLines.where('invoice_id').equals(invoice.id).filter((l) => l.active).count()
      if (riding > 0) throw new Error('invoice_on_delivery')

      for (const line of await db.invoiceLines.where('invoice_id').equals(invoice.id).toArray()) {
        const product = await db.products.get(line.product_id)
        if (!product) continue
        const reserved = Math.max(subQty(product.reserved, line.qty), 0)
        const available = subQty(product.on_hand, reserved)
        await db.products.update(product.id, {
          reserved,
          available,
          is_low: isLow(product.active, available, product.reorder_level),
          pending: 1,
        })
      }
      await db.invoices.update(invoice.id, {
        status: 'void',
        void_reason: payload.reason,
        balance_minor: 0,
        balance_base_cents: 0,
        pending: 1,
      })
      await enqueue({
        id: key,
        rpc: 'void_invoice',
        args: { p_idempotency_key: key, p_invoice_id: invoice.id, p_reason: payload.reason },
        table: 'invoices',
        rowId: invoice.id,
        created: false,
        label: invoice.number ?? '',
      })
    },
  )
  void syncNow()
}
