import type { z } from 'zod'
import { customerPayloadSchema, type CustomerPayload } from '@/lib/db/commands/customers'
import { openInvoiceInputSchema, type OpenInvoiceInput } from '@/lib/db/commands/invoices'
import { productPayloadSchema, type ProductPayload } from '@/lib/db/commands/products'
import { PRODUCT_CATEGORIES, PRODUCT_UNITS, type ProductCategory, type ProductUnit } from '@/lib/db/schema'
import { parseMoneyInput, parseUnitCost } from '@/lib/money'
import { parseQty } from '@/lib/qty'
import { newId } from '@/lib/utils'

// Data import (development plan, phase 6): existing products with their opening stock,
// customers, and unpaid invoices from the previous system. A file is checked row by row
// first; only rows without problems are imported, and the rest are listed with the reason.
export type ImportKind = 'products' | 'customers' | 'openInvoices'
export const IMPORT_KINDS: readonly ImportKind[] = ['products', 'customers', 'openInvoices']

export const IMPORT_COLUMNS = {
  products: [
    'sku', 'name_en', 'name_km', 'category', 'unit', 'sell_price_usd', 'buy_cost_usd', 'weight_kg',
    'reorder_level', 'opening_qty',
  ],
  customers: ['name', 'phone', 'site', 'province', 'credit_limit_usd', 'notes'],
  openInvoices: ['customer', 'invoice_date', 'due_date', 'currency', 'amount_owed', 'reference'],
} as const satisfies Record<ImportKind, readonly string[]>

const REQUIRED: Record<ImportKind, readonly string[]> = {
  products: ['name_en', 'unit', 'sell_price_usd', 'weight_kg'],
  customers: ['name'],
  openInvoices: ['customer', 'invoice_date', 'currency', 'amount_owed'],
}

const EXAMPLES: Record<ImportKind, readonly string[]> = {
  products: ['CEM-50', 'Portland cement 50 kg', 'ស៊ីម៉ងត៍ 50 គក', 'cement', 'bag', '5.60', '4.70', '50', '200', '640'],
  customers: ['Chan Construction', '012 345 678', 'Street 271, house 14', 'PNH', '5000', ''],
  openInvoices: ['Chan Construction', '2026-11-20', '2026-12-20', 'USD', '1250.00', 'OLD-0457'],
}

/** A file to fill in: the header row and one example. */
export function templateRows(kind: ImportKind): string[][] {
  return [[...IMPORT_COLUMNS[kind]], [...EXAMPLES[kind]]]
}

export interface ImportIssue {
  /** Translated as import.issue.<code>. */
  code: string
  column: string
}

export interface ImportRow<T> {
  /** Line in the file, counting the header as line 1. */
  line: number
  /** What the row is about, for the report. */
  label: string
  issues: ImportIssue[]
  /** Set when the row has no issues. */
  value: T | null
}

export interface ImportCheck<T> {
  /** Required columns the file does not have; nothing can be imported until it does. */
  missingColumns: string[]
  rows: ImportRow<T>[]
}

export interface ImportContext {
  products: readonly { name_en: string; sku: string | null }[]
  customers: readonly { id: string; name: string }[]
  provinces: readonly { code: string; name_en: string; name_km: string }[]
  /** Opening balances already in the app, to refuse importing the same one twice. */
  openInvoices: readonly { customer_id: string; note: string | null }[]
  today: string
  khrStep: number
}

const key = (text: string): string => text.trim().toLowerCase()

type Cells = Record<string, string>

/** Rows as objects keyed by the header ("Sell price USD" and "sell_price_usd" are the same). */
function readTable(kind: ImportKind, table: readonly (readonly string[])[]): { missing: string[]; rows: Cells[] } {
  const header = (table[0] ?? []).map((name) => key(name).replace(/[\s-]+/g, '_'))
  const missing = REQUIRED[kind].filter((column) => !header.includes(column))
  const rows = table.slice(1).map((cells) => {
    const row: Cells = {}
    for (const column of IMPORT_COLUMNS[kind]) {
      const index = header.indexOf(column)
      row[column] = index === -1 ? '' : (cells[index] ?? '').trim()
    }
    return row
  })
  return { missing, rows }
}

/** "2026-11-20" or "20/11/2026" → "2026-11-20"; null when it is not a real date. */
export function parseImportDate(text: string): string | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
  const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)
  const parts = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[2], local[1]] : null
  if (!parts) return null
  const [year, month, day] = parts.map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return date.toISOString().slice(0, 10)
}

