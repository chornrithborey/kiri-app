import { profitMarginBps } from './money'
import type { Period } from './periods'
import { supabase } from './supabase'

// Profit reports (FR-R1..R4). All figures are USD cents, aggregated on the server
// (0008_reports.sql); this file only adds rows up and derives the lines of the P&L.
//   A sale counts on its invoice date; expenses count on their expense date.

/** Sums of pnl_daily over a period. */
export interface PnlTotals {
  invoices: number
  revenue: number
  cogs: number
  fuel: number
  loading: number
  unloading: number
  otherTrip: number
  overhead: number
}

export const EMPTY_PNL: PnlTotals = {
  invoices: 0,
  revenue: 0,
  cogs: 0,
  fuel: 0,
  loading: 0,
  unloading: 0,
  otherTrip: 0,
  overhead: 0,
}

export interface PnlDailyRow {
  invoices: number | null
  revenue_base_cents: number | null
  cogs_base_cents: number | null
  fuel_base_cents: number | null
  loading_base_cents: number | null
  unloading_base_cents: number | null
  other_trip_base_cents: number | null
  overhead_base_cents: number | null
}

export function sumPnl(rows: readonly PnlDailyRow[]): PnlTotals {
  const total = { ...EMPTY_PNL }
  for (const row of rows) {
    total.invoices += row.invoices ?? 0
    total.revenue += row.revenue_base_cents ?? 0
    total.cogs += row.cogs_base_cents ?? 0
    total.fuel += row.fuel_base_cents ?? 0
    total.loading += row.loading_base_cents ?? 0
    total.unloading += row.unloading_base_cents ?? 0
    total.otherTrip += row.other_trip_base_cents ?? 0
    total.overhead += row.overhead_base_cents ?? 0
  }
  return total
}

/** The lines of the profit & loss statement (FR-R2). Margins are basis points of revenue. */
export interface PnlStatement extends PnlTotals {
  grossProfit: number
  grossMarginBps: number | null
  tripCosts: number
  profitAfterDeliveries: number
  /** Trip costs + overhead. */
  expenses: number
  netProfit: number
  netMarginBps: number | null
  /** Cost of materials as a share of revenue. */
  cogsShareBps: number | null
}

export function pnlStatement(totals: PnlTotals): PnlStatement {
  const grossProfit = totals.revenue - totals.cogs
  const tripCosts = totals.fuel + totals.loading + totals.unloading + totals.otherTrip
  const profitAfterDeliveries = grossProfit - tripCosts
  const netProfit = profitAfterDeliveries - totals.overhead
  return {
    ...totals,
    grossProfit,
    grossMarginBps: profitMarginBps(grossProfit, totals.revenue),
    tripCosts,
    profitAfterDeliveries,
    expenses: tripCosts + totals.overhead,
    netProfit,
    netMarginBps: profitMarginBps(netProfit, totals.revenue),
    cogsShareBps: profitMarginBps(totals.cogs, totals.revenue),
  }
}

/** Mirrors SQL line_cogs_cents(): cost of one invoice line in USD cents. */
export function lineCogsCents(qty: number, unitCostUsd: number | null): number {
  return Math.round(qty * (unitCostUsd ?? 0) * 100)
}

export interface ProductProfitRow {
  product_id: string
  sku: string | null
  name_en: string
  name_km: string | null
  unit: string
  qty: number
  revenue: number
  cogs: number
  grossProfit: number
  marginBps: number | null
}

export interface CustomerProfitRow {
  customer_id: string
  name: string
  invoices: number
  revenue: number
  cogs: number
  trip: number
  net: number
  owed: number
}

/**
 * Line prices are before the invoice discount and KHR rounding, so product revenue differs
 * from P&L revenue by exactly that amount. Shown as its own row so the report adds up.
 */
export function discountsAndRounding(pnlRevenue: number, rows: readonly ProductProfitRow[]): number {
  return pnlRevenue - rows.reduce((sum, row) => sum + row.revenue, 0)
}

export class ReportError extends Error {
  constructor(public readonly code: 'forbidden' | 'offline' | 'generic') {
    super(code)
  }
}

const fail = (error: { code?: string | null }): never => {
  throw new ReportError(error.code === '42501' ? 'forbidden' : !error.code ? 'offline' : 'generic')
}

export async function fetchPnl(period: Period): Promise<PnlTotals> {
  const { data, error } = await supabase
    .from('pnl_daily')
    .select(
      'invoices,revenue_base_cents,cogs_base_cents,fuel_base_cents,loading_base_cents,' +
        'unloading_base_cents,other_trip_base_cents,overhead_base_cents',
    )
    .gte('day', period.from)
    .lte('day', period.to)
    .returns<PnlDailyRow[]>()
  if (error) return fail(error)
  return sumPnl(data ?? [])
}

export async function fetchProfitByProduct(period: Period): Promise<ProductProfitRow[]> {
  const { data, error } = await supabase.rpc('profit_by_product', { p_from: period.from, p_to: period.to })
  if (error) return fail(error)
  return (data ?? []).map((row) => {
    const grossProfit = row.revenue_base_cents - row.cogs_base_cents
    return {
      product_id: row.product_id,
      sku: row.sku,
      name_en: row.name_en,
      name_km: row.name_km,
      unit: row.unit,
      qty: Number(row.qty),
      revenue: row.revenue_base_cents,
      cogs: row.cogs_base_cents,
      grossProfit,
      marginBps: profitMarginBps(grossProfit, row.revenue_base_cents),
    }
  })
}

export async function fetchProfitByCustomer(period: Period): Promise<CustomerProfitRow[]> {
  const { data, error } = await supabase.rpc('profit_by_customer', { p_from: period.from, p_to: period.to })
  if (error) return fail(error)
  return (data ?? []).map((row) => ({
    customer_id: row.customer_id,
    name: row.name,
    invoices: row.invoices,
    revenue: row.revenue_base_cents,
    cogs: row.cogs_base_cents,
    trip: row.trip_base_cents,
    net: row.net_base_cents,
    owed: row.owed_base_cents,
  }))
}
