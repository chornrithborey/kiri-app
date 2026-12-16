import { useLiveQuery } from 'dexie-react-hooks'
import { Printer } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { usePermissions } from '@/app/auth-context'
import { BottomSheet } from '@/components/BottomSheet'
import { CopyButtons } from '@/components/CopyButtons'
import { DeliveryStatusBadge } from '@/components/DeliveryStatusBadge'
import { Field } from '@/components/Field'
import { MoneyText } from '@/components/MoneyText'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { businessToday, formatDate } from '@/lib/dates'
import { recordPayment, voidInvoice } from '@/lib/db/commands/invoices'
import { rateOn } from '@/lib/db/rates'
import { deliveryOfInvoice, loadTrip, openFailures } from '@/lib/db/trips'
import { db } from '@/lib/db/schema'
import type { LocalInvoice, LocalInvoiceLine, LocalPayment } from '@/lib/db/schema'
import { useLocalName, useSettings } from '@/lib/hooks'
import {
  costOfGoodsCents,
  formatMoney,
  overpayTolerance,
  parseMoneyInput,
  paymentInInvoiceCurrency,
  type Currency,
} from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { failureReason } from '@/lib/trips'
import { cn, newId } from '@/lib/utils'
import { invoiceReceipt, invoiceSummaryText } from './invoiceSummary'
import { InvoiceStatusBadge } from './InvoiceStatusBadge'
import { PaymentFields, type PaymentDraft } from './PaymentFields'
import { useInvoice } from './useInvoice'

