import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Chips } from '@/components/Chips'
import { Button } from '@/components/ui/button'
import { formatDate, formatDayMonth } from '@/lib/dates'
import { formatMoney, formatPercentBps } from '@/lib/money'
import type { TrendBucket, TrendGrain } from '@/lib/reports'
import { cn } from '@/lib/utils'
import { PROFIT_COLOR, REVENUE_COLOR, TrendChart } from './TrendChart'
import { reportErrorKey, useTrend } from './useReports'

const usd = (cents: number): string => formatMoney({ amountMinor: cents, currency: 'USD' })
const GRAINS: readonly TrendGrain[] = ['day', 'week']

/**
 * Dashboard trends (FR-R1, extended): revenue and net profit per day for the last 30 days
 * or per week for the last 12 weeks. Pick a day or week by tapping, hovering or with the
 * arrow keys to see its figures; the same figures are in the table view.
 */
export function TrendsCard() {
  const { t, i18n } = useTranslation()
  const [grain, setGrain] = useState<TrendGrain>('day')
  const [picked, setPicked] = useState<number | null>(null)
  const trend = useTrend(grain, true)
  const readoutId = useId()

  const buckets = trend.data ?? []
  // While the other grain loads, the previous buckets stay on screen; label them by what they are.
  const shown: TrendGrain = buckets[0] && buckets[0].from !== buckets[0].to ? 'week' : 'day'
  const selected = Math.min(picked ?? buckets.length - 1, buckets.length - 1)
  const current = buckets[selected]
  const empty = buckets.length > 0 && buckets.every((b) => b.pnl.revenue === 0 && b.pnl.expenses === 0 && b.pnl.cogs === 0)

  const axisLabel = (bucket: TrendBucket): string => formatDayMonth(bucket.from, i18n.language)
  const periodLabel = (bucket: TrendBucket): string =>
    shown === 'day'
      ? formatDate(bucket.from, i18n.language)
      : t('dashboard.trends.weekRange', {
          from: formatDayMonth(bucket.from, i18n.language),
          to: formatDate(bucket.to, i18n.language),
        })
  const margin = (bucket: TrendBucket): string =>
    bucket.pnl.netMarginBps == null ? '—' : formatPercentBps(bucket.pnl.netMarginBps)

  return (
    <section aria-label={t('dashboard.trends.title')} className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{t('dashboard.trends.title')}</h2>
          <p className="text-sm text-slate-600">{t(`dashboard.trends.window.${grain}`)}</p>
        </div>
        <Chips<TrendGrain>
          variant="segmented"
          label={t('dashboard.trends.grain')}
          value={grain}
          onChange={(next) => {
            setGrain(next)
            setPicked(null)
          }}
          options={GRAINS.map((value) => ({ value, label: t(`dashboard.trends.${value}`) }))}
        />
      </div>

      {trend.isError && (
        <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          <p>{t(reportErrorKey(trend.error))}</p>
          <Button variant="secondary" className="mt-2" onClick={() => void trend.refetch()}>
            {t('sync.retry')}
          </Button>
        </div>
      )}
      {trend.isPending && !trend.isError && (
        <p role="status" className="py-8 text-center text-slate-600">
          {t('common.loading')}
        </p>
      )}

      {current && (
        <>
          {/* Legend: a swatch for the columns, a line key for the line. */}
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block size-3 rounded-sm" style={{ backgroundColor: REVENUE_COLOR }} />
              {t('reports.revenue')}
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block h-0.5 w-4 rounded-full" style={{ backgroundColor: PROFIT_COLOR }} />
              {t('reports.netProfit')}
            </li>
          </ul>

          {empty ? (
            <p className="py-8 text-center text-slate-600">{t('dashboard.trends.empty')}</p>
          ) : (
            <TrendChart
              points={buckets.map((b) => ({ revenue: b.pnl.revenue, netProfit: b.pnl.netProfit }))}
              axisLabels={buckets.map(axisLabel)}
              selected={selected}
              onSelect={setPicked}
              label={t(`dashboard.trends.chartLabel.${shown}`)}
              describedBy={readoutId}
              dimmed={trend.isPlaceholderData}
            />
          )}

          {/* Readout of the picked day or week (the chart's tooltip, always visible on phones). */}
          <div id={readoutId} aria-live="polite" className="rounded-xl bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-700">{periodLabel(current)}</p>
            <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-base sm:grid-cols-4">
              <div>
                <dt className="text-sm text-slate-600">{t('reports.revenue')}</dt>
                <dd className="font-semibold text-slate-900">{usd(current.pnl.revenue)}</dd>
              </div>
              <div>
                <dt className="text-sm text-slate-600">{t('reports.cogs')}</dt>
                <dd className="font-semibold text-slate-900">{usd(current.pnl.cogs)}</dd>
              </div>
              <div>
                <dt className="text-sm text-slate-600">{t('dashboard.expenses')}</dt>
                <dd className="font-semibold text-slate-900">{usd(current.pnl.expenses)}</dd>
              </div>
              <div>
                <dt className="text-sm text-slate-600">{t('reports.netProfit')}</dt>
                <dd className={cn('font-semibold', current.pnl.netProfit < 0 ? 'text-red-700' : 'text-slate-900')}>
                  {usd(current.pnl.netProfit)}
                  <span className="ml-1 text-sm font-normal text-slate-600">{margin(current)}</span>
                </dd>
              </div>
            </dl>
          </div>

          <details className="group">
            <summary className="flex min-h-11 cursor-pointer items-center text-base font-medium text-teal-800">
              {t('dashboard.trends.showTable')}
            </summary>
            {/* Scrolls sideways on phones; focusable so keyboard users can scroll it too. */}
            <div tabIndex={0} role="region" aria-label={t(`dashboard.trends.tableCaption.${shown}`)} className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">{t(`dashboard.trends.tableCaption.${shown}`)}</caption>
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-600">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      {t(`dashboard.trends.column.${shown}`)}
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">{t('reports.revenue')}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">{t('reports.cogs')}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">{t('dashboard.expenses')}</th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">{t('reports.netProfit')}</th>
                    <th scope="col" className="py-2 text-right font-medium">{t('reports.marginPct')}</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {[...buckets].reverse().map((bucket) => (
                    <tr key={bucket.from} className="border-b border-slate-100">
                      <th scope="row" className="py-2 pr-3 text-left font-normal whitespace-nowrap text-slate-900">
                        {periodLabel(bucket)}
                      </th>
                      <td className="py-2 pr-3 text-right">{usd(bucket.pnl.revenue)}</td>
                      <td className="py-2 pr-3 text-right">{usd(bucket.pnl.cogs)}</td>
                      <td className="py-2 pr-3 text-right">{usd(bucket.pnl.expenses)}</td>
                      <td className={cn('py-2 pr-3 text-right', bucket.pnl.netProfit < 0 && 'text-red-700')}>
                        {usd(bucket.pnl.netProfit)}
                      </td>
                      <td className="py-2 text-right">{margin(bucket)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}

      <p className="text-sm text-slate-600">{t('reports.usdNote')}</p>
    </section>
  )
}
