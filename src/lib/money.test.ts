import { describe, expect, it } from 'vitest'
import {
  formatUsdCompact,
  amountToSettle,
  convertMoney,
  convertUnitPrice,
  costOfGoodsCents,
  formatEquivalent,
  formatMoney,
  formatPercentBps,
  fromBaseCents,
  invoiceStatusFor,
  invoiceTotals,
  lineTotalMinor,
  marginBps,
  moneyToInput,
  overpayTolerance,
  paymentInInvoiceCurrency,
  parseMoneyInput,
  parseUnitCost,
  roundKhr,
  roundToStep,
  toBaseCents,
  unitCostToCents,
} from './money'

// The conversion cases mirror supabase/tests/0001_core.test.sql so SQL and TS stay in step.
describe('toBaseCents', () => {
  it('leaves USD unchanged', () => {
    expect(toBaseCents(12345, 'USD', 4100)).toBe(12345)
  })
  it('converts KHR to USD cents', () => {
    expect(toBaseCents(410_000, 'KHR', 4100)).toBe(10_000)
    expect(toBaseCents(5_061_700, 'KHR', 4100)).toBe(123_456)
  })
  it('rounds half up', () => {
    expect(toBaseCents(205, 'KHR', 4100)).toBe(5) // exactly 5.00
    expect(toBaseCents(185, 'KHR', 4100)).toBe(5) // 4.51
    expect(toBaseCents(204, 'KHR', 4100)).toBe(5) // 4.98
    expect(toBaseCents(20, 'KHR', 4100)).toBe(0) // 0.49
  })
  it('handles rates with decimals', () => {
    expect(toBaseCents(4_105_500, 'KHR', 4105.5)).toBe(100_000)
  })
  it('rounds negative amounts away from zero', () => {
    expect(toBaseCents(-205, 'KHR', 4100)).toBe(-5)
  })
  it('rejects non-integers and bad rates', () => {
    expect(() => toBaseCents(1.5, 'KHR', 4100)).toThrow(RangeError)
    expect(() => toBaseCents(100, 'KHR', 0)).toThrow(RangeError)
    expect(() => toBaseCents(100, 'KHR', Number.NaN)).toThrow(RangeError)
  })
})

describe('fromBaseCents', () => {
  it('leaves USD unchanged', () => {
    expect(fromBaseCents(999, 'USD', 4100)).toBe(999)
  })
  it('converts USD cents to KHR', () => {
    expect(fromBaseCents(10_000, 'KHR', 4100)).toBe(410_000)
    expect(fromBaseCents(1, 'KHR', 4150)).toBe(42) // 41.5 → 42
    expect(fromBaseCents(1, 'KHR', 4100)).toBe(41)
  })
})

describe('convertMoney', () => {
  it('is a no-op for the same currency', () => {
    const m = { amountMinor: 500, currency: 'USD' } as const
    expect(convertMoney(m, 'USD', 4100)).toBe(m)
  })
  it('converts both ways', () => {
    expect(convertMoney({ amountMinor: 560, currency: 'USD' }, 'KHR', 4100)).toEqual({
      amountMinor: 22_960,
      currency: 'KHR',
    })
    expect(convertMoney({ amountMinor: 23_000, currency: 'KHR' }, 'USD', 4100)).toEqual({
      amountMinor: 561,
      currency: 'USD',
    })
  })
})

describe('KHR rounding (D3)', () => {
  it('rounds to the nearest ៛100, half up', () => {
    expect(roundToStep(12_349)).toBe(12_300)
    expect(roundToStep(12_350)).toBe(12_400)
    expect(roundToStep(12_400)).toBe(12_400)
    expect(roundToStep(49)).toBe(0)
    expect(roundToStep(50)).toBe(100)
  })
  it('returns the rounding difference so totals reconcile', () => {
    expect(roundKhr(2_296_050)).toEqual({ totalMinor: 2_296_100, roundingMinor: 50 })
    expect(roundKhr(2_296_049)).toEqual({ totalMinor: 2_296_000, roundingMinor: -49 })
    expect(roundKhr(2_296_000)).toEqual({ totalMinor: 2_296_000, roundingMinor: 0 })
  })
  it('supports another step', () => {
    expect(roundToStep(1_250, 500)).toBe(1_500)
  })
})

describe('convertUnitPrice', () => {
  it('rounds KHR unit prices to ៛100', () => {
    expect(convertUnitPrice(560, 'USD', 'KHR', 4100)).toBe(23_000) // 22,960 → 23,000
    expect(convertUnitPrice(8, 'USD', 'KHR', 4100)).toBe(300) // 328 → 300
  })
  it('keeps USD exact to the cent', () => {
    expect(convertUnitPrice(23_000, 'KHR', 'USD', 4100)).toBe(561)
    expect(convertUnitPrice(560, 'USD', 'USD', 4100)).toBe(560)
  })
})

