import { useLiveQuery } from 'dexie-react-hooks'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Outlet, useMatch, useParams } from 'react-router'
import { usePermissions } from '@/app/auth-context'
import { Chips, type ChipOption } from '@/components/Chips'
import { MoneyText } from '@/components/MoneyText'
import { PageHeader } from '@/components/PageHeader'
import { SearchInput } from '@/components/SearchInput'
import { formatDate } from '@/lib/dates'
import { purchaseOrderSearchIndex } from '@/lib/db/documentSearch'
import { db } from '@/lib/db/schema'
import { useIsDesktop } from '@/lib/hooks'
import { matchesDocument } from '@/lib/search'
import { cn } from '@/lib/utils'
import { PoStatusBadge } from './PoStatusBadge'
import { comparePurchaseOrders, matchesFilter, totalOwedCents, type PoFilter } from './purchasingUtils'

/** Purchase orders (FR-PO6, FR-PO10); the detail opens beside the list on desktop. */
export function PurchasingLayout() {
  const { t, i18n } = useTranslation()
  const isDesktop = useIsDesktop()
  const { canManagePurchasing, canReceiveGoods } = usePermissions()
  const onList = useMatch('/purchasing') != null
  const { id: selectedId } = useParams()
  // Warehouse staff come here to receive; the office starts on everything.
  const [filter, setFilter] = useState<PoFilter>(canManagePurchasing ? 'all' : 'to_receive')
  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''

  const orders = useLiveQuery(() => db.purchaseOrders.toArray())
  const suppliers = useLiveQuery(() => db.suppliers.toArray()) ?? []
  // Only read when needed; null until then.
  const index = useLiveQuery(async () => (searching ? await purchaseOrderSearchIndex() : null), [searching])

  if (!isDesktop && !onList) return <Outlet />

  const names = new Map(suppliers.map((s) => [s.id, s.name]))
  const visible = (orders ?? [])
    .filter((po) => matchesFilter(po, filter))
    .filter((po) => {
      const entry = index?.get(po.id)
      return !searching || (entry != null && matchesDocument(entry, query))
    })
    .sort(comparePurchaseOrders)
  const owedCents = totalOwedCents(orders ?? [])

  // A search looks through every status; the filter can still narrow it afterwards.
  const search = (next: string): void => {
    if (query.trim() === '' && next.trim() !== '') setFilter('all')
    setQuery(next)
  }

  const options: ChipOption<PoFilter>[] = [
    { value: 'all', label: t('common.all') },
    { value: 'to_receive', label: t('purchasing.filter.to_receive') },
    ...(canManagePurchasing
      ? ([
          { value: 'owed', label: t('purchasing.filter.owed') },
          { value: 'draft', label: t('purchasing.filter.draft') },
        ] satisfies ChipOption<PoFilter>[])
      : []),
  ]

  return (
    <div className="flex h-full">
      <section className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title={t('purchasing.title')}
          backTo={isDesktop ? undefined : '/'}
          actions={
            canManagePurchasing && (
              <Link
                to="/purchasing/new"
                aria-label={t('purchasing.new')}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white hover:bg-teal-800"
              >
                <Plus aria-hidden="true" className="size-6" />
              </Link>
            )
          }
        />
        <div className="flex flex-col gap-2 border-b border-slate-200 bg-white p-3">
          {canReceiveGoods && <SearchInput value={query} onChange={search} label={t('purchasing.search')} />}
          <Chips variant="segmented" label={t('purchasing.filterLabel')} options={options} value={filter} onChange={setFilter} />
          {canManagePurchasing && owedCents > 0 && (
            <p className="text-sm text-slate-700">
              {t('purchasing.owedToSuppliers')}{' '}
              <MoneyText money={{ amountMinor: owedCents, currency: 'USD' }} className="font-semibold text-red-700" />
            </p>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!canReceiveGoods ? (
            <p className="p-8 text-center text-slate-600">{t('purchasing.noAccess')}</p>
          ) : orders === undefined || (searching && !index) ? (
            <p role="status" className="p-8 text-center text-slate-600">
              {t('common.loading')}
            </p>
          ) : visible.length === 0 ? (
            <p className="p-8 text-center text-slate-600">{searching ? t('common.noResults') : t('purchasing.empty')}</p>
          ) : (
            <ul className="divide-y divide-slate-200 bg-white">
              {visible.map((po) => (
                <li key={po.id}>
                  <Link
                    to={`/purchasing/${po.id}`}
                    aria-current={po.id === selectedId ? 'page' : undefined}
                    className={cn(
                      'flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-slate-50',
                      po.id === selectedId && 'bg-teal-50 hover:bg-teal-50',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold text-slate-900">
                          {po.number ?? t('purchasing.pendingNumber')}
                        </span>
                        <PoStatusBadge status={po.status} />
                        {po.pending && <span className="text-xs font-medium text-amber-800">{t('sync.pendingTag')}</span>}
                      </span>
                      <span className="block truncate text-sm text-slate-600">
                        {names.get(po.supplier_id) ?? '—'} · {formatDate(po.order_date, i18n.language)}
                        {po.expected_date &&
                          ` · ${t('purchasing.expected', { date: formatDate(po.expected_date, i18n.language) })}`}
                      </span>
                    </span>
                    {po.total_minor != null && (
                      <span className="shrink-0 text-right">
                        <MoneyText
                          money={{ amountMinor: po.payable_minor ?? po.total_minor, currency: po.currency }}
                          className="block text-base font-semibold"
                        />
                        {(po.owed_minor ?? 0) > 0 && (
                          <span className="block text-sm text-red-700">
                            {t('purchasing.owed')}{' '}
                            <MoneyText money={{ amountMinor: po.owed_minor ?? 0, currency: po.currency }} />
                          </span>
                        )}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      {isDesktop && !onList && (
        <aside className="w-[30rem] shrink-0 overflow-y-auto border-l border-slate-200 bg-slate-50">
          <Outlet />
        </aside>
      )}
    </div>
  )
}
