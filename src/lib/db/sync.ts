import { supabaseRemote, type Remote, type RemoteFailure } from './remote'
import {
  db,
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  type LocalSettings,
  type LocalCustomer,
  type LocalCustomerBalance,
  type LocalDelivery,
  type LocalDeliveryFailure,
  type LocalDeliveryStop,
  type LocalExpense,
  type LocalInvoice,
  type LocalInvoiceLine,
  type LocalPayment,
  type LocalProduct,
  type LocalProvince,
  type LocalPurchaseOrder,
  type LocalRate,
  type LocalStaff,
  type LocalSupplier,
  type LocalTripLine,
  type LocalTruck,
} from './schema'

// ---------------------------------------------------------------------------
// Sync state (shown by SyncBadge and the settings screen)
// ---------------------------------------------------------------------------
export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error'

export interface SyncState {
  status: SyncStatus
  lastSyncedAt: number | null
  lastError: string | null
}

let state: SyncState = { status: 'idle', lastSyncedAt: null, lastError: null }
const listeners = new Set<() => void>()

function setState(patch: Partial<SyncState>): void {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

export function getSyncState(): SyncState {
  return state
}

export function subscribeSync(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// ---------------------------------------------------------------------------
// Pull: rows changed since the last pull, per table. RLS decides what comes back.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>

const str = (value: unknown): string => String(value)
const strOrNull = (value: unknown): string | null => (value == null ? null : String(value))
const num = (value: unknown): number => Number(value)
const numOrNull = (value: unknown): number | null => (value == null ? null : Number(value))
const bool = (value: unknown): boolean => value === true

interface PullSpec<T> {
  key: string
  source: string
  columns: string
  cursorColumn: string | null
  idColumn: string
  save: (rows: T[]) => Promise<unknown>
  map: (row: Row) => T
  /** Skip the pull entirely (reference data that never changes). */
  skip?: () => Promise<boolean>
  /** Runs before the first page is saved (full pulls that replace the local table). */
  begin?: () => Promise<unknown>
}

const mapProduct = (r: Row): LocalProduct => ({
  id: str(r.id),
  sku: strOrNull(r.sku),
  name_en: str(r.name_en),
  name_km: strOrNull(r.name_km),
  category: r.category as LocalProduct['category'],
  unit: r.unit as LocalProduct['unit'],
  sell_price_cents: num(r.sell_price_cents),
  reorder_level: num(r.reorder_level),
  weight_kg: num(r.weight_kg),
  default_supplier_id: strOrNull(r.default_supplier_id),
  active: bool(r.active),
  updated_at: str(r.updated_at),
  on_hand: num(r.on_hand),
  reserved: num(r.reserved),
  available: num(r.available),
  is_low: bool(r.is_low),
  avg_cost: numOrNull(r.avg_cost),
  last_buy_cost: numOrNull(r.last_buy_cost),
  allow_sell_without_stock: bool(r.allow_sell_without_stock),
})

const mapCustomer = (r: Row): LocalCustomer => ({
  id: str(r.id),
  name: str(r.name),
  phone: strOrNull(r.phone),
  site: strOrNull(r.site),
  province_code: strOrNull(r.province_code),
  credit_limit_cents: numOrNull(r.credit_limit_cents),
  allow_over_limit: bool(r.allow_over_limit),
  notes: strOrNull(r.notes),
  active: bool(r.active),
  updated_at: str(r.updated_at),
})

const mapSupplier = (r: Row): LocalSupplier => ({
  id: str(r.id),
  name: str(r.name),
  phone: strOrNull(r.phone),
  default_currency: r.default_currency as LocalSupplier['default_currency'],
  default_terms: r.default_terms as LocalSupplier['default_terms'],
  active: bool(r.active),
  updated_at: str(r.updated_at),
})

const mapRate = (r: Row): LocalRate => ({
  rate_date: str(r.rate_date),
  khr_per_usd: num(r.khr_per_usd),
  updated_at: str(r.updated_at),
})

const mapProvince = (r: Row): LocalProvince => ({
  code: str(r.code),
  name_en: str(r.name_en),
  name_km: str(r.name_km),
  sort: num(r.sort),
})

const mapInvoice = (r: Row): LocalInvoice => ({
  id: str(r.id),
  number: strOrNull(r.number),
  customer_id: str(r.customer_id),
  invoice_date: str(r.invoice_date),
  terms: r.terms as LocalInvoice['terms'],
  due_date: str(r.due_date),
  currency: r.currency as LocalInvoice['currency'],
  fx_rate: num(r.fx_rate),
  subtotal_minor: num(r.subtotal_minor),
  discount_minor: num(r.discount_minor),
  rounding_minor: num(r.rounding_minor),
  total_minor: num(r.total_minor),
  total_base_cents: num(r.total_base_cents),
  status: r.status as LocalInvoice['status'],
  over_credit_limit: bool(r.over_credit_limit),
  note: strOrNull(r.note),
  void_reason: strOrNull(r.void_reason),
  created_by: strOrNull(r.created_by),
  created_at: str(r.created_at),
  updated_at: str(r.updated_at),
  paid_minor: num(r.paid_minor),
  balance_minor: num(r.balance_minor),
  balance_base_cents: num(r.balance_base_cents),
  is_opening: bool(r.is_opening),
})

const mapInvoiceLine = (r: Row): LocalInvoiceLine => ({
  id: str(r.id),
  invoice_id: str(r.invoice_id),
  product_id: str(r.product_id),
  qty: num(r.qty),
  unit_price_minor: num(r.unit_price_minor),
  line_total_minor: num(r.line_total_minor),
  unit_cost_snapshot: numOrNull(r.unit_cost_snapshot),
  sort: num(r.sort),
  created_at: str(r.created_at),
})

const mapPayment = (r: Row): LocalPayment => ({
  id: str(r.id),
  invoice_id: str(r.invoice_id),
  paid_at: str(r.paid_at),
  method: r.method as LocalPayment['method'],
  currency: r.currency as LocalPayment['currency'],
  amount_minor: num(r.amount_minor),
  fx_rate: num(r.fx_rate),
  base_cents: num(r.base_cents),
  amount_in_invoice_currency_minor: num(r.amount_in_invoice_currency_minor),
  note: strOrNull(r.note),
  created_at: str(r.created_at),
})

const mapCustomerBalance = (r: Row): LocalCustomerBalance => ({
  customer_id: str(r.customer_id),
  balance_base_cents: num(r.balance_base_cents),
  open_invoices: num(r.open_invoices),
})

const mapTruck = (r: Row): LocalTruck => ({
  id: str(r.id),
  plate: str(r.plate),
  label: strOrNull(r.label),
  active: bool(r.active),
  updated_at: str(r.updated_at),
})

const mapStaff = (r: Row): LocalStaff => ({
  id: str(r.id),
  full_name: str(r.full_name),
  role: r.role as LocalStaff['role'],
  active: bool(r.active),
  updated_at: str(r.updated_at),
})

const mapDelivery = (r: Row): LocalDelivery => ({
  id: str(r.id),
  number: strOrNull(r.number),
  delivery_date: str(r.delivery_date),
  truck_id: str(r.truck_id),
  driver_id: str(r.driver_id),
  driver_name: str(r.driver_name ?? ''),
  destination_province: strOrNull(r.destination_province),
  status: r.status as LocalDelivery['status'],
  started_at: strOrNull(r.started_at),
  delivered_at: strOrNull(r.delivered_at),
  created_at: str(r.created_at),
  updated_at: str(r.updated_at),
})

const mapDeliveryStop = (r: Row): LocalDeliveryStop => ({
  id: str(r.id),
  delivery_id: str(r.delivery_id),
  customer_id: str(r.customer_id),
  seq: num(r.seq),
  dropped_at: strOrNull(r.dropped_at),
  updated_at: str(r.updated_at),
  customer_name: str(r.customer_name ?? ''),
  customer_phone: strOrNull(r.customer_phone),
  customer_site: strOrNull(r.customer_site),
  customer_province: strOrNull(r.customer_province),
})

const mapTripLine = (r: Row): LocalTripLine => ({
  line_id: str(r.line_id),
  delivery_id: str(r.delivery_id),
  invoice_id: str(r.invoice_id),
  invoice_number: strOrNull(r.invoice_number),
  customer_id: str(r.customer_id),
  product_id: str(r.product_id),
  qty: num(r.qty),
  sort: num(r.sort),
  active: bool(r.active),
  unit_cost: numOrNull(r.unit_cost),
  updated_at: str(r.updated_at),
})

const mapDeliveryFailure = (r: Row): LocalDeliveryFailure => ({
  id: str(r.id),
  delivery_id: str(r.delivery_id),
  invoice_id: str(r.invoice_id),
  invoice_number: strOrNull(r.invoice_number),
  customer_id: str(r.customer_id),
  customer_name: str(r.customer_name ?? ''),
  outcome: r.outcome as LocalDeliveryFailure['outcome'],
  reason: r.reason as LocalDeliveryFailure['reason'],
  note: strOrNull(r.note),
  failed_at: str(r.failed_at),
  failed_by_name: strOrNull(r.failed_by_name),
  undone_at: strOrNull(r.undone_at),
  updated_at: str(r.updated_at),
})

const mapExpense = (r: Row): LocalExpense => ({
  id: str(r.id),
  expense_date: str(r.expense_date),
  category: r.category as LocalExpense['category'],
  overhead_kind: (strOrNull(r.overhead_kind) as LocalExpense['overhead_kind']) ?? null,
  delivery_id: strOrNull(r.delivery_id),
  description: strOrNull(r.description),
  currency: r.currency as LocalExpense['currency'],
  amount_minor: num(r.amount_minor),
  fx_rate: num(r.fx_rate),
  base_cents: num(r.base_cents),
  is_estimate: bool(r.is_estimate),
  deleted_at: strOrNull(r.deleted_at),
  updated_at: str(r.updated_at),
})

const list = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])

