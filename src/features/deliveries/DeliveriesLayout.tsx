import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronDown, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Outlet, useMatch, useParams } from 'react-router'
import { usePermissions } from '@/app/auth-context'
import { DeliveryStatusBadge } from '@/components/DeliveryStatusBadge'
import { PageHeader } from '@/components/PageHeader'
import { SearchInput } from '@/components/SearchInput'
import { formatDate } from '@/lib/dates'
import { deliverySearchIndex } from '@/lib/db/documentSearch'
import { db, type DeliveryStatus, type LocalDelivery } from '@/lib/db/schema'
import { loadTrip, waitingCount, type TripData } from '@/lib/db/trips'
import { useIsDesktop, useLocalName } from '@/lib/hooks'
import { formatMoney } from '@/lib/money'
import { matchesDocument } from '@/lib/search'
import { cn } from '@/lib/utils'
import { compareDeliveries } from './deliveryUtils'

const BOARD: DeliveryStatus[] = ['scheduled', 'on_the_road', 'delivered']
/** Delivered trips kept on the board and list. */
const RECENT_DELIVERED = 30
/** Cancelled trips kept under the list for owner and office. */
const RECENT_CANCELLED = 30
/** Search looks through every trip but shows at most this many. */
const MAX_RESULTS = 50

/**
 * Trips (FR-D8): a list on phones, a board by status on desktop that follows the drivers
 * live. The trip detail opens beside it on desktop.
 */
