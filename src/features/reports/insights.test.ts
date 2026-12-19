import { describe, expect, it } from 'vitest'
import { EMPTY_PNL, pnlStatement, type CustomerProfitRow, type ProductProfitRow } from '@/lib/reports'
import {
  buildInsights,
  changeBps,
  comparisonPeriods,
  daysIn,
  expensesByType,
  revenueSplit,
  topCustomers,
  topProducts,
  trendPlan,
} from './insights'

const product = (id: string, revenue: number, cogs: number): ProductProfitRow => ({
  product_id: id,
  sku: null,
  name_en: id,
  name_km: null,
  unit: 'pc',
  qty: 1,
  revenue,
  cogs,
  grossProfit: revenue - cogs,
  marginBps: revenue > 0 ? Math.round(((revenue - cogs) * 10_000) / revenue) : null,
})
const customer = (name: string, revenue: number, owed = 0): CustomerProfitRow => ({
  customer_id: name,
  name,
  invoices: 1,
  revenue,
  cogs: 0,
  trip: 0,
  net: revenue,
  owed,
})
const byName = (row: ProductProfitRow): string => row.name_en

describe('comparisonPeriods', () => {
  it('compares today with yesterday', () => {
    expect(comparisonPeriods({ from: '2026-12-19', to: '2026-12-19' }, '2026-12-19')).toEqual({
      current: { from: '2026-12-19', to: '2026-12-19' },
      previous: { from: '2026-12-18', to: '2026-12-18' },
    })
  })

  it('compares a week that is not over with the same days of last week', () => {
    // Monday 14 Dec – Sunday 20 Dec, today is Saturday 19 Dec.
    expect(comparisonPeriods({ from: '2026-12-14', to: '2026-12-20' }, '2026-12-19')).toEqual({
      current: { from: '2026-12-14', to: '2026-12-19' },
      previous: { from: '2026-12-07', to: '2026-12-12' },
    })
  })

  it('compares a month with the same days of the month before', () => {
    expect(comparisonPeriods({ from: '2026-12-01', to: '2026-12-31' }, '2026-12-19')?.previous).toEqual({
      from: '2026-11-01',
      to: '2026-11-19',
    })
    // A whole month that is over: all of the month before, also when it is shorter.
    expect(comparisonPeriods({ from: '2026-03-01', to: '2026-03-31' }, '2026-12-19')?.previous).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    })
  })

  it('compares any other range with the same number of days just before it', () => {
    expect(comparisonPeriods({ from: '2026-11-10', to: '2026-11-19' }, '2026-12-19')?.previous).toEqual({
      from: '2026-10-31',
      to: '2026-11-09',
    })
  })

  it('has nothing to compare for a period that has not started', () => {
    expect(comparisonPeriods({ from: '2027-01-01', to: '2027-01-31' }, '2026-12-19')).toBeNull()
  })
})

describe('changeBps', () => {
  it('is the change in basis points of the earlier figure', () => {
    expect(changeBps(11_200, 10_000)).toBe(1200)
    expect(changeBps(5_000, 10_000)).toBe(-5000)
  })
  it('measures against the size of a loss, so less loss is an improvement', () => {
    expect(changeBps(-5_000, -10_000)).toBe(5000)
  })
  it('is null when there was nothing before', () => {
    expect(changeBps(10_000, 0)).toBeNull()
  })
})

describe('trendPlan', () => {
  it('shows the last 14 days for a period shorter than a week', () => {
    expect(trendPlan({ from: '2026-12-19', to: '2026-12-19' }, '2026-12-19')).toEqual({
      window: { from: '2026-12-06', to: '2026-12-19' },
      grain: 'day',
      extended: true,
    })
  })
  it('shows each day of a month up to today', () => {
    expect(trendPlan({ from: '2026-12-01', to: '2026-12-31' }, '2026-12-19')).toEqual({
      window: { from: '2026-12-01', to: '2026-12-19' },
      grain: 'day',
      extended: false,
    })
  })
  it('shows whole weeks (Monday–Sunday) for a long range', () => {
    const plan = trendPlan({ from: '2026-09-01', to: '2026-12-15' }, '2026-12-19')
    expect(plan.grain).toBe('week')
    expect(plan.window).toEqual({ from: '2026-08-31', to: '2026-12-20' })
    expect(daysIn(plan.window) % 7).toBe(0)
  })
})

