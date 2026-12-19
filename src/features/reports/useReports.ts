import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useOutboxCounts } from '@/lib/hooks'
import type { Period } from '@/lib/periods'
import {
  fetchPnl,
  fetchPnlDays,
  fetchProfitByCustomer,
  fetchProfitByProduct,
  fetchTripReport,
  pnlStatement,
  pnlTrend,
  ReportError,
  trendWindow,
  type CustomerProfitRow,
  type PnlStatement,
  type ProductProfitRow,
  type TripReportRow,
  type TrendBucket,
  type TrendGrain,
} from '@/lib/reports'

// Reports are read from the server (they add up every invoice and expense), so they need a
// connection. Results are kept so switching tabs and periods is instant, and read again
// every time a screen opens so a figure never lags behind what was just saved.
const options = { staleTime: 15_000, retry: 0, refetchOnMount: 'always' } as const

/** Read the reports again once everything saved on this device has reached the server. */
function useRefreshAfterSync(): void {
  const client = useQueryClient()
  const { pending } = useOutboxCounts()
  useEffect(() => {
    if (pending === 0) void client.invalidateQueries({ queryKey: ['report'] })
  }, [pending, client])
}

export function usePnl(period: Period, enabled: boolean): UseQueryResult<PnlStatement, Error> {
  useRefreshAfterSync()
  return useQuery({
    queryKey: ['report', 'pnl', period.from, period.to],
    queryFn: async () => pnlStatement(await fetchPnl(period)),
    enabled,
    ...options,
  })
}

export function useProfitByProduct(period: Period, enabled: boolean): UseQueryResult<ProductProfitRow[], Error> {
  return useQuery({
    queryKey: ['report', 'product', period.from, period.to],
    queryFn: () => fetchProfitByProduct(period),
    enabled,
    ...options,
  })
}

export function useProfitByCustomer(period: Period, enabled: boolean): UseQueryResult<CustomerProfitRow[], Error> {
  return useQuery({
    queryKey: ['report', 'customer', period.from, period.to],
    queryFn: () => fetchProfitByCustomer(period),
    enabled,
    ...options,
  })
}

/** One row per trip dated in the period (delivery insights). */
export function useTripReport(period: Period, enabled: boolean): UseQueryResult<TripReportRow[], Error> {
  return useQuery({
    queryKey: ['report', 'trip', period.from, period.to],
    queryFn: () => fetchTripReport(period),
    enabled,
    ...options,
  })
}

/** P&L per day (last 30 days) or per week (last 12 weeks) for the dashboard trends. */
export function useTrend(grain: TrendGrain, enabled: boolean): UseQueryResult<TrendBucket[], Error> {
  useRefreshAfterSync()
  const window = trendWindow(grain)
  return useQuery({
    queryKey: ['report', 'trend', grain, window.from, window.to],
    queryFn: async () => pnlTrend(await fetchPnlDays(window), window, grain),
    enabled,
    // Switching between daily and weekly keeps the old chart (dimmed) until the new one is in.
    placeholderData: keepPreviousData,
    ...options,
  })
}

/** P&L per day or week over any window (report insights). */
export function useWindowTrend(window: Period, grain: TrendGrain, enabled: boolean): UseQueryResult<TrendBucket[], Error> {
  return useQuery({
    queryKey: ['report', 'trend', grain, window.from, window.to],
    queryFn: async () => pnlTrend(await fetchPnlDays(window), window, grain),
    enabled,
    placeholderData: keepPreviousData,
    ...options,
  })
}

/** Message key for a failed report. */
export function reportErrorKey(error: unknown): string {
  const code = error instanceof ReportError ? error.code : navigator.onLine ? 'generic' : 'offline'
  return `reports.error.${code}`
}
