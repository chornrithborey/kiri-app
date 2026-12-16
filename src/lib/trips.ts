import type { TFunction } from 'i18next'
import type { LocalDeliveryFailure } from './db/schema'
import { allocateByShare, costOfGoodsCents, profitMarginBps } from './money'

/**
 * Trip figures (FR-D3, FR-D7, FR-D12, FR-D13): load weight, cost of materials, the share of
 * trip expenses each invoice carries, and profit. Everything is in USD cents and integer
 * maths. Mirrors the views invoice_trip_allocation and delivery_profit in
 * supabase/migrations/0005_deliveries.sql.
 */

export interface TripLineInput {
  qty: number
  /** Load weight per unit in kg; 0 or less means the product has no weight. */
  weightKg: number
  /** USD per unit; null when the user may not see costs. */
  unitCostUsd: number | null
}

export interface TripOrderInput {
  invoiceId: string
  /** Invoice total in USD cents; null when the user cannot see the invoice. */
  revenueBaseCents: number | null
  lines: readonly TripLineInput[]
}

export type AllocationMethod = 'weight' | 'revenue_fallback'

export interface TripOrder {
  invoiceId: string
  loadKg: number
  revenueBaseCents: number | null
  cogsBaseCents: number | null
  /** This invoice's share of the trip expenses. */
  allocBaseCents: number
  /** Revenue − cost of materials − share of trip expenses. */
  profitBaseCents: number | null
}

export interface TripSummary {
  orders: TripOrder[]
  loadKg: number
  revenueBaseCents: number | null
  cogsBaseCents: number | null
  tripCostBaseCents: number
  profitBaseCents: number | null
  marginBps: number | null
  /** revenue_fallback: a product on the trip has no weight, so costs follow revenue (FR-D13). */
  method: AllocationMethod
}

/** Exact integer load: thousandths of a unit × grams per unit. */
function loadUnits(lines: readonly TripLineInput[]): bigint {
  return lines.reduce(
    (sum, l) => sum + BigInt(Math.round(l.qty * 1000)) * BigInt(Math.round(Math.max(l.weightKg, 0) * 1000)),
    0n,
  )
}

/** Load in kg: Σ qty × weight per unit. */
export function loadKg(lines: readonly { qty: number; weightKg: number }[]): number {
  return Number(loadUnits(lines.map((l) => ({ ...l, unitCostUsd: null })))) / 1_000_000
}

function sumOrNull(values: readonly (number | null)[]): number | null {
  let total = 0
  for (const value of values) {
    if (value == null) return null
    total += value
  }
  return total
}

export function summarizeTrip(orders: readonly TripOrderInput[], tripCostBaseCents: number): TripSummary {
  const weightMissing = orders.some((o) => o.lines.some((l) => !(l.weightKg > 0)))
  const revenueKnown = orders.every((o) => o.revenueBaseCents != null)
  const method: AllocationMethod = weightMissing ? 'revenue_fallback' : 'weight'

  const units = orders.map((o) => loadUnits(o.lines))
  const shares = allocateByShare(
    tripCostBaseCents,
    orders.map((o, index) => ({
      key: o.invoiceId,
      share:
        method === 'weight'
          ? (units[index] ?? 0n)
          : revenueKnown
            ? BigInt(Math.max(o.revenueBaseCents ?? 0, 0))
            : 0n,
    })),
  )

  const rows = orders.map((o, index): TripOrder => {
    const costKnown = o.lines.every((l) => l.unitCostUsd != null)
    const cogs = costKnown
      ? costOfGoodsCents(o.lines.map((l) => ({ qty: l.qty, unitCostUsd: l.unitCostUsd ?? 0 })))
      : null
    const alloc = shares.get(o.invoiceId) ?? 0
    return {
      invoiceId: o.invoiceId,
      loadKg: Number(units[index] ?? 0n) / 1_000_000,
      revenueBaseCents: o.revenueBaseCents,
      cogsBaseCents: cogs,
      allocBaseCents: alloc,
      profitBaseCents: o.revenueBaseCents != null && cogs != null ? o.revenueBaseCents - cogs - alloc : null,
    }
  })

  const revenue = sumOrNull(rows.map((r) => r.revenueBaseCents))
  const cogs = sumOrNull(rows.map((r) => r.cogsBaseCents))
  const profit = revenue != null && cogs != null ? revenue - cogs - tripCostBaseCents : null
  return {
    orders: rows,
    loadKg: Number(units.reduce((sum, u) => sum + u, 0n)) / 1_000_000,
    revenueBaseCents: revenue,
    cogsBaseCents: cogs,
    tripCostBaseCents,
    profitBaseCents: profit,
    marginBps: profit != null && revenue != null ? profitMarginBps(profit, revenue) : null,
    method,
  }
}

/** 840 → "840 kg", 27800 → "27.8 t" (docs/design-system.md number formats). */
export function formatWeight(kg: number): string {
  if (kg < 1000) {
    const rounded = Math.round(kg * 10) / 10
    return `${rounded.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`
  }
  const tenths = Math.round(kg / 100)
  return `${(tenths / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t`
}

/** "Nobody there · gate locked": why an order came back (FR-D14). */
export function failureReason(failure: Pick<LocalDeliveryFailure, 'reason' | 'note'>, t: TFunction): string {
  // "Other" says nothing next to the note it requires.
  const reason = failure.reason === 'other' && failure.note ? null : t(`notDelivered.reason.${failure.reason}`)
  return [reason, failure.note].filter(Boolean).join(' · ')
}
