import type { SearchableDocument } from '@/lib/search'
import { db } from './schema'

/** Search text per document id, read from the local cache (so search works offline, FR-M8). */
export type SearchIndex = Map<string, SearchableDocument>

async function productTexts(): Promise<Map<string, (string | null)[]>> {
  return new Map((await db.products.toArray()).map((p) => [p.id, [p.name_en, p.name_km, p.sku]]))
}

/** Invoices: number, customer, phone, trip number and products. */
export async function invoiceSearchIndex(): Promise<SearchIndex> {
  const [invoices, customers, lines, tripLines, deliveries, products] = await Promise.all([
    db.invoices.toArray(),
    db.customers.toArray(),
    db.invoiceLines.toArray(),
    db.tripLines.filter((line) => line.active).toArray(),
    db.deliveries.toArray(),
    productTexts(),
  ])
  const customerById = new Map(customers.map((c) => [c.id, c]))
  const tripNumber = new Map(deliveries.map((d) => [d.id, d.number]))
  const index: SearchIndex = new Map(
    invoices.map((invoice) => {
      const customer = customerById.get(invoice.customer_id)
      return [
        invoice.id,
        { numbers: [invoice.number], texts: [customer?.name, customer?.site], phones: [customer?.phone] },
      ]
    }),
  )
  for (const line of lines) index.get(line.invoice_id)?.texts.push(...(products.get(line.product_id) ?? []))
  for (const line of tripLines) index.get(line.invoice_id)?.numbers.push(tripNumber.get(line.delivery_id))
  return index
}

/** Purchase orders: number, supplier, phone and products. */
export async function purchaseOrderSearchIndex(): Promise<SearchIndex> {
  const [orders, suppliers, products] = await Promise.all([
    db.purchaseOrders.toArray(),
    db.suppliers.toArray(),
    productTexts(),
  ])
  const supplierById = new Map(suppliers.map((s) => [s.id, s]))
  return new Map(
    orders.map((po) => {
      const supplier = supplierById.get(po.supplier_id)
      return [
        po.id,
        {
          numbers: [po.number],
          texts: [supplier?.name, ...po.lines.flatMap((line) => products.get(line.product_id) ?? [])],
          phones: [supplier?.phone],
        },
      ]
    }),
  )
}

/**
 * Trips: number, customers, invoice numbers (also of orders taken off the trip), truck,
 * driver, destination and products.
 */
export async function deliverySearchIndex(): Promise<SearchIndex> {
  const [deliveries, stops, lines, trucks, provinces, products] = await Promise.all([
    db.deliveries.toArray(),
    db.deliveryStops.toArray(),
    db.tripLines.toArray(),
    db.trucks.toArray(),
    db.provinces.toArray(),
    productTexts(),
  ])
  const truckById = new Map(trucks.map((truck) => [truck.id, truck]))
  const provinceByCode = new Map(provinces.map((province) => [province.code, province]))
  const index: SearchIndex = new Map(
    deliveries.map((delivery) => {
      const truck = truckById.get(delivery.truck_id)
      const province = provinceByCode.get(delivery.destination_province ?? '')
      return [
        delivery.id,
        {
          numbers: [delivery.number, truck?.plate],
          texts: [truck?.label, delivery.driver_name, province?.name_en, province?.name_km],
          phones: [],
        },
      ]
    }),
  )
  for (const stop of stops) {
    const entry = index.get(stop.delivery_id)
    entry?.texts.push(stop.customer_name, stop.customer_site)
    entry?.phones.push(stop.customer_phone)
  }
  for (const line of lines) {
    const entry = index.get(line.delivery_id)
    entry?.numbers.push(line.invoice_number)
    entry?.texts.push(...(products.get(line.product_id) ?? []))
  }
  return index
}
