import { useLiveQuery } from 'dexie-react-hooks'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { BottomSheet } from '@/components/BottomSheet'
import { Chips } from '@/components/Chips'
import { PageHeader } from '@/components/PageHeader'
import { PeriodPicker } from '@/components/PeriodPicker'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/dates'
import { deleteOverheadExpense } from '@/lib/db/commands/expenses'
import { db, type LocalExpense } from '@/lib/db/schema'
import { useIsDesktop, usePeriodChoice } from '@/lib/hooks'
import { formatMoney } from '@/lib/money'
import { EXPENSE_FILTERS, expenseTotals, visibleExpenses, type ExpenseFilter } from './expensesUtils'
import { OverheadSheet } from './OverheadSheet'

const usd = (cents: number): string => formatMoney({ amountMinor: cents, currency: 'USD' })

/**
 * Expenses (FR-E1..E3): trip expenses and overhead in one list, filtered by category and
 * period, with totals in dollars. Riel expenses show what was paid and its dollar value.
 */
export function ExpensesScreen() {
  const { t, i18n } = useTranslation()
  const { profile } = useAuth()
  const { canManageExpenses } = usePermissions()
  const isDesktop = useIsDesktop()
  const [choice, setChoice] = usePeriodChoice('this_month')
  const [filter, setFilter] = useState<ExpenseFilter>('all')
  const [sheet, setSheet] = useState({ key: 0, open: false })
  const [removing, setRemoving] = useState<LocalExpense | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { from, to } = choice.period

  const data = useLiveQuery(async () => {
    const expenses = await db.expenses.where('expense_date').between(from, to, true, true).toArray()
    const trips = new Map<string, string | null>()
    for (const delivery of await db.deliveries.toArray()) trips.set(delivery.id, delivery.number)
    return { expenses, trips }
  }, [from, to])

  if (!canManageExpenses) {
    return (
      <>
        <PageHeader title={t('expenses.title')} backTo={isDesktop ? undefined : '/'} />
        <p className="p-8 text-center text-slate-600">{t('expenses.noAccess')}</p>
      </>
    )
  }

  const inPeriodRows = visibleExpenses(data?.expenses ?? [], choice.period, 'all')
  const rows = filter === 'all' ? inPeriodRows : inPeriodRows.filter((expense) => expense.category === filter)
  const totals = expenseTotals(inPeriodRows)
  const shownTotal = filter === 'all' ? totals.total : totals.byCategory[filter]

  const remove = async (): Promise<void> => {
    if (!removing) return
    setError(null)
    try {
      await deleteOverheadExpense(removing.id, { id: profile?.id ?? null, role: profile?.role ?? null })
      setRemoving(null)
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
    }
  }

  const label = (expense: LocalExpense): string =>
    expense.category === 'overhead'
      ? t(`overhead.${expense.overhead_kind ?? 'other'}`)
      : t(`expense.${expense.category}`)

  return (
    <>
      <PageHeader title={t('expenses.title')} backTo={isDesktop ? undefined : '/'} />
      <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
        <Button size="lg" className="w-full" onClick={() => setSheet((s) => ({ key: s.key + 1, open: true }))}>
          <Plus aria-hidden="true" className="size-5" />
          {t('expenses.addOverhead')}
        </Button>

        <section className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm">
          <PeriodPicker id="expenses-period" value={choice} onChange={setChoice} />
          <Chips<ExpenseFilter>
            scroll
            label={t('expenses.filter')}
            value={filter}
            onChange={setFilter}
            options={EXPENSE_FILTERS.map((value) => ({
              value,
              label: value === 'all' ? t('common.all') : value === 'other' ? t('expenses.otherTrip') : t(`expense.${value}`),
            }))}
          />
        </section>

        {/* Totals (FR-E3) */}
        <section aria-label={t('expenses.totals')} className="rounded-2xl bg-white p-4 shadow-sm">
          <dl className="grid grid-cols-3 gap-3 text-center">
            <div>
              <dt className="text-sm text-slate-600">{t('expenses.tripCosts')}</dt>
              <dd className="text-lg font-semibold tabular-nums text-slate-900">{usd(totals.trips)}</dd>
            </div>
            <div>
              <dt className="text-sm text-slate-600">{t('expense.overhead')}</dt>
              <dd className="text-lg font-semibold tabular-nums text-slate-900">{usd(totals.overhead)}</dd>
            </div>
            <div>
              <dt className="text-sm text-slate-600">{t('invoices.total')}</dt>
              <dd className="text-lg font-bold tabular-nums text-slate-900">{usd(totals.total)}</dd>
            </div>
          </dl>
          <p className="mt-2 text-center text-sm text-slate-600">{t('reports.usdNote')}</p>
        </section>

        <section aria-label={t('expenses.list')} className="rounded-2xl bg-white shadow-sm">
          <div className="flex items-baseline justify-between gap-3 px-4 pt-4">
            <h2 className="text-base font-semibold text-slate-900">
              {t('expenses.count', { count: rows.length })}
            </h2>
            <p className="text-base font-semibold tabular-nums text-slate-900">{usd(shownTotal)}</p>
          </div>
          {data && rows.length === 0 && <p className="p-6 text-center text-slate-600">{t('expenses.empty')}</p>}
          <ul className="divide-y divide-slate-100">
            {rows.map((expense) => {
              const tripNumber = expense.delivery_id ? data?.trips.get(expense.delivery_id) : null
              return (
                <li key={expense.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-medium text-slate-900">
                      {label(expense)}
                      {expense.category === 'overhead' && (
                        <span className="font-normal text-slate-600"> · {t('expense.overhead')}</span>
                      )}
                      {expense.is_estimate && (
                        <span className="font-normal text-slate-600"> · {t('deliveries.estimateTag')}</span>
                      )}
                      {expense.pending && (
                        <span className="text-xs font-medium text-amber-800"> · {t('sync.pendingTag')}</span>
                      )}
                    </p>
                    <p className="truncate text-sm text-slate-600">
                      {formatDate(expense.expense_date, i18n.language)}
                      {expense.delivery_id && (
                        <>
                          {' · '}
                          <Link to={`/deliveries/${expense.delivery_id}`} className="font-medium text-teal-800 underline">
                            {tripNumber ?? t('expenses.trip')}
                          </Link>
                        </>
                      )}
                      {expense.description && ` · ${expense.description}`}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-base font-semibold tabular-nums text-slate-900">
                      {formatMoney({ amountMinor: expense.amount_minor, currency: expense.currency })}
                    </p>
                    {expense.currency === 'KHR' && (
                      <p className="text-sm tabular-nums text-slate-600">≈ {usd(expense.base_cents)}</p>
                    )}
                  </div>
                  {expense.category === 'overhead' && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('expenses.removeOf', { name: expense.description ?? label(expense) })}
                      onClick={() => setRemoving(expense)}
                    >
                      <Trash2 aria-hidden="true" className="size-5 text-red-700" />
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      </div>

      <OverheadSheet key={sheet.key} open={sheet.open} onOpenChange={(open) => setSheet((s) => ({ ...s, open }))} />

      <BottomSheet
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title={t('expenses.removeTitle')}
        description={
          removing
            ? `${label(removing)} · ${formatMoney({ amountMinor: removing.amount_minor, currency: removing.currency })}`
            : undefined
        }
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setRemoving(null)}>
              {t('common.back')}
            </Button>
            <Button variant="danger" className="flex-1" onClick={() => void remove()}>
              {t('expenses.remove')}
            </Button>
          </div>
        }
      >
        <p className="text-base text-slate-700">{t('expenses.removeHint')}</p>
        {error && (
          <p role="alert" className="mt-2 rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
      </BottomSheet>
    </>
  )
}
