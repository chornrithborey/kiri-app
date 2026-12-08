import { z } from 'zod'
import { businessToday } from '@/lib/dates'
import { toBaseCents } from '@/lib/money'
import { newId } from '@/lib/utils'
import { enqueue } from '../outbox'
import { rateOn } from '../rates'
import { db, OVERHEAD_KINDS, type AppRole, type LocalExpense } from '../schema'
import { readSettings } from '../settings'
import { syncNow } from '../sync'

// Overhead expenses (FR-E1, FR-E2): rent, wages, utilities, maintenance, other. Not linked
// to a delivery. Owner and office only; mirrors add_overhead_expense / delete_expense.
export interface Actor {
  id: string | null
  role: AppRole | null
}

const mayManage = (actor: Actor): boolean => actor.role === 'owner' || actor.role === 'office'

export const overheadExpenseSchema = z.object({
  id: z.uuid(),
  kind: z.enum(OVERHEAD_KINDS),
  currency: z.enum(['USD', 'KHR']),
  amount_minor: z.number().int().positive(),
  description: z
    .string()
    .nullable()
    .transform((value) => {
      const text = value?.trim() ?? ''
      return text === '' ? null : text
    })
    .pipe(z.string().max(200).nullable()),
  expense_date: z.iso.date(),
})
export type OverheadExpenseInput = z.input<typeof overheadExpenseSchema>

export async function addOverheadExpense(input: OverheadExpenseInput, actor: Actor): Promise<void> {
  const payload = overheadExpenseSchema.parse(input)
  if (!mayManage(actor)) throw new Error('forbidden')
  if (payload.expense_date > businessToday()) throw new Error('invalid_expense')
  const { khrRoundingStep: step } = await readSettings()
  if (payload.currency === 'KHR' && payload.amount_minor % step !== 0) throw new Error('khr_amount_step')
  // The expense keeps the rate in force on its date.
  const rate = await rateOn(payload.expense_date)
  if (rate == null) throw new Error('no_exchange_rate')

  const key = newId()
  const row: LocalExpense = {
    id: payload.id,
    expense_date: payload.expense_date,
    category: 'overhead',
    overhead_kind: payload.kind,
    delivery_id: null,
    description: payload.description,
    currency: payload.currency,
    amount_minor: payload.amount_minor,
    fx_rate: rate,
    base_cents: toBaseCents(payload.amount_minor, payload.currency, rate),
    is_estimate: false,
    deleted_at: null,
    updated_at: new Date().toISOString(),
    pending: 1,
  }

  await db.transaction('rw', [db.expenses, db.outbox], async () => {
    await db.expenses.put(row)
    await enqueue({
      id: key,
      rpc: 'add_overhead_expense',
      args: { p_idempotency_key: key, p_payload: payload },
      table: 'expenses',
      rowId: payload.id,
      created: true,
      label: payload.description ?? payload.kind,
    })
  })
  void syncNow()
}

/** Remove an overhead expense. The row is kept on the server with deleted_at. */
export async function deleteOverheadExpense(expenseId: string, actor: Actor): Promise<void> {
  if (!mayManage(actor)) throw new Error('forbidden')
  await db.transaction('rw', [db.expenses, db.outbox], async () => {
    const expense = await db.expenses.get(expenseId)
    if (!expense || expense.delivery_id != null) throw new Error('expense_not_found')
    if (expense.deleted_at != null) return
    await db.expenses.update(expenseId, { deleted_at: new Date().toISOString(), pending: 1 })
    await enqueue({
      id: newId(), // removing twice is a no-op on the server
      rpc: 'delete_expense',
      args: { p_id: expenseId },
      table: 'expenses',
      rowId: expenseId,
      created: false,
      label: expense.description ?? expense.overhead_kind ?? 'overhead',
    })
  })
  void syncNow()
}