const mapPurchaseOrder = (r: Row): LocalPurchaseOrder => ({
  id: str(r.id),
  number: strOrNull(r.number),
  supplier_id: str(r.supplier_id),
  order_date: str(r.order_date),
  expected_date: strOrNull(r.expected_date),
  terms: r.terms as LocalPurchaseOrder['terms'],
  currency: r.currency as LocalPurchaseOrder['currency'],
  fx_rate: num(r.fx_rate),
  status: r.status as LocalPurchaseOrder['status'],
  short_action: (r.short_action ?? null) as LocalPurchaseOrder['short_action'],
  note: strOrNull(r.note),
  created_by: strOrNull(r.created_by),
  created_at: str(r.created_at),
  updated_at: str(r.updated_at),
  subtotal_minor: numOrNull(r.subtotal_minor),
  landed_minor: numOrNull(r.landed_minor),
  rounding_minor: numOrNull(r.rounding_minor),
  total_minor: numOrNull(r.total_minor),
  payable_minor: numOrNull(r.payable_minor),
  paid_minor: numOrNull(r.paid_minor),
  owed_minor: numOrNull(r.owed_minor),
  owed_base_cents: numOrNull(r.owed_base_cents),
  lines: list(r.lines).map((l) => ({
    id: str(l.id),
    product_id: str(l.product_id),
    qty_ordered: num(l.qty_ordered),
    qty_received: num(l.qty_received),
    qty_cancelled: num(l.qty_cancelled),
    sort: num(l.sort),
    unit_price_minor: numOrNull(l.unit_price_minor),
    line_total_minor: numOrNull(l.line_total_minor),
    landed_unit_cost: numOrNull(l.landed_unit_cost),
  })),
  landed:
    r.landed == null
      ? null
      : list(r.landed).map((c) => ({
          kind: c.kind as NonNullable<LocalPurchaseOrder['landed']>[number]['kind'],
          amount_minor: num(c.amount_minor),
        })),
  payments:
    r.payments == null
      ? null
      : list(r.payments).map((p) => ({
          id: str(p.id),
          paid_at: str(p.paid_at),
          method: p.method as NonNullable<LocalPurchaseOrder['payments']>[number]['method'],
          amount_minor: num(p.amount_minor),
          note: strOrNull(p.note),
        })),
  receipts: list(r.receipts).map((receipt) => ({
    id: str(receipt.id),
    received_at: str(receipt.received_at),
    received_by_name: strOrNull(receipt.received_by_name),
    short_action: (receipt.short_action ?? null) as LocalPurchaseOrder['short_action'],
    note: strOrNull(receipt.note),
    lines: list(receipt.lines).map((l) => ({
      po_line_id: str(l.po_line_id),
      qty_received: num(l.qty_received),
      short_qty: num(l.short_qty),
      note: strOrNull(l.note),
    })),
  })),
})

