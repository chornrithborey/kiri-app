import { useLiveQuery } from 'dexie-react-hooks'
import { Check, ChevronDown, ChevronUp, MapPin, Pencil, Plus, TriangleAlert, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { BottomSheet } from '@/components/BottomSheet'
import { CopyButtons } from '@/components/CopyButtons'
import { DeliveryStatusBadge } from '@/components/DeliveryStatusBadge'
import { PageHeader } from '@/components/PageHeader'
import { ProvincePicker } from '@/components/ProvincePicker'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/dates'
import {
  cancelDelivery,
  deleteExpense,
  expensesOpen,
  markStopDropped,
  reorderStops,
  setDeliveryDestination,
  setDeliveryStatus,
  undoNotDelivered,
  type Actor,
} from '@/lib/db/commands/deliveries'
import { db, type LocalExpense } from '@/lib/db/schema'
import { useLocalName, useSettings } from '@/lib/hooks'
import { formatMoney } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { failureReason, formatWeight } from '@/lib/trips'
import { cn } from '@/lib/utils'
import { EXPENSE_TONE, loadByProduct, moveItem } from './deliveryUtils'
import { ExpenseSheet } from './ExpenseSheet'
import { NotDeliveredSheet } from './NotDeliveredSheet'
import { tripReceipt, tripSummaryText } from './tripSummary'
import { useTrip } from './useTrip'

/**
 * Route element for /deliveries/:id. The driver's working screen (FR-D8..D11): start the
 * trip, tick drop-offs, log expenses, mark delivered, all of it offline. Owner and office
 * also see revenue, cost and profit per trip and per invoice (FR-D12, FR-D13).
 */
export function TripDetailScreen() {
  const { t, i18n } = useTranslation()
  const { id } = useParams()
  const localName = useLocalName()
  const settings = useSettings()
  const { profile } = useAuth()
  const { role, canPlanDeliveries, canSeeTripMoney, canSeeTripExpenses, canUseInvoices } = usePermissions()
  const trip = useTrip(id)
  const provinces = useLiveQuery(async () => new Map((await db.provinces.toArray()).map((p) => [p.code, p])), [])
  const [expenseSheet, setExpenseSheet] = useState<{ key: number; open: boolean; expense: LocalExpense | null }>({
    key: 0,
    open: false,
    expense: null,
  })
  const [confirm, setConfirm] = useState<'deliver' | 'cancel' | null>(null)
  // The stop whose order could not be dropped off; the key resets the sheet each time.
  const [notDelivered, setNotDelivered] = useState<{ key: number; open: boolean; customerId: string | null }>({
    key: 0,
    open: false,
    customerId: null,
  })
  const [error, setError] = useState<string | null>(null)

  if (trip === undefined) {
    return (
      <p role="status" className="p-8 text-center text-slate-600">
        {t('common.loading')}
      </p>
    )
  }
  if (trip === null) {
    return (
      <>
        <PageHeader title={t('deliveries.title')} backTo="/deliveries" />
        <p className="p-8 text-center text-slate-600">{t('deliveries.notFound')}</p>
      </>
    )
  }

  const { delivery, truck, stops, lines, failures, expenses, invoices, products, summary } = trip
  const actor: Actor & { name: string | null } = {
    id: profile?.id ?? null,
    role,
    name: profile?.full_name ?? null,
  }
  const office = role === 'owner' || role === 'office'
  // Mirrors the server: owner and office run any trip, a driver their own.
  const canRun = office || (role === 'driver' && delivery.driver_id === profile?.id)
  const open = delivery.status === 'scheduled' || delivery.status === 'on_the_road'
  const canChangeExpenses = canRun && expensesOpen(role, delivery.status)
  const dropped = stops.filter((stop) => stop.dropped_at != null).length
  const money = (cents: number): string => formatMoney({ amountMinor: cents, currency: 'USD' })
  const itemsText = (stopLines: readonly { product_id: string; qty: number }[]): string =>
    loadByProduct(stopLines, products)
      .map(({ product, qty }) => `${formatQty(qty)} ${t(`unit.${product.unit}`)} ${localName(product)}`)
      .join(' · ')

  const run = async (action: () => Promise<void>): Promise<void> => {
    setError(null)
    try {
      await action()
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
    }
  }
  const failingStop = stops.find((stop) => stop.customer_id === notDelivered.customerId)
  const ordersOf = (customerId: string | null): { invoiceId: string; number: string; items: string }[] => {
    const own = lines.filter((line) => line.customer_id === customerId)
    return [...new Set(own.map((line) => line.invoice_id))].map((invoiceId) => {
      const orderLines = own.filter((line) => line.invoice_id === invoiceId)
      return {
        invoiceId,
        number: invoices.get(invoiceId)?.number ?? orderLines[0]?.invoice_number ?? t('invoices.pendingNumber'),
        items: itemsText(orderLines),
      }
    })
  }
  const openExpense = (expense: LocalExpense | null): void =>
    setExpenseSheet((current) => ({ key: current.key + 1, open: true, expense }))

  const card = 'rounded-2xl bg-white p-4 shadow-sm'
  const heading = 'text-base font-semibold text-slate-900'
  const stat = 'rounded-xl bg-slate-100 px-3 py-2'
  const arrow =
    'flex size-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 disabled:opacity-40'

  const summaryInput = {
    business: settings,
    trip,
    provinceName: (code: string): string => {
      const province = provinces?.get(code)
      return province ? localName(province) : code
    },
  }
  const summaryContext = { t, language: i18n.language, localName }

  return (
    <>
      <PageHeader
        title={delivery.number ?? t('deliveries.pendingNumber')}
        backTo="/deliveries"
        actions={
          <CopyButtons
            getText={() => tripSummaryText(summaryInput, summaryContext)}
            getReceipt={() => tripReceipt(summaryInput, summaryContext)}
          />
        }
      />
      <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
        <section className={card}>
          <div className="flex flex-wrap items-center gap-2">
            <DeliveryStatusBadge status={delivery.status} />
            {delivery.pending && <span className="text-sm font-medium text-amber-800">{t('sync.pendingTag')}</span>}
          </div>
          <p className="mt-2 text-lg font-semibold text-slate-900">{formatDate(delivery.delivery_date, i18n.language)}</p>
          <p className="text-base text-slate-700">
            {[truck?.label, truck?.plate].filter(Boolean).join(' · ') || '—'} · {t('deliveries.driver')}{' '}
            {delivery.driver_name}
          </p>

          <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {canSeeTripMoney && summary.revenueBaseCents != null && (
              <div className={stat}>
                <dt className="text-sm text-slate-600">{t('deliveries.revenue')}</dt>
                <dd className="text-lg font-bold tabular-nums text-slate-900">{money(summary.revenueBaseCents)}</dd>
              </div>
            )}
            {canSeeTripMoney && summary.cogsBaseCents != null && (
              <div className={stat}>
                <dt className="text-sm text-slate-600">{t('deliveries.materials')}</dt>
                <dd className="text-lg font-bold tabular-nums text-slate-900">{money(summary.cogsBaseCents)}</dd>
              </div>
            )}
            {canSeeTripExpenses && (
              <div className={stat}>
                <dt className="text-sm text-slate-600">{t('deliveries.tripCost')}</dt>
                <dd className="text-lg font-bold tabular-nums text-slate-900">{money(summary.tripCostBaseCents)}</dd>
              </div>
            )}
            {canSeeTripMoney && summary.profitBaseCents != null && (
              <div className={stat}>
                <dt className="text-sm text-slate-600">{t('deliveries.profit')}</dt>
                <dd
                  className={cn(
                    'text-lg font-bold tabular-nums',
                    summary.profitBaseCents < 0 ? 'text-red-700' : 'text-emerald-800',
                  )}
                >
                  {money(summary.profitBaseCents)}
                </dd>
              </div>
            )}
            <div className={stat}>
              <dt className="text-sm text-slate-600">{t('deliveries.loadWeight')}</dt>
              <dd className="text-lg font-bold tabular-nums text-slate-900">{formatWeight(summary.loadKg)}</dd>
            </div>
          </dl>
          {lines.length > 0 && <p className="mt-2 text-sm text-slate-700">{itemsText(lines)}</p>}
        </section>

        {error && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}

        {/* Route: destination + stops in drop-off order (FR-D4, FR-D5, FR-D9) */}
        <section className={card} aria-labelledby="route-heading">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="route-heading" className={heading}>
              {t('deliveries.route')}
            </h2>
            <span
              role="status"
              className={cn('text-sm font-semibold', dropped === stops.length ? 'text-emerald-800' : 'text-slate-600')}
            >
              {t('deliveries.droppedOf', { done: dropped, total: stops.length })}
            </span>
          </div>

          <div className="mt-2 flex items-center gap-3 rounded-xl bg-slate-100 p-3">
            <MapPin aria-hidden="true" className="size-5 shrink-0 text-teal-800" />
            <div className="min-w-0 flex-1">
              <label htmlFor="trip-destination" className="block text-sm text-slate-600">
                {t('deliveries.destination')}
              </label>
              <ProvincePicker
                id="trip-destination"
                value={delivery.destination_province}
                onChange={(code) => {
                  if (code) void run(() => setDeliveryDestination(delivery.id, code, actor))
                }}
                suggested={[...new Set(stops.map((s) => s.customer_province).filter((c): c is string => c != null))]}
                allowClear={false}
                disabled={!canRun || !open}
              />
            </div>
          </div>

          <ol className="mt-1">
            <li className="flex min-h-12 items-center gap-3 py-2">
              <span
                aria-hidden="true"
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white"
              >
                W
              </span>
              <span className="text-base text-slate-900">
                <b className="font-semibold">{t('deliveries.warehouse', { name: settings.businessName })}</b>{' '}
                <span className="text-slate-600">· {t('deliveries.start')}</span>
              </span>
            </li>
            {stops.map((stop, index) => {
              const isDropped = stop.dropped_at != null
              return (
                <li key={stop.id} className="flex flex-wrap items-start gap-3 border-t border-slate-100 py-3">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white',
                      isDropped ? 'bg-emerald-700' : 'bg-teal-700',
                    )}
                  >
                    {isDropped ? <Check className="size-4" strokeWidth={3} /> : index + 1}
                  </span>
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="block text-base font-semibold text-slate-900">{stop.customer_name}</span>
                    <span className="block text-sm text-slate-600">
                      {[stop.customer_site, stop.customer_phone].filter(Boolean).join(' · ')}
                    </span>
                    <span className="block text-sm text-slate-700">
                      {itemsText(lines.filter((line) => line.customer_id === stop.customer_id))}
                    </span>
                  </span>
                  {canRun && open && stops.length > 1 && (
                    <span className="flex gap-1">
                      <button
                        type="button"
                        aria-label={t('deliveries.moveUp', { name: stop.customer_name })}
                        disabled={index === 0}
                        onClick={() =>
                          void run(() =>
                            reorderStops(delivery.id, moveItem(stops, index, -1).map((s) => s.customer_id), actor),
                          )
                        }
                        className={arrow}
                      >
                        <ChevronUp aria-hidden="true" className="size-5" />
                      </button>
                      <button
                        type="button"
                        aria-label={t('deliveries.moveDown', { name: stop.customer_name })}
                        disabled={index === stops.length - 1}
                        onClick={() =>
                          void run(() =>
                            reorderStops(delivery.id, moveItem(stops, index, 1).map((s) => s.customer_id), actor),
                          )
                        }
                        className={arrow}
                      >
                        <ChevronDown aria-hidden="true" className="size-5" />
                      </button>
                    </span>
                  )}
                  {canRun && delivery.status === 'on_the_road' && !isDropped && (
                    <button
                      type="button"
                      aria-label={t('notDelivered.markAt', { name: stop.customer_name })}
                      onClick={() =>
                        setNotDelivered((current) => ({
                          key: current.key + 1,
                          open: true,
                          customerId: stop.customer_id,
                        }))
                      }
                      className="flex min-h-11 items-center whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 text-base font-semibold text-red-700"
                    >
                      {t('notDelivered.title')}
                    </button>
                  )}
                  {canRun && delivery.status === 'on_the_road' && (
                    <button
                      type="button"
                      aria-pressed={isDropped}
                      aria-label={
                        isDropped
                          ? t('deliveries.droppedAt', { name: stop.customer_name })
                          : t('deliveries.markDroppedAt', { name: stop.customer_name })
                      }
                      onClick={() => void run(() => markStopDropped(stop.id, !isDropped, actor))}
                      className={cn(
                        'flex min-h-11 items-center gap-1 whitespace-nowrap rounded-xl border px-3 text-base font-semibold',
                        isDropped
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                          : 'border-slate-300 bg-white text-slate-900',
                      )}
                    >
                      {isDropped && <Check aria-hidden="true" className="size-4" />}
                      {isDropped ? t('deliveries.dropped') : t('deliveries.markDropped')}
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
        </section>

        {/* Orders that came back (FR-D14) */}
        {failures.length > 0 && (
          <section className={card} aria-labelledby="failures-heading">
            <h2 id="failures-heading" className={heading}>
              {t('notDelivered.title')}
            </h2>
            <ul className="mt-1 divide-y divide-slate-100">
              {failures.map((failure) => (
                <li key={failure.id} className="flex flex-wrap items-start gap-3 py-3">
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block text-base font-semibold text-slate-900">{failure.customer_name}</span>
                    <span className="block text-sm text-slate-600">
                      {canUseInvoices ? (
                        <Link to={`/invoices/${failure.invoice_id}`} className="font-medium text-teal-800 underline">
                          {failure.invoice_number ?? t('invoices.pendingNumber')}
                        </Link>
                      ) : (
                        (failure.invoice_number ?? t('invoices.pendingNumber'))
                      )}{' '}
                      · {failureReason(failure, t)}
                    </span>
                    <span
                      className={cn(
                        'block text-sm font-medium',
                        failure.outcome === 'cancelled' ? 'text-red-700' : 'text-amber-800',
                      )}
                    >
                      {t(`notDelivered.outcome.${failure.outcome}`)}
                    </span>
                    <span className="block text-sm text-slate-600">
                      {[
                        new Date(failure.failed_at).toLocaleString(i18n.language, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        }),
                        failure.failed_by_name,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      {failure.pending && <span className="ml-1 text-amber-800">{t('sync.pendingTag')}</span>}
                    </span>
                  </span>
                  {canRun && delivery.status === 'on_the_road' && (
                    <Button
                      variant="secondary"
                      aria-label={t('notDelivered.undoAt', { name: failure.customer_name })}
                      onClick={() => void run(() => undoNotDelivered(failure.id, actor))}
                    >
                      {t('notDelivered.undo')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-1 text-sm text-slate-600">{t('notDelivered.bringBack')}</p>
          </section>
        )}

        {/* Trip expenses (FR-D10): owner, office and the trip's driver */}
        {canSeeTripExpenses && (
          <section className={card} aria-labelledby="expenses-heading">
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="expenses-heading" className={heading}>
                {t('deliveries.tripExpenses')}
              </h2>
              <span className="text-base font-bold tabular-nums text-slate-900">{money(summary.tripCostBaseCents)}</span>
            </div>
            {expenses.length === 0 ? (
              <p className="mt-1 text-sm text-slate-600">{t('deliveries.noExpenses')}</p>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100">
                {expenses.map((expense) => (
                  <li key={expense.id} className="flex items-center gap-2 py-2">
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold',
                        EXPENSE_TONE[expense.category],
                      )}
                    >
                      {t(`expense.${expense.category}`)}
                    </span>
                    <span className="min-w-0 flex-1 text-sm text-slate-700">
                      {expense.description}
                      {expense.is_estimate && (
                        <span className="ml-1 text-slate-500">({t('deliveries.estimateTag')})</span>
                      )}
                      {expense.pending && <span className="ml-1 text-amber-800">{t('sync.pendingTag')}</span>}
                    </span>
                    <span className="shrink-0 text-right text-base font-semibold tabular-nums text-slate-900">
                      {formatMoney({ amountMinor: expense.amount_minor, currency: expense.currency })}
                      {expense.currency === 'KHR' && (
                        <span className="block text-sm font-normal text-slate-600">≈ {money(expense.base_cents)}</span>
                      )}
                    </span>
                    {canChangeExpenses && (
                      <>
                        <button
                          type="button"
                          aria-label={t('deliveries.editExpenseOf', { category: t(`expense.${expense.category}`) })}
                          onClick={() => openExpense(expense)}
                          className="flex size-11 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
                        >
                          <Pencil aria-hidden="true" className="size-4" />
                        </button>
                        <button
                          type="button"
                          aria-label={t('deliveries.removeExpenseOf', { category: t(`expense.${expense.category}`) })}
                          onClick={() => void run(() => deleteExpense(expense.id, actor))}
                          className="flex size-11 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
                        >
                          <X aria-hidden="true" className="size-5" />
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canChangeExpenses && (
              <Button variant="secondary" className="mt-3 w-full" onClick={() => openExpense(null)}>
                <Plus aria-hidden="true" className="size-5" />
                {t('deliveries.logExpense')}
              </Button>
            )}
          </section>
        )}

        {/* Orders on this truck; trip share and profit per invoice for owner and office (FR-D13) */}
        <section className={card} aria-labelledby="orders-heading">
          <h2 id="orders-heading" className={heading}>
            {t('deliveries.ordersOnTruck')}
          </h2>
          <ul className="mt-1 divide-y divide-slate-100">
            {summary.orders.map((order) => {
              const invoice = invoices.get(order.invoiceId)
              const line = lines.find((l) => l.invoice_id === order.invoiceId)
              const stop = stops.find((s) => s.customer_id === line?.customer_id)
              const number = invoice?.number ?? line?.invoice_number ?? t('invoices.pendingNumber')
              return (
                <li key={order.invoiceId} className="flex items-start justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block text-base font-semibold text-slate-900">{stop?.customer_name ?? '—'}</span>
                    <span className="block text-sm text-slate-600">
                      {canUseInvoices && invoice ? (
                        <Link to={`/invoices/${invoice.id}`} className="font-medium text-teal-800 underline">
                          {number}
                        </Link>
                      ) : (
                        number
                      )}{' '}
                      · {formatWeight(order.loadKg)}
                      {canSeeTripMoney && ` · ${t('deliveries.tripShare')} ${money(order.allocBaseCents)}`}
                    </span>
                  </span>
                  {canSeeTripMoney && order.revenueBaseCents != null && (
                    <span className="shrink-0 text-right tabular-nums">
                      <span className="block text-base text-slate-900">{money(order.revenueBaseCents)}</span>
                      {order.profitBaseCents != null && (
                        <span
                          className={cn(
                            'block text-sm font-semibold',
                            order.profitBaseCents < 0 ? 'text-red-700' : 'text-emerald-800',
                          )}
                        >
                          {t('deliveries.profit')} {money(order.profitBaseCents)}
                        </span>
                      )}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
          {canSeeTripMoney &&
            (summary.method === 'revenue_fallback' ? (
              <p role="alert" className="mt-2 flex items-start gap-2 rounded-xl bg-amber-100 p-3 text-sm text-amber-950">
                <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {t('deliveries.weightMissing')}
              </p>
            ) : (
              <p className="mt-2 text-sm text-slate-600">{t('deliveries.sharedByWeight')}</p>
            ))}
        </section>

        {canRun && delivery.status === 'scheduled' && (
          <Button size="lg" onClick={() => void run(() => setDeliveryStatus(delivery.id, 'on_the_road', actor))}>
            {t('deliveries.startTrip')}
          </Button>
        )}
        {canRun && delivery.status === 'on_the_road' && (
          <Button size="lg" onClick={() => setConfirm('deliver')}>
            {t('deliveries.markDelivered')}
          </Button>
        )}
        {canPlanDeliveries && delivery.status === 'scheduled' && (
          <Button variant="ghost" className="text-red-700" onClick={() => setConfirm('cancel')}>
            {t('deliveries.cancel')}
          </Button>
        )}
      </div>

      <BottomSheet
        open={confirm === 'deliver'}
        onOpenChange={(next) => !next && setConfirm(null)}
        title={t('deliveries.deliverTitle')}
        description={
          stops.length === 0
            ? t('notDelivered.nothingLeft')
            : dropped < stops.length
            ? t('deliveries.deliverOpenStops', { count: stops.length - dropped })
            : t('deliveries.deliverHint')
        }
        footer={
          <Button
            size="lg"
            className="w-full"
            onClick={() => {
              setConfirm(null)
              void run(() => setDeliveryStatus(delivery.id, 'delivered', actor))
            }}
          >
            {t('deliveries.confirmDelivered')}
          </Button>
        }
      >
        {stops.length > 0 && <p className="text-base text-slate-700">{t('deliveries.deliverStock')}</p>}
        {failures.length > 0 && (
          <p className="mt-2 text-base text-slate-700">{t('notDelivered.staysInStock', { count: failures.length })}</p>
        )}
      </BottomSheet>

      <BottomSheet
        open={confirm === 'cancel'}
        onOpenChange={(next) => !next && setConfirm(null)}
        title={t('deliveries.cancelTitle')}
        footer={
          <Button
            variant="danger"
            size="lg"
            className="w-full"
            onClick={() => {
              setConfirm(null)
              void run(() => cancelDelivery(delivery.id, actor))
            }}
          >
            {t('deliveries.cancel')}
          </Button>
        }
      >
        <p className="text-base text-slate-700">{t('deliveries.cancelHint')}</p>
      </BottomSheet>

      <NotDeliveredSheet
        key={`not-delivered-${notDelivered.key}`}
        open={notDelivered.open}
        onOpenChange={(next) => setNotDelivered((current) => ({ ...current, open: next }))}
        deliveryId={delivery.id}
        customerName={failingStop?.customer_name ?? ''}
        orders={ordersOf(notDelivered.customerId)}
        actor={actor}
      />

      <ExpenseSheet
        key={expenseSheet.key}
        open={expenseSheet.open}
        onOpenChange={(next) => setExpenseSheet((current) => ({ ...current, open: next }))}
        deliveryId={delivery.id}
        actor={actor}
        expense={expenseSheet.expense}
      />
    </>
  )
}
