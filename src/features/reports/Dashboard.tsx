import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { DeliveryStatusBadge } from '@/components/DeliveryStatusBadge'
import { PeriodPicker } from '@/components/PeriodPicker'
import { Button } from '@/components/ui/button'
import { totalOwedCents } from '@/features/purchasing/purchasingUtils'
import { formatDate } from '@/lib/dates'
import { db } from '@/lib/db/schema'
import { usePeriodChoice } from '@/lib/hooks'
import { formatMoney, formatPercentBps, profitMarginBps } from '@/lib/money'
import { cn } from '@/lib/utils'
import { reportErrorKey, usePnl } from './useReports'

const usd = (cents: number): string => formatMoney({ amountMinor: cents, currency: 'USD' })
const share = (part: number, revenue: number): string => {
  const bps = profitMarginBps(part, revenue)
  return bps == null ? '—' : formatPercentBps(bps)
}

function Tile({ label, value, detail, negative }: { label: string; value: string; detail?: string; negative?: boolean }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className={cn('text-xl font-bold tabular-nums', negative ? 'text-red-700' : 'text-slate-900')}>{value}</dd>
      {detail && <dd className="text-sm text-slate-600">{detail}</dd>}
    </div>
  )
}

/**
 * Dashboard (FR-R1) for owner and office: revenue, cost of materials, expenses and net
 * profit for a period (default this week), how revenue splits, expenses by type, money to
 * collect and to pay, and recent deliveries. Figures come from the server; the rest is local.
 */
export function Dashboard() {
  const { t, i18n } = useTranslation()
  const [choice, setChoice] = usePeriodChoice()
  const pnl = usePnl(choice.period, true)

  const local = useLiveQuery(async () => {
    const balances = await db.customerBalances.toArray()
    const deliveries = await db.deliveries.orderBy('delivery_date').reverse().limit(30).toArray()
    return {
      toCollect: balances.reduce((sum, balance) => sum + Math.max(balance.balance_base_cents, 0), 0),
      owed: totalOwedCents(await db.purchaseOrders.toArray()),
      recent: deliveries.filter((delivery) => delivery.status !== 'cancelled').slice(0, 5),
    }
  }, [])

  const row = 'flex items-baseline justify-between gap-3 py-1'
  const data = pnl.data

  return (
    <section aria-label={t('dashboard.title')} className="flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">{t('dashboard.title')}</h2>
        <Link to="/reports" className="flex min-h-11 items-center text-base font-medium text-teal-800">
          {t('dashboard.openReports')}
          <ChevronRight aria-hidden="true" className="size-5" />
        </Link>
      </div>
      <PeriodPicker id="dashboard-period" value={choice} onChange={setChoice} />

      {pnl.isError && (
        <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          <p>{t(reportErrorKey(pnl.error))}</p>
          <Button variant="secondary" className="mt-2" onClick={() => void pnl.refetch()}>
            {t('sync.retry')}
          </Button>
        </div>
      )}
      {pnl.isPending && !pnl.isError && (
        <p role="status" className="py-4 text-center text-slate-600">
          {t('common.loading')}
        </p>
      )}

      {data && (
        <>
          <dl className="grid grid-cols-2 gap-2">
            <Tile label={t('reports.revenue')} value={usd(data.revenue)} detail={t('reports.invoiceCount', { count: data.invoices })} />
            <Tile
              label={t('reports.cogs')}
              value={usd(data.cogs)}
              detail={data.cogsShareBps == null ? undefined : t('reports.ofRevenue', { pct: formatPercentBps(data.cogsShareBps) })}
            />
            <Tile label={t('dashboard.expenses')} value={usd(data.expenses)} detail={t('dashboard.expensesHint')} />
            <Tile
              label={t('reports.netProfit')}
              value={usd(data.netProfit)}
              negative={data.netProfit < 0}
              detail={data.netMarginBps == null ? undefined : t('reports.margin', { pct: formatPercentBps(data.netMarginBps) })}
            />
          </dl>

          <div className="grid gap-4 sm:grid-cols-2">
            {/* How each dollar of revenue is used. */}
            <div>
              <h3 className="text-sm font-semibold text-slate-600">{t('dashboard.split')}</h3>
              <dl className="text-base">
                <div className={row}>
                  <dt>{t('dashboard.materials')}</dt>
                  <dd className="tabular-nums">{share(data.cogs, data.revenue)}</dd>
                </div>
                <div className={row}>
                  <dt>{t('reports.tripCosts')}</dt>
                  <dd className="tabular-nums">{share(data.tripCosts, data.revenue)}</dd>
                </div>
                <div className={row}>
                  <dt>{t('expense.overhead')}</dt>
                  <dd className="tabular-nums">{share(data.overhead, data.revenue)}</dd>
                </div>
                <div className={cn(row, 'font-semibold', data.netProfit < 0 && 'text-red-700')}>
                  <dt>{t('dashboard.profit')}</dt>
                  <dd className="tabular-nums">{share(data.netProfit, data.revenue)}</dd>
                </div>
              </dl>
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-600">{t('dashboard.byType')}</h3>
              <dl className="text-base">
                <div className={row}>
                  <dt>{t('expense.fuel')}</dt>
                  <dd className="tabular-nums">{usd(data.fuel)}</dd>
                </div>
                <div className={row}>
                  <dt>{t('expense.loading')}</dt>
                  <dd className="tabular-nums">{usd(data.loading)}</dd>
                </div>
                <div className={row}>
                  <dt>{t('expense.unloading')}</dt>
                  <dd className="tabular-nums">{usd(data.unloading)}</dd>
                </div>
                <div className={row}>
                  <dt>{t('expenses.otherTrip')}</dt>
                  <dd className="tabular-nums">{usd(data.otherTrip)}</dd>
                </div>
                <div className={row}>
                  <dt>{t('expense.overhead')}</dt>
                  <dd className="tabular-nums">{usd(data.overhead)}</dd>
                </div>
              </dl>
            </div>
          </div>
        </>
      )}

      {local && (
        <dl className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
          <div>
            <dt className="text-sm text-slate-600">{t('dashboard.toCollect')}</dt>
            <dd className="text-lg font-semibold tabular-nums text-slate-900">
              <Link to="/customers" className="underline decoration-slate-300">
                {usd(local.toCollect)}
              </Link>
            </dd>
          </div>
          <div>
            <dt className="text-sm text-slate-600">{t('dashboard.owedSuppliers')}</dt>
            <dd className="text-lg font-semibold tabular-nums text-slate-900">
              <Link to="/purchasing" className="underline decoration-slate-300">
                {usd(local.owed)}
              </Link>
            </dd>
          </div>
        </dl>
      )}

      {local && local.recent.length > 0 && (
        <div className="border-t border-slate-100 pt-3">
          <h3 className="text-sm font-semibold text-slate-600">{t('dashboard.recentDeliveries')}</h3>
          <ul className="divide-y divide-slate-100">
            {local.recent.map((delivery) => (
              <li key={delivery.id}>
                <Link to={`/deliveries/${delivery.id}`} className="flex min-h-11 items-center gap-3 py-1">
                  <span className="min-w-0 flex-1 truncate text-base text-slate-900">
                    <span className="font-medium">{delivery.number ?? t('deliveries.pendingNumber', { defaultValue: '…' })}</span>
                    <span className="text-slate-600">
                      {' · '}
                      {formatDate(delivery.delivery_date, i18n.language)} · {delivery.driver_name}
                    </span>
                  </span>
                  <DeliveryStatusBadge status={delivery.status} />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-sm text-slate-600">{t('reports.usdNote')}</p>
    </section>
  )
}
