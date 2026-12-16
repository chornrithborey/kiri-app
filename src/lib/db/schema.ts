import type { FailureReason } from './remote'
import Dexie, { type EntityTable, type Table } from 'dexie'
import type { Database } from '@/types/database'

type Enums = Database['public']['Enums']
export type AppRole = Enums['app_role']
export type ProductCategory = Enums['product_category']
export type ProductUnit = Enums['product_unit']
export type StockReason = Enums['stock_reason']
export type CurrencyCode = Enums['currency_code']
export type PaymentTerms = Enums['payment_terms']
export type PaymentMethod = Enums['payment_method']
export type InvoiceStatus = Enums['invoice_status']
export type DeliveryStatus = Enums['delivery_status']
export type ExpenseCategory = Enums['expense_category']
export type PoStatus = Enums['po_status']
export type ShortAction = Enums['short_action']

/** Terms a purchase order may use (FR-PO1). */
export const PO_TERMS = [
  'pay_on_delivery',
  'pay_in_advance',
  'days_15',
  'days_30',
] as const satisfies readonly PaymentTerms[]
export type PoTerms = (typeof PO_TERMS)[number]

/** Landed costs of a purchase order (FR-PO1), spread over its lines by value. */
export const LANDED_KINDS = ['transport', 'unloading', 'other'] as const
export type LandedKind = (typeof LANDED_KINDS)[number]

/** Categories a trip expense may use (FR-D6); overhead is not linked to a trip. */
export const TRIP_EXPENSE_CATEGORIES = [
  'fuel',
  'loading',
  'unloading',
  'other',
] as const satisfies readonly ExpenseCategory[]
export type TripExpenseCategory = (typeof TRIP_EXPENSE_CATEGORIES)[number]
export type OverheadKind = Enums['overhead_kind']
export const OVERHEAD_KINDS = [
  'rent',
  'wages',
  'utilities',
  'maintenance',
  'other',
] as const satisfies readonly OverheadKind[]

/** Terms a customer invoice may use (FR-I1). */
export const INVOICE_TERMS = ['on_receipt', 'days_7', 'days_15', 'days_30'] as const satisfies readonly PaymentTerms[]
export type InvoiceTerms = (typeof INVOICE_TERMS)[number]

export const PAYMENT_METHODS = [
  'cash',
  'bank_transfer',
  'mobile_payment',
  'cheque',
] as const satisfies readonly PaymentMethod[]

export const PRODUCT_CATEGORIES = [
  'cement',
  'aggregates',
  'steel',
  'masonry',
  'roofing',
  'other',
] as const satisfies readonly ProductCategory[]

export const PRODUCT_UNITS = [
  'bag',
  'm3',
  'ton',
  'kg',
  'pc',
  'sheet',
  'roll',
  'lot',
] as const satisfies readonly ProductUnit[]

/** Row of the product_stock view, plus a local pending flag. */
export interface LocalProduct {
  id: string
  sku: string | null
  name_en: string
  name_km: string | null
  category: ProductCategory
  unit: ProductUnit
  sell_price_cents: number // USD cents
  reorder_level: number
  weight_kg: number
  default_supplier_id: string | null
  active: boolean
  updated_at: string
  on_hand: number
  reserved: number
  available: number
  is_low: boolean
  /** USD per unit; null when the user may not see costs. */
  avg_cost: number | null
  last_buy_cost: number | null
  /**
   * "Sell before stock" (FR-S6): invoices may take available below zero (back-to-back
   * orders). Absent on rows cached before the field existed: treat as false.
   */
  allow_sell_without_stock?: boolean
  /** 1 while a local change is waiting to sync. */
  pending?: 1
}

export interface LocalCustomer {
  id: string
  name: string
  phone: string | null
  site: string | null
  province_code: string | null
  credit_limit_cents: number | null // USD cents; null = no limit
  allow_over_limit: boolean
  notes: string | null
  active: boolean
  updated_at: string
  pending?: 1
}

export interface LocalSupplier {
  id: string
  name: string
  phone: string | null
  default_currency: CurrencyCode
  default_terms: PaymentTerms
  active: boolean
  updated_at: string
}

export interface LocalProvince {
  code: string
  name_en: string
  name_km: string
  sort: number
}

