import { describe, expect, it } from 'vitest'
import { bpsToPercent, centsToDecimal, toCsv } from './csv'
import { formatMoney } from './money'
import { inPeriod, isValidPeriod, presetPeriod, weekStart } from './periods'
import {
  discountsAndRounding,
  lineCogsCents,
  pnlStatement,
  sumPnl,
  type PnlDailyRow,
  type ProductProfitRow,
} from './reports'

describe('periods (weeks run Monday to Sunday)', () => {
  it('finds the Monday of a week', () => {
    expect(weekStart('2026-12-08')).toBe('2026-12-07') // a Tuesday
    expect(weekStart('2026-12-07')).toBe('2026-12-07') // a Monday
    expect(weekStart('2026-12-13')).toBe('2026-12-07') // a Sunday
    expect(weekStart('2027-01-01')).toBe('2026-12-28') // across a year end
  })

  it('gives whole weeks and months', () => {
    expect(presetPeriod('this_week', '2026-12-08')).toEqual({ from: '2026-12-07', to: '2026-12-13' })
    expect(presetPeriod('last_week', '2026-12-08')).toEqual({ from: '2026-11-30', to: '2026-12-06' })
    expect(presetPeriod('this_month', '2026-12-08')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(presetPeriod('last_month', '2026-12-08')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })

  it('handles January and leap years', () => {
    expect(presetPeriod('last_month', '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(presetPeriod('this_month', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(presetPeriod('last_month', '2027-03-31')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
  })

  it('checks custom ranges', () => {
    expect(isValidPeriod({ from: '2026-12-01', to: '2026-12-01' })).toBe(true)
    expect(isValidPeriod({ from: '2026-12-02', to: '2026-12-01' })).toBe(false)
    expect(isValidPeriod({ from: '', to: '2026-12-01' })).toBe(false)
    expect(inPeriod('2026-12-13', { from: '2026-12-07', to: '2026-12-13' })).toBe(true)
    expect(inPeriod('2026-12-14', { from: '2026-12-07', to: '2026-12-13' })).toBe(false)
  })
})

// The same March 2020 sample as supabase/tests/0008_reports.test.sql.
const march: PnlDailyRow[] = [
  { invoices: 2, revenue_base_cents: 58800, cogs_base_cents: 49900, fuel_base_cents: 0, loading_base_cents: 0, unloading_base_cents: 0, other_trip_base_cents: 0, overhead_base_cents: 3000 },
  { invoices: 0, revenue_base_cents: 0, cogs_base_cents: 0, fuel_base_cents: 2000, loading_base_cents: 0, unloading_base_cents: 1000, other_trip_base_cents: 0, overhead_base_cents: 0 },
  { invoices: 1, revenue_base_cents: 5500, cogs_base_cents: 4700, fuel_base_cents: 0, loading_base_cents: 0, unloading_base_cents: 0, other_trip_base_cents: 0, overhead_base_cents: 2000 },
]

describe('profit & loss (FR-R2)', () => {
  it('adds the days up and derives each line', () => {
    const pnl = pnlStatement(sumPnl(march))
    expect(pnl.invoices).toBe(3)
    expect(pnl.revenue).toBe(64300) // $643.00
    expect(pnl.cogs).toBe(54600) // $546.00
    expect(pnl.grossProfit).toBe(9700) // $97.00
    expect(pnl.tripCosts).toBe(3000) // fuel 20 + unloading 10
    expect(pnl.profitAfterDeliveries).toBe(6700)
    expect(pnl.overhead).toBe(5000)
    expect(pnl.expenses).toBe(8000)
    expect(pnl.netProfit).toBe(1700) // $17.00
    expect(pnl.grossMarginBps).toBe(1509) // 97 / 643
    expect(pnl.netMarginBps).toBe(264) // 17 / 643
    expect(pnl.cogsShareBps).toBe(8491)
  })

  it('has no margins without revenue and shows a loss as negative', () => {
    const pnl = pnlStatement(sumPnl([march[1] as PnlDailyRow]))
    expect(pnl.netProfit).toBe(-3000)
    expect(pnl.netMarginBps).toBeNull()
    expect(pnl.grossMarginBps).toBeNull()
    expect(formatMoney({ amountMinor: pnl.netProfit, currency: 'USD' })).toBe('-$30.00')
  })

  it('treats missing figures as zero', () => {
    expect(sumPnl([]).revenue).toBe(0)
    const empty: PnlDailyRow = {
      invoices: null,
      revenue_base_cents: null,
      cogs_base_cents: null,
      fuel_base_cents: null,
      loading_base_cents: null,
      unloading_base_cents: null,
      other_trip_base_cents: null,
      overhead_base_cents: null,
    }
    expect(pnlStatement(sumPnl([empty])).netProfit).toBe(0)
  })
})

describe('report lines', () => {
  it('costs a line like SQL line_cogs_cents()', () => {
    expect(lineCogsCents(100, 4.8)).toBe(48000)
    expect(lineCogsCents(2, 9.5)).toBe(1900)
    expect(lineCogsCents(2.5, 4.8273)).toBe(1207) // 12.06825 → 1206.825 cents
    expect(lineCogsCents(3, null)).toBe(0)
  })

  it('shows the gap between product revenue and P&L revenue as discounts and rounding', () => {
    const row = (revenue: number): ProductProfitRow => ({
      product_id: 'p',
      sku: null,
      name_en: 'x',
      name_km: null,
      unit: 'bag',
      qty: 1,
      revenue,
      cogs: 0,
      grossProfit: revenue,
      marginBps: null,
    })
    expect(discountsAndRounding(64300, [row(61625), row(2800)])).toBe(-125) // the ៛5,000 discount
    expect(discountsAndRounding(0, [])).toBe(0)
  })
})

describe('CSV export (FR-R5)', () => {
  it('quotes commas, quotes and line breaks, and ends rows with CRLF', () => {
    expect(toCsv([['Name', 'Amount'], ['Chan, Sok "Big"', 12.5], ['two\nlines', null]])).toBe(
      'Name,Amount\r\n"Chan, Sok ""Big""",12.5\r\n"two\nlines",\r\n',
    )
  })

  it('keeps Khmer text and defuses spreadsheet formulas', () => {
    expect(toCsv([['ស៊ីម៉ងត៍', '=SUM(A1:A9)', '-5 bags']])).toBe("ស៊ីម៉ងត៍,'=SUM(A1:A9),'-5 bags\r\n")
  })

  it('writes money and margins as plain numbers', () => {
    expect(centsToDecimal(64300)).toBe(643)
    expect(centsToDecimal(-1705)).toBe(-17.05)
    expect(toCsv([[centsToDecimal(-1705)]])).toBe('-17.05\r\n') // a negative number is not a formula
    expect(bpsToPercent(1509)).toBe(15.1)
    expect(bpsToPercent(null)).toBeNull()
  })
})
