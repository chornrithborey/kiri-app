import { ChartColumn, ClipboardList, FileText, Home, Package, Receipt, Settings, Truck, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink, Outlet } from 'react-router'
import { cn } from '@/lib/utils'
import { useAuth, usePermissions } from './auth-context'

function Item({ to, end, icon, label }: { to: string; end?: boolean; icon: ReactNode; label: string }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          'flex min-h-11 items-center gap-3 rounded-xl px-3 text-base font-medium',
          isActive ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-slate-200',
        )
      }
    >
      {icon}
      {label}
    </NavLink>
  )
}

/** Office layout: side menu + content. Same routes and data hooks as the phone layout. */
export function DesktopShell() {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const { canViewCustomers, canUseInvoices, canReceiveGoods, canManageExpenses, canSeeReports } = usePermissions()
  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-slate-200 bg-slate-100 p-3 print:hidden">
        <p className="px-3 py-3 text-lg font-bold text-teal-800">{t('app.name')}</p>
        <nav aria-label={t('nav.main')} className="flex flex-1 flex-col gap-1">
          <Item to="/" end icon={<Home aria-hidden="true" className="size-5" />} label={t('nav.home')} />
          {canUseInvoices && (
            <Item to="/invoices" icon={<FileText aria-hidden="true" className="size-5" />} label={t('nav.invoices')} />
          )}
          <Item to="/deliveries" icon={<Truck aria-hidden="true" className="size-5" />} label={t('nav.deliveries')} />
          {canReceiveGoods && (
            <Item
              to="/purchasing"
              icon={<ClipboardList aria-hidden="true" className="size-5" />}
              label={t('nav.purchasing')}
            />
          )}
          <Item to="/stock" icon={<Package aria-hidden="true" className="size-5" />} label={t('nav.stock')} />
          {canViewCustomers && (
            <Item to="/customers" icon={<Users aria-hidden="true" className="size-5" />} label={t('nav.customers')} />
          )}
          {canManageExpenses && (
            <Item to="/expenses" icon={<Receipt aria-hidden="true" className="size-5" />} label={t('nav.expenses')} />
          )}
          {canSeeReports && (
            <Item to="/reports" icon={<ChartColumn aria-hidden="true" className="size-5" />} label={t('nav.reports')} />
          )}
          <Item to="/settings" icon={<Settings aria-hidden="true" className="size-5" />} label={t('nav.settings')} />
        </nav>
        {profile && (
          <p className="px-3 py-2 text-sm text-slate-600">
            {profile.full_name}
            <span className="block">{t(`role.${profile.role}`)}</span>
          </p>
        )}
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto print:overflow-visible">
        <Outlet />
      </main>
    </div>
  )
}
