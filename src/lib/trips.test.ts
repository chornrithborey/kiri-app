import { describe, expect, it } from 'vitest'
import { allocateByShare, profitMarginBps } from './money'
import { formatWeight, loadKg, summarizeTrip, type TripOrderInput } from './trips'

describe('allocateByShare (largest remainder)', () => {
  it('adds up exactly and gives leftover cents to the largest remainders', () => {
    // 4,333 over 5 : 3 : 2 → 2166.5, 1299.9, 866.6
    const shares = allocateByShare(4333, [
      { key: 'a', share: 5n },
      { key: 'b', share: 3n },
      { key: 'c', share: 2n },
    ])
    expect([...shares.entries()]).toEqual([
      ['a', 2166],
      ['b', 1300],
      ['c', 867],
    ])
  })

  it('breaks remainder ties by the smallest key', () => {
    const shares = allocateByShare(100, [
      { key: 'c', share: 1n },
      { key: 'a', share: 1n },
      { key: 'b', share: 1n },
    ])
    expect(shares.get('a')).toBe(34)
    expect(shares.get('b')).toBe(33)
    expect(shares.get('c')).toBe(33)
  })

  it('always sums to the amount', () => {
    for (const amount of [0, 1, 7, 99, 12_345, 987_654_321]) {
      const shares = allocateByShare(amount, [
        { key: '1', share: 3_500_000_000n },
        { key: '2', share: 1n },
        { key: '3', share: 777n },
        { key: '4', share: 0n },
      ])
      expect([...shares.values()].reduce((a, b) => a + b, 0)).toBe(amount)
      expect(shares.get('4')).toBe(0)
    }
  })

  it('gives nothing when there is nothing to share by', () => {
    expect([...allocateByShare(500, [{ key: 'a', share: 0n }]).values()]).toEqual([0])
    expect(allocateByShare(500, []).size).toBe(0)
  })

  it('rejects negative input', () => {
    expect(() => allocateByShare(-1, [])).toThrow(RangeError)
    expect(() => allocateByShare(1, [{ key: 'a', share: -1n }])).toThrow(RangeError)
  })
})

describe('profitMarginBps', () => {
  it('is profit over revenue in basis points', () => {
    expect(profitMarginBps(6917, 65_800)).toBe(1051)
    expect(profitMarginBps(-500, 10_000)).toBe(-500)
    expect(profitMarginBps(100, 0)).toBeNull()
  })
})

// The same trip as supabase/tests/0005_deliveries.test.sql: cement 50 kg/bag at $4.70,
// sand 1,500 kg/m³ at $9.50; trip cost $43.33.
const cement = (qty: number): TripOrderInput['lines'][number] => ({ qty, weightKg: 50, unitCostUsd: 4.7 })
const sand = (qty: number): TripOrderInput['lines'][number] => ({ qty, weightKg: 1500, unitCostUsd: 9.5 })
const orders: TripOrderInput[] = [
  { invoiceId: '01', revenueBaseCents: 56_000, lines: [cement(100)] },
  { invoiceId: '02', revenueBaseCents: 2_800, lines: [sand(2)] },
  { invoiceId: '03', revenueBaseCents: 7_000, lines: [cement(10), sand(1)] },
]

describe('summarizeTrip', () => {
  it('shares trip costs by load weight (decision D2) and matches the SQL view', () => {
    const trip = summarizeTrip(orders, 4333)
    expect(trip.method).toBe('weight')
    expect(trip.orders.map((o) => o.loadKg)).toEqual([5000, 3000, 2000])
    expect(trip.orders.map((o) => o.allocBaseCents)).toEqual([2166, 1300, 867])
    expect(trip.orders.map((o) => o.cogsBaseCents)).toEqual([47_000, 1_900, 5_650])
    expect(trip.orders.map((o) => o.profitBaseCents)).toEqual([6_834, -400, 483])
    expect(trip).toMatchObject({
      loadKg: 10_000,
      revenueBaseCents: 65_800,
      cogsBaseCents: 54_550,
      tripCostBaseCents: 4_333,
      profitBaseCents: 6_917,
      marginBps: 1051,
    })
  })

  it('invoice profits add up to the trip profit', () => {
    const trip = summarizeTrip(orders, 4333)
    expect(trip.orders.reduce((sum, o) => sum + (o.profitBaseCents ?? 0), 0)).toBe(trip.profitBaseCents)
  })

  it('falls back to revenue share when a product has no weight (FR-D13)', () => {
    const trip = summarizeTrip(
      [
        { invoiceId: '01', revenueBaseCents: 7_500, lines: [{ qty: 1, weightKg: 0, unitCostUsd: 1 }] },
        { invoiceId: '02', revenueBaseCents: 2_500, lines: [sand(1)] },
      ],
      1000,
    )
    expect(trip.method).toBe('revenue_fallback')
    expect(trip.orders.map((o) => o.allocBaseCents)).toEqual([750, 250])
  })

  it('hides cost and profit when costs are not visible', () => {
    const trip = summarizeTrip(
      [{ invoiceId: '01', revenueBaseCents: null, lines: [{ qty: 4, weightKg: 50, unitCostUsd: null }] }],
      900,
    )
    expect(trip.loadKg).toBe(200)
    expect(trip.cogsBaseCents).toBeNull()
    expect(trip.profitBaseCents).toBeNull()
    expect(trip.orders[0]?.allocBaseCents).toBe(900)
  })

  it('handles fractional quantities and weights without float drift', () => {
    expect(loadKg([{ qty: 0.1, weightKg: 10.7 }, { qty: 0.2, weightKg: 10.7 }])).toBe(3.21)
  })
})

describe('formatWeight', () => {
  it('shows kg below a tonne and tonnes above', () => {
    expect(formatWeight(840)).toBe('840 kg')
    expect(formatWeight(10.7)).toBe('10.7 kg')
    expect(formatWeight(1000)).toBe('1.0 t')
    expect(formatWeight(27_800)).toBe('27.8 t')
  })
})
