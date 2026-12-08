import { describe, expect, it } from 'vitest'
import {
  landedUnitCost,
  priceChangeBps,
  purchasePayableMinor,
  purchaseTotals,
  unitCostToPrice,
  unitPriceToUsd,
  weightedAverageCost,
} from './money'
import { suggestedReorderQty } from './qty'

// The same figures as supabase/tests/0006_purchasing.test.sql, so client and server agree.
describe('purchase order totals', () => {
  it('adds goods and landed costs', () => {
    expect(
      purchaseTotals(
        [
          { qty: 200, unitPriceMinor: 19_000 },
          { qty: 10, unitPriceMinor: 40_000 },
        ],
        252_000,
        'KHR',
        4100,
      ),
    ).toEqual({
      subtotalMinor: 4_200_000,
      landedMinor: 252_000,
      roundingMinor: 0,
      totalMinor: 4_452_000,
      totalBaseCents: 108_585,
    })
  })

  it('rounds a riel total to the nearest ៛100 and keeps the difference', () => {
    const totals = purchaseTotals([{ qty: 0.333, unitPriceMinor: 40_000 }], 0, 'KHR', 4100)
    expect(totals).toMatchObject({ subtotalMinor: 13_320, roundingMinor: -20, totalMinor: 13_300 })
  })

  it('does not round dollars', () => {
    expect(purchaseTotals([{ qty: 3, unitPriceMinor: 333 }], 50, 'USD', 4100)).toMatchObject({
      totalMinor: 1049,
      roundingMinor: 0,
      totalBaseCents: 1049,
    })
  })
})

describe('landed unit cost (docs/database.md §5.2)', () => {
  it('spreads landed costs by value and converts with the PO rate', () => {
    expect(landedUnitCost(19_000, 'KHR', 4100, 4_200_000, 252_000)).toBe(4.9122)
    expect(landedUnitCost(40_000, 'KHR', 4100, 4_200_000, 252_000)).toBe(10.3415)
    expect(landedUnitCost(560, 'USD', 4100, 56_000, 2800)).toBe(5.88)
  })

  it('is the buying price when there are no landed costs', () => {
    expect(landedUnitCost(480, 'USD', 4100, 48_000, 0)).toBe(4.8)
    expect(unitPriceToUsd(19_000, 'KHR', 4100)).toBe(4.6341)
    expect(unitPriceToUsd(40_000, 'KHR', 4100)).toBe(9.7561)
  })

  it('shares out the whole landed cost across the lines', () => {
    // 200 × 4.9122 + 10 × 10.3415 ≈ (4,200,000 + 252,000) / 4100 = 1,085.85
    const total = 200 * landedUnitCost(19_000, 'KHR', 4100, 4_200_000, 252_000) +
      10 * landedUnitCost(40_000, 'KHR', 4100, 4_200_000, 252_000)
    expect(Math.abs(total - 1085.85)).toBeLessThan(0.02)
  })
})

describe('weighted average cost (docs/database.md §5.3)', () => {
  it('weights the old average with the stock on hand', () => {
    expect(weightedAverageCost(100, 4.7, 150, 4.9122)).toBe(4.8273)
    expect(weightedAverageCost(250, 4.8273, 55, 4.9122)).toBe(4.8426)
    expect(weightedAverageCost(305, 4.8426, 60, 4.8)).toBe(4.8356)
  })

  it('takes the new cost when nothing is on hand', () => {
    expect(weightedAverageCost(0, 9.5, 10, 10.3415)).toBe(10.3415)
    expect(weightedAverageCost(-5, 9.5, 10, 10.3415)).toBe(10.3415)
  })

  it('handles fractional quantities', () => {
    // (2.5 × 9.5 + 0.5 × 12.5) / 3 = 10.0
    expect(weightedAverageCost(2.5, 9.5, 0.5, 12.5)).toBe(10)
  })

  it('refuses a receipt without a quantity', () => {
    expect(() => weightedAverageCost(10, 1, 0, 1)).toThrow(RangeError)
  })
})

describe('amount owed to the supplier', () => {
  const line = (qtyOrdered: number, qtyReceived: number, qtyCancelled: number, unitPriceMinor: number) => ({
    qtyOrdered,
    qtyReceived,
    qtyCancelled,
    unitPriceMinor,
  })

  it('is the ordered total while goods are still expected', () => {
    expect(purchasePayableMinor([line(200, 150, 0, 19_000), line(10, 10, 0, 40_000)], 252_000, 'KHR')).toBe(4_452_000)
  })

  it('bills extra units', () => {
    expect(purchasePayableMinor([line(200, 205, 0, 19_000), line(10, 10, 0, 40_000)], 252_000, 'KHR')).toBe(4_547_000)
  })

  it('drops units cancelled by close short', () => {
    expect(purchasePayableMinor([line(100, 60, 40, 480)], 0, 'USD')).toBe(28_800)
  })
})

describe('buying prices', () => {
  it('turns the last buying price into a PO unit price', () => {
    expect(unitCostToPrice(4.7, 'USD', 4100)).toBe(470)
    expect(unitCostToPrice(4.7, 'KHR', 4100)).toBe(19_300) // 19,270 → ៛100 step
    expect(unitCostToPrice(0.06, 'KHR', 4100)).toBe(200) // 246 → ៛200
  })

  it('measures a price change against the last price (FR-PO2)', () => {
    expect(priceChangeBps(4.85, 4.7)).toBe(319)
    expect(priceChangeBps(4.7, 4.7)).toBe(0)
    expect(priceChangeBps(4.5, 4.7)).toBe(-426)
    expect(priceChangeBps(4.5, 0)).toBeNull()
  })
})

describe('suggested reorder quantity (FR-S5)', () => {
  it('is twice the reorder level minus what is on hand, rounded up', () => {
    expect(suggestedReorderQty(200, 150)).toBe(250)
    expect(suggestedReorderQty(30, 12.5)).toBe(48)
    expect(suggestedReorderQty(40, 25)).toBe(55)
  })

  it('is zero when stock already covers it', () => {
    expect(suggestedReorderQty(20, 40)).toBe(0)
    expect(suggestedReorderQty(0, 0)).toBe(0)
  })
})