describe('splits and rankings', () => {
  const pnl = pnlStatement({ ...EMPTY_PNL, invoices: 3, revenue: 100_000, cogs: 60_000, fuel: 5_000, unloading: 2_000, overhead: 8_000 })

  it('splits revenue into materials, trip costs, overhead and profit that add up to it', () => {
    const split = revenueSplit(pnl)
    expect(split.map((s) => s.amount)).toEqual([60_000, 7_000, 8_000, 25_000])
    expect(split.reduce((sum, s) => sum + s.amount, 0)).toBe(pnl.revenue)
  })

  it('lists expenses by type, largest first, without empty types', () => {
    expect(expensesByType(pnl)).toEqual([
      { key: 'overhead', amount: 8_000 },
      { key: 'fuel', amount: 5_000 },
      { key: 'unloading', amount: 2_000 },
    ])
  })

  it('ranks products by gross profit and customers by revenue, leaving out those without sales', () => {
    const products = [product('a', 10_000, 9_000), product('b', 5_000, 1_000), product('c', 0, 0)]
    expect(topProducts(products).map(byName)).toEqual(['b', 'a'])
    const customers = [customer('x', 1_000), customer('y', 9_000), customer('owes only', 0, 500)]
    expect(topCustomers(customers).map((row) => row.name)).toEqual(['y', 'x'])
  })
})

describe('buildInsights', () => {
  it('flags products sold below cost and with a thin margin, and names the best product', () => {
    const products = [
      product('Cement', 50_000, 40_000), // 20.0%
      product('Rebar', 30_000, 27_000), // 10.0%: under 15%
      product('Sand', 10_000, 11_000), // below cost
    ]
    const pnl = pnlStatement({ ...EMPTY_PNL, revenue: 90_000, cogs: 78_000 })
    const insights = buildInsights(pnl, products, [], byName)
    expect(insights.map((i) => i.key)).toEqual(['belowCost', 'lowMargin', 'bestProduct'])
    expect(insights[0]).toMatchObject({ count: 1, amount: -1_000, names: ['Sand'] })
    expect(insights[1]).toMatchObject({ count: 1, names: ['Rebar'] })
    // Cement made $100 of the $130 gross profit earned by the products that made any.
    expect(insights[2]).toMatchObject({ amount: 10_000, pctBps: 7692, names: ['Cement'] })
  })

  it('says how much of the revenue the top 3 customers bring once there are 4 or more', () => {
    const customers = [customer('A', 40_000), customer('B', 30_000), customer('C', 20_000), customer('D', 10_000)]
    const pnl = pnlStatement({ ...EMPTY_PNL, revenue: 100_000 })
    const top = buildInsights(pnl, [], customers, byName).find((i) => i.key === 'topCustomers')
    expect(top).toMatchObject({ pctBps: 9000, names: ['A', 'B', 'C'] })
  })

  it('names the largest expense with its share of revenue and totals what customers owe', () => {
    const pnl = pnlStatement({ ...EMPTY_PNL, revenue: 100_000, cogs: 50_000, fuel: 3_000, overhead: 12_000 })
    const customers = [customer('A', 60_000, 25_000), customer('B', 40_000), customer('C', 0, 5_000)]
    const insights = buildInsights(pnl, [], customers, byName)
    expect(insights.find((i) => i.key === 'biggestExpense')).toMatchObject({ amount: 12_000, pctBps: 1200, names: ['overhead'] })
    expect(insights.find((i) => i.key === 'owed')).toMatchObject({ count: 2, amount: 30_000, names: ['A', 'C'] })
    expect(insights.find((i) => i.key === 'topCustomer')).toMatchObject({ pctBps: 6000, names: ['A'] })
  })

  it('says when nothing was sold', () => {
    expect(buildInsights(pnlStatement(EMPTY_PNL), [], [], byName).map((i) => i.key)).toEqual(['noSales'])
  })
})