/** Row of the invoice_summaries view. number is null until the server assigns one. */
export interface LocalInvoice {
  id: string
  number: string | null
  customer_id: string
  invoice_date: string
  terms: PaymentTerms
  due_date: string
  currency: CurrencyCode
  /** KHR per 1 USD in force on invoice_date. */
  fx_rate: number
  subtotal_minor: number
  discount_minor: number
  rounding_minor: number
  total_minor: number
  total_base_cents: number
  status: InvoiceStatus
  over_credit_limit: boolean
  note: string | null
  void_reason: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  /** In the invoice currency. */
  paid_minor: number
  balance_minor: number
  /** USD cents; never negative. */
  balance_base_cents: number
  /**
   * An unpaid invoice brought over from the previous system: a balance without lines. It is
   * never delivered and is not a sale in the reports.
   */
  is_opening?: boolean
  pending?: 1
}

export interface LocalInvoiceLine {
  id: string
  invoice_id: string
  product_id: string
  qty: number
  unit_price_minor: number
  line_total_minor: number
  /** USD per unit when saved; null when the user may not see costs. */
  unit_cost_snapshot: number | null
  sort: number
  created_at: string
}

export interface LocalPayment {
  id: string
  invoice_id: string
  paid_at: string
  method: PaymentMethod
  currency: CurrencyCode
  amount_minor: number
  fx_rate: number
  base_cents: number
  amount_in_invoice_currency_minor: number
  note: string | null
  created_at: string
  pending?: 1
}

/** Row of customer_balances: what a customer owes across everyone's invoices (USD). */
export interface LocalCustomerBalance {
  customer_id: string
  balance_base_cents: number
  open_invoices: number
}

export interface LocalTruck {
  id: string
  plate: string
  label: string | null
  active: boolean
  updated_at: string
}

/** Row of profiles the user may read (owner and office: everyone; others: themselves). */
export interface LocalStaff {
  id: string
  full_name: string
  role: AppRole
  active: boolean
  updated_at: string
}

/** Row of the delivery_list view. number is null until the server assigns one. */
export interface LocalDelivery {
  id: string
  number: string | null
  delivery_date: string
  truck_id: string
  driver_id: string
  driver_name: string
  destination_province: string | null
  status: DeliveryStatus
  started_at: string | null
  delivered_at: string | null
  created_at: string
  updated_at: string
  pending?: 1
}

/** Row of delivery_stop_details: the stop with what the driver needs to know about it. */
export interface LocalDeliveryStop {
  id: string
  delivery_id: string
  customer_id: string
  seq: number
  dropped_at: string | null
  updated_at: string
  customer_name: string
  customer_phone: string | null
  customer_site: string | null
  customer_province: string | null
}

/** Row of delivery_load: one invoice line riding on a trip. No prices. */
export interface LocalTripLine {
  line_id: string
  delivery_id: string
  invoice_id: string
  invoice_number: string | null
  customer_id: string
  product_id: string
  qty: number
  sort: number
  /** False once the trip was cancelled: the order is waiting for a truck again. */
  active: boolean
  /** USD per unit; null when the user may not see costs. */
  unit_cost: number | null
  updated_at: string
}

export const FAILURE_REASONS = [
  'not_there',
  'cannot_reach',
  'no_payment',
  'wrong_goods',
  'changed_mind',
  'other',
] as const
export type FailureCause = (typeof FAILURE_REASONS)[number]
/** retry: the order waits for another truck. cancelled: it waits for the owner to void it. */
export type FailureOutcome = 'retry' | 'cancelled'

/** Row of delivery_failure_list: an order that came back from a trip (FR-D14). No amounts. */
export interface LocalDeliveryFailure {
  id: string
  delivery_id: string
  invoice_id: string
  invoice_number: string | null
  customer_id: string
  customer_name: string
  outcome: FailureOutcome
  reason: FailureCause
  note: string | null
  failed_at: string
  failed_by_name: string | null
  /** Set when it was a mistake and the order went back on the truck. */
  undone_at: string | null
  updated_at: string
  pending?: 1
}

export interface LocalExpense {
  id: string
  expense_date: string
  category: ExpenseCategory
  /** Set for overhead only (rent, wages, …); null for trip expenses. */
  overhead_kind: OverheadKind | null
  delivery_id: string | null
  description: string | null
  currency: CurrencyCode
  amount_minor: number
  /** KHR per 1 USD in force on expense_date. */
  fx_rate: number
  base_cents: number
  is_estimate: boolean
  /** Set when the expense was removed; removed rows are kept and ignored. */
  deleted_at: string | null
  updated_at: string
  pending?: 1
}

