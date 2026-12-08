import { z } from 'zod'
import { newId } from '@/lib/utils'
import { enqueue } from '../outbox'
import { db, type LocalCustomer } from '../schema'
import { syncNow } from '../sync'

// upsert_customer (FR-C1, FR-C3) — owner, office, sales
export const customerPayloadSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(1).max(40).nullable(),
  site: z.string().trim().min(1).max(200).nullable(),
  province_code: z.string().min(1).nullable(),
  notes: z.string().trim().min(1).max(500).nullable(),
  active: z.boolean(),
  /** USD cents; null = no limit. Owner/office only (decision D7). */
  credit_limit_cents: z.number().int().min(0).nullable(),
  allow_over_limit: z.boolean(),
})
export type CustomerPayload = z.infer<typeof customerPayloadSchema>

export interface UpsertCustomerOptions {
  /** Owner and office set credit limits; for sales the server ignores those fields. */
  canSetCredit: boolean
}

export async function upsertCustomer(
  input: CustomerPayload,
  { canSetCredit }: UpsertCustomerOptions,
): Promise<LocalCustomer> {
  const payload = customerPayloadSchema.parse(input)
  const key = newId()

  const row = await db.transaction('rw', [db.customers, db.outbox], async () => {
    const existing = await db.customers.get(payload.id)
    const credit = canSetCredit
      ? {
          credit_limit_cents: payload.credit_limit_cents,
          allow_over_limit: payload.allow_over_limit,
        }
      : {
          credit_limit_cents: existing?.credit_limit_cents ?? null,
          allow_over_limit: existing?.allow_over_limit ?? false,
        }

    const next: LocalCustomer = {
      ...payload,
      ...credit,
      updated_at: existing?.updated_at ?? new Date().toISOString(),
      pending: 1,
    }
    await db.customers.put(next)
    await enqueue({
      id: key,
      rpc: 'upsert_customer',
      args: { p_idempotency_key: key, p_payload: { ...payload, ...credit } },
      table: 'customers',
      rowId: payload.id,
      created: !existing,
      label: payload.name,
    })
    return next
  })
  void syncNow()
  return row
}