/** Route element for /invoices/:id (FR-I12, FR-I13). */
export function InvoiceDetailScreen() {
  const { t, i18n } = useTranslation()
  const { id } = useParams()
  const localName = useLocalName()
  const { canSeeCosts, canUseInvoices, canVoidInvoices, canSeeTripMoney } = usePermissions()
  const data = useInvoice(id)
  const settings = useSettings()
  // The trip this invoice rides on, with its share of the trip costs (FR-I12, FR-D13).
  const trip = useLiveQuery(async () => {
    if (!id) return null
    const delivery = await deliveryOfInvoice(id)
    if (!delivery) return null
    const loaded = await loadTrip(delivery.id, { showMoney: canSeeTripMoney })
    return { delivery, order: loaded?.summary.orders.find((order) => order.invoiceId === id) ?? null }
  }, [id, canSeeTripMoney])
  // It came back from a trip and is neither void nor on another truck (FR-D15).
  const failure = useLiveQuery(async () => {
    const open = id ? (await openFailures()).get(id) : undefined
    if (!open) return null
    return { ...open, trip: (await db.deliveries.get(open.delivery_id)) ?? null }
  }, [id])
  const [paying, setPaying] = useState(false)
  const [voiding, setVoiding] = useState(false)

  if (data === undefined) {
    return (
      <p role="status" className="p-8 text-center text-slate-600">
        {t('common.loading')}
      </p>
    )
  }
  if (data === null) {
    return (
      <>
        <PageHeader title={t('invoices.title')} backTo="/invoices" />
        <p className="p-8 text-center text-slate-600">{t('invoices.notFound')}</p>
      </>
    )
  }

  const { invoice, customer, lines, payments, products } = data
  const currency = invoice.currency
  const money = (amountMinor: number, cur: Currency = currency): string =>
    formatMoney({ amountMinor, currency: cur })
  const isVoid = invoice.status === 'void'
  const balance = Math.max(invoice.balance_minor, 0)
  const row = 'flex items-baseline justify-between gap-3 py-1'

  const costKnown = canSeeCosts && lines.every((line) => line.unit_cost_snapshot != null)
  // Once delivered, the trip carries the cost at delivery; before that, the cost when saved.
  const cost = costKnown
    ? (trip?.order?.cogsBaseCents ??
      costOfGoodsCents(lines.map((l) => ({ qty: l.qty, unitCostUsd: l.unit_cost_snapshot ?? 0 }))))
    : null
  const tripShare = canSeeTripMoney && trip?.order ? trip.order.allocBaseCents : null

  const summaryInput = { business: settings, invoice, customer, lines, products }
  const summaryContext = { t, language: i18n.language, localName }

  return (
    <>
      <PageHeader
        title={invoice.number ?? t('invoices.pendingNumber')}
        backTo="/invoices"
        actions={
          <CopyButtons
            getText={() => invoiceSummaryText(summaryInput, summaryContext)}
            getReceipt={() => invoiceReceipt(summaryInput, summaryContext)}
          />
        }
      />
      <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
        <section className="rounded-2xl bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <InvoiceStatusBadge status={invoice.status} />
            {invoice.pending && (
              <span className="text-sm font-medium text-amber-800">{t('sync.pendingTag')}</span>
            )}
          </div>
          <p className="mt-2 text-lg font-semibold text-slate-900">{customer?.name ?? '—'}</p>
          {customer?.phone && <p className="text-sm text-slate-600">{customer.phone}</p>}
          <p className="mt-1 text-sm text-slate-600">
            {formatDate(invoice.invoice_date, i18n.language)} · {t(`terms.${invoice.terms}`)} ·{' '}
            {t('invoices.dueOn', { date: formatDate(invoice.due_date, i18n.language) })}
          </p>
          {trip ? (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-700">
              {t('invoices.delivery')}:
              <Link to={`/deliveries/${trip.delivery.id}`} className="font-semibold text-teal-800 underline">
                {trip.delivery.number ?? t('deliveries.pendingNumber')}
              </Link>
              <DeliveryStatusBadge status={trip.delivery.status} />
            </p>
          ) : (
            !isVoid &&
            !invoice.is_opening &&
            trip === null && <p className="mt-2 text-sm text-slate-600">{t('invoices.waitingForTruck')}</p>
          )}
          {failure && !isVoid && (
            <div
              className={cn(
                'mt-2 rounded-xl p-3 text-sm',
                failure.outcome === 'cancelled' ? 'bg-red-50 text-red-900' : 'bg-amber-100 text-amber-950',
              )}
            >
              <p className="font-semibold">
                {t(`notDelivered.planTag.${failure.outcome}`)} · {failureReason(failure, t)}
              </p>
              <p>
                {[
                  failure.trip?.number,
                  formatDate(businessToday(new Date(failure.failed_at)), i18n.language),
                  failure.failed_by_name,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {failure.outcome === 'cancelled' && (
                <p className="mt-1">
                  {t(
                    payments.length > 0
                      ? 'notDelivered.paidCannotVoid'
                      : canVoidInvoices
                        ? 'notDelivered.ownerVoid'
                        : 'notDelivered.askOwner',
                  )}
                </p>
              )}
              {failure.outcome === 'cancelled' && canVoidInvoices && payments.length === 0 && !trip && (
                <Button variant="danger" className="mt-2 w-full" onClick={() => setVoiding(true)}>
                  {t('invoices.void')}
                </Button>
              )}
            </div>
          )}
          {invoice.is_opening && (
            <p className="mt-2 rounded-xl bg-slate-100 p-3 text-sm text-slate-700">
              <span className="font-semibold">{t('invoices.openingBalance')}</span>
              <span className="block">{t('invoices.openingHint')}</span>
            </p>
          )}
          {isVoid && invoice.void_reason && (
            <p className="mt-2 rounded-xl bg-slate-100 p-3 text-sm text-slate-700">
              {t('invoices.voidReason')}: {invoice.void_reason}
            </p>
          )}
          {invoice.over_credit_limit && !isVoid && (
            <p className="mt-2 rounded-xl bg-red-50 p-3 text-sm text-red-900">{t('invoices.savedOverLimit')}</p>
          )}
        </section>

        <section className="rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            {invoice.is_opening ? t('invoices.openingBalance') : t('invoices.items')}
          </h2>
          <ul className="mt-1 divide-y divide-slate-100">
            {lines.map((line: LocalInvoiceLine, index) => {
              const product = products[index]
              return (
                <li key={line.id} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block text-base text-slate-900">{product ? localName(product) : '—'}</span>
                    <span className="block text-sm text-slate-600">
                      {formatQty(line.qty)} {product ? t(`unit.${product.unit}`) : ''} × {money(line.unit_price_minor)}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums">{money(line.line_total_minor)}</span>
                </li>
              )
            })}
          </ul>
          <dl className="mt-2 border-t border-slate-200 pt-2 text-base text-slate-700">
            <div className={row}>
              <dt>{t('invoices.subtotal')}</dt>
              <dd className="tabular-nums">{money(invoice.subtotal_minor)}</dd>
            </div>
            {invoice.discount_minor > 0 && (
              <div className={row}>
                <dt>{t('invoices.discount')}</dt>
                <dd className="tabular-nums">−{money(invoice.discount_minor)}</dd>
              </div>
            )}
            {invoice.rounding_minor !== 0 && (
              <div className={row}>
                <dt>{t('invoices.rounding')}</dt>
                <dd className="tabular-nums">{money(invoice.rounding_minor)}</dd>
              </div>
            )}
            <div className={cn(row, 'text-xl font-bold text-slate-900')}>
              <dt>{t('invoices.total')}</dt>
              <dd>
                <MoneyText
                  money={{ amountMinor: invoice.total_minor, currency }}
                  equivalentRate={invoice.fx_rate}
                  className="block text-right"
                />
              </dd>
            </div>
            <div className={cn(row, 'text-sm text-slate-600')}>
              <dt>{t('invoices.rateLabel')}</dt>
              <dd className="tabular-nums">$1 = {money(Math.round(invoice.fx_rate), 'KHR')}</dd>
            </div>
          </dl>
        </section>

        <section className="rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">{t('invoices.payments')}</h2>
          {payments.length === 0 ? (
            <p className="mt-1 text-sm text-slate-600">{t('invoices.noPayments')}</p>
          ) : (
            <ul className="mt-1 divide-y divide-slate-100">
              {payments.map((payment: LocalPayment) => (
                <li key={payment.id} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0 text-sm text-slate-600">
                    <span className="block text-base text-slate-900">{t(`method.${payment.method}`)}</span>
                    {formatDate(businessToday(new Date(payment.paid_at)), i18n.language)}
                    {payment.pending && <span className="ml-2 text-amber-800">{t('sync.pendingTag')}</span>}
                  </span>
                  <span className="shrink-0 text-right tabular-nums">
                    {money(payment.amount_minor, payment.currency)}
                    {payment.currency !== currency && (
                      <span className="block text-sm text-slate-600">
                        = {money(payment.amount_in_invoice_currency_minor)}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <dl className="mt-2 border-t border-slate-200 pt-2 text-base text-slate-700">
            <div className={row}>
              <dt>{t('invoices.paid')}</dt>
              <dd className="tabular-nums">{money(invoice.paid_minor)}</dd>
            </div>
            <div className={cn(row, 'text-lg font-bold', balance > 0 && !isVoid ? 'text-red-700' : 'text-slate-900')}>
              <dt>{t('invoices.balanceDue')}</dt>
              <dd>
                <MoneyText
                  money={{ amountMinor: isVoid ? 0 : balance, currency }}
                  equivalentRate={balance > 0 && !isVoid ? invoice.fx_rate : null}
                  className="block text-right"
                />
              </dd>
            </div>
          </dl>
          {canUseInvoices && !isVoid && balance > 0 && (
            <Button className="mt-3 w-full" onClick={() => setPaying(true)}>
              {t('invoices.recordPayment')}
            </Button>
          )}
        </section>

        {/* Internal figures for roles that may see costs (FR-I12). */}
        {cost != null && (
          <section className="rounded-2xl bg-slate-100 p-4">
            <h2 className="text-base font-semibold text-slate-900">{t('invoices.internal')}</h2>
            <dl className="mt-1 text-base text-slate-700">
              <div className={row}>
                <dt>{t('invoices.costOfMaterials')}</dt>
                <dd className="tabular-nums">{money(cost, 'USD')}</dd>
              </div>
              <div className={cn(row, 'font-semibold', invoice.total_base_cents - cost < 0 && 'text-red-700')}>
                <dt>{t('invoices.grossProfit')}</dt>
                <dd className="tabular-nums">{money(invoice.total_base_cents - cost, 'USD')}</dd>
              </div>
              {tripShare != null && (
                <>
                  <div className={row}>
                    <dt>{t('invoices.tripShare')}</dt>
                    <dd className="tabular-nums">{money(tripShare, 'USD')}</dd>
                  </div>
                  <div
                    className={cn(
                      row,
                      'font-semibold',
                      invoice.total_base_cents - cost - tripShare < 0 && 'text-red-700',
                    )}
                  >
                    <dt>{t('invoices.profitAfterTrip')}</dt>
                    <dd className="tabular-nums">{money(invoice.total_base_cents - cost - tripShare, 'USD')}</dd>
                  </div>
                </>
              )}
            </dl>
          </section>
        )}

        {invoice.note && (
          <section className="rounded-2xl bg-white p-4 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">{t('invoices.note')}</h2>
            <p className="mt-1 whitespace-pre-wrap text-base text-slate-700">{invoice.note}</p>
          </section>
        )}

        <div className="flex flex-col gap-2">
          <Link
            to={`/invoices/${invoice.id}/print`}
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-base font-semibold text-slate-900 hover:bg-slate-100"
          >
            <Printer aria-hidden="true" className="size-5" />
            {t('invoices.print')}
          </Link>
          {canVoidInvoices && !isVoid && payments.length === 0 && !trip && failure?.outcome !== 'cancelled' && (
            <Button variant="ghost" className="text-red-700" onClick={() => setVoiding(true)}>
              {t('invoices.void')}
            </Button>
          )}
        </div>
      </div>

      <RecordPaymentSheet key={`pay-${invoice.paid_minor}`} invoice={invoice} open={paying} onOpenChange={setPaying} />
      <VoidSheet
        key={failure?.id ?? 'void'}
        invoice={invoice}
        open={voiding}
        onOpenChange={setVoiding}
        initialReason={
          failure?.outcome === 'cancelled'
            ? `${t('notDelivered.planTag.cancelled')}: ${failureReason(failure, t)}`.slice(0, 200)
            : ''
        }
      />
    </>
  )
}

interface SheetProps {
  invoice: LocalInvoice
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Record a payment (FR-I13): partial or full, in USD and/or KHR, with a method. */
function RecordPaymentSheet({ invoice, open, onOpenChange }: SheetProps) {
  const { t } = useTranslation()
  const settings = useSettings()
  const [draft, setDraft] = useState<PaymentDraft>({ usdText: '', khrText: '', method: 'cash' })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // A payment keeps the rate in force on the day it is paid.
  const rate = useLiveQuery(async () => (await rateOn()) ?? null, [])

  const currency = invoice.currency
  const step = settings.khrRoundingStep
  const balance = Math.max(invoice.balance_minor, 0)
  const usd = parseMoneyInput(draft.usdText, 'USD') ?? 0
  const khr = parseMoneyInput(draft.khrText, 'KHR') ?? 0
  const money = (amountMinor: number): string => formatMoney({ amountMinor, currency })

  let counted = 0
  let tooMuch = false
  if (rate != null) {
    counted =
      paymentInInvoiceCurrency({ amountMinor: usd, currency: 'USD' }, currency, rate, step) +
      paymentInInvoiceCurrency({ amountMinor: khr, currency: 'KHR' }, currency, rate, step)
    tooMuch = counted > balance + overpayTolerance(currency, rate, step)
  }
  const offStep = khr % step !== 0
  const canSave = rate != null && usd + khr > 0 && !tooMuch && !offStep && !saving

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await recordPayment({
        invoice_id: invoice.id,
        payments: [
          ...(usd > 0 ? [{ id: newId(), method: draft.method, currency: 'USD' as const, amount_minor: usd }] : []),
          ...(khr > 0 ? [{ id: newId(), method: draft.method, currency: 'KHR' as const, amount_minor: khr }] : []),
        ],
      })
      onOpenChange(false)
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('invoices.recordPayment')}
      description={t('invoices.balanceIs', { balance: money(balance) })}
      footer={
        <Button size="lg" className="w-full" disabled={!canSave} onClick={() => void save()}>
          {t('invoices.savePayment')}
        </Button>
      }
    >
      {rate == null ? (
        <p role="alert" className="rounded-xl bg-amber-100 p-3 text-amber-950">
          {t('invoices.noRate')}
        </p>
      ) : (
        <>
          <PaymentFields
            idPrefix="record"
            value={draft}
            onChange={setDraft}
            dueMinor={balance}
            invoiceCurrency={currency}
            rate={rate}
          />
          <p aria-live="polite" className="mt-3 text-base text-slate-700">
            {t('invoices.balanceAfter', { balance: money(Math.max(balance - counted, 0)) })}
          </p>
          {tooMuch && (
            <p role="alert" className="mt-1 text-sm text-red-700">
              {t('errors.overpayment')}
            </p>
          )}
          {offStep && (
            <p role="alert" className="mt-1 text-sm text-red-700">
              {t('errors.khr_amount_step')}
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      )}
    </BottomSheet>
  )
}

/** Void an invoice with a reason (owner). Releases the reserved stock. */
function VoidSheet({ invoice, open, onOpenChange, initialReason }: SheetProps & { initialReason: string }) {
  const { t } = useTranslation()
  const [reason, setReason] = useState(initialReason)
  const [error, setError] = useState<string | null>(null)

  const save = async (): Promise<void> => {
    setError(null)
    try {
      await voidInvoice({ invoice_id: invoice.id, reason })
      onOpenChange(false)
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
    }
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('invoices.voidTitle')}
      description={t('invoices.voidHint')}
      footer={
        <Button variant="danger" size="lg" className="w-full" disabled={reason.trim() === ''} onClick={() => void save()}>
          {t('invoices.void')}
        </Button>
      }
    >
      <Field htmlFor="void-reason" label={t('invoices.voidReason')} required>
        <Input
          id="void-reason"
          value={reason}
          maxLength={200}
          autoComplete="off"
          onChange={(event) => setReason(event.target.value)}
        />
      </Field>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      )}
    </BottomSheet>
  )
}
