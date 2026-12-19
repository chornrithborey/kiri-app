import { profitMarginBps } from '@/lib/money'
import type { TripReportRow } from '@/lib/reports'
import { TOP_COUNT } from './insights'

// Delivery insights (FR-R7): what the trips of a period carried and cost. Pure functions over
// profit_by_trip rows (0013_trip_report.sql); all money is USD cents. A cancelled trip counts
// only as cancelled (and in what it still cost); everything else is over the other trips.

/** Above this share of the sales it carried, a trip's cost is flagged. */
export const HIGH_TRIP_COST_BPS = 1000

const active = (rows: readonly TripReportRow[]): TripReportRow[] => rows.filter((row) => row.status !== 'cancelled')

/** Trip costs per tonne, or null without a load (or with a product weight missing on every trip). */
function perTonne(rows: readonly TripReportRow[]): number | null {
  const weighed = rows.filter((row) => row.loadKg > 0 && !row.weightMissing)
  const kg = weighed.reduce((sum, row) => sum + row.loadKg, 0)
  if (kg <= 0) return null
  return Math.round((weighed.reduce((sum, row) => sum + row.tripCost, 0) * 1000) / kg)
}

export interface TripSummary {
  /** Trips not cancelled. */
  trips: number
  delivered: number
  /** Scheduled or on the road. */
  open: number
  cancelled: number
  tripCost: number
  /** Sales carried on those trips. */
  revenue: number
  loadKg: number
  stops: number
  /** Orders reported "not delivered". */
  returned: number
  costPerTrip: number | null
  costPerTonne: number | null
  /** Trip costs as a share of the sales carried, basis points. */
  costShareBps: number | null
  /** What cancelled trips still cost (fuel already bought, …). */
  cancelledCost: number
}

export function summarizeTrips(rows: readonly TripReportRow[]): TripSummary {
  const live = active(rows)
  const sum = (pick: (row: TripReportRow) => number): number => live.reduce((total, row) => total + pick(row), 0)
  const tripCost = sum((row) => row.tripCost)
  const revenue = sum((row) => row.revenue)
  return {
    trips: live.length,
    delivered: live.filter((row) => row.status === 'delivered').length,
    open: live.filter((row) => row.status !== 'delivered').length,
    cancelled: rows.length - live.length,
    tripCost,
    revenue,
    loadKg: sum((row) => row.loadKg),
    stops: sum((row) => row.stops),
    returned: rows.reduce((total, row) => total + row.returned, 0),
    costPerTrip: live.length > 0 ? Math.round(tripCost / live.length) : null,
    costPerTonne: perTonne(live),
    costShareBps: profitMarginBps(tripCost, revenue),
    cancelledCost: rows.filter((row) => row.status === 'cancelled').reduce((total, row) => total + row.tripCost, 0),
  }
}

export interface TripGroup {
  key: string
  name: string
  trips: number
  stops: number
  tripCost: number
  revenue: number
  loadKg: number
  returned: number
  costPerTrip: number
  costShareBps: number | null
}

/**
 * Trips grouped by destination, truck or driver, without cancelled trips. Sorted by trip
 * costs (or by number of trips), largest first.
 */
export function groupTrips(
  rows: readonly TripReportRow[],
  by: (row: TripReportRow) => { key: string; name: string },
  order: 'tripCost' | 'trips' = 'tripCost',
): TripGroup[] {
  const groups = new Map<string, TripGroup>()
  for (const row of active(rows)) {
    const { key, name } = by(row)
    const group = groups.get(key) ?? {
      key,
      name,
      trips: 0,
      stops: 0,
      tripCost: 0,
      revenue: 0,
      loadKg: 0,
      returned: 0,
      costPerTrip: 0,
      costShareBps: null,
    }
    group.trips += 1
    group.stops += row.stops
    group.tripCost += row.tripCost
    group.revenue += row.revenue
    group.loadKg += row.loadKg
    group.returned += row.returned
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      costPerTrip: Math.round(group.tripCost / group.trips),
      costShareBps: profitMarginBps(group.tripCost, group.revenue),
    }))
    .sort((a, b) => b[order] - a[order] || b.tripCost - a.tripCost || a.name.localeCompare(b.name))
}

