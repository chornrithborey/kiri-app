import { Download } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { usePermissions } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { PageHeader } from '@/components/PageHeader'
import { PeriodPicker } from '@/components/PeriodPicker'
import { Button } from '@/components/ui/button'
import { downloadCsv } from '@/lib/csv'
import { useIsDesktop, useLocalName, usePeriodChoice } from '@/lib/hooks'
import { formatMoney, formatPercentBps } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { discountsAndRounding, type CustomerProfitRow, type PnlStatement, type ProductProfitRow } from '@/lib/reports'
import { cn } from '@/lib/utils'
import { InsightsPanel } from './InsightsPanel'
import { customerCsv, pnlCsv, productCsv } from './reportCsv'
import { reportErrorKey, usePnl, useProfitByCustomer, useProfitByProduct } from './useReports'

type Tab = 'insights' | 'pnl' | 'product' | 'customer'
const TABS: readonly Tab[] = ['insights', 'pnl', 'product', 'customer']

const usd = (cents: number): string => formatMoney({ amountMinor: cents, currency: 'USD' })
const pct = (bps: number | null): string => (bps == null ? '—' : formatPercentBps(bps))
const tone = (cents: number): string => (cents < 0 ? 'text-red-700' : 'text-slate-900')

/** Insights, profit & loss, profit by product and by customer for a period, with CSV export (FR-R2..R6). */
export function ReportsScreen() {
  const { t } = useTranslation()
  const { canSeeReports } = usePermissions()
  const isDesktop = useIsDesktop()
  const localName = useLocalName()
  const [choice, setChoice] = usePeriodChoice()
  const [tab, setTab] = useState<Tab>('insights')
  const period = choice.period

  // The P&L is always needed: its revenue is what the product report has to add up to.
  const pnl = usePnl(period, canSeeReports)
  // Insights draw on all three reports.
  const products = useProfitByProduct(period, canSeeReports && (tab === 'product' || tab === 'insights'))
  const customers = useProfitByCustomer(period, canSeeReports && (tab === 'customer' || tab === 'insights'))

  if (!canSeeReports) {
    return (
      <>
        <PageHeader title={t('reports.title')} backTo={isDesktop ? undefined : '/'} />
        <p className="p-8 text-center text-slate-600">{t('reports.noAccess')}</p>
      </>
    )
  }

  const active = tab === 'pnl' || tab === 'insights' ? pnl : tab === 'product' ? products : customers
  const adjustment = pnl.data && products.data ? discountsAndRounding(pnl.data.revenue, products.data) : 0
  const ready =
    tab === 'pnl' ? pnl.data != null : tab === 'product' ? products.data != null && pnl.data != null : customers.data != null

  const exportCsv = (): void => {
    const name = `kiri-${tab}-${period.from}_${period.to}.csv`
    if (tab === 'pnl' && pnl.data) downloadCsv(name, pnlCsv(pnl.data, period, t))
    if (tab === 'product' && products.data) downloadCsv(name, productCsv(products.data, adjustment, period, t, localName))
    if (tab === 'customer' && customers.data) downloadCsv(name, customerCsv(customers.data, period, t))
  }

  return (
    <>
      <PageHeader title={t('reports.title')} backTo={isDesktop ? undefined : '/'} />
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4">
        <section className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm">
          <PeriodPicker id="reports-period" value={choice} onChange={setChoice} />
          <Chips<Tab>
            variant="segmented"
            // Four tabs do not fit one row on a phone (Khmer least of all): two rows of two there.
            className="grid grid-cols-2 gap-1 sm:flex sm:gap-0"
            label={t('reports.report')}
            value={tab}
            onChange={setTab}
            options={TABS.map((value) => ({ value, label: t(`reports.tab.${value}`) }))}
          />
        </section>

        {active.isError && (
          <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            <p>{t(reportErrorKey(active.error))}</p>
            <Button variant="secondary" className="mt-2" onClick={() => void active.refetch()}>
              {t('sync.retry')}
            </Button>
          </div>
        )}
        {active.isPending && !active.isError && (
          <p role="status" className="p-6 text-center text-slate-600">
            {t('common.loading')}
          </p>
        )}

        {tab === 'insights' && pnl.data && (
          <InsightsPanel
            period={period}
            pnl={pnl.data}
            products={products.data}
            customers={customers.data}
            name={localName}
            onOpen={setTab}
          />
        )}
        {tab === 'pnl' && pnl.data && <PnlTable pnl={pnl.data} />}
        {tab === 'product' && products.data && pnl.data && (
          <ProductTable rows={products.data} adjustment={adjustment} revenue={pnl.data.revenue} name={localName} />
        )}
        {tab === 'customer' && customers.data && <CustomerTable rows={customers.data} />}

        <div className="flex flex-col items-center gap-2">
          {tab !== 'insights' && (
            <Button variant="secondary" disabled={!ready} onClick={exportCsv}>
              <Download aria-hidden="true" className="size-5" />
              {t('reports.exportCsv')}
            </Button>
          )}
          <p className="text-center text-sm text-slate-600">
            {t('reports.usdNote')} {t('reports.basisNote')}
          </p>
        </div>
      </div>
    </>
  )
}

