import { useLiveQuery } from 'dexie-react-hooks'
import { Minus, Plus, TriangleAlert, UserRound, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { CustomerPicker } from '@/components/CustomerPicker'
import { Field } from '@/components/Field'
import { MoneyText } from '@/components/MoneyText'
import { NumberField } from '@/components/NumberField'
import { PageHeader } from '@/components/PageHeader'
import { RateSheet } from '@/components/RateSheet'
import { ProductPicker, type PickedLine } from '@/components/ProductPicker'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { businessToday, dueDateFor, formatDate } from '@/lib/dates'
import { customerBalanceCents } from '@/lib/db/balances'
import { createInvoice } from '@/lib/db/commands/invoices'
import { rateOn } from '@/lib/db/rates'
import {
  INVOICE_TERMS,
  type InvoiceTerms,
  type LocalCustomer,
  type PaymentMethod,
} from '@/lib/db/schema'
import { useLocalName, useSettings } from '@/lib/hooks'
import {
  convertMoney,
  convertUnitPrice,
  formatMoney,
  formatPercentBps,
  lineTotalMinor,
  moneyToInput,
  parseMoneyInput,
  roundToStep,
  type Currency,
} from '@/lib/money'
import { addQty, formatQty, subQty } from '@/lib/qty'
import { cn, newId } from '@/lib/utils'
import {
  creditPosition,
  lineMarginBps,
  overAvailableIds,
  stockBlockedIds,
  summarizeDraft,
  type DraftLine,
} from './invoiceUtils'
import { PaymentFields, type PaymentDraft } from './PaymentFields'
import { ReviewSheet } from './ReviewSheet'

const SYMBOL: Record<Currency, string> = { USD: '$', KHR: '៛' }

/** New invoice (FR-I1..I10): one screen, stacked on phones, form + summary on desktop. */
export function NewInvoiceScreen() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const localName = useLocalName()
  const settings = useSettings()
  const { profile } = useAuth()
  const { role, canUseInvoices, canSeeCosts, canEditCustomers, canSetRate } = usePermissions()

  const [customer, setCustomer] = useState<LocalCustomer | null>(null)
  const [date, setDate] = useState(businessToday())
  // Terms are optional: until the user picks some, the invoice uses the default (due on receipt).
  const [chosenTerms, setChosenTerms] = useState<InvoiceTerms | null>(null)
  const [termsOpen, setTermsOpen] = useState(false)
  const [currency, setCurrency] = useState<Currency>('USD')
  const [lines, setLines] = useState<DraftLine[]>([])
  const [discountText, setDiscountText] = useState('')
  const [payment, setPayment] = useState<PaymentDraft>({ usdText: '', khrText: '', method: 'cash' })
  const [note, setNote] = useState('')

  const [customerOpen, setCustomerOpen] = useState(false)
  const [picker, setPicker] = useState<{ key: number; open: boolean; editing: DraftLine | null }>({
    key: 0,
    open: false,
    editing: null,
  })
  const [reviewOpen, setReviewOpen] = useState(false)
  const [reviewKey, setReviewKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rateOpen, setRateOpen] = useState(false)
  const [rateKey, setRateKey] = useState(0)

  // The invoice keeps the rate in force on its date.
  const rate = useLiveQuery(async () => (await rateOn(date)) ?? null, [date])
  const customerBalance = useLiveQuery(
    async () => (customer ? customerBalanceCents(customer.id) : 0),
    [customer?.id],
  )

  if (!canUseInvoices) {
    return (
      <>
        <PageHeader title={t('invoices.new')} />
        <p className="p-8 text-center text-slate-600">{t('invoices.noAccess')}</p>
      </>
    )
  }
  if (rate === undefined) {
    return (
      <p role="status" className="p-8 text-center text-slate-600">
        {t('common.loading')}
      </p>
    )
  }
  if (rate === null) {
    // No rate on or before this date (it is before the first rate ever set). Keep the date
    // field so the user can pick another day; the owner can set the missing rate right here.
    return (
      <>
        <PageHeader title={t('invoices.new')} />
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
          <section className="rounded-2xl bg-white p-4 shadow-sm">
            <Field htmlFor="invoice-date" label={t('invoices.date')}>
              <Input
                id="invoice-date"
                type="date"
                value={date}
                max={businessToday()}
                onChange={(event) => event.target.value && setDate(event.target.value)}
              />
            </Field>
          </section>
          <div role="alert" className="flex flex-col gap-3 rounded-2xl bg-amber-100 p-4 text-amber-950">
            <p className="flex items-start gap-2">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              {canSetRate
                ? t('invoices.noRateOwner', { date: formatDate(date, i18n.language) })
                : t('invoices.noRateAsk', { date: formatDate(date, i18n.language) })}
            </p>
            {canSetRate && (
              <Button
                onClick={() => {
                  setRateKey((key) => key + 1)
                  setRateOpen(true)
                }}
              >
                {t('invoices.setRateFor', { date: formatDate(date, i18n.language) })}
              </Button>
            )}
            {date !== businessToday() && (
              <Button variant="secondary" onClick={() => setDate(businessToday())}>
                {t('invoices.useToday')}
              </Button>
            )}
          </div>
        </div>
        {canSetRate && (
          <RateSheet key={rateKey} open={rateOpen} onOpenChange={setRateOpen} current={null} date={date} />
        )}
      </>
    )
  }

  const step = settings.khrRoundingStep
  const defaultTerms: InvoiceTerms = INVOICE_TERMS.find((value) => value === settings.defaultTerms) ?? 'on_receipt'
  const terms = chosenTerms ?? defaultTerms
  const discountMinor = parseMoneyInput(discountText, currency) ?? 0
  const summary = summarizeDraft({
    lines,
    discountMinor,
    currency,
    rate,
    payUsdMinor: parseMoneyInput(payment.usdText, 'USD') ?? 0,
    payKhrMinor: parseMoneyInput(payment.khrText, 'KHR') ?? 0,
    step,
  })
  const { totals } = summary
  const credit = customer
    ? creditPosition(customer, customerBalance ?? 0, totals.totalBaseCents, summary.paidBaseCents, role)
    : null
  const overIds = overAvailableIds(lines)
  const blockedIds = stockBlockedIds(lines, overIds, settings)
  const stockIsBlocked = blockedIds.size > 0

  const discountTooBig = discountMinor > totals.subtotalMinor
  const khrPaymentOffStep = (parseMoneyInput(payment.khrText, 'KHR') ?? 0) % step !== 0
  // FR-I7: a customer and at least one line. Credit and stock are warnings unless the role rules block.
  const problems: string[] = []
  if (!customer) problems.push(t('invoices.needCustomer'))
  if (lines.length === 0) problems.push(t('invoices.needLine'))
  if (discountTooBig) problems.push(t('errors.invalid_discount'))
  if (khrPaymentOffStep) problems.push(t('errors.khr_amount_step'))
  if (summary.overpaid) problems.push(t('errors.overpayment'))
  if (credit?.blocked) problems.push(t('errors.credit_limit_exceeded'))
  if (stockIsBlocked) problems.push(t('errors.insufficient_available'))
  const canReview = problems.length === 0

  // ---- line editing ---------------------------------------------------------
  const openPicker = (editing: DraftLine | null): void =>
    setPicker((current) => ({ key: current.key + 1, open: true, editing }))

  const onPicked = (picked: PickedLine): void => {
    setLines((current) => {
      const index = current.findIndex((l) => l.product.id === picked.product.id)
      const line: DraftLine = {
        id: index >= 0 ? (current[index]?.id ?? newId()) : newId(),
        product: picked.product,
        qty: picked.qty,
        unitPriceMinor: picked.unitPriceMinor,
      }
      // The same product again replaces its line rather than adding a second one.
      return index >= 0 ? current.map((l, i) => (i === index ? line : l)) : [...current, line]
    })
  }
  const changeQty = (id: string, delta: number): void =>
    setLines((current) =>
      current.flatMap((line) => {
        if (line.id !== id) return [line]
        const qty = delta > 0 ? addQty(line.qty, delta) : subQty(line.qty, -delta)
        return qty <= 0 ? [] : [{ ...line, qty }]
      }),
    )

  // FR-I4: switching currency converts the prices already entered.
  const switchCurrency = (next: Currency): void => {
    if (next === currency) return
    setLines((current) =>
      current.map((line) => ({
        ...line,
        unitPriceMinor: convertUnitPrice(line.unitPriceMinor, currency, next, rate, step),
      })),
    )
    if (discountMinor > 0) {
      const converted = convertMoney({ amountMinor: discountMinor, currency }, next, rate).amountMinor
      setDiscountText(moneyToInput(next === 'KHR' ? roundToStep(converted, step) : converted, next))
    }
    setCurrency(next)
  }

  const save = async (): Promise<void> => {
    if (!customer || saving) return
    setSaving(true)
    setError(null)
    try {
      const method: PaymentMethod = payment.method
      const usd = parseMoneyInput(payment.usdText, 'USD') ?? 0
      const khr = parseMoneyInput(payment.khrText, 'KHR') ?? 0
      const id = await createInvoice(
        {
          id: newId(),
          customer_id: customer.id,
          invoice_date: date,
          terms,
          currency,
          discount_minor: discountMinor,
          note: note.trim() || null,
          lines: lines.map((line) => ({
            id: line.id,
            product_id: line.product.id,
            qty: line.qty,
            unit_price_minor: line.unitPriceMinor,
          })),
          payments: [
            ...(usd > 0 ? [{ id: newId(), method, currency: 'USD' as const, amount_minor: usd }] : []),
            ...(khr > 0 ? [{ id: newId(), method, currency: 'KHR' as const, amount_minor: khr }] : []),
          ],
        },
        { createdBy: profile?.id ?? null },
      )
      void navigate(`/invoices/${id}`, { replace: true })
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
      setReviewOpen(false)
      setSaving(false)
    }
  }

  const money = (amountMinor: number, cur: Currency = currency): string =>
    formatMoney({ amountMinor, currency: cur })
  const row = 'flex items-baseline justify-between gap-3 py-1'

  return (
    <>
      <PageHeader title={t('invoices.new')} backTo="/invoices" />
      <div className="mx-auto max-w-5xl gap-4 p-4 md:grid md:grid-cols-[minmax(0,1fr)_22rem] md:items-start">
        <div className="flex flex-col gap-4">
          {/* Customer */}
          <section className="rounded-2xl bg-white p-4 shadow-sm">
            <button
              type="button"
              onClick={() => setCustomerOpen(true)}
              className="flex min-h-14 w-full items-center gap-3 text-left"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-teal-50 text-teal-800">
                <UserRound aria-hidden="true" className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-slate-600">{t('invoices.customer')}</span>
                <span className={cn('block truncate text-lg font-semibold', !customer && 'text-teal-800')}>
                  {customer ? customer.name : t('customers.pick')}
                </span>
                {customer?.phone && <span className="block text-sm text-slate-600">{customer.phone}</span>}
              </span>
            </button>
            {credit && (
              <p
                role={credit.overCents > 0 ? 'alert' : undefined}
                className={cn(
                  'mt-2 rounded-xl p-3 text-sm',
                  credit.overCents > 0 ? 'bg-red-50 text-red-900' : 'bg-slate-100 text-slate-700',
                )}
              >
                {t('invoices.creditLine', {
                  balance: money(credit.balanceCents, 'USD'),
                  limit: money(credit.limitCents, 'USD'),
                })}
                {credit.overCents > 0 && (
                  <strong className="block">
                    {t('invoices.creditOver', { over: money(credit.overCents, 'USD') })}
                  </strong>
                )}
              </p>
            )}
          </section>

          {/* Date, terms, currency */}
          <section className="flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field htmlFor="invoice-date" label={t('invoices.date')}>
                <Input
                  id="invoice-date"
                  type="date"
                  value={date}
                  max={businessToday()}
                  onChange={(event) => event.target.value && setDate(event.target.value)}
                />
              </Field>
              <div>
                <p className="mb-1.5 text-sm font-medium text-slate-700">{t('invoices.currency')}</p>
                <Chips<Currency>
                  variant="segmented"
                  label={t('invoices.currency')}
                  value={currency}
                  onChange={switchCurrency}
                  options={[
                    { value: 'USD', label: 'USD $' },
                    { value: 'KHR', label: 'KHR ៛' },
                  ]}
                />
              </div>
            </div>
            {/* Payment terms are optional: collapsed by default, showing what will apply. */}
            <div>
              <div className="flex items-center gap-3">
                <p className="min-w-0 flex-1 text-base text-slate-700">
                  <span className="block text-sm font-medium">
                    {t('invoices.terms')} <span className="font-normal text-slate-600">{t('common.optional')}</span>
                  </span>
                  <span className="font-semibold text-slate-900">{t(`terms.${terms}`)}</span>
                  {' · '}
                  {t('invoices.dueOn', { date: formatDate(dueDateFor(date, terms), i18n.language) })}
                </p>
                <Button
                  variant="secondary"
                  aria-expanded={termsOpen}
                  aria-controls="invoice-terms"
                  onClick={() => setTermsOpen((open) => !open)}
                >
                  {termsOpen ? t('common.done') : t('common.change')}
                </Button>
              </div>
              {termsOpen && (
                <Chips<InvoiceTerms>
                  className="mt-2"
                  label={t('invoices.terms')}
                  value={terms}
                  onChange={setChosenTerms}
                  options={INVOICE_TERMS.map((value) => ({ value, label: t(`terms.${value}`) }))}
                />
              )}
              <p id="invoice-terms" className="mt-1.5 text-sm text-slate-600">
                {t('invoices.rateUsed', { rate: money(Math.round(rate), 'KHR') })}
              </p>
            </div>
          </section>

          {/* Lines */}
          <section className="rounded-2xl bg-white shadow-sm">
            <h2 className="px-4 pt-4 text-base font-semibold text-slate-900">{t('invoices.items')}</h2>
            <ul className="divide-y divide-slate-100">
              {lines.map((line) => {
                const margin = canSeeCosts ? lineMarginBps(line, currency, rate) : null
                const belowCost = margin != null && margin < 0
                const unit = t(`unit.${line.product.unit}`)
                return (
                  <li key={line.id} className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => openPicker(line)}
                      aria-label={t('invoices.editLine', { name: localName(line.product) })}
                      className="flex w-full items-start justify-between gap-3 text-left"
                    >
                      <span className="min-w-0">
                        <span className="block text-base font-medium text-slate-900">{localName(line.product)}</span>
                        <span className="block text-sm text-slate-600">
                          {formatQty(line.qty)} {unit} × {money(line.unitPriceMinor)}
                        </span>
                      </span>
                      <span className="shrink-0 text-base font-semibold tabular-nums">
                        {money(lineTotalMinor(line.qty, line.unitPriceMinor))}
                      </span>
                    </button>

                    {margin != null && (
                      <p className={cn('mt-1 text-sm', belowCost ? 'font-semibold text-red-700' : 'text-slate-600')}>
                        {belowCost ? t('invoices.belowCost') : t('products.margin')}: {formatPercentBps(margin)}
                      </p>
                    )}
                    {overIds.has(line.id) &&
                      (blockedIds.has(line.id) ? (
                        <p className="mt-1 text-sm font-medium text-red-700">
                          {t('invoices.overAvailableBlocked', { qty: formatQty(line.product.available), unit })}
                        </p>
                      ) : (
                        <p className="mt-1 text-sm text-amber-800">
                          {t('invoices.overAvailable', { qty: formatQty(line.product.available), unit })}
                        </p>
                      ))}

                    {/* FR-M3: inline −/+; at the minimum quantity − becomes × (remove). */}
                    <div className="mt-2 flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="icon"
                        aria-label={
                          line.qty <= 1
                            ? t('invoices.removeLine', { name: localName(line.product) })
                            : t('products.decrease')
                        }
                        onClick={() => changeQty(line.id, -1)}
                      >
                        {line.qty <= 1 ? (
                          <X aria-hidden="true" className="size-5 text-red-700" />
                        ) : (
                          <Minus aria-hidden="true" className="size-5" />
                        )}
                      </Button>
                      <span className="min-w-16 text-center text-lg font-semibold tabular-nums">
                        {formatQty(line.qty)}
                      </span>
                      <Button
                        variant="secondary"
                        size="icon"
                        aria-label={t('products.increase')}
                        onClick={() => changeQty(line.id, 1)}
                      >
                        <Plus aria-hidden="true" className="size-5" />
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
            <div className="p-4">
              <Button variant="secondary" className="w-full" onClick={() => openPicker(null)}>
                <Plus aria-hidden="true" className="size-5" />
                {t('products.pick')}
              </Button>
            </div>
          </section>

          {/* Discount, payment, note */}
          <section className="flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm">
            <Field
              htmlFor="discount"
              label={t('invoices.discount')}
              error={discountTooBig ? t('errors.invalid_discount') : undefined}
            >
              <NumberField
                id="discount"
                label={t('invoices.discount')}
                value={discountText}
                onChange={setDiscountText}
                maxDecimals={currency === 'USD' ? 2 : 0}
                prefix={SYMBOL[currency]}
                invalid={discountTooBig}
                describedBy="discount-msg"
              />
            </Field>
            <div>
              <h2 className="mb-2 text-base font-semibold text-slate-900">{t('invoices.paidNow')}</h2>
              <PaymentFields
                idPrefix="pay-now"
                value={payment}
                onChange={setPayment}
                dueMinor={totals.totalMinor}
                invoiceCurrency={currency}
                rate={rate}
              />
            </div>
            <Field htmlFor="invoice-note" label={t('invoices.note')}>
              <Textarea
                id="invoice-note"
                value={note}
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
              />
            </Field>
          </section>
        </div>

        {/* FR-I6 live summary */}
        <aside className="mt-4 flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm md:sticky md:top-20 md:mt-0">
          <h2 className="text-base font-semibold text-slate-900">{t('invoices.summary')}</h2>
          <dl className="text-base text-slate-700">
            <div className={row}>
              <dt>{t('invoices.subtotal')}</dt>
              <dd className="tabular-nums">{money(totals.subtotalMinor)}</dd>
            </div>
            {totals.discountMinor > 0 && (
              <div className={row}>
                <dt>{t('invoices.discount')}</dt>
                <dd className="tabular-nums">−{money(totals.discountMinor)}</dd>
              </div>
            )}
            {totals.roundingMinor !== 0 && (
              <div className={row}>
                <dt>{t('invoices.rounding')}</dt>
                <dd className="tabular-nums">{money(totals.roundingMinor)}</dd>
              </div>
            )}
            <div className={cn(row, 'border-t border-slate-200 pt-2 text-lg font-bold text-slate-900')}>
              <dt>{t('invoices.total')}</dt>
              <dd>
                <MoneyText
                  money={{ amountMinor: totals.totalMinor, currency }}
                  equivalentRate={rate}
                  className="block text-right"
                />
              </dd>
            </div>
            {summary.paidMinor > 0 && (
              <div className={row}>
                <dt>{t('invoices.paidNow')}</dt>
                <dd className="tabular-nums">{money(summary.paidMinor)}</dd>
              </div>
            )}
            <div className={cn(row, 'font-semibold text-slate-900')}>
              <dt>{t('invoices.balanceDue')}</dt>
              <dd className="tabular-nums">{money(Math.max(summary.balanceMinor, 0))}</dd>
            </div>
          </dl>

          {canSeeCosts && summary.costBaseCents != null && summary.profitBaseCents != null && (
            <dl className="rounded-xl bg-slate-100 p-3 text-sm text-slate-700">
              <div className={row}>
                <dt>{t('invoices.costOfMaterials')}</dt>
                <dd className="tabular-nums">{money(summary.costBaseCents, 'USD')}</dd>
              </div>
              <div className={cn(row, 'font-semibold', summary.profitBaseCents < 0 && 'text-red-700')}>
                <dt>{t('invoices.grossProfit')}</dt>
                <dd className="tabular-nums">{money(summary.profitBaseCents, 'USD')}</dd>
              </div>
            </dl>
          )}

          {error && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
              {error}
            </p>
          )}
          {!canReview && lines.length + (customer ? 1 : 0) > 0 && (
            <ul className="text-sm text-amber-900">
              {problems.map((problem) => (
                <li key={problem}>• {problem}</li>
              ))}
            </ul>
          )}
          <Button
            size="lg"
            disabled={!canReview}
            onClick={() => {
              setReviewKey((k) => k + 1)
              setReviewOpen(true)
            }}
          >
            {t('invoices.review')}
          </Button>
        </aside>
      </div>

      <CustomerPicker
        open={customerOpen}
        onOpenChange={setCustomerOpen}
        onPick={setCustomer}
        canCreate={canEditCustomers}
      />
      <ProductPicker
        key={`picker-${picker.key}`}
        open={picker.open}
        onOpenChange={(open) => setPicker((current) => ({ ...current, open }))}
        onPick={onPicked}
        currency={currency}
        rate={rate}
        initial={picker.editing}
      />
      {customer && (
        <ReviewSheet
          key={`review-${reviewKey}`}
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          customer={customer}
          lines={lines}
          currency={currency}
          rate={rate}
          terms={terms}
          date={date}
          summary={summary}
          payment={payment}
          credit={credit}
          saving={saving}
          onConfirm={() => void save()}
        />
      )}
    </>
  )
}
