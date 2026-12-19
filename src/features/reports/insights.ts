import { addDays } from '@/lib/dates'
import { profitMarginBps } from '@/lib/money'
import { weekStart, type Period } from '@/lib/periods'
import type { CustomerProfitRow, PnlStatement, ProductProfitRow, TrendGrain } from '@/lib/reports'

// Report insights (FR-R6): the period compared with the one before it, the trend inside the
// period, and plain-language findings from the product and customer reports. Pure functions,
// so every rule here is tested; all money is USD cents.

/** Below this gross margin a product is flagged, the same line purchasing uses (FR-PO4). */
export const LOW_MARGIN_BPS = 1500
/** How many products or customers the ranked charts show. */
export const TOP_COUNT = 8

const dayNumber = (date: string): number => {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 86_400_000
}
/** Days from `from` to `to`, both counted. */
export const daysIn = (period: Period): number => dayNumber(period.to) - dayNumber(period.from) + 1

const isFirstOfMonth = (date: string): boolean => date.endsWith('-01')
const lastOfMonth = (date: string): string => addDays(`${addDays(`${date.slice(0, 8)}01`, 32).slice(0, 8)}01`, -1)

export interface Comparison {
  /** The part of the period up to today. */
  current: Period
  /** The same stretch of the period before. */
  previous: Period
}

/**
 * The period to compare with. A period that is not over yet is compared day for day:
 * this week Monday–Friday with last week Monday–Friday, the 1st–19th of this month with the
 * 1st–19th of last month. A whole month is compared with the month before (not with the
 * 31 days before); any other range with the same number of days just before it.
 * Null for a period that has not started yet.
 */
export function comparisonPeriods(period: Period, today: string): Comparison | null {
  const end = period.to < today ? period.to : today
  if (end < period.from) return null
  const current = { from: period.from, to: end }
  const elapsed = daysIn(current)
  const wholeMonths = isFirstOfMonth(period.from) && period.to === lastOfMonth(period.to)
  if (wholeMonths && period.from.slice(0, 7) === period.to.slice(0, 7)) {
    const from = `${addDays(period.from, -1).slice(0, 8)}01`
    const monthEnd = lastOfMonth(from)
    const to = addDays(from, elapsed - 1)
    return { current, previous: { from, to: to < monthEnd ? to : monthEnd } }
  }
  const from = addDays(period.from, -daysIn(period))
  return { current, previous: { from, to: addDays(from, elapsed - 1) } }
}

/** Change from `before` to `now` in basis points of `before`; null when there was nothing before. */
export function changeBps(now: number, before: number): number | null {
  if (before === 0) return null
  return Math.round(((now - before) * 10_000) / Math.abs(before))
}

export interface TrendPlan {
  window: Period
  grain: TrendGrain
  /** The period was too short to show a trend, so the chart shows the 14 days up to its end. */
  extended: boolean
}

/** Days for up to about two months, weeks beyond; a period under a week shows the last 14 days. */
export function trendPlan(period: Period, today: string): TrendPlan {
  // Up to today; a period wholly in the future keeps its own end.
  const end = period.to <= today || today < period.from ? period.to : today
  const days = daysIn({ from: period.from, to: end })
  if (days < 7) return { window: { from: addDays(end, -13), to: end }, grain: 'day', extended: true }
  if (days <= 62) return { window: { from: period.from, to: end }, grain: 'day', extended: false }
  return { window: { from: weekStart(period.from), to: addDays(weekStart(end), 6) }, grain: 'week', extended: false }
}

export interface Share {
  key: 'materials' | 'tripCosts' | 'overhead' | 'profit'
  amount: number
}

/** How each dollar of revenue is used, in the order of the P&L. */
export function revenueSplit(pnl: PnlStatement): Share[] {
  return [
    { key: 'materials', amount: pnl.cogs },
    { key: 'tripCosts', amount: pnl.tripCosts },
    { key: 'overhead', amount: pnl.overhead },
    { key: 'profit', amount: pnl.netProfit },
  ]
}

export type ExpenseKind = 'fuel' | 'loading' | 'unloading' | 'otherTrip' | 'overhead'