function Line({ label, value, strong, sub, indent }: { label: string; value: ReactNode; strong?: boolean; sub?: string; indent?: boolean }) {
  return (
    <div
      className={cn(
        'flex items-baseline justify-between gap-3 py-1.5',
        strong && 'border-t border-slate-200 pt-2 text-lg font-bold',
        indent && 'pl-4 text-slate-700',
      )}
    >
      <dt>
        {label}
        {sub && <span className="ml-2 text-sm font-normal text-slate-600">{sub}</span>}
      </dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </div>
  )
}

/** FR-R2: revenue down to net profit. Costs are shown as amounts taken off. */
function PnlTable({ pnl }: { pnl: PnlStatement }) {
  const { t } = useTranslation()
  const minus = (cents: number): string => (cents === 0 ? usd(0) : `−${usd(cents)}`)
  const result = (cents: number): ReactNode => <span className={tone(cents)}>{usd(cents)}</span>
  return (
    <section aria-label={t('reports.pnl')} className="rounded-2xl bg-white p-4 shadow-sm">
      <h2 className="mb-1 text-base font-semibold text-slate-900">{t('reports.pnl')}</h2>
      <dl className="text-base">
        <Line label={t('reports.revenue')} sub={t('reports.invoiceCount', { count: pnl.invoices })} value={usd(pnl.revenue)} />
        <Line
          label={t('reports.cogs')}
          sub={pnl.cogsShareBps == null ? undefined : t('reports.ofRevenue', { pct: pct(pnl.cogsShareBps) })}
          value={minus(pnl.cogs)}
        />
        <Line
          strong
          label={t('reports.grossProfit')}
          sub={pnl.grossMarginBps == null ? undefined : t('reports.margin', { pct: pct(pnl.grossMarginBps) })}
          value={result(pnl.grossProfit)}
        />
        <Line label={t('reports.tripCosts')} value={minus(pnl.tripCosts)} />
        <Line indent label={t('expense.fuel')} value={usd(pnl.fuel)} />
        <Line indent label={t('expense.loading')} value={usd(pnl.loading)} />
        <Line indent label={t('expense.unloading')} value={usd(pnl.unloading)} />
        <Line indent label={t('expenses.otherTrip')} value={usd(pnl.otherTrip)} />
        <Line strong label={t('reports.afterDeliveries')} value={result(pnl.profitAfterDeliveries)} />
        <Line label={t('expense.overhead')} value={minus(pnl.overhead)} />
        <Line
          strong
          label={t('reports.netProfit')}
          sub={pnl.netMarginBps == null ? undefined : t('reports.margin', { pct: pct(pnl.netMarginBps) })}
          value={result(pnl.netProfit)}
        />
      </dl>
    </section>
  )
}

const th = 'px-3 py-2 text-right text-sm font-semibold text-slate-600 first:text-left'
const td = 'px-3 py-2 text-right tabular-nums first:text-left'