export interface LocalPoLine {
  id: string
  product_id: string
  qty_ordered: number
  qty_received: number
  /** Cancelled by "close short". */
  qty_cancelled: number
  sort: number
  /** PO currency; null when the user may not see costs. */
  unit_price_minor: number | null
  line_total_minor: number | null
  /** USD per unit including its share of the landed costs; null without cost access. */
  landed_unit_cost: number | null
}

export interface LocalPoPayment {
  id: string
  paid_at: string
  method: PaymentMethod
  /** PO currency. */
  amount_minor: number
  note: string | null
}

export interface LocalPoReceipt {
  id: string
  received_at: string
  received_by_name: string | null
  /** What was chosen when this receipt was short. */
  short_action: ShortAction | null
  note: string | null
  lines: { po_line_id: string; qty_received: number; short_qty: number; note: string | null }[]
}

/**
 * Row of the po_list view: a purchase order with its lines, landed costs, payments and
 * receipts. number is null until the server assigns one. Every amount is null for users
 * who may not see costs (warehouse).
 */
export interface LocalPurchaseOrder {
  id: string
  number: string | null
  supplier_id: string
  order_date: string
  expected_date: string | null
  terms: PaymentTerms
  currency: CurrencyCode
  /** KHR per 1 USD in force on order_date. */
  fx_rate: number
  status: PoStatus
  short_action: ShortAction | null
  note: string | null
  /** Who created the order; missing on rows saved before this was pulled. */
  created_by?: string | null
  created_at: string
  updated_at: string
  subtotal_minor: number | null
  landed_minor: number | null
  rounding_minor: number | null
  /** As ordered. */
  total_minor: number | null
  /** What the supplier is owed for, after short deliveries and extra units. */
  payable_minor: number | null
  paid_minor: number | null
  owed_minor: number | null
  /** USD cents; never negative. */
  owed_base_cents: number | null
  lines: LocalPoLine[]
  landed: { kind: LandedKind; amount_minor: number }[] | null
  payments: LocalPoPayment[] | null
  receipts: LocalPoReceipt[]
  pending?: 1
}

export interface LocalRate {
  rate_date: string
  khr_per_usd: number
  updated_at: string
}

/** The parts of app_settings the client needs, cached in the meta table as JSON. */
export interface LocalSettings {
  marginWarningPct: number
  khrRoundingStep: number
  allowNegativeAvailable: boolean
  /** Roles allowed to adjust stock besides the owner (FR-S4). */
  stockAdjustRoles: AppRole[]
  businessName: string
  address: string | null
  phone: string | null
  invoiceFooter: string | null
  /** Terms a new invoice starts with (FR-I1); terms are optional on the form. */
  defaultTerms: PaymentTerms
  /** Flag a buying price that rose by more than this (FR-PO2). */
  priceIncreaseWarningPct: number
  /** What a short supplier delivery does unless the receiver chooses (decision D5). */
  defaultShortAction: ShortAction
}

export const SETTINGS_KEY = 'settings'

export const DEFAULT_SETTINGS: LocalSettings = {
  marginWarningPct: 15,
  khrRoundingStep: 100,
  allowNegativeAvailable: false,
  stockAdjustRoles: ['owner'],
  businessName: 'Kiri Building Supply',
  address: null,
  phone: null,
  invoiceFooter: null,
  defaultTerms: 'on_receipt',
  priceIncreaseWarningPct: 3,
  defaultShortAction: 'backorder',
}

export type RpcName =
  | 'upsert_product'
  | 'adjust_stock'
  | 'upsert_customer'
  | 'set_exchange_rate'
  | 'create_invoice'
  | 'import_open_invoice'
  | 'record_payment'
  | 'void_invoice'
  | 'create_delivery'
  | 'set_delivery_status'
  | 'mark_stop_dropped'
  | 'mark_not_delivered'
  | 'undo_not_delivered'
  | 'reorder_stops'
  | 'set_delivery_destination'
  | 'add_trip_expense'
  | 'delete_expense'
  | 'add_overhead_expense'
  | 'cancel_delivery'
  | 'create_purchase_order'
  | 'send_purchase_order'
  | 'cancel_purchase_order'
  | 'receive_goods'
  | 'pay_supplier'
