import { ArrowDown, ArrowUp, Minus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { businessToday, formatDate } from '@/lib/dates'
import { formatMoney, formatPercentBps, profitMarginBps } from '@/lib/money'
import type { Period } from '@/lib/periods'
import type { CustomerProfitRow, PnlStatement, ProductProfitRow } from '@/lib/reports'
import { cn } from '@/lib/utils'
import {
  buildInsights,
  changeBps,
  comparisonPeriods,
  expensesByType,
  revenueSplit,
  topCustomers,
  topProducts,
  trendPlan,
  type ExpenseKind,
  type Insight,
  type Share,
} from './insights'
import { DeliveriesSection } from './DeliveriesSection'
import { FindingItem, Loading, RankedBars, Tile } from './insightParts'
import { TrendView } from './TrendView'
import { reportErrorKey, usePnl, useWindowTrend } from './useReports'

const usd = (cents: number): string => formatMoney({ amountMinor: cents, currency: 'USD' })
const share = (part: number, whole: number): string => {
  const bps = profitMarginBps(part, whole)
  return bps == null ? '—' : formatPercentBps(bps)
}

const EXPENSE_LABEL: Record<ExpenseKind, string> = {
  fuel: 'expense.fuel',
  loading: 'expense.loading',
  unloading: 'expense.unloading',
  otherTrip: 'expenses.otherTrip',
  overhead: 'expense.overhead',
}
const SPLIT_LABEL: Record<Share['key'], string> = {
  materials: 'dashboard.materials',
  tripCosts: 'reports.tripCosts',
  overhead: 'expense.overhead',
  profit: 'dashboard.profit',
}

export type OpenTab = (tab: 'product' | 'customer') => void

interface InsightsPanelProps {
  period: Period
  pnl: PnlStatement
  products: ProductProfitRow[] | undefined
  customers: CustomerProfitRow[] | undefined
  name: (row: ProductProfitRow) => string
  onOpen: OpenTab
}

/**
 * Report insights (FR-R6): the period's headline figures against the period before, how
 * revenue and profit moved day by day (or week by week), where the money went, the products
 * and customers that matter most, and findings in plain words. Everything is in the tables
 * of the other tabs too; the charts only make it quicker to see. Deliveries follow (FR-R7).
 */
export function InsightsPanel({ period, pnl, products, customers, name, onOpen }: InsightsPanelProps) {
  const { t, i18n } = useTranslation()
  const today = businessToday()
  const comparison = comparisonPeriods(period, today)
  const previous = usePnl(comparison?.previous ?? period, comparison != null)
  const plan = trendPlan(period, today)
  const trend = useWindowTrend(plan.window, plan.grain, true)

  const before = comparison ? previous.data : undefined
  const range = (p: Period): string =>
    p.from === p.to
      ? formatDate(p.from, i18n.language)
      : `${formatDate(p.from, i18n.language)} – ${formatDate(p.to, i18n.language)}`

  const findings = products && customers ? buildInsights(pnl, products, customers, name) : null
  const split = revenueSplit(pnl)
  const expenses = expensesByType(pnl)

  return (
    <div className="flex flex-col gap-4">
      {/* Headline figures, each with its change against the period before. */}
      <section aria-label={t('reports.insights.headline')} className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="mb-3">
          <h2 className="text-base font-semibold text-slate-900">{t('reports.insights.headline')}</h2>
          {comparison && (
            <p className="text-sm text-slate-600">{t('reports.insights.comparedWith', { range: range(comparison.previous) })}</p>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Kpi label={t('reports.revenue')} value={usd(pnl.revenue)} change={amountChange(pnl.revenue, before?.revenue)} />
          <Kpi
            label={t('reports.grossProfit')}
            value={usd(pnl.grossProfit)}
            negative={pnl.grossProfit < 0}
            change={amountChange(pnl.grossProfit, before?.grossProfit)}
          />
          <Kpi
            label={t('reports.netProfit')}
            value={usd(pnl.netProfit)}
            negative={pnl.netProfit < 0}
            change={amountChange(pnl.netProfit, before?.netProfit)}
          />
          <Kpi
            label={t('reports.insights.netMargin')}
            value={pnl.netMarginBps == null ? '—' : formatPercentBps(pnl.netMarginBps)}
            negative={(pnl.netMarginBps ?? 0) < 0}
            change={pointsChange(pnl.netMarginBps, before?.netMarginBps)}
            points
          />
        </dl>
        {previous.isError && comparison && (
          <p className="mt-2 text-sm text-slate-600">{t(reportErrorKey(previous.error))}</p>
        )}
      </section>

      {findings && findings.length > 0 && (
        <section aria-label={t('reports.insights.findings')} className="rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-base font-semibold text-slate-900">{t('reports.insights.findings')}</h2>
          <ul className="flex flex-col gap-2">
            {findings.map((finding) => (
              <Finding key={finding.key} finding={finding} />
            ))}
          </ul>
        </section>
      )}

      <section aria-label={t('reports.insights.overTime')} className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{t('reports.insights.overTime')}</h2>
          <p className="text-sm text-slate-600">
            {plan.extended ? t('reports.insights.last14') : t(`reports.insights.each.${plan.grain}`)}
          </p>
        </div>
        {trend.isError && (
          <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
            <p>{t(reportErrorKey(trend.error))}</p>
            <Button variant="secondary" className="mt-2" onClick={() => void trend.refetch()}>
              {t('sync.retry')}
            </Button>
          </div>
        )}
        {trend.isPending && !trend.isError && <Loading />}
        {trend.data && (
          <TrendView
            key={`${plan.window.from}_${plan.window.to}`}
            buckets={trend.data}
            chartLabel={(grain) => t(`reports.insights.chartLabel.${grain}`)}
            tableCaption={(grain) => t(`reports.insights.tableCaption.${grain}`)}
            dimmed={trend.isPlaceholderData}
          />
        )}
      </section>

      {pnl.revenue > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          <section aria-label={t('dashboard.split')} className="rounded-2xl bg-white p-4 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">{t('dashboard.split')}</h2>
            <p className="mb-3 text-sm text-slate-600">{t('reports.insights.splitHint')}</p>
            <RankedBars
              label={t('dashboard.split')}
              max={pnl.revenue}
              rows={split.map((part) => ({
                key: part.key,
                name: t(SPLIT_LABEL[part.key]),
                value: part.amount,
                figure: usd(part.amount),
                detail: share(part.amount, pnl.revenue),
                negative: part.amount < 0,
              }))}
            />
          </section>

          <section aria-label={t('dashboard.byType')} className="rounded-2xl bg-white p-4 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">{t('dashboard.byType')}</h2>
            <p className="mb-3 text-sm text-slate-600">{t('reports.insights.expensesHint', { amount: usd(pnl.expenses) })}</p>
            {expenses.length === 0 ? (
              <p className="py-4 text-center text-slate-600">{t('reports.insights.noExpenses')}</p>
            ) : (
              <RankedBars
                label={t('dashboard.byType')}
                rows={expenses.map((row) => ({
                  key: row.key,
                  name: t(EXPENSE_LABEL[row.key]),
                  value: row.amount,
                  figure: usd(row.amount),
                  detail: t('reports.ofRevenue', { pct: share(row.amount, pnl.revenue) }),
                }))}
              />
            )}
          </section>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label={t('reports.insights.topProducts')} className="rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">{t('reports.insights.topProducts')}</h2>
          <p className="mb-3 text-sm text-slate-600">{t('reports.insights.topProductsHint')}</p>
          {!products ? (
            <Loading />
          ) : products.length === 0 ? (
            <p className="py-4 text-center text-slate-600">{t('reports.empty')}</p>
          ) : (
            <>
              <RankedBars
                label={t('reports.insights.topProducts')}
                rows={topProducts(products).map((row) => ({
                  key: row.product_id,
                  name: name(row),
                  value: row.grossProfit,
                  figure: usd(row.grossProfit),
                  negative: row.grossProfit < 0,
                  detail: t('reports.insights.productDetail', {
                    revenue: usd(row.revenue),
                    margin: row.marginBps == null ? '—' : formatPercentBps(row.marginBps),
                  }),
                }))}
              />
              <SeeAll count={products.length} onClick={() => onOpen('product')} />
            </>
          )}
        </section>

        <section aria-label={t('reports.insights.topCustomers')} className="rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">{t('reports.insights.topCustomers')}</h2>
          <p className="mb-3 text-sm text-slate-600">{t('reports.insights.topCustomersHint')}</p>
          {!customers ? (
            <Loading />
          ) : topCustomers(customers).length === 0 ? (
            <p className="py-4 text-center text-slate-600">{t('reports.empty')}</p>
          ) : (
            <>
              <RankedBars
                label={t('reports.insights.topCustomers')}
                rows={topCustomers(customers).map((row) => ({
                  key: row.customer_id,
                  name: row.name,
                  value: row.revenue,
                  figure: usd(row.revenue),
                  detail:
                    row.owed > 0
                      ? t('reports.insights.customerDetailOwes', { net: usd(row.net), owed: usd(row.owed) })
                      : t('reports.insights.customerDetail', { net: usd(row.net) }),
                }))}
              />
              <SeeAll count={customers.length} onClick={() => onOpen('customer')} />
            </>
          )}
        </section>
      </div>

      <DeliveriesSection period={period} />
    </div>
  )
}

function SeeAll({ count, onClick }: { count: number; onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <Button variant="ghost" className="mt-2 w-full text-teal-800" onClick={onClick}>
      {t('reports.insights.seeAll', { count })}
    </Button>
  )
}

interface Change {
  direction: 'up' | 'down' | 'flat'
  text: string
}

/** Change of an amount, as a percentage of the amount before. */
function amountChange(now: number, before: number | undefined): Change | null | undefined {
  if (before === undefined) return undefined
  const bps = changeBps(now, before)
  if (bps == null) return null
  return { direction: bps > 0 ? 'up' : bps < 0 ? 'down' : 'flat', text: formatPercentBps(Math.abs(bps)) }
}

/** Change of a margin, in percentage points. */
function pointsChange(now: number | null, before: number | null | undefined): Change | null | undefined {
  if (before === undefined) return undefined
  if (now == null || before == null) return null
  const diff = now - before
  return { direction: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat', text: formatPercentBps(Math.abs(diff)).replace('%', '') }
}

/**
 * A headline figure. Its change says the direction in an arrow and in words (for screen
 * readers), and colour only repeats it: up is good for every figure on this row.
 */
function Kpi({
  label,
  value,
  change,
  negative,
  points,
}: {
  label: string
  value: string
  change: Change | null | undefined
  negative?: boolean
  /** The change is in percentage points, not percent. */
  points?: boolean
}) {
  const { t } = useTranslation()
  let detail: ReactNode = null
  if (change === null) {
    detail = <span className="text-slate-600">{t('reports.insights.nothingBefore')}</span>
  } else if (change) {
    const Icon = change.direction === 'up' ? ArrowUp : change.direction === 'down' ? ArrowDown : Minus
    const words =
      change.direction === 'flat'
        ? t('reports.insights.same')
        : t(`reports.insights.${change.direction}${points ? 'Points' : ''}`, { value: change.text })
    detail = (
      <span
        className={cn(
          'inline-flex items-center gap-1 font-medium',
          change.direction === 'up' ? 'text-emerald-800' : change.direction === 'down' ? 'text-red-700' : 'text-slate-600',
        )}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {words}
      </span>
    )
  }
  return <Tile label={label} value={value} detail={detail} negative={negative} />
}

function Finding({ finding }: { finding: Insight }) {
  const { t } = useTranslation()
  const names = finding.names ?? []
  const listed =
    finding.key === 'biggestExpense'
      ? t(EXPENSE_LABEL[names[0] as ExpenseKind])
      : names.length > 3
        ? `${names.slice(0, 3).join(', ')} ${t('reports.insights.andMore', { count: names.length - 3 })}`
        : names.join(', ')
  return (
    <FindingItem tone={finding.tone}>
      {t(`reports.insights.finding.${finding.key}`, {
        count: finding.count ?? 0,
        amount: finding.amount == null ? '' : usd(finding.amount),
        pct: finding.pctBps == null ? '—' : formatPercentBps(finding.pctBps),
        names: listed,
      })}
    </FindingItem>
  )
}