function spec<T>(s: PullSpec<T>): PullSpec<unknown> {
  return s as unknown as PullSpec<unknown>
}

const PULLS: PullSpec<unknown>[] = [
  spec<LocalProduct>({
    key: 'products',
    source: 'product_stock',
    columns:
      'id,sku,name_en,name_km,category,unit,sell_price_cents,reorder_level,weight_kg,' +
      'default_supplier_id,active,updated_at,on_hand,reserved,available,is_low,avg_cost,last_buy_cost,' +
      'allow_sell_without_stock',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.products.bulkPut(rows),
    map: mapProduct,
  }),
  spec<LocalCustomer>({
    key: 'customers',
    source: 'customers',
    columns:
      'id,name,phone,site,province_code,credit_limit_cents,allow_over_limit,notes,active,updated_at',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.customers.bulkPut(rows),
    map: mapCustomer,
  }),
  spec<LocalSupplier>({
    key: 'suppliers',
    source: 'suppliers',
    columns: 'id,name,phone,default_currency,default_terms,active,updated_at',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.suppliers.bulkPut(rows),
    map: mapSupplier,
  }),
  spec<LocalRate>({
    key: 'rates',
    source: 'exchange_rates',
    columns: 'rate_date,khr_per_usd,updated_at',
    cursorColumn: 'updated_at',
    idColumn: 'rate_date',
    save: (rows) => db.rates.bulkPut(rows),
    map: mapRate,
  }),
  spec<LocalProvince>({
    key: 'provinces',
    source: 'provinces',
    columns: 'code,name_en,name_km,sort',
    cursorColumn: null,
    idColumn: 'code',
    save: (rows) => db.provinces.bulkPut(rows),
    map: mapProvince,
    skip: async () => (await db.provinces.count()) > 0,
  }),
  spec<LocalInvoice>({
    key: 'invoices',
    source: 'invoice_summaries',
    columns:
      'id,number,customer_id,invoice_date,terms,due_date,currency,fx_rate,subtotal_minor,' +
      'discount_minor,rounding_minor,total_minor,total_base_cents,status,over_credit_limit,note,' +
      'void_reason,created_by,created_at,updated_at,paid_minor,balance_minor,balance_base_cents,is_opening',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.invoices.bulkPut(rows),
    map: mapInvoice,
  }),
  // Lines and payments never change once written, so created_at is a safe cursor.
  spec<LocalInvoiceLine>({
    key: 'invoiceLines',
    source: 'invoice_line_details',
    columns: 'id,invoice_id,product_id,qty,unit_price_minor,line_total_minor,unit_cost_snapshot,sort,created_at',
    cursorColumn: 'created_at',
    idColumn: 'id',
    save: (rows) => db.invoiceLines.bulkPut(rows),
    map: mapInvoiceLine,
  }),
  spec<LocalPayment>({
    key: 'payments',
    source: 'payments',
    columns:
      'id,invoice_id,paid_at,method,currency,amount_minor,fx_rate,base_cents,' +
      'amount_in_invoice_currency_minor,note,created_at',
    cursorColumn: 'created_at',
    idColumn: 'id',
    save: (rows) => db.payments.bulkPut(rows),
    map: mapPayment,
  }),
  spec<LocalTruck>({
    key: 'trucks',
    source: 'trucks',
    columns: 'id,plate,label,active,updated_at',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.trucks.bulkPut(rows),
    map: mapTruck,
  }),
  // Owner and office receive everyone (to choose a driver); other roles only themselves.
  spec<LocalStaff>({
    key: 'staff',
    source: 'profiles',
    columns: 'id,full_name,role,active,updated_at',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.staff.bulkPut(rows),
    map: mapStaff,
  }),
  spec<LocalDelivery>({
    key: 'deliveries',
    source: 'delivery_list',
    columns:
      'id,number,delivery_date,truck_id,driver_id,driver_name,destination_province,status,' +
      'started_at,delivered_at,created_at,updated_at',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.deliveries.bulkPut(rows),
    map: mapDelivery,
  }),
  spec<LocalDeliveryStop>({
    key: 'deliveryStops',
    source: 'delivery_stop_details',
    columns:
      'id,delivery_id,customer_id,seq,dropped_at,updated_at,customer_name,customer_phone,' +
      'customer_site,customer_province',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.deliveryStops.bulkPut(rows),
    map: mapDeliveryStop,
  }),
  spec<LocalTripLine>({
    key: 'tripLines',
    source: 'delivery_load',
    columns:
      'line_id,delivery_id,invoice_id,invoice_number,customer_id,product_id,qty,sort,active,' +
      'unit_cost,updated_at',
    cursorColumn: 'updated_at',
    idColumn: 'line_id',
    save: (rows) => db.tripLines.bulkPut(rows),
    map: mapTripLine,
  }),
  spec<LocalExpense>({
    key: 'expenses',
    source: 'expenses',
    columns:
      'id,expense_date,category,overhead_kind,delivery_id,description,currency,amount_minor,fx_rate,' +
      'base_cents,is_estimate,deleted_at,updated_at',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.expenses.bulkPut(rows),
    map: mapExpense,
  }),
  // Owner and office: every order; warehouse: orders to receive, without amounts.
  spec<LocalPurchaseOrder>({
    key: 'purchaseOrders',
    source: 'po_list',
    columns:
      'id,number,supplier_id,order_date,expected_date,terms,currency,fx_rate,status,short_action,' +
      'note,created_by,created_at,updated_at,subtotal_minor,landed_minor,rounding_minor,total_minor,' +
      'payable_minor,paid_minor,owed_minor,owed_base_cents,lines,landed,payments,receipts',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.purchaseOrders.bulkPut(rows),
    map: mapPurchaseOrder,
  }),
  spec<LocalDeliveryFailure>({
    key: 'deliveryFailures',
    source: 'delivery_failure_list',
    columns:
      'id,delivery_id,invoice_id,invoice_number,customer_id,customer_name,outcome,reason,note,' +
      'failed_at,failed_by_name,undone_at,updated_at',
    cursorColumn: 'updated_at',
    idColumn: 'id',
    save: (rows) => db.deliveryFailures.bulkPut(rows),
    map: mapDeliveryFailure,
  }),
  // No cursor: balances are derived, so the whole (small) list is replaced on every pull.
  spec<LocalCustomerBalance>({
    key: 'customerBalances',
    source: 'customer_balances',
    columns: 'customer_id,balance_base_cents,open_invoices',
    cursorColumn: null,
    idColumn: 'customer_id',
    begin: () => db.customerBalances.clear(),
    save: (rows) => db.customerBalances.bulkPut(rows),
    map: mapCustomerBalance,
  }),
  spec<LocalSettings>({
    key: SETTINGS_KEY,
    source: 'app_settings',
    columns:
      'margin_warning_pct,khr_rounding_step,allow_negative_available,stock_adjust_roles,' +
      'business_name,address,phone,invoice_footer,default_terms,price_increase_warning_pct,' +
      'default_short_action',
    cursorColumn: null,
    idColumn: 'id',
    save: async (rows) => {
      const settings = rows[0]
      if (settings) await db.meta.put({ key: SETTINGS_KEY, value: JSON.stringify(settings) })
    },
    map: (r) => ({
      marginWarningPct: num(r.margin_warning_pct),
      khrRoundingStep: num(r.khr_rounding_step),
      allowNegativeAvailable: bool(r.allow_negative_available),
      stockAdjustRoles: Array.isArray(r.stock_adjust_roles)
        ? (r.stock_adjust_roles as LocalSettings['stockAdjustRoles'])
        : DEFAULT_SETTINGS.stockAdjustRoles,
      businessName: r.business_name == null ? DEFAULT_SETTINGS.businessName : str(r.business_name),
      address: strOrNull(r.address),
      phone: strOrNull(r.phone),
      invoiceFooter: strOrNull(r.invoice_footer),
      defaultTerms:
        r.default_terms == null
          ? DEFAULT_SETTINGS.defaultTerms
          : (r.default_terms as LocalSettings['defaultTerms']),
      priceIncreaseWarningPct:
        r.price_increase_warning_pct == null
          ? DEFAULT_SETTINGS.priceIncreaseWarningPct
          : num(r.price_increase_warning_pct),
      defaultShortAction:
        r.default_short_action == null
          ? DEFAULT_SETTINGS.defaultShortAction
          : (r.default_short_action as LocalSettings['defaultShortAction']),
    }),
  }),
]

