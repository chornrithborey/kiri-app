import { db } from './schema'

/**
 * What a customer owes in USD cents (FR-C4): the server's figure across everyone's invoices,
 * plus invoices saved on this device that the server has not seen yet.
 */
export async function customerBalanceCents(customerId: string): Promise<number> {
  const server = (await db.customerBalances.get(customerId))?.balance_base_cents ?? 0
  const unsynced = await db.invoices
    .where('customer_id')
    .equals(customerId)
    .filter((invoice) => invoice.number === null && invoice.status !== 'void')
    .toArray()
  return unsynced.reduce((sum, invoice) => sum + invoice.balance_base_cents, server)
}
