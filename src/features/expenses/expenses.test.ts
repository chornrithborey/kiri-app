import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@/lib/db/remote'

const server = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> }[],
  rpcResults: [] as RemoteResult<unknown>[],
}))

vi.mock('@/lib/db/remote', () => ({
  supabaseRemote: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      server.calls.push({ name, args })
      return server.rpcResults.shift() ?? { ok: true, data: {} }
    },
    fetchPage: async () => ({ ok: true, data: [] }),
  },
}))

import { addDays, businessToday } from '@/lib/dates'
import { addOverheadExpense, deleteOverheadExpense, type Actor } from '@/lib/db/commands/expenses'
import { discardCommand } from '@/lib/db/outbox'
import { clearLocalData, db, type LocalExpense } from '@/lib/db/schema'
import { syncNow } from '@/lib/db/sync'
import { expenseTotals, visibleExpenses } from './expensesUtils'

const uuid = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const today = businessToday()
const office: Actor = { id: uuid(99), role: 'office' }
const driver: Actor = { id: uuid(98), role: 'driver' }

async function settle(): Promise<void> {
  await syncNow()
  await syncNow()
}

beforeEach(async () => {
  await settle()
  await clearLocalData()
  server.calls.length = 0
  server.rpcResults.length = 0
  await db.rates.put({ rate_date: addDays(today, -10), khr_per_usd: 4000, updated_at: '' })
  await db.rates.put({ rate_date: today, khr_per_usd: 4100, updated_at: '' })
})

describe('addOverheadExpense', () => {
  it('stores the riel paid, the rate of the expense date and the dollar value, then sends it', async () => {
    await addOverheadExpense(
      { id: uuid(1), kind: 'wages', currency: 'KHR', amount_minor: 80000, description: '  Yard staff ', expense_date: addDays(today, -3) },
      office,
    )
    const row = await db.expenses.get(uuid(1))
    expect(row).toMatchObject({
      category: 'overhead',
      overhead_kind: 'wages',
      delivery_id: null,
      description: 'Yard staff',
      amount_minor: 80000,
      fx_rate: 4000, // the rate in force three days ago
      base_cents: 2000,
    })
    await settle()
    expect(server.calls.map((call) => call.name)).toEqual(['add_overhead_expense'])
    const payload = server.calls[0]?.args.p_payload as Record<string, unknown>
    expect(payload).toMatchObject({ id: uuid(1), kind: 'wages', currency: 'KHR', amount_minor: 80000, description: 'Yard staff' })
    expect(server.calls[0]?.args.p_idempotency_key).toEqual(expect.any(String))
  })

  it('refuses other roles, future dates, off-step riel and a date without a rate', async () => {
    const base = { id: uuid(2), kind: 'rent' as const, currency: 'USD' as const, amount_minor: 3000, description: null, expense_date: today }
    await expect(addOverheadExpense(base, driver)).rejects.toThrow('forbidden')
    await expect(addOverheadExpense({ ...base, expense_date: addDays(today, 1) }, office)).rejects.toThrow('invalid_expense')
    await expect(addOverheadExpense({ ...base, currency: 'KHR', amount_minor: 80050 }, office)).rejects.toThrow('khr_amount_step')
    await expect(addOverheadExpense({ ...base, expense_date: addDays(today, -30) }, office)).rejects.toThrow('no_exchange_rate')
    expect(await db.expenses.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
  })

  it('removes the expense again when the server rejects it and it is discarded', async () => {
    server.rpcResults.push({ ok: false, transient: false, message: 'invalid_expense' })
    await addOverheadExpense(
      { id: uuid(3), kind: 'rent', currency: 'USD', amount_minor: 3000, description: null, expense_date: today },
      office,
    )
    await settle()
    const [failed] = await db.outbox.toArray()
    expect(failed?.status).toBe('failed')
    await discardCommand(failed?.seq ?? -1)
    expect(await db.expenses.count()).toBe(0)
  })
})

describe('deleteOverheadExpense', () => {
  it('marks the expense removed and tells the server once', async () => {
    await addOverheadExpense(
      { id: uuid(4), kind: 'utilities', currency: 'USD', amount_minor: 4000, description: null, expense_date: today },
      office,
    )
    await settle()
    await deleteOverheadExpense(uuid(4), office)
    await deleteOverheadExpense(uuid(4), office) // already removed: nothing more to send
    expect((await db.expenses.get(uuid(4)))?.deleted_at).not.toBeNull()
    await settle()
    expect(server.calls.map((call) => call.name)).toEqual(['add_overhead_expense', 'delete_expense'])
  })

  it('is not for trip expenses or other roles', async () => {
    const trip: LocalExpense = {
      id: uuid(5),
      expense_date: today,
      category: 'fuel',
      overhead_kind: null,
      delivery_id: uuid(50),
      description: null,
      currency: 'USD',
      amount_minor: 2000,
      fx_rate: 4100,
      base_cents: 2000,
      is_estimate: false,
      deleted_at: null,
      updated_at: '',
    }
    await db.expenses.put(trip)
    await expect(deleteOverheadExpense(uuid(5), office)).rejects.toThrow('expense_not_found')
    await expect(deleteOverheadExpense(uuid(5), driver)).rejects.toThrow('forbidden')
  })
})

describe('expense list (FR-E3)', () => {
  const expense = (n: number, over: Partial<LocalExpense>): LocalExpense => ({
    id: uuid(n),
    expense_date: '2026-12-08',
    category: 'fuel',
    overhead_kind: null,
    delivery_id: uuid(50),
    description: null,
    currency: 'USD',
    amount_minor: 1000,
    fx_rate: 4100,
    base_cents: 1000,
    is_estimate: false,
    deleted_at: null,
    updated_at: `2026-12-08T0${n}:00:00Z`,
    ...over,
  })
  const all = [
    expense(1, {}),
    expense(2, { category: 'unloading', currency: 'KHR', amount_minor: 41000, base_cents: 1000 }),
    expense(3, { category: 'overhead', overhead_kind: 'rent', delivery_id: null, base_cents: 30000, expense_date: '2026-12-07' }),
    expense(4, { category: 'overhead', overhead_kind: 'wages', delivery_id: null, base_cents: 5000, deleted_at: '2026-12-08T09:00:00Z' }),
    expense(5, { base_cents: 700, expense_date: '2026-11-30' }),
  ]
  const week = { from: '2026-12-07', to: '2026-12-13' }

  it('keeps what is in the period and not removed, newest first', () => {
    expect(visibleExpenses(all, week, 'all').map((e) => e.id)).toEqual([uuid(2), uuid(1), uuid(3)])
    expect(visibleExpenses(all, week, 'overhead').map((e) => e.id)).toEqual([uuid(3)])
    expect(visibleExpenses(all, week, 'loading')).toEqual([])
  })

  it('totals in dollars by category', () => {
    const totals = expenseTotals(visibleExpenses(all, week, 'all'))
    expect(totals).toMatchObject({ total: 32000, trips: 2000, overhead: 30000 })
    expect(totals.byCategory).toEqual({ fuel: 1000, loading: 0, unloading: 1000, other: 0, overhead: 30000 })
  })
})
