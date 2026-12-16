import { summarizeTrip, type TripSummary } from '@/lib/trips'
import {
  db,
  type LocalDelivery,
  type LocalDeliveryFailure,
  type LocalDeliveryStop,
  type LocalExpense,
  type LocalInvoice,
  type LocalProduct,
  type LocalTripLine,
  type LocalTruck,
} from './schema'

/** Everything one trip shows, read from the local cache (so it works offline). */
export interface TripData {
  delivery: LocalDelivery
  truck: LocalTruck | null
  /** In drop-off order. Stops whose orders all came back are left out (cancelled trips keep theirs). */
  stops: LocalDeliveryStop[]
  /** Invoice lines on the truck (cancelled trips keep theirs for reading). */
  lines: LocalTripLine[]
  /** Orders that came back from this trip, oldest first (FR-D14). */
  failures: LocalDeliveryFailure[]
  /** Not removed, oldest first. */
  expenses: LocalExpense[]
  invoices: Map<string, LocalInvoice>
  products: Map<string, LocalProduct>
  summary: TripSummary
}

export interface TripOptions {
  /** Owner and office: include revenue, cost of materials and profit. */
  showMoney: boolean
}

export async function loadTrip(deliveryId: string, options: TripOptions): Promise<TripData | null> {
  const delivery = await db.deliveries.get(deliveryId)
  if (!delivery) return null
  // A cancelled trip sold nothing, so it has no revenue or profit to show.
  const showMoney = options.showMoney && delivery.status !== 'cancelled'

  const [truck, allStops, allLines, allExpenses, allFailures] = await Promise.all([
    db.trucks.get(delivery.truck_id),
    db.deliveryStops.where('delivery_id').equals(deliveryId).sortBy('seq'),
    db.tripLines.where('delivery_id').equals(deliveryId).toArray(),
    db.expenses.where('delivery_id').equals(deliveryId).toArray(),
    db.deliveryFailures.where('delivery_id').equals(deliveryId).sortBy('failed_at'),
  ])
  const lines = allLines
    .filter((line) => line.active || delivery.status === 'cancelled')
    .sort((a, b) => a.invoice_id.localeCompare(b.invoice_id) || a.sort - b.sort)
  const failures = allFailures.filter((failure) => failure.undone_at == null)
  const loaded = new Set(lines.map((line) => line.customer_id))
  const cameBack = new Set(failures.map((failure) => failure.customer_id))
  // An order can also have been taken off by hand, leaving a stop with nothing to drop.
  const emptied = new Set(allLines.filter((line) => !line.active).map((line) => line.customer_id))
  const stops = allStops.filter(
    (stop) => loaded.has(stop.customer_id) || !(cameBack.has(stop.customer_id) || emptied.has(stop.customer_id)),
  )
  const expenses = allExpenses
    .filter((expense) => expense.deleted_at == null)
    .sort((a, b) => a.expense_date.localeCompare(b.expense_date) || a.updated_at.localeCompare(b.updated_at))

  const invoiceIds = [...new Set(lines.map((line) => line.invoice_id))]
  const productIds = [...new Set(lines.map((line) => line.product_id))]
  const [invoiceRows, productRows] = await Promise.all([
    db.invoices.bulkGet(invoiceIds),
    db.products.bulkGet(productIds),
  ])
  const invoices = new Map<string, LocalInvoice>()
  for (const invoice of invoiceRows) if (invoice) invoices.set(invoice.id, invoice)
  const products = new Map<string, LocalProduct>()
  for (const product of productRows) if (product) products.set(product.id, product)

  const tripCost = expenses.reduce((sum, expense) => sum + expense.base_cents, 0)
  const summary = summarizeTrip(
    invoiceIds.map((invoiceId) => ({
      invoiceId,
      revenueBaseCents: showMoney ? (invoices.get(invoiceId)?.total_base_cents ?? null) : null,
      lines: lines
        .filter((line) => line.invoice_id === invoiceId)
        .map((line) => {
          const product = products.get(line.product_id)
          return {
            qty: line.qty,
            weightKg: product?.weight_kg ?? 0,
            unitCostUsd: showMoney ? (line.unit_cost ?? product?.avg_cost ?? null) : null,
          }
        }),
    })),
    tripCost,
  )

  return { delivery, truck: truck ?? null, stops, lines, failures, expenses, invoices, products, summary }
}

/** The trip an invoice rides on, if any (an invoice is on at most one active trip). */
export async function deliveryOfInvoice(invoiceId: string): Promise<LocalDelivery | null> {
  const line = await db.tripLines
    .where('invoice_id')
    .equals(invoiceId)
    .filter((l) => l.active)
    .first()
  if (!line) return null
  return (await db.deliveries.get(line.delivery_id)) ?? null
}

/**
 * Invoices not yet on a truck (FR-D2): saved, not void, no active trip. Oldest first.
 * Opening balances from the previous system have nothing to deliver.
 */
export async function waitingInvoices(): Promise<LocalInvoice[]> {
  const riding = new Set(
    (await db.tripLines.filter((line) => line.active).toArray()).map((line) => line.invoice_id),
  )
  const invoices = await db.invoices
    .filter((i) => i.status !== 'void' && !i.is_opening && !riding.has(i.id))
    .toArray()
  return invoices.sort(
    (a, b) => a.invoice_date.localeCompare(b.invoice_date) || a.created_at.localeCompare(b.created_at),
  )
}

/**
 * Orders that came back and are not settled yet: the latest report per invoice, unless the
 * invoice was voided or is on a truck again (FR-D15).
 */
export async function openFailures(): Promise<Map<string, LocalDeliveryFailure>> {
  const reports = (await db.deliveryFailures.filter((f) => f.undone_at == null).toArray()).sort((a, b) =>
    a.failed_at.localeCompare(b.failed_at),
  )
  const latest = new Map(reports.map((failure) => [failure.invoice_id, failure]))
  for (const invoiceId of latest.keys()) {
    const invoice = await db.invoices.get(invoiceId)
    if (invoice?.status === 'void' || (await deliveryOfInvoice(invoiceId))) latest.delete(invoiceId)
  }
  return latest
}

/** Orders to plan on a truck; those the customer cancelled wait for the owner instead. */
export async function waitingCount(): Promise<number> {
  const [waiting, failures] = await Promise.all([waitingInvoices(), openFailures()])
  return waiting.filter((invoice) => failures.get(invoice.id)?.outcome !== 'cancelled').length
}