const PAGE_SIZE = 500
const cursorKey = (key: string): string => `cursor:${key}`

/** Forget every pull cursor so the next sync re-reads all tables from the server. */
export async function resetCursors(): Promise<void> {
  await db.meta.where('key').startsWith('cursor:').delete()
}

type StepResult = { ok: true } | RemoteFailure

async function pullOne(remote: Remote, pull: PullSpec<unknown>): Promise<StepResult> {
  if (pull.skip && (await pull.skip())) return { ok: true }

  const cursor = pull.cursorColumn ? ((await db.meta.get(cursorKey(pull.key)))?.value ?? null) : null
  let newCursor = cursor

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await remote.fetchPage({
      source: pull.source,
      columns: pull.columns,
      cursorColumn: pull.cursorColumn,
      cursor,
      idColumn: pull.idColumn,
      offset,
      limit: PAGE_SIZE,
    })
    if (!page.ok) return page
    if (offset === 0 && pull.begin) await pull.begin()

    if (page.data.length > 0) {
      await pull.save(page.data.map(pull.map))
      if (pull.cursorColumn) {
        const last = page.data[page.data.length - 1]?.[pull.cursorColumn]
        if (typeof last === 'string') newCursor = last
      }
    }
    if (page.data.length < PAGE_SIZE) break
  }

  if (pull.cursorColumn && newCursor && newCursor !== cursor) {
    await db.meta.put({ key: cursorKey(pull.key), value: newCursor })
  }
  return { ok: true }
}

