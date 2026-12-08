import type { ExpenseCategory, LocalExpense } from '@/lib/db/schema'
import { inPeriod, type Period } from '@/lib/periods'

export type ExpenseFilter = 'all' | ExpenseCategory
export const EXPENSE_FILTERS: readonly ExpenseFilter[] = ['all', 'fuel', 'loading', 'unloading', 'other', 'overhead']

/** Expenses that count: in the period, not removed, of the chosen category. Newest first. */
export function visibleExpenses(
  expenses: readonly LocalExpense[],
  period: Period,
  filter: ExpenseFilter,
): LocalExpense[] {
  return expenses
    .filter(
      (expense) =>
        expense.deleted_at == null &&
        inPeriod(expense.expense_date, period) &&
        (filter === 'all' || expense.category === filter),
    )
    .sort((a, b) => b.expense_date.localeCompare(a.expense_date) || b.updated_at.localeCompare(a.updated_at))
}

export interface ExpenseTotals {
  /** USD cents. */
  total: number
  trips: number
  overhead: number
  byCategory: Record<ExpenseCategory, number>
}

/** Totals in USD cents (FR-E3). Reports add up the same stored USD value of each expense. */
export function expenseTotals(expenses: readonly LocalExpense[]): ExpenseTotals {
  const byCategory: Record<ExpenseCategory, number> = { fuel: 0, loading: 0, unloading: 0, other: 0, overhead: 0 }
  for (const expense of expenses) byCategory[expense.category] += expense.base_cents
  const trips = byCategory.fuel + byCategory.loading + byCategory.unloading + byCategory.other
  return { total: trips + byCategory.overhead, trips, overhead: byCategory.overhead, byCategory }
}
