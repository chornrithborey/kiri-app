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
import { customerBalanceCents } from '@/lib/db/balances'
import { createInvoice, recordPayment, voidInvoice, type InvoiceInput } from '@/lib/db/commands/invoices'
import { discardCommand } from '@/lib/db/outbox'
import {
  clearLocalData,
  db,
  DEFAULT_SETTINGS,
  type LocalCustomer,
  type LocalProduct,
} from '@/lib/db/schema'
import { syncNow } from '@/lib/db/sync'
import { creditPosition, overAvailableIds, stockBlockedIds, summarizeDraft, type DraftLine } from './invoiceUtils'

const CEMENT = '11111111-1111-4111-8111-111111111111'
const SAND = '33333333-3333-4333-8333-333333333333'
const CUSTOMER = '22222222-2222-4222-8222-222222222222'
const today = businessToday()

const cement: LocalProduct = {
  id: CEMENT,
  sku: 'CEM-50',
  name_en: 'Portland cement 50 kg',
  name_km: null,
  category: 'cement',
  unit: 'bag',
  sell_price_cents: 560,
  reorder_level: 95,
  weight_kg: 50,
  default_supplier_id: null,
  active: true,
  updated_at: '2026-12-07T00:00:00+00:00',
  on_hand: 100,
  reserved: 0,
  available: 100,
  is_low: false,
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
  reorder_level: 2,
  on_hand: 10,
  available: 10,
  avg_cost: 9.5,
}
const customer: LocalCustomer = {
  id: CUSTOMER,
  name: 'Chan Construction',
  phone: null,
  site: null,
  province_code: null,
  credit_limit_cents: 100_000,
  allow_over_limit: false,
  notes: null,
  active: true,
  updated_at: '2026-12-07T00:00:00+00:00',
}

