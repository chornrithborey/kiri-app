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
import { invoiceSearchIndex } from '@/lib/db/documentSearch'
import { db, type InvoiceStatus } from '@/lib/db/schema'
import { useIsDesktop } from '@/lib/hooks'
import { matchesDocument } from '@/lib/search'
import { cn } from '@/lib/utils'
import { InvoiceStatusBadge } from './InvoiceStatusBadge'

type Filter = 'all' | Exclude<InvoiceStatus, 'void'>

/** Invoice list (FR-I11); the detail opens beside it on desktop. */
export function InvoicesLayout() {
  const { t, i18n } = useTranslation()
  const isDesktop = useIsDesktop()
  const { canUseInvoices } = usePermissions()
  const onList = useMatch('/invoices') != null
  const { id: selectedId } = useParams()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''

  const invoices = useLiveQuery(() => db.invoices.orderBy('invoice_date').reverse().toArray())
  const customers = useLiveQuery(() => db.customers.toArray()) ?? []
  // FR-I11: the delivery each invoice rides on.
  const tripNumbers = useLiveQuery(async () => {
    const deliveries = new Map((await db.deliveries.toArray()).map((d) => [d.id, d.number]))
    const numbers = new Map<string, string | null>()
    for (const line of await db.tripLines.filter((l) => l.active).toArray()) {
      numbers.set(line.invoice_id, deliveries.get(line.delivery_id) ?? null)
    }
    return numbers
  })
  // Only read when needed; null until then.
  const index = useLiveQuery(async () => (searching ? await invoiceSearchIndex() : null), [searching])

  if (!isDesktop && !onList) return <Outlet />

  const names = new Map(customers.map((c) => [c.id, c.name]))
  const visible = (invoices ?? [])
    .filter((invoice) => filter === 'all' || invoice.status === filter)
    .filter((invoice) => {
      const entry = index?.get(invoice.id)
      return !searching || (entry != null && matchesDocument(entry, query))
    })
    // Newest first; unsynced invoices (no number yet) on top of their day.
    .sort((a, b) => b.invoice_date.localeCompare(a.invoice_date) || b.created_at.localeCompare(a.created_at))

  // A search looks through every status; the filter can still narrow it afterwards.
  const search = (next: string): void => {
    if (query.trim() === '' && next.trim() !== '') setFilter('all')
    setQuery(next)
  }

  const options: ChipOption<Filter>[] = [
    { value: 'all', label: t('common.all') },
    { value: 'unpaid', label: t('invoices.status.unpaid') },
    { value: 'partial', label: t('invoices.status.partial') },
    { value: 'paid', label: t('invoices.status.paid') },
  ]

  return (
    <div className="flex h-full">
      <section className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title={t('invoices.title')}
          actions={
            canUseInvoices &&
            isDesktop && (
              <Link
                to="/invoices/new"
                aria-label={t('invoices.new')}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white hover:bg-teal-800"
              >
                <Plus aria-hidden="true" className="size-6" />
              </Link>
            )
          }
        />
        <div className="flex flex-col gap-2 border-b border-slate-200 bg-white p-3">
          {canUseInvoices && <SearchInput value={query} onChange={search} label={t('invoices.search')} />}
          <Chips variant="segmented" label={t('invoices.filter')} options={options} value={filter} onChange={setFilter} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!canUseInvoices ? (
            <p className="p-8 text-center text-slate-600">{t('invoices.noAccess')}</p>
          ) : invoices === undefined || (searching && !index) ? (
            <p role="status" className="p-8 text-center text-slate-600">
              {t('common.loading')}
            </p>
          ) : visible.length === 0 ? (
            <p className="p-8 text-center text-slate-600">{searching ? t('common.noResults') : t('invoices.empty')}</p>
          ) : (
            <ul className="divide-y divide-slate-200 bg-white">
              {visible.map((invoice) => (
                <li key={invoice.id}>
                  <Link
                    to={`/invoices/${invoice.id}`}
                    aria-current={invoice.id === selectedId ? 'page' : undefined}
                    className={cn(
                      'flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-slate-50',
                      invoice.id === selectedId && 'bg-teal-50 hover:bg-teal-50',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            'text-base font-semibold text-slate-900',
                            // Dimming the whole row made void invoices too pale to read (contrast).
                            invoice.status === 'void' && 'line-through',
                          )}
                        >
                          {invoice.number ?? t('invoices.pendingNumber')}
                        </span>
                        <InvoiceStatusBadge status={invoice.status} />
                        {invoice.is_opening && (
                          <span className="text-xs font-medium text-slate-700">{t('invoices.openingBalance')}</span>
                        )}
                        {invoice.pending && (
                          <span className="text-xs font-medium text-amber-800">{t('sync.pendingTag')}</span>
                        )}
                      </span>
                      <span className="block truncate text-sm text-slate-600">
                        {names.get(invoice.customer_id) ?? '—'} · {formatDate(invoice.invoice_date, i18n.language)}
                        {tripNumbers?.has(invoice.id) &&
                          ` · ${tripNumbers.get(invoice.id) ?? t('deliveries.pendingNumber')}`}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <MoneyText
                        money={{ amountMinor: invoice.total_minor, currency: invoice.currency }}
                        className="block text-base font-semibold"
                      />
                      {invoice.status !== 'void' && invoice.balance_minor > 0 && (
                        <span className="block text-sm text-red-700">
                          {t('invoices.owes')}{' '}
                          <MoneyText money={{ amountMinor: invoice.balance_minor, currency: invoice.currency }} />
                        </span>
                      )}
                    </span>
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