/** Expenses by type, largest first, without the empty ones. */
export function expensesByType(pnl: PnlStatement): { key: ExpenseKind; amount: number }[] {
  const kinds: ExpenseKind[] = ['fuel', 'loading', 'unloading', 'otherTrip', 'overhead']
  return kinds
    .map((key) => ({ key, amount: pnl[key] }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount)
}

/** Products that made the most gross profit, best first. */
export function topProducts(rows: readonly ProductProfitRow[], count = TOP_COUNT): ProductProfitRow[] {
  return [...rows].filter((row) => row.revenue > 0).sort((a, b) => b.grossProfit - a.grossProfit).slice(0, count)
}

/** Customers who bought the most in the period, largest first. */
export function topCustomers(rows: readonly CustomerProfitRow[], count = TOP_COUNT): CustomerProfitRow[] {
  return [...rows].filter((row) => row.revenue > 0).sort((a, b) => b.revenue - a.revenue).slice(0, count)
}

export type InsightTone = 'good' | 'warn' | 'info'

/** One finding. `key` is under reports.insights.finding; names are already in the reader's language. */
export interface Insight {
  key: 'bestProduct' | 'belowCost' | 'lowMargin' | 'topCustomers' | 'topCustomer' | 'owed' | 'biggestExpense' | 'noSales'
  tone: InsightTone
  amount?: number
  pctBps?: number
  count?: number
  names?: string[]
}

/**
 * Findings, most important first: what lost money, what earns least, then what earns most
 * and who it comes from, the largest cost, and what is still to be collected.
 */
export function buildInsights(
  pnl: PnlStatement,
  products: readonly ProductProfitRow[],
  customers: readonly CustomerProfitRow[],
  name: (row: ProductProfitRow) => string,
): Insight[] {
  const found: Insight[] = []
  const sold = products.filter((row) => row.revenue > 0)
  if (pnl.revenue <= 0 && sold.length === 0) found.push({ key: 'noSales', tone: 'info' })

  const belowCost = sold.filter((row) => row.grossProfit < 0).sort((a, b) => a.grossProfit - b.grossProfit)
  if (belowCost.length > 0) {
    found.push({
      key: 'belowCost',
      tone: 'warn',
      count: belowCost.length,
      amount: belowCost.reduce((sum, row) => sum + row.grossProfit, 0),
      names: belowCost.map(name),
    })
  }

  const thin = sold
    .filter((row) => row.grossProfit >= 0 && row.marginBps != null && row.marginBps < LOW_MARGIN_BPS)
    .sort((a, b) => b.revenue - a.revenue)
  if (thin.length > 0) found.push({ key: 'lowMargin', tone: 'warn', count: thin.length, names: thin.map(name) })

  const best = topProducts(sold, 1)[0]
  const allGross = sold.reduce((sum, row) => sum + Math.max(row.grossProfit, 0), 0)
  if (best && best.grossProfit > 0) {
    found.push({
      key: 'bestProduct',
      tone: 'good',
      amount: best.grossProfit,
      pctBps: profitMarginBps(best.grossProfit, allGross) ?? undefined,
      names: [name(best)],
    })
  }

  const buyers = topCustomers(customers, customers.length)
  const customerRevenue = buyers.reduce((sum, row) => sum + row.revenue, 0)
  if (buyers.length >= 4) {
    const top3 = buyers.slice(0, 3)
    found.push({
      key: 'topCustomers',
      tone: 'info',
      pctBps: profitMarginBps(top3.reduce((sum, row) => sum + row.revenue, 0), customerRevenue) ?? undefined,
      names: top3.map((row) => row.name),
    })
  } else if (buyers[0] && buyers.length > 1) {
    found.push({
      key: 'topCustomer',
      tone: 'info',
      pctBps: profitMarginBps(buyers[0].revenue, customerRevenue) ?? undefined,
      names: [buyers[0].name],
    })
  }

  const biggest = expensesByType(pnl)[0]
  if (biggest && pnl.revenue > 0) {
    found.push({
      key: 'biggestExpense',
      tone: 'info',
      amount: biggest.amount,
      pctBps: profitMarginBps(biggest.amount, pnl.revenue) ?? undefined,
      names: [biggest.key],
    })
  }

  const owing = customers.filter((row) => row.owed > 0)
  if (owing.length > 0) {
    found.push({
      key: 'owed',
      tone: 'warn',
      count: owing.length,
      amount: owing.reduce((sum, row) => sum + row.owed, 0),
      names: [...owing].sort((a, b) => b.owed - a.owed).map((row) => row.name),
    })
  }
  return found
}
