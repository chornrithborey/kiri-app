import { z } from 'zod'
import { newId } from '@/lib/utils'
import { enqueue } from '../outbox'
import { db } from '../schema'
import { syncNow } from '../sync'

// set_exchange_rate — owner. One rate per business day (KHR per 1 USD).
export const exchangeRateSchema = z.object({
  rate_date: z.iso.date(),
  khr_per_usd: z.number().positive().max(100_000),
})
export type ExchangeRateInput = z.infer<typeof exchangeRateSchema>

export async function setExchangeRate(input: ExchangeRateInput): Promise<void> {
  const payload = exchangeRateSchema.parse(input)

  await db.transaction('rw', [db.rates, db.outbox], async () => {
    const existing = await db.rates.get(payload.rate_date)
    await db.rates.put({
      rate_date: payload.rate_date,
      khr_per_usd: payload.khr_per_usd,
      updated_at: existing?.updated_at ?? new Date().toISOString(),
    })
    await enqueue({
      // The RPC is an upsert on the date, so it is naturally idempotent.
      id: newId(),
      rpc: 'set_exchange_rate',
      args: { p_date: payload.rate_date, p_rate: payload.khr_per_usd },
      table: 'rates',
      rowId: payload.rate_date,
      created: !existing,
      label: payload.rate_date,
    })
  })
  void syncNow()
}