/** Collects the problems of one row. */
class Checker {
  readonly issues: ImportIssue[] = []
  constructor(private readonly row: Cells) {}

  fail(column: string, code: string): null {
    this.issues.push({ column, code })
    return null
  }
  text(column: string, max: number): string | null {
    const value = this.row[column] ?? ''
    if (value === '') return null
    return value.length > max ? this.fail(column, 'too_long') : value
  }
  required(column: string, max: number): string | null {
    return (this.row[column] ?? '') === '' ? this.fail(column, 'required') : this.text(column, max)
  }
  /** A number cell that must be filled in. */
  number(column: string, parse: (text: string) => number | null): number | null {
    const value = this.row[column] ?? ''
    if (value === '') return this.fail(column, 'required')
    return parse(value) ?? this.fail(column, 'invalid_number')
  }
  /** A number cell that may be blank: blank gives the fallback. */
  optional<T extends number | null>(column: string, parse: (text: string) => number | null, fallback: T): number | T {
    const value = this.row[column] ?? ''
    if (value === '') return fallback
    const parsed = parse(value)
    if (parsed == null) this.fail(column, 'invalid_number')
    return parsed ?? fallback
  }
}

function finish<T>(line: number, label: string, check: Checker, build: () => T, schema: z.ZodType<T>): ImportRow<T> {
  if (check.issues.length > 0) return { line, label, issues: check.issues, value: null }
  const parsed = schema.safeParse(build())
  if (parsed.success) return { line, label, issues: [], value: parsed.data }
  const issues = parsed.error.issues.map((issue) => ({ column: String(issue.path[0] ?? ''), code: 'invalid' }))
  return { line, label, issues, value: null }
}

export function checkProducts(table: readonly (readonly string[])[], context: ImportContext): ImportCheck<ProductPayload> {
  const { missing, rows } = readTable('products', table)
  const names = new Set(context.products.map((p) => key(p.name_en)))
  const skus = new Set(context.products.flatMap((p) => (p.sku ? [key(p.sku)] : [])))
  const seenNames = new Set<string>()
  const seenSkus = new Set<string>()

  return {
    missingColumns: missing,
    rows: rows.map((row, index) => {
      const check = new Checker(row)
      const name = check.required('name_en', 120)
      if (name) {
        if (names.has(key(name))) check.fail('name_en', 'already_exists')
        else if (seenNames.has(key(name))) check.fail('name_en', 'duplicate_in_file')
        seenNames.add(key(name))
      }
      const sku = check.text('sku', 40)
      if (sku) {
        if (skus.has(key(sku))) check.fail('sku', 'already_exists')
        else if (seenSkus.has(key(sku))) check.fail('sku', 'duplicate_in_file')
        seenSkus.add(key(sku))
      }
      const categoryText = key(row.category ?? '')
      const category: ProductCategory | null =
        categoryText === ''
          ? 'other'
          : (PRODUCT_CATEGORIES.find((c) => c === categoryText) ?? check.fail('category', 'unknown_category'))
      const unitText = key(row.unit ?? '')
      const unit: ProductUnit | null =
        unitText === ''
          ? check.fail('unit', 'required')
          : (PRODUCT_UNITS.find((u) => u === unitText) ?? check.fail('unit', 'unknown_unit'))
      const price = check.number('sell_price_usd', (text) => parseMoneyInput(text, 'USD'))
      // A blank buying price is allowed: the cost is then unknown until the first receipt.
      const cost = check.optional('buy_cost_usd', parseUnitCost, null)
      const weight = check.number('weight_kg', parseQty)
      if (weight === 0) check.fail('weight_kg', 'weight_required')
      const reorder = check.optional('reorder_level', parseQty, 0)
      const opening = check.optional('opening_qty', parseQty, 0)

      return finish(
        index + 2,
        name ?? sku ?? '',
        check,
        (): ProductPayload => ({
          id: newId(),
          sku,
          name_en: name ?? '',
          name_km: check.text('name_km', 120),
          category: category ?? 'other',
          unit: unit ?? 'pc',
          sell_price_cents: price ?? 0,
          last_buy_cost: cost,
          reorder_level: reorder,
          weight_kg: weight ?? 0,
          default_supplier_id: null,
          active: true,
          opening_qty: opening,
        }),
        productPayloadSchema,
      )
    }),
  }
}