export interface CostlyTrip extends TripReportRow {
  costShareBps: number
}

/** Trips whose costs were the largest share of the sales they carried, worst first. */
export function costliestTrips(rows: readonly TripReportRow[], count = TOP_COUNT): CostlyTrip[] {
  return active(rows)
    .filter((row) => row.revenue > 0 && row.tripCost > 0)
    .map((row) => ({ ...row, costShareBps: profitMarginBps(row.tripCost, row.revenue) ?? 0 }))
    .sort((a, b) => b.costShareBps - a.costShareBps || b.tripCost - a.tripCost)
    .slice(0, count)
}

export interface TripFinding {
  key: 'noTrips' | 'noCost' | 'highCost' | 'returned' | 'estimate' | 'cancelledCost' | 'weightMissing' | 'busiestPlace'
  tone: 'good' | 'warn' | 'info'
  count?: number
  amount?: number
  pctBps?: number
  /** Trip numbers, or a place name. */
  names?: string[]
}

/**
 * Delivery findings, most important first: trips with no costs entered (the P&L looks better
 * than it is), trips that cost a lot for what they carried, orders that came back, costs still
 * estimated, cancelled trips that cost money, and where most of the trip money goes.
 */
export function buildTripFindings(rows: readonly TripReportRow[], place: (row: TripReportRow) => string): TripFinding[] {
  const found: TripFinding[] = []
  const live = active(rows)
  if (rows.length === 0) found.push({ key: 'noTrips', tone: 'info' })

  const noCost = live.filter((row) => row.status === 'delivered' && row.tripCost === 0)
  if (noCost.length > 0) {
    found.push({ key: 'noCost', tone: 'warn', count: noCost.length, names: noCost.map((row) => row.number) })
  }

  const high = costliestTrips(live, live.length).filter((row) => row.costShareBps > HIGH_TRIP_COST_BPS)
  if (high.length > 0) {
    found.push({
      key: 'highCost',
      tone: 'warn',
      count: high.length,
      pctBps: HIGH_TRIP_COST_BPS,
      names: high.map((row) => row.number),
    })
  }

  const back = rows.filter((row) => row.returned > 0)
  if (back.length > 0) {
    found.push({
      key: 'returned',
      tone: 'warn',
      count: back.reduce((sum, row) => sum + row.returned, 0),
      names: back.map((row) => row.number),
    })
  }

  const estimated = live.filter((row) => row.hasEstimate)
  if (estimated.length > 0) {
    found.push({ key: 'estimate', tone: 'info', count: estimated.length, names: estimated.map((row) => row.number) })
  }

  const cancelled = rows.filter((row) => row.status === 'cancelled' && row.tripCost > 0)
  if (cancelled.length > 0) {
    found.push({
      key: 'cancelledCost',
      tone: 'warn',
      count: cancelled.length,
      amount: cancelled.reduce((sum, row) => sum + row.tripCost, 0),
      names: cancelled.map((row) => row.number),
    })
  }

  const unweighed = live.filter((row) => row.weightMissing)
  if (unweighed.length > 0) {
    found.push({ key: 'weightMissing', tone: 'info', count: unweighed.length, names: unweighed.map((row) => row.number) })
  }

  const places = groupTrips(live, (row) => ({ key: row.provinceCode ?? '', name: place(row) }))
  const total = places.reduce((sum, group) => sum + group.tripCost, 0)
  const first = places[0]
  if (places.length > 1 && first && first.tripCost > 0) {
    found.push({
      key: 'busiestPlace',
      tone: 'info',
      count: first.trips,
      amount: first.tripCost,
      pctBps: profitMarginBps(first.tripCost, total) ?? undefined,
      names: [first.name],
    })
  }
  return found
}
