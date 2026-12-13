import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@/lib/db/remote'

const server = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> }[],
  rpcResults: [] as RemoteResult<unknown>[],
}))

vi.mock('@/lib/db/remote', () => ({
  supabaseRemote: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      server.calls.push({ name, args })
      return server.rpcResults.shift() ?? { ok: true, data: {} }
    },
    fetchPage: async () => ({ ok: true, data: [] }),
  },
}))

import { businessToday } from '@/lib/dates'
import type { Actor } from '@/lib/db/commands/deliveries'
import {
  applyReceipt,
  cancelPurchaseOrder,
  paySupplier,
  receiveGoods,
  savePurchaseOrder,
  sendPurchaseOrder,
  type PurchaseOrderInput,
} from '@/lib/db/commands/purchasing'
import { discardCommand } from '@/lib/db/outbox'
import { clearLocalData, db, DEFAULT_SETTINGS, type LocalProduct, type LocalPurchaseOrder } from '@/lib/db/schema'
import { syncNow } from '@/lib/db/sync'
import {
  arrival,
  landedBreakdown,
  lineInsight,
  lowStockLines,
  matchesFilter,
  reorderLine,
  summarizePoDraft,
  totalOwedCents,
  type PoDraftLine,
} from './purchasingUtils'
import { supplierErrorKey, supplierSchema } from './suppliers'

const uuid = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const CEMENT = uuid(1)
const SAND = uuid(2)
const SUPPLIER = uuid(11)
const PO = uuid(21)
const [L1, L2] = [uuid(31), uuid(32)]
const today = businessToday()

const office: Actor = { id: uuid(99), role: 'office' }
const warehouse: Actor & { name: string } = { id: uuid(98), role: 'warehouse', name: 'Piseth' }
const sales: Actor = { id: uuid(97), role: 'sales' }

const cement: LocalProduct = {
  id: CEMENT,
  sku: 'CEM-50',
  name_en: 'Portland cement 50 kg',
  name_km: null,
  category: 'cement',
  unit: 'bag',
  sell_price_cents: 560,
  reorder_level: 200,
  weight_kg: 50,
  default_supplier_id: SUPPLIER,
  active: true,
  updated_at: '2026-12-07T00:00:00+00:00',
  on_hand: 100,
  reserved: 20,
  available: 80,
  is_low: true,
  avg_cost: 4.7,
  last_buy_cost: 4.7,
}
const sand: LocalProduct = {
  ...cement,
  id: SAND,
  sku: 'AGG-SAND',
  name_en: 'River sand',
  unit: 'm3',
  sell_price_cents: 1400,
  reorder_level: 30,
  weight_kg: 1500,
  default_supplier_id: null,
  on_hand: 0,
  reserved: 0,
  available: 0,
  avg_cost: 9.5,
  last_buy_cost: 9.5,
}

// The riel order of supabase/tests/0006_purchasing.test.sql.
const order: PurchaseOrderInput = {
  id: PO,
  supplier_id: SUPPLIER,
  expected_date: null,
  terms: 'pay_on_delivery',
  currency: 'KHR',
  note: null,
  send: true,
  lines: [
    { id: L1, product_id: CEMENT, qty: 200, unit_price_minor: 19_000 },
    { id: L2, product_id: SAND, qty: 10, unit_price_minor: 40_000 },
  ],
  landed: [
    { kind: 'transport', amount_minor: 210_000 },
    { kind: 'unloading', amount_minor: 42_000 },
    { kind: 'other', amount_minor: 0 },
  ],
  payment: { id: uuid(41), method: 'cash', amount_minor: 1_000_000 },
}

async function settle(): Promise<void> {
  await syncNow()
  await syncNow()
}
const getPo = async (): Promise<LocalPurchaseOrder> => {
  const po = await db.purchaseOrders.get(PO)
  if (!po) throw new Error('missing')
  return po
}

