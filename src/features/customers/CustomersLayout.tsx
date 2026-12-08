import { useLiveQuery } from 'dexie-react-hooks'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Outlet, useMatch, useParams } from 'react-router'
import { usePermissions } from '@/app/auth-context'
import { MoneyText } from '@/components/MoneyText'
import { PageHeader } from '@/components/PageHeader'
import { SearchInput } from '@/components/SearchInput'
import { db } from '@/lib/db/schema'
import { useIsDesktop, useLocalName } from '@/lib/hooks'
import { searchCustomers } from '@/lib/search'
import { cn } from '@/lib/utils'

/** Customer list (FR-C1, FR-C2 search); the editor opens beside it on desktop. */
export function CustomersLayout() {
  const { t } = useTranslation()
  const isDesktop = useIsDesktop()
  const localName = useLocalName()
  const { canEditCustomers } = usePermissions()
  const onList = useMatch('/customers') != null
  const { id: selectedId } = useParams()
  const [query, setQuery] = useState('')

  const customers = useLiveQuery(() => db.customers.toArray())
  const provinces = useLiveQuery(() => db.provinces.toArray()) ?? []

  if (!isDesktop && !onList) return <Outlet />

  const provinceName = (code: string | null): string | null => {
    const province = provinces.find((p) => p.code === code)
    return province ? localName(province) : null
  }
  const results = searchCustomers(customers ?? [], query)

  return (
    <div className="flex h-full">
      <section className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title={t('customers.title')}
          backTo={isDesktop ? undefined : '/'}
          actions={
            canEditCustomers && (
              <Link
                to="/customers/new"
                aria-label={t('customers.new')}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white hover:bg-teal-800"
              >
                <Plus aria-hidden="true" className="size-6" />
              </Link>
            )
          }
        />
        <div className="border-b border-slate-200 bg-white p-3">
          <SearchInput value={query} onChange={setQuery} label={t('customers.search')} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {customers === undefined ? (
            <p role="status" className="p-8 text-center text-slate-600">
              {t('common.loading')}
            </p>
          ) : results.length === 0 ? (
            <p className="p-8 text-center text-slate-600">{t('customers.empty')}</p>
          ) : (
            <ul className="divide-y divide-slate-200 bg-white">
              {results.map((customer) => (
                <li key={customer.id}>
                  <Link
                    to={`/customers/${customer.id}`}
                    aria-current={customer.id === selectedId ? 'page' : undefined}
                    className={cn(
                      'flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-slate-50',
                      customer.id === selectedId && 'bg-teal-50 hover:bg-teal-50',
                      !customer.active && 'opacity-70',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-base font-medium text-slate-900">{customer.name}</span>
                        {!customer.active && (
                          <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">
                            {t('customers.inactive')}
                          </span>
                        )}
                        {customer.pending && (
                          <span className="shrink-0 text-xs font-medium text-amber-800">{t('sync.pendingTag')}</span>
                        )}
                      </span>
                      <span className="block truncate text-sm text-slate-600">
                        {[customer.phone, customer.site, provinceName(customer.province_code)]
                          .filter(Boolean)
                          .join(' · ') || t('customers.noPhone')}
                      </span>
                    </span>
                    {customer.credit_limit_cents != null && (
                      <span className="shrink-0 text-right text-sm text-slate-600">
                        {t('customers.limit')}
                        <MoneyText
                          money={{ amountMinor: customer.credit_limit_cents, currency: 'USD' }}
                          className="block text-base font-semibold text-slate-900"
                        />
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
        <aside className="w-[28rem] shrink-0 overflow-y-auto border-l border-slate-200 bg-slate-50">
          <Outlet />
        </aside>
      )}
    </div>
  )
}
