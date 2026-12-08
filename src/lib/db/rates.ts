import { businessToday } from '@/lib/dates'
import { db } from './schema'

/**
 * The rate (KHR per 1 USD) in force on a business date: the latest cached rate on or before
 * it. Mirrors SQL rate_on(). Returns null when no rate is cached for that date.
 */
export async function rateOn(date: string = businessToday()): Promise<number | null> {
  const row = await db.rates.where('rate_date').belowOrEqual(date).last()
  return row?.khr_per_usd ?? null
}