describe('formatMoney', () => {
  it('formats USD with 2 decimals and separators', () => {
    expect(formatMoney({ amountMinor: 123_456, currency: 'USD' })).toBe('$1,234.56')
    expect(formatMoney({ amountMinor: 5, currency: 'USD' })).toBe('$0.05')
    expect(formatMoney({ amountMinor: 0, currency: 'USD' })).toBe('$0.00')
    expect(formatMoney({ amountMinor: 100_000_000, currency: 'USD' })).toBe('$1,000,000.00')
  })
  it('formats KHR as whole riel', () => {
    expect(formatMoney({ amountMinor: 5_061_700, currency: 'KHR' })).toBe('៛5,061,700')
    expect(formatMoney({ amountMinor: 900, currency: 'KHR' })).toBe('៛900')
  })
  it('formats negatives', () => {
    expect(formatMoney({ amountMinor: -150, currency: 'USD' })).toBe('-$1.50')
    expect(formatMoney({ amountMinor: -4_100, currency: 'KHR' })).toBe('-៛4,100')
  })
  it('shows the other-currency equivalent', () => {
    expect(formatEquivalent({ amountMinor: 2_522_300, currency: 'KHR' }, 4100)).toBe('≈ $615.20')
    expect(formatEquivalent({ amountMinor: 61_521, currency: 'USD' }, 4100)).toBe('≈ ៛2,522,400')
  })
})

describe('parseMoneyInput', () => {
  it('parses USD', () => {
    expect(parseMoneyInput('12.5', 'USD')).toBe(1250)
    expect(parseMoneyInput('1,234.56', 'USD')).toBe(123_456)
    expect(parseMoneyInput('.5', 'USD')).toBe(50)
    expect(parseMoneyInput('7', 'USD')).toBe(700)
    expect(parseMoneyInput('7.', 'USD')).toBe(700)
  })
  it('parses KHR as whole riel', () => {
    expect(parseMoneyInput('5,000', 'KHR')).toBe(5000)
    expect(parseMoneyInput('5000.5', 'KHR')).toBeNull()
  })
  it('rejects invalid input', () => {
    expect(parseMoneyInput('', 'USD')).toBeNull()
    expect(parseMoneyInput('.', 'USD')).toBeNull()
    expect(parseMoneyInput('1.234', 'USD')).toBeNull()
    expect(parseMoneyInput('-1', 'USD')).toBeNull()
    expect(parseMoneyInput('abc', 'USD')).toBeNull()
  })
  it('round-trips with moneyToInput', () => {
    expect(moneyToInput(1250, 'USD')).toBe('12.50')
    expect(moneyToInput(5, 'USD')).toBe('0.05')
    expect(moneyToInput(5000, 'KHR')).toBe('5000')
    expect(parseMoneyInput(moneyToInput(123_456, 'USD'), 'USD')).toBe(123_456)
  })
})

describe('unit cost and margin', () => {
  it('parses unit costs with up to 4 decimals', () => {
    expect(parseUnitCost('4.7')).toBe(4.7)
    expect(parseUnitCost('0.0625')).toBe(0.0625)
    expect(parseUnitCost('12')).toBe(12)
    expect(parseUnitCost('1.23456')).toBeNull()
    expect(parseUnitCost('')).toBeNull()
  })
  it('converts unit cost to cents for display', () => {
    expect(unitCostToCents(4.7)).toBe(470)
    expect(unitCostToCents(0.0625)).toBe(6)
    expect(unitCostToCents(0.065)).toBe(7)
  })
  it('computes margin in basis points', () => {
    expect(marginBps(560, 4.7)).toBe(1607) // (5.60 − 4.70) / 5.60 = 16.07%
    expect(marginBps(1000, 8.5)).toBe(1500)
    expect(marginBps(500, 6)).toBe(-2000) // below cost
    expect(marginBps(8, 0.06)).toBe(2500)
    expect(marginBps(0, 1)).toBeNull()
  })
  it('formats basis points as a percentage', () => {
    expect(formatPercentBps(1607)).toBe('16.1%')
    expect(formatPercentBps(1500)).toBe('15.0%')
    expect(formatPercentBps(-2000)).toBe('-20.0%')
    expect(formatPercentBps(4)).toBe('0.0%')
  })
})

