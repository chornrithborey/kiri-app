import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/dates'
import { formatMoney, formatPercentBps } from '@/lib/money'
import type { Period } from '@/lib/periods'
import type { TripReportRow } from '@/lib/reports'
import { formatWeight } from '@/lib/trips'
import { buildTripFindings, costliestTrips, groupTrips, summarizeTrips, type TripFinding, type TripGroup } from './tripInsights'
import { FindingItem, Loading, RankedBars, Tile, type BarRow } from './insightParts'
import { TOP_COUNT } from './insights'
import { reportErrorKey, useTripReport } from './useReports'

const usd = (cents: number): string => formatMoney({ amountMinor: cents, currency: 'USD' })
const pct = (bps: number | null | undefined): string => (bps == null ? '—' : formatPercentBps(bps))

/**
 * Delivery insights (FR-R7): how many trips ran, what they cost against what they carried,
 * where the trip money goes, which trips cost most for their load, and what came back.
 */
export function DeliveriesSection({ period }: { period: Period }) {
  const { t, i18n } = useTranslation()
  const report = useTripReport(period, true)
  const place = (row: TripReportRow): string =>
    (i18n.language === 'km' ? row.provinceKm : row.provinceEn) ?? row.provinceEn ?? t('reports.trips.noPlace')

  const title = t('reports.trips.title')
  if (report.isError) {
    return (
      <section aria-label={title} className="rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        <div role="alert" className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          <p>{t(reportErrorKey(report.error))}</p>
          <Button variant="secondary" className="mt-2" onClick={() => void report.refetch()}>
            {t('sync.retry')}
          </Button>
        </div>
      </section>
    )
  }
  if (!report.data) {
    return (
      <section aria-label={title} className="rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        <Loading />
      </section>
    )
  }

  const rows = report.data
  const sum = summarizeTrips(rows)
  const findings = buildTripFindings(rows, place)
  const places = groupTrips(rows, (row) => ({ key: row.provinceCode ?? '', name: place(row) }))
  const trucks = groupTrips(rows, (row) => ({ key: row.truck, name: row.truck }), 'trips')
  const drivers = groupTrips(rows, (row) => ({ key: row.driver, name: row.driver }), 'trips')
  const costly = costliestTrips(rows)
  const trips = (count: number): string => t('reports.trips.tripCount', { count })

  const placeRow = (group: TripGroup): BarRow => ({
    key: group.key || 'none',
    name: group.name,
    value: group.tripCost,
    figure: usd(group.tripCost),
    detail: [
      trips(group.trips),
      t('reports.trips.perTrip', { amount: usd(group.costPerTrip) }),
      t('reports.trips.ofSales', { pct: pct(group.costShareBps) }),
    ].join(' · '),
  })
  const countRow = (group: TripGroup, detail: string): BarRow => ({
    key: group.key,
    name: group.name,
    value: group.trips,
    figure: trips(group.trips),
    detail,
  })

  return (
    <div className="flex flex-col gap-4">
      <section aria-label={title} className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="mb-3">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <p className="text-sm text-slate-600">{t('reports.trips.hint')}</p>
        </div>
        {rows.length === 0 ? (
          <p className="py-4 text-center text-slate-600">{t('reports.trips.empty')}</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Tile
                label={t('reports.trips.trips')}
                value={String(sum.trips)}
                detail={t('reports.trips.tripsDetail', { delivered: sum.delivered, open: sum.open, cancelled: sum.cancelled })}
              />
              <Tile
                label={t('reports.tripCosts')}
                value={usd(sum.tripCost)}
                detail={t('reports.trips.costShare', { pct: pct(sum.costShareBps) })}
              />
              <Tile
                label={t('reports.trips.costPerTrip')}
                value={sum.costPerTrip == null ? '—' : usd(sum.costPerTrip)}
                detail={t('reports.trips.stops', { count: sum.stops })}
              />
              <Tile
                label={t('reports.trips.costPerTonne')}
                value={sum.costPerTonne == null ? '—' : usd(sum.costPerTonne)}
                detail={t('reports.trips.carried', { weight: formatWeight(sum.loadKg) })}
              />
            </dl>
            {findings.length > 0 && (
              <ul aria-label={t('reports.trips.findings')} className="mt-3 flex flex-col gap-2">
                {findings.map((finding) => (
                  <TripFindingItem key={finding.key} finding={finding} />
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {sum.trips > 0 && (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <section aria-label={t('reports.trips.byPlace')} className="rounded-2xl bg-white p-4 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">{t('reports.trips.byPlace')}</h2>
              <p className="mb-3 text-sm text-slate-600">{t('reports.trips.byPlaceHint')}</p>
              <RankedBars label={t('reports.trips.byPlace')} rows={places.slice(0, TOP_COUNT).map(placeRow)} />
            </section>

            <section aria-label={t('reports.trips.costliest')} className="rounded-2xl bg-white p-4 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">{t('reports.trips.costliest')}</h2>
              <p className="mb-3 text-sm text-slate-600">{t('reports.trips.costliestHint')}</p>
              {costly.length === 0 ? (
                <p className="py-4 text-center text-slate-600">{t('reports.trips.noCostly')}</p>
              ) : (
                <RankedBars
                  label={t('reports.trips.costliest')}
                  rows={costly.map((row) => ({
                    key: row.deliveryId,
                    name: `${row.number} · ${place(row)}`,
                    value: row.costShareBps,
                    figure: pct(row.costShareBps),
                    detail: t('reports.trips.costliestDetail', {
                      cost: usd(row.tripCost),
                      revenue: usd(row.revenue),
                      date: formatDate(row.date, i18n.language),
                    }),
                    to: `/deliveries/${row.deliveryId}`,
                  }))}
                />
              )}
            </section>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <section aria-label={t('reports.trips.byTruck')} className="rounded-2xl bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-base font-semibold text-slate-900">{t('reports.trips.byTruck')}</h2>
              <RankedBars
                label={t('reports.trips.byTruck')}
                rows={trucks.slice(0, TOP_COUNT).map((group) =>
                  countRow(
                    group,
                    [
                      t('reports.trips.carried', { weight: formatWeight(group.loadKg) }),
                      t('reports.trips.costs', { amount: usd(group.tripCost) }),
                    ].join(' · '),
                  ),
                )}
              />
            </section>

            <section aria-label={t('reports.trips.byDriver')} className="rounded-2xl bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-base font-semibold text-slate-900">{t('reports.trips.byDriver')}</h2>
              <RankedBars
                label={t('reports.trips.byDriver')}
                rows={drivers.slice(0, TOP_COUNT).map((group) =>
                  countRow(
                    group,
                    [
                      t('reports.trips.stops', { count: group.stops }),
                      ...(group.returned > 0 ? [t('reports.trips.returned', { count: group.returned })] : []),
                    ].join(' · '),
                  ),
                )}
              />
            </section>
          </div>
        </>
      )}
    </div>
  )
}

function TripFindingItem({ finding }: { finding: TripFinding }) {
  const { t } = useTranslation()
  const names = finding.names ?? []
  const listed =
    names.length > 3
      ? `${names.slice(0, 3).join(', ')} ${t('reports.insights.andMore', { count: names.length - 3 })}`
      : names.join(', ')
  return (
    <FindingItem tone={finding.tone}>
      {t(`reports.trips.finding.${finding.key}`, {
        count: finding.count ?? 0,
        amount: finding.amount == null ? '' : usd(finding.amount),
        pct: pct(finding.pctBps),
        names: listed,
      })}
    </FindingItem>
  )
}