async function pullAll(remote: Remote): Promise<StepResult> {
  let firstError: StepResult = { ok: true }
  for (const pull of PULLS) {
    const result = await pullOne(remote, pull)
    if (!result.ok) {
      if (result.transient) return result // no connection: stop here, try again later
      if (firstError.ok) firstError = result // e.g. no permission on one table: keep going
    }
  }
  return firstError
}

// ---------------------------------------------------------------------------
// Push: outbox commands, oldest first, one RPC each. The idempotency key makes
// retries safe.
// ---------------------------------------------------------------------------

/**
 * A command the server keeps answering with a 5xx error is set aside as failed after this
 * many tries, so one broken command cannot hold every command queued behind it.
 * Network and sign-in problems never count: they pause the whole queue instead.
 */
export const MAX_SERVER_ATTEMPTS = 3

async function pushOutbox(remote: Remote): Promise<StepResult> {
  const entries = await db.outbox.where('status').equals('pending').sortBy('seq')
  for (const entry of entries) {
    const result = await remote.rpc(entry.rpc, entry.args)
    if (result.ok) {
      await db.outbox.delete(entry.seq)
      continue
    }
    const reason = result.reason ?? (result.transient ? 'network' : 'rejected')
    const attempts = entry.attempts + 1
    if (reason === 'network' || reason === 'auth' || (reason === 'server' && attempts < MAX_SERVER_ATTEMPTS)) {
      await db.outbox.update(entry.seq, { attempts, lastError: result.message, lastErrorReason: reason })
      return result
    }
    // The server rejected the command, or keeps failing on it: keep it for the user to see,
    // retry or discard, and carry on with the next one.
    await db.outbox.update(entry.seq, {
      status: 'failed',
      attempts,
      lastError: result.message,
      lastErrorReason: reason,
    })
  }
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------
let running: Promise<void> | null = null
let rerun = false

async function runSync(remote: Remote): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setState({ status: 'offline' })
    return
  }
  setState({ status: 'syncing' })

  const pushed = await pushOutbox(remote)
  if (!pushed.ok) {
    // Only a missing connection is "offline"; a server or sign-in problem is not.
    const offline = (pushed.reason ?? 'network') === 'network'
    setState({ status: offline ? 'offline' : 'error', lastError: pushed.message })
    return
  }
  const pulled = await pullAll(remote)
  if (!pulled.ok) {
    setState({ status: pulled.transient ? 'offline' : 'error', lastError: pulled.message })
    return
  }
  setState({ status: 'idle', lastSyncedAt: Date.now(), lastError: null })
}