/** FR-R3: quantity sold, revenue, gross profit and margin per product. */
function ProductTable({
  rows,
  adjustment,
  revenue,
  name,
}: {
  rows: ProductProfitRow[]
  adjustment: number
  revenue: number
  name: (row: ProductProfitRow) => string
}) {
  const { t } = useTranslation()
  const gross = rows.reduce((sum, row) => sum + row.grossProfit, 0) + adjustment
  if (rows.length === 0) return <Empty />
  return (
    <section aria-label={t('reports.byProduct')} className="overflow-x-auto rounded-2xl bg-white shadow-sm">
      <table className="w-full min-w-[34rem] text-base">
        <thead>
          <tr className="border-b border-slate-200">
            <th scope="col" className={th}>{t('reports.product')}</th>
            <th scope="col" className={th}>{t('reports.qtySold')}</th>
            <th scope="col" className={th}>{t('reports.revenue')}</th>
            <th scope="col" className={th}>{t('reports.grossProfit')}</th>
            <th scope="col" className={th}>{t('products.margin')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.product_id}>
              <th scope="row" className={cn(td, 'font-medium text-slate-900')}>{name(row)}</th>
              <td className={td}>
                {formatQty(row.qty)} {t(`unit.${row.unit}`)}
              </td>
              <td className={td}>{usd(row.revenue)}</td>
              <td className={cn(td, tone(row.grossProfit))}>{usd(row.grossProfit)}</td>
              <td className={td}>{pct(row.marginBps)}</td>
            </tr>
          ))}
          {adjustment !== 0 && (
            <tr>
              <th scope="row" className={cn(td, 'font-normal text-slate-700')}>{t('reports.discounts')}</th>
              <td className={td} />
              <td className={td}>{usd(adjustment)}</td>
              <td className={td}>{usd(adjustment)}</td>
              <td className={td} />
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-slate-200 font-bold">
            <th scope="row" className={td}>{t('invoices.total')}</th>
            <td className={td} />
            <td className={td}>{usd(revenue)}</td>
            <td className={cn(td, tone(gross))}>{usd(gross)}</td>
            <td className={td} />
          </tr>
        </tfoot>
      </table>
    </section>
  )
}

/** FR-R4: invoices, revenue, net profit after allocated trip costs, and what is owed. */
function CustomerTable({ rows }: { rows: CustomerProfitRow[] }) {
  const { t } = useTranslation()
  const sum = (pick: (row: CustomerProfitRow) => number): number => rows.reduce((total, row) => total + pick(row), 0)
  if (rows.length === 0) return <Empty />
  const net = sum((row) => row.net)
  return (
    <section aria-label={t('reports.byCustomer')} className="overflow-x-auto rounded-2xl bg-white shadow-sm">
      <table className="w-full min-w-[34rem] text-base">
        <thead>
          <tr className="border-b border-slate-200">
            <th scope="col" className={th}>{t('reports.customer')}</th>
            <th scope="col" className={th}>{t('reports.invoices')}</th>
            <th scope="col" className={th}>{t('reports.revenue')}</th>
            <th scope="col" className={th}>{t('reports.netProfit')}</th>
            <th scope="col" className={th}>{t('reports.owed')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.customer_id}>
              <th scope="row" className={cn(td, 'font-medium text-slate-900')}>{row.name}</th>
              <td className={td}>{row.invoices}</td>
              <td className={td}>{usd(row.revenue)}</td>
              <td className={cn(td, tone(row.net))}>{usd(row.net)}</td>
              <td className={cn(td, row.owed > 0 && 'font-semibold text-red-700')}>{usd(row.owed)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-slate-200 font-bold">
            <th scope="row" className={td}>{t('invoices.total')}</th>
            <td className={td}>{sum((row) => row.invoices)}</td>
            <td className={td}>{usd(sum((row) => row.revenue))}</td>
            <td className={cn(td, tone(net))}>{usd(net)}</td>
            <td className={td}>{usd(sum((row) => row.owed))}</td>
          </tr>
        </tfoot>
      </table>
      <p className="px-3 pb-3 pt-1 text-sm text-slate-600">{t('reports.customerNote')}</p>
    </section>
  )
}

function Empty() {
  const { t } = useTranslation()
  return <p className="rounded-2xl bg-white p-6 text-center text-slate-600 shadow-sm">{t('reports.empty')}</p>
}