const id = (n: number): string => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`

// Same documents as supabase/tests/0003_sales.test.sql.
const usdInvoice: InvoiceInput = {
  id: id(1),
  customer_id: CUSTOMER,
  invoice_date: today,
  terms: 'days_15',
  currency: 'USD',
  discount_minor: 100,
  note: null,
  lines: [{ id: id(11), product_id: CEMENT, qty: 10, unit_price_minor: 560 }],
  payments: [{ id: id(21), method: 'cash', currency: 'USD', amount_minor: 2000 }],
}
const khrInvoice: InvoiceInput = {
  id: id(2),
  customer_id: CUSTOMER,
  invoice_date: today,
  terms: 'on_receipt',
  currency: 'KHR',
  discount_minor: 1250,
  note: null,
  lines: [
    { id: id(12), product_id: CEMENT, qty: 3, unit_price_minor: 23_000 },
    { id: id(13), product_id: SAND, qty: 2.5, unit_price_minor: 57_400 },
  ],
  payments: [
    { id: id(22), method: 'cash', currency: 'USD', amount_minor: 2000 },
    { id: id(23), method: 'cash', currency: 'KHR', amount_minor: 50_000 },
  ],
}

async function settle(): Promise<void> {
  await syncNow()
  await syncNow()
}

beforeEach(async () => {
  await settle()
  await clearLocalData()
  server.calls.length = 0
  server.rpcResults.length = 0
  await db.products.bulkPut([cement, sand])
  await db.customers.put(customer)
  await db.rates.put({ rate_date: today, khr_per_usd: 4100, updated_at: '2026-12-07T00:00:00+00:00' })
})

describe('createInvoice (offline)', () => {
  it('saves a USD invoice locally with no number, reserves stock and queues the RPC', async () => {
    await createInvoice(usdInvoice, { createdBy: 'me' })

    expect(await db.invoices.get(id(1))).toMatchObject({
      number: null,
      status: 'partial',
      fx_rate: 4100,
      subtotal_minor: 5600,
      discount_minor: 100,
      rounding_minor: 0,
      total_minor: 5500,
      total_base_cents: 5500,
      paid_minor: 2000,
      balance_minor: 3500,
      balance_base_cents: 3500,
      pending: 1,
    })
    // FR-S6: reserved, on hand unchanged; 90 available is below the reorder level of 95.
    expect(await db.products.get(CEMENT)).toMatchObject({ on_hand: 100, reserved: 10, available: 90, is_low: true })
    expect(await db.invoiceLines.get(id(11))).toMatchObject({ line_total_minor: 5600, unit_cost_snapshot: 4.7 })

    await settle()
    const call = server.calls.find((c) => c.name === 'create_invoice')
    expect(call?.args.p_idempotency_key).toMatch(/^[0-9a-f-]{36}$/)
    expect(call?.args.p_payload).toMatchObject({ id: id(1), expected_total_minor: 5500, currency: 'USD' })
  })

  it('rounds a KHR total to ៛100 and counts a mixed payment (same figures as the server test)', async () => {
    await createInvoice(khrInvoice, { createdBy: null })
    expect(await db.invoices.get(id(2))).toMatchObject({
      subtotal_minor: 212_500,
      rounding_minor: 50,
      total_minor: 211_300,
      total_base_cents: 5154,
      paid_minor: 132_000,
      balance_minor: 79_300,
      balance_base_cents: 1934,
      status: 'partial',
    })
    const payments = await db.payments.where('invoice_id').equals(id(2)).sortBy('currency')
    expect(payments.map((p) => [p.currency, p.base_cents, p.amount_in_invoice_currency_minor])).toEqual([
      ['KHR', 1220, 50_000],
      ['USD', 2000, 82_000],
    ])
  })

  it('refuses invalid invoices before writing anything', async () => {
    const bad = (patch: Partial<InvoiceInput>): Promise<string> =>
      createInvoice({ ...khrInvoice, ...patch }, { createdBy: null })
    await expect(bad({ lines: [{ ...khrInvoice.lines[0]!, unit_price_minor: 23_050 }] })).rejects.toThrow('khr_price_step')
    await expect(bad({ payments: [{ ...khrInvoice.payments[1]!, amount_minor: 50_050 }] })).rejects.toThrow('khr_amount_step')
    await expect(bad({ payments: [{ ...khrInvoice.payments[1]!, amount_minor: 300_000 }] })).rejects.toThrow('overpayment')
    await expect(bad({ discount_minor: 999_999 })).rejects.toThrow('invalid_discount')
    await expect(bad({ invoice_date: '2020-01-01' })).rejects.toThrow('no_exchange_rate')
    await expect(bad({ lines: [] })).rejects.toThrow()
    expect(await db.invoices.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
    expect((await db.products.get(CEMENT))?.reserved).toBe(0)
  })

  it('an unsynced invoice counts towards the customer balance', async () => {
    await db.customerBalances.put({ customer_id: CUSTOMER, balance_base_cents: 40_000, open_invoices: 2 })
    server.rpcResults.push({ ok: false, transient: true, message: 'offline' }, { ok: false, transient: true, message: 'offline' })
    await createInvoice(usdInvoice, { createdBy: null })
    expect(await customerBalanceCents(CUSTOMER)).toBe(43_500)
  })

  it('discarding a rejected invoice removes it with its lines and payments', async () => {
    server.rpcResults.push({ ok: false, transient: false, message: 'credit_limit_exceeded' })
    await createInvoice(usdInvoice, { createdBy: null })
    await settle()
    const [entry] = await db.outbox.toArray()
    expect(entry).toMatchObject({ rpc: 'create_invoice', status: 'failed', lastError: 'credit_limit_exceeded' })

    await discardCommand(entry!.seq)
    expect(await db.invoices.count()).toBe(0)
    expect(await db.invoiceLines.count()).toBe(0)
    expect(await db.payments.count()).toBe(0)
  })
})

describe('recordPayment and voidInvoice (offline)', () => {
  it('a riel payment settles a dollar invoice', async () => {
    await createInvoice(usdInvoice, { createdBy: null })
    await recordPayment({
      invoice_id: id(1),
      payments: [{ id: id(31), method: 'mobile_payment', currency: 'KHR', amount_minor: 143_500 }],
    })
    expect(await db.invoices.get(id(1))).toMatchObject({ status: 'paid', paid_minor: 5500, balance_minor: 0 })

    await settle()
    expect(server.calls.map((c) => c.name)).toEqual(['create_invoice', 'record_payment'])
    await expect(
      recordPayment({ invoice_id: id(1), payments: [{ id: id(32), method: 'cash', currency: 'USD', amount_minor: 100 }] }),
    ).rejects.toThrow('overpayment')
  })

  it('dollars on a riel invoice are rounded to ៛100', async () => {
    await createInvoice(khrInvoice, { createdBy: null })
    await recordPayment({
      invoice_id: id(2),
      payments: [{ id: id(33), method: 'cash', currency: 'USD', amount_minor: 1935 }],
    })
    expect(await db.invoices.get(id(2))).toMatchObject({ status: 'paid', balance_minor: 0 })
  })

  it('voiding releases the reservation; not possible once money was taken', async () => {
    await createInvoice(usdInvoice, { createdBy: null })
    await expect(voidInvoice({ invoice_id: id(1), reason: 'mistake' })).rejects.toThrow('invoice_has_payments')

    await createInvoice({ ...usdInvoice, id: id(3), lines: [{ ...usdInvoice.lines[0]!, id: id(14) }], payments: [] }, { createdBy: null })
    expect((await db.products.get(CEMENT))?.reserved).toBe(20)
    await voidInvoice({ invoice_id: id(3), reason: 'wrong customer' })
    expect(await db.invoices.get(id(3))).toMatchObject({ status: 'void', void_reason: 'wrong customer', balance_base_cents: 0 })
    expect(await db.products.get(CEMENT)).toMatchObject({ reserved: 10, available: 90 })
    await expect(voidInvoice({ invoice_id: id(3), reason: 'again' })).rejects.toThrow('invoice_void')
  })
})

describe('draft summary (FR-I6)', () => {
  const lines: DraftLine[] = [
    { id: 'a', product: cement, qty: 3, unitPriceMinor: 23_000 },
    { id: 'b', product: sand, qty: 2.5, unitPriceMinor: 57_400 },
  ]
  it('totals, mixed payment, balance, cost and profit', () => {
    const s = summarizeDraft({
      lines,
      discountMinor: 1250,
      currency: 'KHR',
      rate: 4100,
      payUsdMinor: 2000,
      payKhrMinor: 50_000,
      step: 100,
    })
    expect(s.totals.totalMinor).toBe(211_300)
    expect(s.paidMinor).toBe(132_000)
    expect(s.paidBaseCents).toBe(3220)
    expect(s.balanceMinor).toBe(79_300)
    expect(s.overpaid).toBe(false)
    expect(s.costBaseCents).toBe(3785) // 3 × 4.70 + 2.5 × 9.50
    expect(s.profitBaseCents).toBe(5154 - 3785)
  })
  it('flags an overpayment and hides profit without cost access', () => {
    const hidden = lines.map((l) => ({ ...l, product: { ...l.product, avg_cost: null } }))
    const s = summarizeDraft({
      lines: hidden,
      discountMinor: 0,
      currency: 'KHR',
      rate: 4100,
      payUsdMinor: 10_000,
      payKhrMinor: 0,
      step: 100,
    })
    expect(s.overpaid).toBe(true)
    expect(s.costBaseCents).toBeNull()
    expect(s.profitBaseCents).toBeNull()
  })
})

describe('credit limit (FR-C5, D7)', () => {
  it('no limit means no check', () => {
    expect(creditPosition({ credit_limit_cents: null, allow_over_limit: false }, 999_999, 1, 0, 'sales')).toBeNull()
  })
  it('exposure = balance + invoice − paid now', () => {
    const c = { credit_limit_cents: 100_000, allow_over_limit: false }
    expect(creditPosition(c, 3500, 104_000, 10_000, 'sales')).toMatchObject({ exposureCents: 97_500, overCents: 0, blocked: false })
    expect(creditPosition(c, 3500, 104_000, 0, 'sales')).toMatchObject({ overCents: 7500, blocked: true })
  })
  it('owner and office are warned, not blocked; sales may go over when the customer allows it', () => {
    const c = { credit_limit_cents: 100_000, allow_over_limit: false }
    expect(creditPosition(c, 3500, 104_000, 0, 'office')).toMatchObject({ overCents: 7500, blocked: false })
    expect(creditPosition(c, 3500, 104_000, 0, 'owner')?.blocked).toBe(false)
    expect(creditPosition({ ...c, allow_over_limit: true }, 3500, 104_000, 0, 'sales')?.blocked).toBe(false)
  })
})

describe('stock availability (FR-S6)', () => {
  const over: DraftLine[] = [
    { id: 'a', product: { ...cement, available: 2 }, qty: 3, unitPriceMinor: 560 },
    { id: 'b', product: sand, qty: 1, unitPriceMinor: 1400 },
  ]
  it('finds lines above available stock', () => {
    expect([...overAvailableIds(over)]).toEqual(['a'])
  })
  it('blocks a line above available stock unless its product is "sell before stock"', () => {
    const ids = overAvailableIds(over)
    expect([...stockBlockedIds(over, ids, DEFAULT_SETTINGS)]).toEqual(['a'])

    const sellFirst = over.map((l) => (l.id === 'a' ? { ...l, product: { ...l.product, allow_sell_without_stock: true } } : l))
    expect(stockBlockedIds(sellFirst, ids, DEFAULT_SETTINGS).size).toBe(0)
  })
  it('the business-wide switch lets every product go below zero', () => {
    const ids = overAvailableIds(over)
    expect(stockBlockedIds(over, ids, { ...DEFAULT_SETTINGS, allowNegativeAvailable: true }).size).toBe(0)
  })
  it('treats a cached product without the field as not "sell before stock"', () => {
    const { allow_sell_without_stock: _flag, ...old } = { ...cement, available: 0, allow_sell_without_stock: true }
    void _flag
    const lines: DraftLine[] = [{ id: 'x', product: old, qty: 1, unitPriceMinor: 560 }]
    expect([...stockBlockedIds(lines, overAvailableIds(lines), DEFAULT_SETTINGS)]).toEqual(['x'])
  })
})