export function checkCustomers(table: readonly (readonly string[])[], context: ImportContext): ImportCheck<CustomerPayload> {
  const { missing, rows } = readTable('customers', table)
  const names = new Set(context.customers.map((c) => key(c.name)))
  const seen = new Set<string>()
  const provinces = new Map<string, string>()
  for (const province of context.provinces) {
    for (const name of [province.code, province.name_en, province.name_km]) provinces.set(key(name), province.code)
  }

  return {
    missingColumns: missing,
    rows: rows.map((row, index) => {
      const check = new Checker(row)
      const name = check.required('name', 120)
      if (name) {
        if (names.has(key(name))) check.fail('name', 'already_exists')
        else if (seen.has(key(name))) check.fail('name', 'duplicate_in_file')
        seen.add(key(name))
      }
      const provinceText = row.province ?? ''
      const province =
        provinceText === '' ? null : (provinces.get(key(provinceText)) ?? check.fail('province', 'unknown_province'))
      const limit = check.optional('credit_limit_usd', (text) => parseMoneyInput(text, 'USD'), null)

      return finish(
        index + 2,
        name ?? '',
        check,
        (): CustomerPayload => ({
          id: newId(),
          name: name ?? '',
          phone: check.text('phone', 40),
          site: check.text('site', 200),
          province_code: province,
          notes: check.text('notes', 500),
          active: true,
          credit_limit_cents: limit,
          allow_over_limit: false,
        }),
        customerPayloadSchema,
      )
    }),
  }
}

export function checkOpenInvoices(
  table: readonly (readonly string[])[],
  context: ImportContext,
): ImportCheck<OpenInvoiceInput> {
  const { missing, rows } = readTable('openInvoices', table)
  const customers = new Map<string, string[]>()
  for (const customer of context.customers) {
    customers.set(key(customer.name), [...(customers.get(key(customer.name)) ?? []), customer.id])
  }
  const reference = (customerId: string, text: string): string => `${customerId}|${key(text)}`
  const existing = new Set(context.openInvoices.flatMap((i) => (i.note ? [reference(i.customer_id, i.note)] : [])))
  const seen = new Set<string>()

  return {
    missingColumns: missing,
    rows: rows.map((row, index) => {
      const check = new Checker(row)
      const customerName = check.required('customer', 120)
      const matches = customerName ? (customers.get(key(customerName)) ?? []) : []
      let customerId: string | null = null
      if (customerName) {
        if (matches.length === 1) customerId = matches[0] ?? null
        else check.fail('customer', matches.length === 0 ? 'customer_not_found' : 'customer_ambiguous')
      }

      const dateText = check.required('invoice_date', 10)
      const date = dateText ? (parseImportDate(dateText) ?? check.fail('invoice_date', 'invalid_date')) : null
      if (date && date > context.today) check.fail('invoice_date', 'date_in_future')
      const dueText = row.due_date ?? ''
      const due = dueText === '' ? null : (parseImportDate(dueText) ?? check.fail('due_date', 'invalid_date'))
      if (date && due && due < date) check.fail('due_date', 'due_before_date')

      const currencyText = (row.currency ?? '').toUpperCase()
      const currency =
        currencyText === 'USD' || currencyText === 'KHR'
          ? currencyText
          : check.fail('currency', currencyText === '' ? 'required' : 'unknown_currency')
      const amountText = row.amount_owed ?? ''
      let amount: number | null = null
      if (amountText === '') check.fail('amount_owed', 'required')
      else if (currency) {
        amount = parseMoneyInput(amountText, currency)
        if (amount == null || amount === 0) amount = check.fail('amount_owed', 'invalid_number')
        else if (currency === 'KHR' && amount % context.khrStep !== 0) amount = check.fail('amount_owed', 'khr_amount_step')
      }

      const ref = check.text('reference', 120)
      if (customerId && ref) {
        const id = reference(customerId, ref)
        if (existing.has(id)) check.fail('reference', 'already_exists')
        else if (seen.has(id)) check.fail('reference', 'duplicate_in_file')
        seen.add(id)
      }

      return finish(
        index + 2,
        [customerName, ref].filter(Boolean).join(' · '),
        check,
        (): OpenInvoiceInput => ({
          id: newId(),
          customer_id: customerId ?? '',
          invoice_date: date ?? '',
          due_date: due,
          currency: currency ?? 'USD',
          amount_minor: amount ?? 0,
          reference: ref,
        }),
        openInvoiceInputSchema,
      )
    }),
  }
}