// Cases mirror supabase/tests/0003_sales.test.sql.
describe('invoice totals', () => {
  it('rounds line totals half up', () => {
    expect(lineTotalMinor(10, 560)).toBe(5600)
    expect(lineTotalMinor(2.5, 57_400)).toBe(143_500)
    expect(lineTotalMinor(0.125, 100)).toBe(13) // 12.5 → 13
    expect(lineTotalMinor(1.005, 999)).toBe(1004) // 1003.995
    expect(lineTotalMinor(0.3, 1000)).toBe(300) // no float drift
  })
  it('USD invoice: no rounding', () => {
    expect(invoiceTotals([{ qty: 10, unitPriceMinor: 560 }], 100, 'USD', 4100)).toEqual({
      subtotalMinor: 5600,
      discountMinor: 100,
      roundingMinor: 0,
      totalMinor: 5500,
      totalBaseCents: 5500,
    })
  })
  it('KHR invoice: total rounded to ៛100 with the difference kept', () => {
    const lines = [
      { qty: 3, unitPriceMinor: 23_000 },
      { qty: 2.5, unitPriceMinor: 57_400 },
    ]
    expect(invoiceTotals(lines, 1250, 'KHR', 4100)).toEqual({
      subtotalMinor: 212_500,
      discountMinor: 1250,
      roundingMinor: 50,
      totalMinor: 211_300,
      totalBaseCents: 5154,
    })
    expect(invoiceTotals(lines, 1260, 'KHR', 4100)).toMatchObject({ roundingMinor: -40, totalMinor: 211_200 })
  })
})

describe('payments', () => {
  it('counts a payment in the invoice currency', () => {
    expect(paymentInInvoiceCurrency({ amountMinor: 2000, currency: 'USD' }, 'USD', 4100)).toBe(2000)
    expect(paymentInInvoiceCurrency({ amountMinor: 2000, currency: 'USD' }, 'KHR', 4100)).toBe(82_000)
    expect(paymentInInvoiceCurrency({ amountMinor: 1935, currency: 'USD' }, 'KHR', 4100)).toBe(79_300) // 79,335
    expect(paymentInInvoiceCurrency({ amountMinor: 143_500, currency: 'KHR' }, 'USD', 4100)).toBe(3500)
    expect(paymentInInvoiceCurrency({ amountMinor: 50_000, currency: 'KHR' }, 'KHR', 4100)).toBe(50_000)
  })
  it('derives the status from total and paid', () => {
    expect(invoiceStatusFor(5500, 0)).toBe('unpaid')
    expect(invoiceStatusFor(5500, 2000)).toBe('partial')
    expect(invoiceStatusFor(5500, 5500)).toBe('paid')
    expect(invoiceStatusFor(5500, 5502)).toBe('paid')
    expect(invoiceStatusFor(0, 0)).toBe('paid')
  })
  it('suggests the amount that clears a balance in either currency', () => {
    expect(amountToSettle(3500, 'USD', 'USD', 4100)).toBe(3500)
    expect(amountToSettle(3500, 'USD', 'KHR', 4100)).toBe(143_500)
    expect(amountToSettle(1234, 'USD', 'KHR', 4100)).toBe(50_600) // 50,594 → up to 50,600
    expect(amountToSettle(79_300, 'KHR', 'USD', 4100)).toBe(1934)
    expect(amountToSettle(0, 'USD', 'KHR', 4100)).toBe(0)
  })
  it('the suggested amount always settles and stays within the tolerance', () => {
    for (const balance of [1, 7, 99, 1234, 5154, 99_999]) {
      const riel = amountToSettle(balance, 'USD', 'KHR', 4100)
      const counted = paymentInInvoiceCurrency({ amountMinor: riel, currency: 'KHR' }, 'USD', 4100)
      expect(riel % 100).toBe(0)
      expect(counted - balance).toBeLessThanOrEqual(overpayTolerance('USD', 4100))
    }
    for (const balance of [100, 79_300, 211_300]) {
      const cents = amountToSettle(balance, 'KHR', 'USD', 4100)
      const counted = paymentInInvoiceCurrency({ amountMinor: cents, currency: 'USD' }, 'KHR', 4100)
      expect(counted).toBe(balance)
    }
  })
})

describe('costOfGoodsCents', () => {
  it('sums qty × unit cost and rounds once', () => {
    expect(costOfGoodsCents([{ qty: 10, unitCostUsd: 4.7 }])).toBe(4700)
    expect(costOfGoodsCents([{ qty: 2.5, unitCostUsd: 9.5 }, { qty: 3, unitCostUsd: 4.7 }])).toBe(3785)
    expect(costOfGoodsCents([{ qty: 1, unitCostUsd: 0.0625 }, { qty: 1, unitCostUsd: 0.0625 }])).toBe(13) // 12.5 → 13
    expect(costOfGoodsCents([])).toBe(0)
  })
})

describe('formatUsdCompact (chart axes)', () => {
  it.each([
    [0, '$0'],
    [85_000, '$850'],
    [99_900, '$999'],
    [100_000, '$1K'],
    [150_000, '$1.5K'],
    [1_234_567, '$12.3K'],
    [25_000_000, '$250K'],
    [99_996_000, '$1M'],
    [120_000_000, '$1.2M'],
    [-50_000, '-$500'],
    [-250_000, '-$2.5K'],
  ])('%i cents → %s', (cents, text) => {
    expect(formatUsdCompact(cents)).toBe(text)
  })

  it('rejects non-integer amounts', () => {
    expect(() => formatUsdCompact(1.5)).toThrow()
  })
})
