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

import { parseCsv, toCsv } from '@/lib/csv'
import { addDays, businessToday } from '@/lib/dates'
import { customerBalanceCents } from '@/lib/db/balances'
import { importOpenInvoice } from '@/lib/db/commands/invoices'
import { discardCommand } from '@/lib/db/outbox'
import { clearLocalData, db, type LocalCustomer } from '@/lib/db/schema'
import { syncNow } from '@/lib/db/sync'
import { waitingInvoices } from '@/lib/db/trips'
import {
  checkCustomers,
  checkOpenInvoices,
  checkProducts,
  IMPORT_KINDS,
  parseImportDate,
  templateRows,
  type ImportContext,
  type ImportRow,
} from './importData'

const uuid = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const today = '2026-12-09'

const context: ImportContext = {
  products: [{ name_en: 'Portland cement 50 kg', sku: 'CEM-50' }],
  customers: [
    { id: uuid(1), name: 'Chan Construction' },
    { id: uuid(2), name: 'Sok Builders' },
    { id: uuid(3), name: 'Sok Builders' },
  ],
  provinces: [
    { code: 'PNH', name_en: 'Phnom Penh', name_km: 'ភ្នំពេញ' },
    { code: 'KDL', name_en: 'Kandal', name_km: 'កណ្ដាល' },
  ],
  openInvoices: [{ customer_id: uuid(1), note: 'OLD-0001' }],
  today,
  khrStep: 100,
}

const issues = (row: ImportRow<unknown> | undefined): string[] =>
  (row?.issues ?? []).map((issue) => `${issue.column}:${issue.code}`)