/**
 * Two tabs (or the installed app next to a browser tab) share one outbox. Only one of them
 * pushes at a time, so a command is never sent twice at the same moment. The server would
 * answer the second call with the result of the first, but there is no reason to race.
 */
function acrossTabs(task: () => Promise<void>): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!locks) return task()
  return locks.request('kiri-sync', task)
}

/** Push the outbox, then pull changes. Safe to call at any time; calls are coalesced. */
export function syncNow(remote: Remote = supabaseRemote): Promise<void> {
  if (running) {
    rerun = true
    return running
  }
  running = (async () => {
    try {
      do {
        rerun = false
        await acrossTabs(() => runSync(remote))
      } while (rerun)
    } catch (cause) {
      setState({ status: 'error', lastError: String(cause) })
    } finally {
      running = null
    }
  })()
  return running
}

const SYNC_INTERVAL_MS = 60_000

/**
 * Sync on app open, when the connection returns, when the app comes to the foreground
 * and on a timer while it is open. Background Sync is not used (not available on iOS).
 */
export function startSync(): () => void {
  const trigger = (): void => void syncNow()
  const onVisible = (): void => {
    if (document.visibilityState === 'visible') trigger()
  }
  const onOffline = (): void => setState({ status: 'offline' })

  window.addEventListener('online', trigger)
  window.addEventListener('offline', onOffline)
  document.addEventListener('visibilitychange', onVisible)
  const timer = window.setInterval(onVisible, SYNC_INTERVAL_MS)
  trigger()

  return () => {
    window.removeEventListener('online', trigger)
    window.removeEventListener('offline', onOffline)
    document.removeEventListener('visibilitychange', onVisible)
    window.clearInterval(timer)
  }
}
