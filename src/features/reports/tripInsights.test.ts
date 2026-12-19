import { describe, expect, it } from 'vitest'
import type { TripReportRow } from '@/lib/reports'
import { buildTripFindings, costliestTrips, groupTrips, summarizeTrips } from './tripInsights'

const trip = (over: Partial<TripReportRow>): TripReportRow => ({
  deliveryId: over.number ?? 'id',
  number: 'DLV-1',
  date: '2026-12-10',
  status: 'delivered',
  truck: 'TRUCK A',
  driver: 'Dara',
  provinceCode: 'PNH',
  provinceEn: 'Phnom Penh',
  provinceKm: 'ភ្នំពេញ',
  invoices: 1,
  stops: 1,
  loadKg: 1000,
  weightMissing: false,
  revenue: 100_000,
  cogs: 80_000,
  tripCost: 5_000,
  hasEstimate: false,
  returned: 0,
  ...over,
})
const place = (row: TripReportRow): string => row.provinceEn ?? 'none'

describe('summarizeTrips', () => {
  it('adds up the trips that ran and counts cancelled ones apart', () => {
    const sum = summarizeTrips([
      trip({ number: 'DLV-1', tripCost: 6_000, revenue: 100_000, loadKg: 2000, stops: 2 }),
      trip({ number: 'DLV-2', status: 'on_the_road', tripCost: 4_000, revenue: 50_000, loadKg: 500 }),
      trip({ number: 'DLV-3', status: 'cancelled', tripCost: 1_500, revenue: 0, invoices: 0, stops: 0, loadKg: 0 }),
    ])
    expect(sum).toMatchObject({
      trips: 2,
      delivered: 1,
      open: 1,
      cancelled: 1,
      tripCost: 10_000,
      revenue: 150_000,
      loadKg: 2500,
      stops: 3,
      costPerTrip: 5_000,
      costShareBps: 667,
      cancelledCost: 1_500,
    })
    // $100 over 2.5 t = $40 a tonne.
    expect(sum.costPerTonne).toBe(4_000)
  })

  it('leaves trips with a missing weight out of the cost per tonne', () => {
    const sum = summarizeTrips([
      trip({ tripCost: 3_000, loadKg: 1000 }),
      trip({ number: 'DLV-2', tripCost: 9_000, loadKg: 10, weightMissing: true }),
    ])
    expect(sum.costPerTonne).toBe(3_000)
  })

  it('has no averages without trips', () => {
    const sum = summarizeTrips([])
    expect(sum.costPerTrip).toBeNull()
    expect(sum.costPerTonne).toBeNull()
    expect(sum.costShareBps).toBeNull()
  })
})

describe('groupTrips', () => {
  const rows = [
    trip({ number: 'DLV-1', tripCost: 2_000, revenue: 40_000 }),
    trip({ number: 'DLV-2', tripCost: 3_000, revenue: 60_000 }),
    trip({ number: 'DLV-3', provinceCode: 'KEP', provinceEn: 'Kep', tripCost: 8_000, revenue: 50_000, truck: 'TRUCK B' }),
    trip({ number: 'DLV-4', provinceCode: 'KEP', provinceEn: 'Kep', status: 'cancelled', tripCost: 1_000 }),
  ]

  it('groups by destination, costliest first, without cancelled trips', () => {
    const groups = groupTrips(rows, (row) => ({ key: row.provinceCode ?? '', name: place(row) }))
    expect(groups.map((g) => [g.name, g.trips, g.tripCost, g.costPerTrip, g.costShareBps])).toEqual([
      ['Kep', 1, 8_000, 8_000, 1600],
      ['Phnom Penh', 2, 5_000, 2_500, 500],
    ])
  })

  it('can sort by number of trips', () => {
    const groups = groupTrips(rows, (row) => ({ key: row.truck, name: row.truck }), 'trips')
    expect(groups.map((g) => [g.name, g.trips])).toEqual([
      ['TRUCK A', 2],
      ['TRUCK B', 1],
    ])
  })
})

describe('costliestTrips', () => {
  it('ranks by trip costs as a share of the sales carried, skipping trips without both', () => {
    const ranked = costliestTrips([
      trip({ number: 'DLV-1', tripCost: 5_000, revenue: 100_000 }),
      trip({ number: 'DLV-2', tripCost: 3_000, revenue: 20_000 }),
      trip({ number: 'DLV-3', tripCost: 0 }),
      trip({ number: 'DLV-4', revenue: 0 }),
      trip({ number: 'DLV-5', status: 'cancelled', tripCost: 9_000, revenue: 10_000 }),
    ])
    expect(ranked.map((row) => [row.number, row.costShareBps])).toEqual([
      ['DLV-2', 1500],
      ['DLV-1', 500],
    ])
  })
})

describe('buildTripFindings', () => {
  it('says so when there were no trips', () => {
    expect(buildTripFindings([], place)).toEqual([{ key: 'noTrips', tone: 'info' }])
  })

  it('flags missing costs, costly trips, returns, estimates, cancelled costs and missing weights in that order', () => {
    const found = buildTripFindings(
      [
        trip({ number: 'DLV-1', tripCost: 0 }),
        trip({ number: 'DLV-2', tripCost: 15_000, revenue: 100_000, returned: 2, hasEstimate: true }),
        trip({ number: 'DLV-3', status: 'scheduled', tripCost: 0, weightMissing: true }),
        trip({ number: 'DLV-4', status: 'cancelled', tripCost: 2_500 }),
      ],
      place,
    )
    expect(found.map((f) => f.key)).toEqual(['noCost', 'highCost', 'returned', 'estimate', 'cancelledCost', 'weightMissing'])
    // A trip that has not been delivered yet may not have its costs in.
    expect(found[0]).toMatchObject({ count: 1, names: ['DLV-1'] })
    expect(found[1]).toMatchObject({ count: 1, pctBps: 1000, names: ['DLV-2'] })
    expect(found[2]).toMatchObject({ count: 2, names: ['DLV-2'] })
    expect(found[4]).toMatchObject({ amount: 2_500, names: ['DLV-4'] })
  })

  it('names the destination that takes the most trip money when there are several', () => {
    const found = buildTripFindings(
      [
        trip({ number: 'DLV-1', tripCost: 1_000 }),
        trip({ number: 'DLV-2', provinceCode: 'KEP', provinceEn: 'Kep', tripCost: 3_000 }),
      ],
      place,
    )
    expect(found).toContainEqual({ key: 'busiestPlace', tone: 'info', count: 1, amount: 3_000, pctBps: 7500, names: ['Kep'] })
  })

  it('does not call a trip costly at exactly the limit', () => {
    const found = buildTripFindings([trip({ tripCost: 10_000, revenue: 100_000 })], place)
    expect(found.map((f) => f.key)).not.toContain('highCost')
  })
})