describe('import: products with opening stock', () => {
  const header = ['sku', 'name_en', 'name_km', 'category', 'unit', 'sell_price_usd', 'buy_cost_usd', 'weight_kg', 'reorder_level', 'opening_qty']

  it('turns a good row into the upsert_product payload, money in cents', () => {
    const check = checkProducts([header, ['SND-1', 'River sand', 'ខ្សាច់', 'Aggregates', 'M3', '14.00', '9.5', '1,500', '20', '85.5']], context)
    expect(check.missingColumns).toEqual([])
    expect(check.rows[0]).toMatchObject({ line: 2, label: 'River sand', issues: [] })
    expect(check.rows[0]?.value).toMatchObject({
      sku: 'SND-1',
      name_en: 'River sand',
      name_km: 'ខ្សាច់',
      category: 'aggregates',
      unit: 'm3',
      sell_price_cents: 1400,
      last_buy_cost: 9.5,
      weight_kg: 1500,
      reorder_level: 20,
      opening_qty: 85.5,
      active: true,
    })
    expect(check.rows[0]?.value?.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('fills in what may be left blank', () => {
    const check = checkProducts([['Name EN', 'Unit', 'Sell price USD', 'Weight kg'], ['Roof screw', 'pc', '0.05', '0.01']], context)
    expect(check.rows[0]?.value).toMatchObject({
      sku: null,
      name_km: null,
      category: 'other',
      last_buy_cost: null,
      reorder_level: 0,
      opening_qty: 0,
      sell_price_cents: 5,
    })
  })

  it('reports every problem of a row and imports nothing from it', () => {
    const check = checkProducts(
      [
        header,
        ['CEM-50', 'portland CEMENT 50 kg', '', 'glue', 'box', '5.605', 'abc', '0', '-1', ''],
        ['', '', '', '', '', '', '', '', '', ''],
        ['X-1', 'Brick', '', 'masonry', 'pc', '0.10', '', '2', '', ''],
        ['x-1', 'brick', '', 'masonry', 'pc', '0.10', '', '2', '', ''],
      ],
      context,
    )
    expect(issues(check.rows[0])).toEqual([
      'name_en:already_exists',
      'sku:already_exists',
      'category:unknown_category',
      'unit:unknown_unit',
      'sell_price_usd:invalid_number',
      'buy_cost_usd:invalid_number',
      'weight_kg:weight_required',
      'reorder_level:invalid_number',
    ])
    expect(check.rows[0]?.value).toBeNull()
    expect(issues(check.rows[1])).toEqual(['name_en:required', 'unit:required', 'sell_price_usd:required', 'weight_kg:required'])
    expect(check.rows[2]?.issues).toEqual([])
    expect(issues(check.rows[3])).toEqual(['name_en:duplicate_in_file', 'sku:duplicate_in_file'])
    expect(check.rows[3]?.line).toBe(5)
  })

  it('refuses a file without the required columns', () => {
    const check = checkProducts([['name', 'price'], ['Cement', '5']], context)
    expect(check.missingColumns).toEqual(['name_en', 'unit', 'sell_price_usd', 'weight_kg'])
  })
})

describe('import: customers', () => {
  const header = ['name', 'phone', 'site', 'province', 'credit_limit_usd', 'notes']

  it('matches the province by code or name and reads the credit limit in cents', () => {
    const check = checkCustomers(
      [
        header,
        ['Dara Homes', '012 111 222', 'Street 5', 'kandal', '5,000', 'Pays monthly'],
        ['Vanna', '', '', 'ភ្នំពេញ', '', ''],
      ],
      context,
    )
    expect(check.rows[0]?.value).toMatchObject({
      name: 'Dara Homes',
      phone: '012 111 222',
      province_code: 'KDL',
      credit_limit_cents: 500000,
      allow_over_limit: false,
      active: true,
    })
    expect(check.rows[1]?.value).toMatchObject({ province_code: 'PNH', credit_limit_cents: null, phone: null })
  })

  it('skips customers that exist, repeat or are wrong', () => {
    const check = checkCustomers(
      [header, ['chan construction', '', '', '', '', ''], ['New', '', '', 'Atlantis', '12.345', ''], ['New', '', '', '', '', ''], ['', '', '', '', '', 'x']],
      context,
    )
    expect(issues(check.rows[0])).toEqual(['name:already_exists'])
    expect(issues(check.rows[1])).toEqual(['province:unknown_province', 'credit_limit_usd:invalid_number'])
    expect(issues(check.rows[2])).toEqual(['name:duplicate_in_file'])
    expect(issues(check.rows[3])).toEqual(['name:required'])
  })
})

describe('import: unpaid invoices as opening balances', () => {
  const header = ['customer', 'invoice_date', 'due_date', 'currency', 'amount_owed', 'reference']

  it('finds the customer and reads dates and amounts in both currencies', () => {
    const check = checkOpenInvoices(
      [
        header,
        ['chan construction', '2026-11-20', '20/12/2026', 'usd', '1,250.00', 'OLD-0457'],
        ['Chan Construction', '5/11/2026', '', 'KHR', '820000', ''],
      ],
      context,
    )
    expect(check.rows[0]).toMatchObject({ label: 'chan construction · OLD-0457', issues: [] })
    expect(check.rows[0]?.value).toMatchObject({
      customer_id: uuid(1),
      invoice_date: '2026-11-20',
      due_date: '2026-12-20',
      currency: 'USD',
      amount_minor: 125000,
      reference: 'OLD-0457',
    })
    expect(check.rows[1]?.value).toMatchObject({ invoice_date: '2026-11-05', due_date: null, currency: 'KHR', amount_minor: 820000, reference: null })
  })

  it('lists what is wrong with a row', () => {
    const check = checkOpenInvoices(
      [
        header,
        ['Nobody', '2026-11-20', '', 'USD', '10', ''],
        ['Sok Builders', '2026-11-20', '', 'USD', '10', ''],
        ['Chan Construction', '2026-02-30', '', 'EUR', '10', ''],
        ['Chan Construction', '2026-12-10', '', 'USD', '0', ''],
        ['Chan Construction', '2026-11-20', '2026-11-01', 'KHR', '820050', ''],
        ['Chan Construction', '2026-11-20', '', 'USD', '10.999', 'old-0001'],
        ['Chan Construction', '2026-11-20', '', 'USD', '10', 'A-1'],
        ['Chan Construction', '2026-11-21', '', 'USD', '10', 'a-1'],
        ['', '', '', '', '', ''],
      ],
      context,
    )
    expect(check.rows.map(issues)).toEqual([
      ['customer:customer_not_found'],
      ['customer:customer_ambiguous'],
      ['invoice_date:invalid_date', 'currency:unknown_currency'],
      ['invoice_date:date_in_future', 'amount_owed:invalid_number'],
      ['due_date:due_before_date', 'amount_owed:khr_amount_step'],
      ['amount_owed:invalid_number', 'reference:already_exists'],
      [],
      ['reference:duplicate_in_file'],
      ['customer:required', 'invoice_date:required', 'currency:required', 'amount_owed:required'],
    ])
  })

  it('reads dates strictly', () => {
    expect(parseImportDate('2026-11-20')).toBe('2026-11-20')
    expect(parseImportDate('1/2/2026')).toBe('2026-02-01')
    expect(parseImportDate('31/04/2026')).toBeNull()
    expect(parseImportDate('20-11-2026')).toBeNull()
    expect(parseImportDate('')).toBeNull()
  })
})

describe('import templates', () => {
  it('every template passes its own check when the names are new', () => {
    const fresh: ImportContext = { ...context, products: [], customers: [{ id: uuid(1), name: 'Chan Construction' }], openInvoices: [] }
    const checks = { products: checkProducts, customers: checkCustomers, openInvoices: checkOpenInvoices }
    for (const kind of IMPORT_KINDS) {
      // Through a file and back, as a user would do it.
      const table = parseCsv(toCsv(templateRows(kind)))
      const check = checks[kind](table, kind === 'customers' ? { ...fresh, customers: [] } : fresh)
      expect(check.missingColumns, kind).toEqual([])
      expect(check.rows.map((row) => row.issues), kind).toEqual([[]])
    }
  })
})

describe('importOpenInvoice command', () => {
  const realToday = businessToday()
  const customer: LocalCustomer = {
    id: uuid(1),
    name: 'Chan Construction',
    phone: null,
    site: null,
    province_code: null,
    credit_limit_cents: null,
    allow_over_limit: false,
    notes: null,
    active: true,
    updated_at: '',
  }
  const settle = async (): Promise<void> => {
    await syncNow()
    await syncNow()
  }

  beforeEach(async () => {
    await settle()
    await clearLocalData()
    server.calls.length = 0
    server.rpcResults.length = 0
    await db.customers.put(customer)
    await db.rates.put({ rate_date: addDays(realToday, -5), khr_per_usd: 4000, updated_at: '' })
    await db.rates.put({ rate_date: realToday, khr_per_usd: 4100, updated_at: '' })
  })

  it('stores a balance without lines at today\'s rate when no older rate is known, and queues it', async () => {
    await importOpenInvoice(
      { id: uuid(10), customer_id: uuid(1), invoice_date: addDays(realToday, -40), due_date: null, currency: 'KHR', amount_minor: 820000, reference: ' OLD-9 ' },
      { createdBy: uuid(99) },
    )
    expect(await db.invoices.get(uuid(10))).toMatchObject({
      number: null,
      is_opening: true,
      status: 'unpaid',
      fx_rate: 4100,
      total_minor: 820000,
      total_base_cents: 20000,
      balance_minor: 820000,
      due_date: addDays(realToday, -40),
      note: 'OLD-9',
      pending: 1,
    })
    expect(await db.invoiceLines.count()).toBe(0)
    expect(await customerBalanceCents(uuid(1))).toBe(20000)
    // Nothing to deliver.
    expect(await waitingInvoices()).toEqual([])

    await settle()
    expect(server.calls).toHaveLength(1)
    expect(server.calls[0]).toMatchObject({
      name: 'import_open_invoice',
      args: { p_payload: { id: uuid(10), currency: 'KHR', amount_minor: 820000, reference: 'OLD-9', due_date: null } },
    })
  })

  it('uses the rate in force on the invoice date when there is one', async () => {
    await importOpenInvoice(
      { id: uuid(11), customer_id: uuid(1), invoice_date: addDays(realToday, -2), due_date: realToday, currency: 'USD', amount_minor: 125000, reference: null },
      { createdBy: null },
    )
    expect(await db.invoices.get(uuid(11))).toMatchObject({ fx_rate: 4000, total_base_cents: 125000, due_date: realToday })
  })

  it('refuses wrong input before anything is written', async () => {
    const base = { id: uuid(12), customer_id: uuid(1), invoice_date: realToday, due_date: null, currency: 'KHR' as const, amount_minor: 820000, reference: null }
    await expect(importOpenInvoice({ ...base, amount_minor: 820050 }, { createdBy: null })).rejects.toThrow('khr_amount_step')
    await expect(importOpenInvoice({ ...base, invoice_date: addDays(realToday, 1) }, { createdBy: null })).rejects.toThrow('invalid_date')
    await expect(importOpenInvoice({ ...base, due_date: addDays(realToday, -1) }, { createdBy: null })).rejects.toThrow('invalid_date')
    await expect(importOpenInvoice({ ...base, customer_id: uuid(7) }, { createdBy: null })).rejects.toThrow('customer_not_found')
    await expect(importOpenInvoice({ ...base, amount_minor: 0 }, { createdBy: null })).rejects.toThrow()
    expect(await db.invoices.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
  })

  it('a refused import can be discarded, which removes the balance', async () => {
    server.rpcResults.push({ ok: false, transient: false, message: 'customer_not_found' })
    await importOpenInvoice(
      { id: uuid(13), customer_id: uuid(1), invoice_date: realToday, due_date: null, currency: 'USD', amount_minor: 5000, reference: null },
      { createdBy: null },
    )
    await settle()
    const [entry] = await db.outbox.toArray()
    expect(entry).toMatchObject({ status: 'failed', rpc: 'import_open_invoice' })
    await discardCommand(entry!.seq)
    await settle()
    expect(await db.invoices.get(uuid(13))).toBeUndefined()
  })
})
