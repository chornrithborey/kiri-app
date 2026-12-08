import { FileText, Home, Package, Plus, Truck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { NavLink, Outlet } from 'react-router'
import { cn } from '@/lib/utils'

const tabClass = ({ isActive }: { isActive: boolean }): string =>
  cn(
    'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium',
    isActive ? 'text-teal-700' : 'text-slate-600',
  )

/** Phone layout: content + bottom tab bar (FR-M1): Home, Invoices, + New, Trips, Stock. */
export function MobileShell() {
  const { t } = useTranslation()
  return (
    <div className="flex h-full flex-col">
      <main className="min-h-0 flex-1 overflow-y-auto print:overflow-visible">
        <Outlet />
      </main>
      <nav aria-label={t('nav.main')} className="flex border-t border-slate-200 bg-white pb-safe print:hidden">
        <NavLink to="/" end className={tabClass}>
          <Home aria-hidden="true" className="size-6" />
          {t('nav.home')}
        </NavLink>
        <NavLink to="/invoices" end className={tabClass}>
          <FileText aria-hidden="true" className="size-6" />
          {t('nav.invoices')}
        </NavLink>
        <NavLink to="/invoices/new" className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium text-slate-600">
          <span className="flex size-10 items-center justify-center rounded-full bg-teal-700 text-white">
            <Plus aria-hidden="true" className="size-6" />
          </span>
          <span className="sr-only">{t('nav.newInvoice')}</span>
        </NavLink>
        <NavLink to="/deliveries" className={tabClass}>
          <Truck aria-hidden="true" className="size-6" />
          {t('nav.trips')}
        </NavLink>
        <NavLink to="/stock" className={tabClass}>
          <Package aria-hidden="true" className="size-6" />
          {t('nav.stock')}
        </NavLink>
      </nav>
    </div>
  )
}
