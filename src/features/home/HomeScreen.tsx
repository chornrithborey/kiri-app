import { useLiveQuery } from 'dexie-react-hooks'
import {
  ChartColumn,
  ChevronRight,
  ClipboardList,
  Package,
  PackageCheck,
  PackageX,
  Receipt,
  Settings,
  TriangleAlert,
  Truck,
  Users,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { canReceive, totalOwedCents } from '@/features/purchasing/purchasingUtils'
import { Dashboard } from '@/features/reports/Dashboard'
import { TrendsCard } from '@/features/reports/TrendsCard'
import { RateSheet } from '@/components/RateSheet'
import { db } from '@/lib/db/schema'
import { openFailures, waitingCount } from '@/lib/db/trips'
import { useCurrentRate } from '@/lib/hooks'
import { formatMoney } from '@/lib/money'

function Row({ to, icon, label, detail }: { to: string; icon: ReactNode; label: string; detail?: string }) {
  return (
    <li>
      <Link to={to} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-slate-50">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-800">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-medium text-slate-900">{label}</span>
          {detail && <span className="block text-sm text-slate-600">{detail}</span>}
        </span>
        <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
      </Link>
    </li>
  )
}

export function HomeScreen() {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const {
    canViewCustomers,
    canSetRate,
    canPlanDeliveries,
    canReceiveGoods,
    canManagePurchasing,
    canManageExpenses,
    canSeeReports,
    canVoidInvoices,
  } = usePermissions()
  const [rateOpen, setRateOpen] = useState(false)
  const [rateKey, setRateKey] = useState(0)
  const rate = useCurrentRate()
  const counts = useLiveQuery(async () => ({
    products: await db.products.filter((p) => p.active).count(),
    low: await db.products.filter((p) => p.is_low).count(),
    customers: await db.customers.filter((c) => c.active).count(),
    trips: await db.deliveries.filter((d) => d.status === 'scheduled' || d.status === 'on_the_road').count(),
    waiting: canPlanDeliveries ? await waitingCount() : 0,
    toReceive: canReceiveGoods ? (await db.purchaseOrders.toArray()).filter((po) => canReceive(po.status)).length : 0,
    owedCents: canManagePurchasing ? totalOwedCents(await db.purchaseOrders.toArray()) : 0,
  }), [canPlanDeliveries, canReceiveGoods, canManagePurchasing])
  // Orders the customer cancelled on the road wait for the owner to void them (FR-D15).
  // Paid ones cannot be voided yet, so they are not asked for here.
  const toVoid = useLiveQuery(async () => {
    if (!canVoidInvoices) return []
    const cancelled = [...(await openFailures()).values()].filter((f) => f.outcome === 'cancelled')
    const invoices = await db.invoices.bulkGet(cancelled.map((f) => f.invoice_id))
    return cancelled.filter((_, index) => (invoices[index]?.paid_minor ?? 0) === 0)
  }, [canVoidInvoices])

  return (
    <>
      <PageHeader title={t('home.title')} />
      <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
        <p className="text-lg text-slate-700">{t('home.greeting', { name: profile?.full_name ?? '' })}</p>

        <section className="rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="text-sm font-medium text-slate-600">{t('home.rateToday')}</h2>
          {rate == null ? (
            <p className="mt-1 flex items-center gap-2 text-base font-medium text-amber-800">
              <TriangleAlert aria-hidden="true" className="size-5" />
              {t('home.noRate')}
            </p>
          ) : (
            <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
              $1 = {formatMoney({ amountMinor: Math.round(rate), currency: 'KHR' })}
            </p>
          )}
          {canSetRate && (
            <Button
              variant="secondary"
              className="mt-3 w-full"
              onClick={() => {
                setRateKey((k) => k + 1)
                setRateOpen(true)
              }}
            >
              {rate == null ? t('rate.set') : t('rate.change')}
            </Button>
          )}
        </section>

        {counts && counts.low > 0 && (
          <Link
            to="/stock?status=low"
            className="flex min-h-14 items-center gap-3 rounded-2xl bg-amber-100 px-4 py-3 text-amber-950"
          >
            <TriangleAlert aria-hidden="true" className="size-6 shrink-0" />
            <span className="flex-1 text-base font-medium">{t('home.lowStock', { count: counts.low })}</span>
            <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
          </Link>
        )}

        {toVoid?.map((failure) => (
          <Link
            key={failure.id}
            to={`/invoices/${failure.invoice_id}`}
            className="flex min-h-14 items-center gap-3 rounded-2xl bg-red-50 px-4 py-3 text-red-950"
          >
            <PackageX aria-hidden="true" className="size-6 shrink-0" />
            <span className="flex-1 text-base font-medium">
              {t('notDelivered.homeVoid', {
                number: failure.invoice_number ?? t('invoices.pendingNumber'),
                name: failure.customer_name,
              })}
            </span>
            <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
          </Link>
        ))}

        {counts && counts.waiting > 0 && (
          <Link
            to="/deliveries/new"
            className="flex min-h-14 items-center gap-3 rounded-2xl bg-teal-50 px-4 py-3 text-teal-950"
          >
            <Truck aria-hidden="true" className="size-6 shrink-0" />
            <span className="flex-1 text-base font-medium">{t('home.ordersWaiting', { count: counts.waiting })}</span>
            <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
          </Link>
        )}

        {counts && counts.toReceive > 0 && (
          <Link
            to="/purchasing"
            className="flex min-h-14 items-center gap-3 rounded-2xl bg-teal-50 px-4 py-3 text-teal-950"
          >
            <PackageCheck aria-hidden="true" className="size-6 shrink-0" />
            <span className="flex-1 text-base font-medium">{t('home.toReceive', { count: counts.toReceive })}</span>
            <ChevronRight aria-hidden="true" className="size-5 shrink-0" />
          </Link>
        )}

        {canSeeReports && <TrendsCard />}
        {canSeeReports && <Dashboard />}

        <nav aria-label={t('home.shortcuts')} className="overflow-hidden rounded-2xl bg-white shadow-sm">
          <ul className="divide-y divide-slate-100">
            <Row
              to="/deliveries"
              icon={<Truck aria-hidden="true" className="size-5" />}
              label={t('nav.deliveries')}
              detail={counts ? t('home.tripCount', { count: counts.trips }) : undefined}
            />
            {canReceiveGoods && (
              <Row
                to="/purchasing"
                icon={<ClipboardList aria-hidden="true" className="size-5" />}
                label={t('nav.purchasing')}
                detail={
                  counts && counts.owedCents > 0
                    ? t('home.owedToSuppliers', { amount: formatMoney({ amountMinor: counts.owedCents, currency: 'USD' }) })
                    : undefined
                }
              />
            )}
            <Row
              to="/stock"
              icon={<Package aria-hidden="true" className="size-5" />}
              label={t('nav.stock')}
              detail={counts ? t('home.productCount', { count: counts.products }) : undefined}
            />
            {canViewCustomers && (
              <Row
                to="/customers"
                icon={<Users aria-hidden="true" className="size-5" />}
                label={t('nav.customers')}
                detail={counts ? t('home.customerCount', { count: counts.customers }) : undefined}
              />
            )}
            {canManageExpenses && (
              <Row to="/expenses" icon={<Receipt aria-hidden="true" className="size-5" />} label={t('nav.expenses')} />
            )}
            {canSeeReports && (
              <Row to="/reports" icon={<ChartColumn aria-hidden="true" className="size-5" />} label={t('nav.reports')} />
            )}
            <Row to="/settings" icon={<Settings aria-hidden="true" className="size-5" />} label={t('nav.settings')} />
          </ul>
        </nav>
      </div>
      {canSetRate && <RateSheet key={rateKey} open={rateOpen} onOpenChange={setRateOpen} current={rate} />}
    </>
  )
}