export function DeliveriesLayout() {
  const { t } = useTranslation()
  const isDesktop = useIsDesktop()
  const { canPlanDeliveries, canSeeTripMoney } = usePermissions()
  const onList = useMatch('/deliveries') != null
  const { id: selectedId } = useParams()

  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''

  const results = useLiveQuery(async () => {
    if (query.trim() === '') return null
    const index = await deliverySearchIndex()
    const found = (await db.deliveries.toArray())
      .filter((d) => canPlanDeliveries || d.status !== 'cancelled')
      .filter((d) => {
        const entry = index.get(d.id)
        return entry != null && matchesDocument(entry, query)
      })
      .sort(compareDeliveries)
      .slice(0, MAX_RESULTS)
    const trips = await Promise.all(found.map((d) => loadTrip(d.id, { showMoney: canSeeTripMoney })))
    return trips.filter((trip): trip is TripData => trip !== null)
  }, [query, canPlanDeliveries, canSeeTripMoney])

  const data = useLiveQuery(async () => {
    const all = (await db.deliveries.toArray()).sort(compareDeliveries)
    const open = all.filter((d) => d.status === 'scheduled' || d.status === 'on_the_road')
    const delivered = all.filter((d) => d.status === 'delivered').slice(0, RECENT_DELIVERED)
    const cancelled = canPlanDeliveries
      ? all.filter((d) => d.status === 'cancelled').slice(0, RECENT_CANCELLED)
      : []
    const load = async (deliveries: LocalDelivery[]): Promise<TripData[]> => {
      const trips = await Promise.all(deliveries.map((d) => loadTrip(d.id, { showMoney: canSeeTripMoney })))
      return trips.filter((trip): trip is TripData => trip !== null)
    }
    return {
      trips: await load([...open, ...delivered]),
      cancelled: await load(cancelled),
      waiting: canPlanDeliveries ? await waitingCount() : 0,
    }
  }, [canSeeTripMoney, canPlanDeliveries])

  if (!isDesktop && !onList) return <Outlet />

  const trips = data?.trips ?? []
  const cancelled = data?.cancelled ?? []
  const board = isDesktop && onList

  return (
    <div className="flex h-full">
      <section className={cn('flex min-w-0 flex-col', board || !isDesktop ? 'flex-1' : 'w-80 shrink-0 border-r border-slate-200')}>
        <PageHeader title={t('deliveries.title')} />
        <div className="border-b border-slate-200 bg-white p-3">
          <SearchInput value={query} onChange={setQuery} label={t('deliveries.search')} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {canPlanDeliveries && !searching && (
            <Link
              to="/deliveries/new"
              className="mb-4 flex min-h-12 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-base font-semibold text-white hover:bg-teal-800"
            >
              <Plus aria-hidden="true" className="size-5" />
              {t('deliveries.plan')}
              {data != null && <span className="font-normal">· {t('deliveries.waiting', { count: data.waiting })}</span>}
            </Link>
          )}
          {searching ? (
            !results ? (
              <p role="status" className="p-8 text-center text-slate-600">
                {t('common.loading')}
              </p>
            ) : results.length === 0 ? (
              <p className="p-8 text-center text-slate-600">{t('common.noResults')}</p>
            ) : (
              <ul className={cn('gap-3', board ? 'grid grid-cols-3 items-start' : 'flex flex-col')}>
                {results.map((trip) => (
                  <li key={trip.delivery.id}>
                    <TripCard trip={trip} selected={trip.delivery.id === selectedId} showMoney={canSeeTripMoney} />
                  </li>
                ))}
              </ul>
            )
          ) : data === undefined ? (
            <p role="status" className="p-8 text-center text-slate-600">
              {t('common.loading')}
            </p>
          ) : trips.length === 0 ? (
            <p className="p-8 text-center text-slate-600">{t('deliveries.empty')}</p>
          ) : board ? (
            <div className="grid grid-cols-3 items-start gap-4">
              {BOARD.map((status) => {
                const column = trips.filter((trip) => trip.delivery.status === status)
                return (
                  <section key={status} aria-labelledby={`board-${status}`} className="min-w-0 rounded-2xl bg-slate-100 p-3">
                    <h2 id={`board-${status}`} className="mb-3 px-1 text-base font-semibold text-slate-900">
                      {t(`deliveries.status.${status}`)}{' '}
                      <span className="font-normal text-slate-600">· {column.length}</span>
                    </h2>
                    <ul className="flex flex-col gap-3">
                      {column.map((trip) => (
                        <li key={trip.delivery.id}>
                          <TripCard trip={trip} selected={false} showMoney={canSeeTripMoney} />
                        </li>
                      ))}
                      {column.length === 0 && <li className="px-1 pb-1 text-sm text-slate-600">{t('deliveries.none')}</li>}
                    </ul>
                  </section>
                )
              })}
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {trips.map((trip) => (
                <li key={trip.delivery.id}>
                  <TripCard trip={trip} selected={trip.delivery.id === selectedId} showMoney={canSeeTripMoney} />
                </li>
              ))}
            </ul>
          )}
          {!searching && cancelled.length > 0 && (
            <details className="mt-4">
              <summary className="flex min-h-11 cursor-pointer items-center rounded-xl bg-slate-100 px-4 text-base font-semibold text-slate-900">
                {t('deliveries.status.cancelled')}
                <span className="ml-1 font-normal text-slate-600">· {cancelled.length}</span>
                <ChevronDown aria-hidden="true" className="ml-auto size-5" />
              </summary>
              <ul className={cn('mt-3 gap-3', board ? 'grid grid-cols-3 items-start' : 'flex flex-col')}>
                {cancelled.map((trip) => (
                  <li key={trip.delivery.id}>
                    <TripCard trip={trip} selected={trip.delivery.id === selectedId} showMoney={false} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </section>
      {isDesktop && !onList && (
        <div className="min-w-0 flex-1 overflow-y-auto bg-slate-50">
          <Outlet />
        </div>
      )}
    </div>
  )
}

function TripCard({ trip, selected, showMoney }: { trip: TripData; selected: boolean; showMoney: boolean }) {
  const { t, i18n } = useTranslation()
  const localName = useLocalName()
  const { delivery, truck, stops, summary } = trip
  const province = useLiveQuery(
    async () => (delivery.destination_province ? db.provinces.get(delivery.destination_province) : undefined),
    [delivery.destination_province],
  )
  const dropped = stops.filter((stop) => stop.dropped_at != null).length
  const money = (cents: number): string => formatMoney({ amountMinor: cents, currency: 'USD' })

  return (
    <Link
      to={`/deliveries/${delivery.id}`}
      aria-current={selected ? 'page' : undefined}
      className={cn(
        'flex flex-col gap-1 rounded-2xl border-2 bg-white px-4 py-3 shadow-sm hover:bg-slate-50',
        selected ? 'border-teal-700 bg-teal-50 hover:bg-teal-50' : 'border-transparent',
      )}
    >
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-base font-semibold text-slate-900">
          {delivery.number ?? t('deliveries.pendingNumber')} · {formatDate(delivery.delivery_date, i18n.language)}
        </span>
        <DeliveryStatusBadge status={delivery.status} />
      </span>
      <span className="text-base font-medium text-slate-900">
        → {province ? localName(province) : t('deliveries.noDestination')}{' '}
        <span className="font-normal text-slate-600">
          ·{' '}
          {delivery.status === 'on_the_road'
            ? t('deliveries.droppedOf', { done: dropped, total: stops.length })
            : t('deliveries.stopCount', { count: stops.length })}
        </span>
      </span>
      <span className="text-sm text-slate-600">
        {[truck?.label, truck?.plate, delivery.driver_name].filter(Boolean).join(' · ')}
      </span>
      {showMoney && summary.revenueBaseCents != null && (
        <span className="text-sm text-slate-600">
          {t('deliveries.orderCount', { count: summary.orders.length })} · {t('deliveries.revenue')}{' '}
          {money(summary.revenueBaseCents)} · {t('deliveries.tripCost')} {money(summary.tripCostBaseCents)}
        </span>
      )}
      {showMoney && summary.profitBaseCents != null && (
        <span className="text-base text-slate-900">
          {t('deliveries.profit')}{' '}
          <b className={cn('tabular-nums', summary.profitBaseCents < 0 ? 'text-red-700' : 'text-emerald-800')}>
            {money(summary.profitBaseCents)}
          </b>
        </span>
      )}
      {delivery.pending && <span className="text-sm font-medium text-amber-800">{t('sync.pendingTag')}</span>}
    </Link>
  )
}