export type SyncedTable =
  | 'products'
  | 'customers'
  | 'rates'
  | 'invoices'
  | 'deliveries'
  | 'expenses'
  | 'purchaseOrders'

/** Local rows a command created, removed again if the command is discarded. */
export interface CreatedRows {
  table: 'invoices' | 'invoiceLines' | 'payments' | 'deliveryStops' | 'tripLines' | 'expenses' | 'deliveryFailures'
  ids: string[]
}

export interface OutboxEntry {
  /** Auto-increment; commands are pushed in this order. */
  seq: number
  /** The idempotency key sent to the RPC. */
  id: string
  rpc: RpcName
  args: Record<string, unknown>
  /** Local table and row the command changed (to undo or refresh after a discard). */
  table: SyncedTable
  rowId: string
  /** True when the command created the row locally. */
  created: boolean
  /** Short human label, e.g. the product or customer name. */
  label: string
  /** Extra rows the command created locally (invoice lines, payments). */
  createdRows?: CreatedRows[]
  status: 'pending' | 'failed'
  attempts: number
  lastError: string | null
  /** Why the last attempt failed (see FailureReason in remote.ts). */
  lastErrorReason?: FailureReason | null
  createdAt: number
}

export interface MetaRow {
  key: string
  value: string
}

export class KiriDb extends Dexie {
  products!: EntityTable<LocalProduct, 'id'>
  customers!: EntityTable<LocalCustomer, 'id'>
  suppliers!: EntityTable<LocalSupplier, 'id'>
  provinces!: EntityTable<LocalProvince, 'code'>
  rates!: EntityTable<LocalRate, 'rate_date'>
  invoices!: EntityTable<LocalInvoice, 'id'>
  invoiceLines!: EntityTable<LocalInvoiceLine, 'id'>
  payments!: EntityTable<LocalPayment, 'id'>
  customerBalances!: EntityTable<LocalCustomerBalance, 'customer_id'>
  trucks!: EntityTable<LocalTruck, 'id'>
  staff!: EntityTable<LocalStaff, 'id'>
  deliveries!: EntityTable<LocalDelivery, 'id'>
  deliveryStops!: EntityTable<LocalDeliveryStop, 'id'>
  tripLines!: EntityTable<LocalTripLine, 'line_id'>
  deliveryFailures!: EntityTable<LocalDeliveryFailure, 'id'>
  expenses!: EntityTable<LocalExpense, 'id'>
  purchaseOrders!: EntityTable<LocalPurchaseOrder, 'id'>
  outbox!: Table<OutboxEntry, number, Omit<OutboxEntry, 'seq'>>
  meta!: EntityTable<MetaRow, 'key'>

  constructor(name = 'kiri') {
    super(name)
    this.version(1).stores({
      products: 'id, name_en, category, updated_at',
      customers: 'id, name, updated_at',
      suppliers: 'id, name',
      provinces: 'code, sort',
      rates: 'rate_date',
      outbox: '++seq, id, status',
      meta: 'key',
    })
    this.version(2).stores({
      invoices: 'id, customer_id, status, invoice_date, updated_at',
      invoiceLines: 'id, invoice_id, product_id',
      payments: 'id, invoice_id',
      customerBalances: 'customer_id',
    })
    this.version(3).stores({
      trucks: 'id',
      staff: 'id, role',
      deliveries: 'id, status, delivery_date, driver_id, updated_at',
      deliveryStops: 'id, delivery_id',
      tripLines: 'line_id, delivery_id, invoice_id',
      expenses: 'id, delivery_id',
    })
    this.version(4).stores({
      purchaseOrders: 'id, status, supplier_id, updated_at',
    })
    this.version(5).stores({
      expenses: 'id, delivery_id, expense_date',
    })
    // Purchase orders now carry created_by: read them all again once to fill it in.
    this.version(6)
      .stores({})
      .upgrade((tx) => tx.table('meta').delete('cursor:purchaseOrders'))
    this.version(7).stores({
      deliveryFailures: 'id, delivery_id, invoice_id',
    })
  }
}

export const db = new KiriDb()

/** Remove everything cached on this device (sign-out, or a different user signs in). */
export async function clearLocalData(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()))
  })
}
