import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Chips } from '@/components/Chips'
import { Button } from '@/components/ui/button'
import type { TrendGrain } from '@/lib/reports'
import { TrendView } from './TrendView'
import { reportErrorKey, useTrend } from './useReports'

const GRAINS: readonly TrendGrain[] = ['day', 'week']

/**
 * Dashboard trends (FR-R1, extended): revenue and net profit per day for the last 30 days
 * or per week for the last 12 weeks. Pick a day or week by tapping, hovering or with the
 * arrow keys to see its figures; the same figures are in the table view.
 */
export function TrendsCard() {
  const { t } = useTranslation()
  const [grain, setGrain] = useState<TrendGrain>('day')
  const trend = useTrend(grain, true)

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
          onChange={setGrain}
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

      {trend.data && (
        <TrendView
          key={grain}
          buckets={trend.data}
          chartLabel={(shown) => t(`dashboard.trends.chartLabel.${shown}`)}
          tableCaption={(shown) => t(`dashboard.trends.tableCaption.${shown}`)}
          dimmed={trend.isPlaceholderData}
        />
      )}

      <p className="text-sm text-slate-600">{t('reports.usdNote')}</p>
    </section>
  )
}
