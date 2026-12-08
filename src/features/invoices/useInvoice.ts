import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/lib/db/schema'

/** Everything the detail and print screens show for one invoice, read from the local cache. */
export function useInvoice(id: string | undefined) {
  return useLiveQuery(async () => {
    if (!id) return null
    const invoice = await db.invoices.get(id)
    if (!invoice) return null
    const [customer, lines, payments] = await Promise.all([
      db.customers.get(invoice.customer_id),
      db.invoiceLines.where('invoice_id').equals(id).sortBy('sort'),
      db.payments.where('invoice_id').equals(id).sortBy('paid_at'),
    ])
    const products = await db.products.bulkGet(lines.map((line) => line.product_id))
    return { invoice, customer: customer ?? null, lines, payments, products }
  }, [id])
}