beforeEach(async () => {
  await settle()
  await clearLocalData()
  server.calls.length = 0
  server.rpcResults.length = 0
  await db.rates.put({ rate_date: today, khr_per_usd: 4100, updated_at: '' })
  await db.products.bulkPut([cement, sand])
  await db.suppliers.put({
    id: SUPPLIER,
    name: 'Mekong Sand & Gravel',
    phone: null,
    default_currency: 'KHR',
    default_terms: 'pay_on_delivery',
    active: true,
    updated_at: '',
  })
})

describe('savePurchaseOrder', () => {
  it('saves a riel order with landed costs and a payment, and queues it', async () => {
    await savePurchaseOrder(order, office)
    const po = await getPo()
    expect(po).toMatchObject({
      number: null,
      status: 'ordered',
      created_by: office.id,
      currency: 'KHR',
      fx_rate: 4100,
      subtotal_minor: 4_200_000,
      landed_minor: 252_000,
      rounding_minor: 0,
      total_minor: 4_452_000,
      payable_minor: 4_452_000,
      paid_minor: 1_000_000,
      owed_minor: 3_452_000,
      owed_base_cents: 84_195,
      pending: 1,
    })
    expect(po.landed).toEqual([
      { kind: 'transport', amount_minor: 210_000 },
      { kind: 'unloading', amount_minor: 42_000 },
    ])
    expect(po.lines.map((l) => l.landed_unit_cost)).toEqual([4.9122, 10.3415])

    await settle()
    expect(server.calls).toHaveLength(1)
    expect(server.calls[0]?.name).toBe('create_purchase_order')
    expect(server.calls[0]?.args.p_payload).toMatchObject({ id: PO, send: true, expected_total_minor: 4_452_000 })
  })

  it('keeps a draft editable, owing nothing, until it is sent', async () => {
    await savePurchaseOrder({ ...order, send: false, payment: null }, office)
    expect(await getPo()).toMatchObject({ status: 'draft', owed_minor: 0, owed_base_cents: 0 })

    await savePurchaseOrder(
      { ...order, send: false, payment: null, lines: [{ id: L1, product_id: CEMENT, qty: 50, unit_price_minor: 19_000 }], landed: [] },
      office,
    )
    expect(await getPo()).toMatchObject({ status: 'draft', total_minor: 950_000 })

    await sendPurchaseOrder(PO, office)
    expect(await getPo()).toMatchObject({ status: 'ordered', owed_minor: 950_000 })
    await expect(savePurchaseOrder(order, office)).rejects.toThrow('po_not_draft')

    await settle()
    expect(server.calls.map((c) => c.name)).toEqual([
      'create_purchase_order',
      'create_purchase_order',
      'send_purchase_order',
    ])
  })

  it('refuses what the server would refuse', async () => {
    await expect(savePurchaseOrder(order, sales)).rejects.toThrow('forbidden')
    await expect(savePurchaseOrder(order, warehouse)).rejects.toThrow('forbidden')
    await expect(savePurchaseOrder({ ...order, send: false }, office)).rejects.toThrow('payment_needs_send')
    await expect(
      savePurchaseOrder({ ...order, lines: [{ id: L1, product_id: CEMENT, qty: 1, unit_price_minor: 19_050 }] }, office),
    ).rejects.toThrow('khr_price_step')
    await expect(
      savePurchaseOrder({ ...order, landed: [{ kind: 'transport', amount_minor: 150 }] }, office),
    ).rejects.toThrow('khr_amount_step')
    await expect(
      savePurchaseOrder({ ...order, payment: { id: uuid(41), method: 'cash', amount_minor: 9_000_000 } }, office),
    ).rejects.toThrow('overpayment')
    await expect(savePurchaseOrder({ ...order, supplier_id: uuid(12) }, office)).rejects.toThrow('supplier_not_found')
    await db.rates.clear()
    await expect(savePurchaseOrder(order, office)).rejects.toThrow('no_exchange_rate')
    expect(await db.purchaseOrders.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
  })

  it('removes a discarded new order', async () => {
    server.rpcResults.push({ ok: false, transient: false, message: 'total_mismatch' })
    await savePurchaseOrder(order, office)
    await settle()
    const [failed] = await db.outbox.toArray()
    expect(failed?.status).toBe('failed')
    await discardCommand(failed?.seq ?? -1)
    expect(await db.purchaseOrders.count()).toBe(0)
  })
})

describe('receiveGoods', () => {
  it('adds stock at the landed cost, re-weights the average and back-orders what is short', async () => {
    await savePurchaseOrder(order, office)
    await receiveGoods(
      PO,
      {
        receipt_id: uuid(51),
        lines: [
          { po_line_id: L1, qty_received: 150 },
          { po_line_id: L2, qty_received: 10 },
        ],
        short_action: 'backorder',
        note: null,
      },
      { ...office, name: 'Dara' },
    )

    const po = await getPo()
    expect(po).toMatchObject({ status: 'partially_received', short_action: 'backorder', payable_minor: 4_452_000 })
    expect(po.lines.map((l) => [l.qty_received, l.qty_cancelled])).toEqual([
      [150, 0],
      [10, 0],
    ])
    expect(po.receipts).toHaveLength(1)
    expect(po.receipts[0]).toMatchObject({
      received_by_name: 'Dara',
      short_action: 'backorder',
      lines: [
        { po_line_id: L1, qty_received: 150, short_qty: 50 },
        { po_line_id: L2, qty_received: 10, short_qty: 0 },
      ],
    })

    expect(await db.products.get(CEMENT)).toMatchObject({
      on_hand: 250,
      reserved: 20,
      available: 230,
      is_low: false,
      avg_cost: 4.8273,
      last_buy_cost: 4.6341,
    })
    expect(await db.products.get(SAND)).toMatchObject({ on_hand: 10, avg_cost: 10.3415, last_buy_cost: 9.7561 })

    // The back-order arrives with 5 extra bags.
    await receiveGoods(
      PO,
      { receipt_id: uuid(52), lines: [{ po_line_id: L1, qty_received: 55 }], short_action: 'backorder', note: null },
      office,
    )
    expect(await getPo()).toMatchObject({ status: 'received', payable_minor: 4_547_000, owed_minor: 3_547_000 })
    expect(await db.products.get(CEMENT)).toMatchObject({ on_hand: 305, avg_cost: 4.8426 })

    await settle()
    const receive = server.calls.filter((c) => c.name === 'receive_goods')
    expect(receive).toHaveLength(2)
    expect(receive[0]?.args).toMatchObject({
      p_po_id: PO,
      p_short_action: 'backorder',
      p_receipt_id: uuid(51),
      p_lines: [
        { po_line_id: L1, qty_received: 150, note: null },
        { po_line_id: L2, qty_received: 10, note: null },
      ],
    })
  })

  it('closes short: the rest is cancelled and the amount owed goes down', async () => {
    await savePurchaseOrder(
      {
        ...order,
        currency: 'USD',
        lines: [{ id: L1, product_id: CEMENT, qty: 100, unit_price_minor: 480 }],
        landed: [],
        payment: null,
      },
      office,
    )
    await receiveGoods(
      PO,
      { receipt_id: uuid(51), lines: [{ po_line_id: L1, qty_received: 60 }], short_action: 'close_short', note: 'Truck was full' },
      office,
    )
    const po = await getPo()
    expect(po).toMatchObject({ status: 'closed_short', short_action: 'close_short', total_minor: 48_000, payable_minor: 28_800 })
    expect(po.lines[0]).toMatchObject({ qty_received: 60, qty_cancelled: 40 })
    await expect(
      receiveGoods(PO, { receipt_id: uuid(52), lines: [], short_action: 'backorder', note: null }, office),
    ).rejects.toThrow('po_not_receivable')
  })

  it('lets warehouse staff receive without seeing or touching any amount', async () => {
    await savePurchaseOrder(order, office)
    // What po_list gives a user without cost access.
    const po = await getPo()
    await db.purchaseOrders.put({
      ...po,
      subtotal_minor: null,
      landed_minor: null,
      rounding_minor: null,
      total_minor: null,
      payable_minor: null,
      paid_minor: null,
      owed_minor: null,
      owed_base_cents: null,
      landed: null,
      payments: null,
      lines: po.lines.map((l) => ({ ...l, unit_price_minor: null, line_total_minor: null, landed_unit_cost: null })),
    })
    await db.products.update(CEMENT, { avg_cost: null, last_buy_cost: null })

    await receiveGoods(
      PO,
      { receipt_id: uuid(51), lines: [{ po_line_id: L1, qty_received: 200 }], short_action: 'backorder', note: null },
      warehouse,
    )
    const after = await getPo()
    expect(after).toMatchObject({ status: 'partially_received', payable_minor: null, owed_minor: null })
    expect(after.receipts[0]?.received_by_name).toBe('Piseth')
    expect(await db.products.get(CEMENT)).toMatchObject({ on_hand: 300, avg_cost: null, last_buy_cost: null })
  })

  it('refuses a receipt with nothing in it, a foreign line, or the wrong role', async () => {
    await savePurchaseOrder(order, office)
    const receipt = { receipt_id: uuid(51), short_action: 'backorder' as const, note: null }
    await expect(receiveGoods(PO, { ...receipt, lines: [] }, office)).rejects.toThrow('nothing_received')
    await expect(
      receiveGoods(PO, { ...receipt, lines: [{ po_line_id: L1, qty_received: 0 }] }, office),
    ).rejects.toThrow('nothing_received')
    await expect(
      receiveGoods(PO, { ...receipt, lines: [{ po_line_id: uuid(39), qty_received: 1 }] }, office),
    ).rejects.toThrow('invalid_line')
    await expect(
      receiveGoods(PO, { ...receipt, lines: [{ po_line_id: L1, qty_received: 1 }] }, sales),
    ).rejects.toThrow('forbidden')
    expect((await getPo()).receipts).toHaveLength(0)
  })

  it('closes a back-order that will not come with an empty receipt', async () => {
    await savePurchaseOrder({ ...order, payment: null }, office)
    await receiveGoods(
      PO,
      { receipt_id: uuid(51), lines: [{ po_line_id: L1, qty_received: 200 }], short_action: 'backorder', note: null },
      office,
    )
    await receiveGoods(PO, { receipt_id: uuid(52), lines: [], short_action: 'close_short', note: null }, office)
    const po = await getPo()
    expect(po.status).toBe('closed_short')
    expect(po.lines[1]).toMatchObject({ qty_received: 0, qty_cancelled: 10 })
    // 200 × 19,000 + landed 252,000
    expect(po.payable_minor).toBe(4_052_000)
  })
})

describe('applyReceipt', () => {
  const lines = [
    { id: 'a', product_id: 'p', qty_ordered: 10, qty_received: 4, qty_cancelled: 0, sort: 0, unit_price_minor: 1, line_total_minor: 10, landed_unit_cost: 1 },
  ]
  it('is received when nothing is left', () => {
    expect(applyReceipt({ lines }, new Map([['a', 6]]), 'backorder')).toMatchObject({ status: 'received', short: false })
    expect(applyReceipt({ lines }, new Map([['a', 9]]), 'close_short')).toMatchObject({ status: 'received', short: false })
  })
  it('follows the choice when something is left', () => {
    expect(applyReceipt({ lines }, new Map([['a', 2.5]]), 'backorder')).toMatchObject({
      status: 'partially_received',
      short: true,
      anyReceived: true,
    })
    const closed = applyReceipt({ lines }, new Map(), 'close_short')
    expect(closed).toMatchObject({ status: 'closed_short', anyReceived: false })
    expect(closed.lines[0]).toMatchObject({ qty_received: 4, qty_cancelled: 6 })
  })
})

describe('paySupplier and cancelPurchaseOrder', () => {
  it('records part payments until nothing is owed', async () => {
    await savePurchaseOrder(order, office)
    await paySupplier(PO, { id: uuid(42), method: 'bank_transfer', amount_minor: 452_000 }, office)
    expect(await getPo()).toMatchObject({ paid_minor: 1_452_000, owed_minor: 3_000_000 })
    await expect(paySupplier(PO, { id: uuid(43), method: 'cash', amount_minor: 3_000_100 }, office)).rejects.toThrow('overpayment')
    await expect(paySupplier(PO, { id: uuid(43), method: 'cash', amount_minor: 50 }, office)).rejects.toThrow('khr_amount_step')
    await expect(paySupplier(PO, { id: uuid(43), method: 'cash', amount_minor: 100 }, warehouse)).rejects.toThrow('forbidden')
    await paySupplier(PO, { id: uuid(43), method: 'cash', amount_minor: 3_000_000 }, office)
    const po = await getPo()
    expect(po).toMatchObject({ owed_minor: 0, owed_base_cents: 0 })
    expect(po.payments).toHaveLength(3)
  })

  it('cancels only an order nothing happened on', async () => {
    await savePurchaseOrder(order, office)
    await expect(cancelPurchaseOrder(PO, office)).rejects.toThrow('po_cannot_cancel') // it has a payment

    await clearLocalData()
    await db.rates.put({ rate_date: today, khr_per_usd: 4100, updated_at: '' })
    await db.products.bulkPut([cement, sand])
    await db.suppliers.put({ id: SUPPLIER, name: 'S', phone: null, default_currency: 'KHR', default_terms: 'pay_on_delivery', active: true, updated_at: '' })
    await savePurchaseOrder({ ...order, payment: null }, office)
    await expect(cancelPurchaseOrder(PO, warehouse)).rejects.toThrow('forbidden')
    await cancelPurchaseOrder(PO, office)
    expect(await getPo()).toMatchObject({ status: 'cancelled', owed_minor: 0 })
    await expect(sendPurchaseOrder(PO, office)).rejects.toThrow('po_cancelled')
    await expect(paySupplier(PO, { id: uuid(44), method: 'cash', amount_minor: 100 }, office)).rejects.toThrow('po_not_open')
  })
})

describe('landedBreakdown', () => {
  const other = [{ kind: 'other' as const, amount_minor: 4550 }]

  it('splits the landed cost into buying price and fees ($45.50 over $1,210.00)', () => {
    const po = { currency: 'USD' as const, fx_rate: 4080, landed: other }
    expect(landedBreakdown({ unit_price_minor: 780, landed_unit_cost: 8.0933 }, po)).toEqual({
      priceCents: 780,
      feeCents: 29,
      kinds: ['other'],
    })
    expect(landedBreakdown({ unit_price_minor: 430, landed_unit_cost: 4.4617 }, po)?.feeCents).toBe(16)
  })

  it('shows a riel price in USD at the order rate', () => {
    const po = { currency: 'KHR' as const, fx_rate: 4000, landed: [{ kind: 'transport' as const, amount_minor: 10_000 }] }
    expect(landedBreakdown({ unit_price_minor: 20_000, landed_unit_cost: 5.5 }, po)).toEqual({
      priceCents: 500,
      feeCents: 50,
      kinds: ['transport'],
    })
  })

  it('is empty without fees, or for a role that may not see costs', () => {
    expect(
      landedBreakdown({ unit_price_minor: 780, landed_unit_cost: 7.8 }, { currency: 'USD', fx_rate: 4080, landed: [] }),
    ).toBeNull()
    expect(
      landedBreakdown({ unit_price_minor: null, landed_unit_cost: null }, { currency: 'USD', fx_rate: 4080, landed: null }),
    ).toBeNull()
  })
})

describe('form helpers', () => {
  const line = (product: LocalProduct, qty: number, unitPriceMinor: number): PoDraftLine => ({ id: product.id, product, qty, unitPriceMinor })

  it('summarises the form (FR-PO4)', () => {
    const summary = summarizePoDraft({
      lines: [line(cement, 200, 19_000), line(sand, 10, 40_000)],
      landed: { transport: 210_000, unloading: 42_000, other: 0 },
      paidMinor: 1_000_000,
      currency: 'KHR',
      rate: 4100,
      step: 100,
    })
    expect(summary.totals.totalMinor).toBe(4_452_000)
    expect(summary).toMatchObject({ owedMinor: 3_452_000, overpaid: false })
  })

  it('compares landed cost with the selling price and the last buying price', () => {
    const totals = { subtotalMinor: 4_200_000, landedMinor: 252_000 }
    // Cement: landed $4.9122 against $5.60 → 12.28% margin (below 15%); ៛19,000 = $4.6341, down on $4.70.
    expect(lineInsight(line(cement, 200, 19_000), 'KHR', 4100, totals, DEFAULT_SETTINGS)).toMatchObject({
      landedUnitUsd: 4.9122,
      marginBps: 1228,
      lowMargin: true,
      atOrAboveSelling: false,
      priceUp: false,
    })
    // Sand: ៛40,000 = $9.7561 against a last price of $9.50 → +2.7%, under the 3% warning.
    expect(lineInsight(line(sand, 10, 40_000), 'KHR', 4100, totals, DEFAULT_SETTINGS)).toMatchObject({
      priceChangeBps: 270,
      priceUp: false,
      lowMargin: false,
    })
    // $5.00 against $4.70 is +6.4%; with 20% landed costs it lands at $6.00, above the $5.60 price.
    expect(
      lineInsight(line(cement, 10, 500), 'USD', 4100, { subtotalMinor: 5000, landedMinor: 1000 }, DEFAULT_SETTINGS),
    ).toMatchObject({ landedUnitUsd: 6, priceUp: true, atOrAboveSelling: true, lowMargin: true })
  })

  it('suggests reorder lines for low stock (FR-PO3, FR-S5)', () => {
    expect(reorderLine(cement, 'KHR', 4100, 100)).toMatchObject({ qty: 300, unitPriceMinor: 19_300 })
    const lowSand = { ...sand, is_low: true }
    expect(lowStockLines([cement, lowSand], [], null, 'USD', 4100, 100).map((l) => [l.product.id, l.qty, l.unitPriceMinor])).toEqual([
      [CEMENT, 300, 470],
      [SAND, 60, 950],
    ])
    // Already on the order, or belonging to another supplier: left out.
    expect(lowStockLines([cement, lowSand], [line(cement, 1, 1)], null, 'USD', 4100, 100).map((l) => l.product.id)).toEqual([SAND])
    expect(lowStockLines([cement, lowSand], [], uuid(12), 'USD', 4100, 100).map((l) => l.product.id)).toEqual([SAND])
  })

  it('labels what arrived (FR-PO7)', () => {
    expect(arrival(50, 50)).toEqual({ kind: 'all', diff: 0 })
    expect(arrival(50, 40)).toEqual({ kind: 'short', diff: 10 })
    expect(arrival(2.5, 3)).toEqual({ kind: 'extra', diff: 0.5 })
  })

  it('filters the list and totals what is owed', async () => {
    await savePurchaseOrder(order, office)
    const po = await getPo()
    expect(matchesFilter(po, 'to_receive')).toBe(true)
    expect(matchesFilter(po, 'owed')).toBe(true)
    expect(matchesFilter(po, 'draft')).toBe(false)
    expect(totalOwedCents([po, { ...po, owed_base_cents: null }])).toBe(84_195)
  })
})

describe('suppliers', () => {
  it('tidies a new supplier', () => {
    expect(
      supplierSchema.parse({ id: uuid(1), name: '  New Steel  ', phone: '  ', default_currency: 'USD', default_terms: 'days_30' }),
    ).toMatchObject({ name: 'New Steel', phone: null })
    expect(
      supplierSchema.safeParse({ id: uuid(1), name: ' ', phone: null, default_currency: 'USD', default_terms: 'days_30' }).success,
    ).toBe(false)
  })
  it('maps server errors', () => {
    expect(supplierErrorKey({ code: '23505' })).toBe('name_taken')
    expect(supplierErrorKey({ code: '42501' })).toBe('forbidden')
    expect(supplierErrorKey({})).toBe('offline')
  })
})
