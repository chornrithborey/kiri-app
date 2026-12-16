import { useLiveQuery } from 'dexie-react-hooks'
import { Check, ChevronDown, ChevronUp, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { NumberField } from '@/components/NumberField'
import { PageHeader } from '@/components/PageHeader'
import { ProvincePicker } from '@/components/ProvincePicker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { addDays, businessToday, formatDate } from '@/lib/dates'
import { createDelivery, tripExpenseDate, type TripExpenseInput } from '@/lib/db/commands/deliveries'
import { rateOn } from '@/lib/db/rates'
import { db, TRIP_EXPENSE_CATEGORIES, type LocalProduct, type TripExpenseCategory } from '@/lib/db/schema'
import { openFailures, waitingInvoices } from '@/lib/db/trips'
import { useLocalName, useSettings } from '@/lib/hooks'
import {
  convertMoney,
  formatMoney,
  formatPercentBps,
  moneyToInput,
  parseMoneyInput,
  roundToStep,
  toBaseCents,
  type Currency,
} from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { failureReason, formatWeight, summarizeTrip } from '@/lib/trips'
import { cn, newId } from '@/lib/utils'
import { loadByProduct, moveItem, stopOrder } from './deliveryUtils'

const SYMBOL: Record<Currency, string> = { USD: '$', KHR: '៛' }
const QUICK: Record<Currency, string[]> = {
  USD: ['10', '25', '50', '100'],
  KHR: ['20000', '50000', '100000', '200000'],
}
type CostTexts = Record<TripExpenseCategory, string>
const NO_COSTS: CostTexts = { fuel: '', loading: '', unloading: '', other: '' }
/** Quick choices; 'other' opens a date field for any day, past or future. */
type DayChoice = 'yesterday' | 'today' | 'tomorrow' | 'other'

/** Plan a delivery (FR-D1..D7): truck, driver, date, orders, destination, stops, trip costs. */
export function PlanDeliveryScreen() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const localName = useLocalName()
  const settings = useSettings()
  const { profile } = useAuth()
  const { role, canPlanDeliveries, canSeeTripMoney } = usePermissions()

  const [truckId, setTruckId] = useState<string | null>(null)
  const [driverId, setDriverId] = useState<string | null>(null)
  const [day, setDay] = useState<DayChoice>('today')
  const [otherDate, setOtherDate] = useState(() => businessToday())
  const [selected, setSelected] = useState<string[]>([])
  const [arranged, setArranged] = useState<string[]>([])
  const [destination, setDestination] = useState<string | null>(null)
  const [costCurrency, setCostCurrency] = useState<Currency>('USD')
  const [costs, setCosts] = useState<CostTexts>(NO_COSTS)
  const [otherNote, setOtherNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const today = businessToday()
  const deliveryDate =
    day === 'yesterday' ? addDays(today, -1) : day === 'tomorrow' ? addDays(today, 1) : day === 'other' ? otherDate : today
  const isPast = deliveryDate < today
  // Planned trip costs use the rate of their own date: the trip day for a past trip, else today.
  const costRate = useLiveQuery(async () => (await rateOn(tripExpenseDate(deliveryDate))) ?? null, [deliveryDate])
  const data = useLiveQuery(async () => {
    const [trucks, drivers, invoices, customers, products, failures] = await Promise.all([
      db.trucks.filter((truck) => truck.active).sortBy('plate'),
      db.staff.filter((s) => s.role === 'driver' && s.active).sortBy('full_name'),
      waitingInvoices(),
      db.customers.toArray(),
      db.products.toArray(),
      openFailures(),
    ])
    const lines = await db.invoiceLines.where('invoice_id').anyOf(invoices.map((i) => i.id)).toArray()
    return { trucks, drivers, invoices, customers, products, lines, failures }
  }, [])

  if (!canPlanDeliveries) {
    return (
      <>
        <PageHeader title={t('deliveries.plan')} backTo="/deliveries" />
        <p className="p-8 text-center text-slate-600">{t('deliveries.noPlanAccess')}</p>
      </>
    )
  }
  if (data === undefined) {
    return (
      <p role="status" className="p-8 text-center text-slate-600">
        {t('common.loading')}
      </p>
    )
  }

  const { trucks, drivers, invoices } = data
  const rate = costRate ?? null
  const customers = new Map(data.customers.map((c) => [c.id, c]))
  const products = new Map<string, LocalProduct>(data.products.map((p) => [p.id, p]))
  const linesOf = (invoiceId: string) =>
    data.lines.filter((line) => line.invoice_id === invoiceId).sort((a, b) => a.sort - b.sort)
  const itemsText = (lines: readonly { product_id: string; qty: number }[]): string =>
    loadByProduct(lines, products)
      .map(({ product, qty }) => `${formatQty(qty)} ${t(`unit.${product.unit}`)} ${localName(product)}`)
      .join(' · ')
  const money = (cents: number): string => formatMoney({ amountMinor: cents, currency: 'USD' })

  // Orders can leave the waiting list while the screen is open (another planner took them).
  const chosen = invoices.filter((invoice) => selected.includes(invoice.id))
  const chosenLines = chosen.flatMap((invoice) => linesOf(invoice.id))
  const stops = stopOrder(
    arranged,
    chosen.map((invoice) => invoice.customer_id),
  )
  const lastStop = stops.length > 0 ? customers.get(stops[stops.length - 1] ?? '') : undefined
  // FR-D4: defaults to the province of the last stop's customer; can be changed.
  const destinationCode = destination ?? lastStop?.province_code ?? null
  const customerProvinces = [
    ...new Set(stops.map((id) => customers.get(id)?.province_code).filter((code): code is string => code != null)),
  ]

  const costMinor = (category: TripExpenseCategory): number => parseMoneyInput(costs[category], costCurrency) ?? 0
  const step = settings.khrRoundingStep
  const offStep = costCurrency === 'KHR' && TRIP_EXPENSE_CATEGORIES.some((c) => costMinor(c) % step !== 0)
  const hasCosts = TRIP_EXPENSE_CATEGORIES.some((c) => costMinor(c) > 0)
  const tripCostCents =
    rate == null ? 0 : TRIP_EXPENSE_CATEGORIES.reduce((sum, c) => sum + toBaseCents(costMinor(c), costCurrency, rate), 0)

  // FR-D7 live estimate, with the same maths the trip uses once saved.
  const summary = summarizeTrip(
    chosen.map((invoice) => ({
      invoiceId: invoice.id,
      revenueBaseCents: canSeeTripMoney ? invoice.total_base_cents : null,
      lines: linesOf(invoice.id).map((line) => ({
        qty: line.qty,
        weightKg: products.get(line.product_id)?.weight_kg ?? 0,
        unitCostUsd: canSeeTripMoney ? (line.unit_cost_snapshot ?? products.get(line.product_id)?.avg_cost ?? null) : null,
      })),
    })),
    tripCostCents,
  )

  const problems: string[] = []
  if (!truckId) problems.push(t('deliveries.needTruck'))
  if (!driverId) problems.push(t('deliveries.needDriver'))
  if (chosen.length === 0) problems.push(t('deliveries.needOrder'))
  if (offStep) problems.push(t('errors.khr_amount_step'))
  if (hasCosts && rate == null) problems.push(t('errors.no_exchange_rate'))
  const canSave = problems.length === 0 && !saving

  const toggle = (invoiceId: string): void =>
    setSelected((current) =>
      current.includes(invoiceId) ? current.filter((id) => id !== invoiceId) : [...current, invoiceId],
    )
  // "Select all" skips orders the customer cancelled; they can still be ticked one by one.
  const selectable = invoices.filter((invoice) => data.failures.get(invoice.id)?.outcome !== 'cancelled')
  const allSelected = selectable.length > 0 && selectable.every((invoice) => selected.includes(invoice.id))

  const switchCurrency = (next: Currency): void => {
    if (next === costCurrency) return
    if (rate != null) {
      // Amounts already typed keep their value in the other currency (riel in ៛100 steps).
      const converted = { ...NO_COSTS }
      for (const category of TRIP_EXPENSE_CATEGORIES) {
        const amount = costMinor(category)
        if (amount <= 0) continue
        const other = convertMoney({ amountMinor: amount, currency: costCurrency }, next, rate).amountMinor
        converted[category] = moneyToInput(next === 'KHR' ? roundToStep(other, step) : other, next)
      }
      setCosts(converted)
    } else {
      setCosts(NO_COSTS)
    }
    setCostCurrency(next)
  }

  const save = async (): Promise<void> => {
    if (!truckId || !driverId) return
    setSaving(true)
    setError(null)
    try {
      const expenses: TripExpenseInput[] = TRIP_EXPENSE_CATEGORIES.filter((c) => costMinor(c) > 0).map((category) => ({
        id: newId(),
        category,
        currency: costCurrency,
        amount_minor: costMinor(category),
        description: category === 'other' && otherNote.trim() !== '' ? otherNote.trim() : null,
      }))
      const id = await createDelivery(
        {
          id: newId(),
          delivery_date: deliveryDate,
          truck_id: truckId,
          driver_id: driverId,
          destination_province: destinationCode,
          invoice_ids: chosen.map((invoice) => invoice.id),
          stops: stops.map((customerId) => ({ id: newId(), customer_id: customerId })),
          expenses,
        },
        { id: profile?.id ?? null, role },
      )
      void navigate(`/deliveries/${id}`)
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
      setSaving(false)
    }
  }

  const heading = 'text-base font-semibold text-slate-900'
  const row = 'flex items-baseline justify-between gap-3 py-1'
  const arrow =
    'flex size-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 disabled:opacity-40'

  return (
    <>
      <PageHeader title={t('deliveries.plan')} backTo="/deliveries" />
      <div className="mx-auto grid max-w-5xl gap-4 p-4 md:grid-cols-[minmax(0,1fr)_20rem] md:items-start">
        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm">
            <div>
              <h2 className={cn(heading, 'mb-2')}>{t('deliveries.truck')}</h2>
              {trucks.length === 0 ? (
                <p className="text-sm text-slate-600">
                  {t('deliveries.noTrucks')}{' '}
                  <Link to="/settings/trucks" className="font-medium text-teal-800 underline">
                    {t('trucks.add')}
                  </Link>
                </p>
              ) : (
                <Chips
                  label={t('deliveries.truck')}
                  value={truckId}
                  onChange={setTruckId}
                  options={trucks.map((truck) => ({
                    value: truck.id,
                    label: [truck.label, truck.plate].filter(Boolean).join(' · '),
                  }))}
                />
              )}
            </div>
            <div>
              <h2 className={cn(heading, 'mb-2')}>{t('deliveries.driver')}</h2>
              {drivers.length === 0 ? (
                <p className="text-sm text-slate-600">{t('deliveries.noDrivers')}</p>
              ) : (
                <Chips
                  label={t('deliveries.driver')}
                  value={driverId}
                  onChange={setDriverId}
                  options={drivers.map((driver) => ({ value: driver.id, label: driver.full_name }))}
                />
              )}
            </div>
            <div>
              <h2 className={cn(heading, 'mb-2')}>{t('deliveries.date')}</h2>
              <Chips<DayChoice>
                label={t('deliveries.date')}
                value={day}
                onChange={setDay}
                options={[
                  { value: 'yesterday', label: t('deliveries.yesterday') },
                  { value: 'today', label: t('deliveries.today') },
                  { value: 'tomorrow', label: t('deliveries.tomorrow') },
                  {
                    value: 'other',
                    label: day === 'other' ? formatDate(otherDate, i18n.language) : t('deliveries.otherDate'),
                  },
                ]}
              />
              {day === 'other' && (
                <Field htmlFor="delivery-date" label={t('deliveries.pickDate')} className="mt-3">
                  <Input
                    id="delivery-date"
                    type="date"
                    value={otherDate}
                    onChange={(event) => event.target.value && setOtherDate(event.target.value)}
                  />
                </Field>
              )}
              {isPast && (
                <p className="mt-2 text-sm text-slate-600">
                  {t('deliveries.pastTripHint', { date: formatDate(deliveryDate, i18n.language) })}
                </p>
              )}
            </div>
          </section>

          <section className="rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h2 className={heading}>{t('deliveries.ordersToLoad')}</h2>
              {selectable.length > 0 && (
                <Button
                  variant="ghost"
                  className="text-teal-800"
                  onClick={() => setSelected(allSelected ? [] : selectable.map((invoice) => invoice.id))}
                >
                  {allSelected ? t('deliveries.clearAll') : t('deliveries.selectAll')}
                </Button>
              )}
            </div>
            {invoices.length === 0 ? (
              <p className="py-4 text-center text-slate-600">{t('deliveries.noWaiting')}</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-2">
                {invoices.map((invoice) => {
                  const checked = selected.includes(invoice.id)
                  const customer = customers.get(invoice.customer_id)
                  const failure = data.failures.get(invoice.id)
                  return (
                    <li key={invoice.id}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() => toggle(invoice.id)}
                        className={cn(
                          'flex min-h-14 w-full items-start gap-3 rounded-2xl border-2 p-3 text-left',
                          checked ? 'border-teal-700 bg-teal-50' : 'border-slate-200 bg-white',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border-2',
                            checked ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-400 bg-white',
                          )}
                        >
                          {checked && <Check className="size-4" strokeWidth={3} />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-base font-semibold text-slate-900">{customer?.name ?? '—'}</span>
                          <span className="block text-sm text-slate-600">
                            {invoice.number ?? t('invoices.pendingNumber')} · {itemsText(linesOf(invoice.id))}
                          </span>
                          {failure && (
                            <span
                              className={cn(
                                'block text-sm font-medium',
                                failure.outcome === 'cancelled' ? 'text-red-700' : 'text-amber-800',
                              )}
                            >
                              {t(`notDelivered.planTag.${failure.outcome}`)} · {failureReason(failure, t)}
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 text-base font-semibold tabular-nums text-slate-900">
                          {formatMoney({ amountMinor: invoice.total_minor, currency: invoice.currency })}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            {chosen.length > 0 && (
              <div className="mt-3 rounded-xl bg-slate-100 p-3 text-base text-slate-900">
                <p className="text-sm font-medium text-slate-600">{t('deliveries.onThisTruck')}</p>
                <p className="font-medium">{itemsText(chosenLines)}</p>
                <p className="text-slate-700">
                  {t('deliveries.loadWeight')} {formatWeight(summary.loadKg)} ·{' '}
                  {t('deliveries.dropOffCount', { count: stops.length })}
                </p>
              </div>
            )}
          </section>

          {chosen.length > 0 && (
            <section className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm">
              <h2 className={heading}>{t('deliveries.destinationAndStops')}</h2>
              <Field
                htmlFor="trip-destination"
                label={t('deliveries.destination')}
                hint={destination == null && lastStop ? t('deliveries.destinationFromLastStop') : t('deliveries.noMapYet')}
              >
                <ProvincePicker
                  id="trip-destination"
                  value={destinationCode}
                  onChange={setDestination}
                  suggested={customerProvinces}
                  allowClear={false}
                  describedBy="trip-destination-msg"
                />
              </Field>
              <ol className="divide-y divide-slate-100">
                {stops.map((customerId, index) => {
                  const customer = customers.get(customerId)
                  return (
                    <li key={customerId} className="flex min-h-14 items-center gap-3 py-2">
                      <span
                        aria-hidden="true"
                        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-teal-700 text-sm font-bold text-white"
                      >
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-base font-medium text-slate-900">{customer?.name ?? '—'}</span>
                        <span className="block truncate text-sm text-slate-600">{customer?.site ?? customer?.phone ?? ''}</span>
                      </span>
                      <button
                        type="button"
                        aria-label={t('deliveries.moveUp', { name: customer?.name ?? '' })}
                        disabled={index === 0}
                        onClick={() => setArranged(moveItem(stops, index, -1))}
                        className={arrow}
                      >
                        <ChevronUp aria-hidden="true" className="size-5" />
                      </button>
                      <button
                        type="button"
                        aria-label={t('deliveries.moveDown', { name: customer?.name ?? '' })}
                        disabled={index === stops.length - 1}
                        onClick={() => setArranged(moveItem(stops, index, 1))}
                        className={arrow}
                      >
                        <ChevronDown aria-hidden="true" className="size-5" />
                      </button>
                    </li>
                  )
                })}
              </ol>
              <p className="text-sm text-slate-600">{t('deliveries.stopOrderHint')}</p>
            </section>
          )}

          <section className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm">
            <h2 className={heading}>{t('deliveries.tripCosts')}</h2>
            <Chips<Currency>
              variant="segmented"
              label={t('invoices.currency')}
              value={costCurrency}
              onChange={switchCurrency}
              options={[
                { value: 'USD', label: t('deliveries.dollar') },
                { value: 'KHR', label: t('deliveries.riel') },
              ]}
            />
            <div className="grid grid-cols-2 gap-3">
              {TRIP_EXPENSE_CATEGORIES.map((category) => (
                <Field key={category} htmlFor={`cost-${category}`} label={t(`expense.${category}`)}>
                  <NumberField
                    id={`cost-${category}`}
                    label={t(`expense.${category}`)}
                    value={costs[category]}
                    onChange={(text) => setCosts((current) => ({ ...current, [category]: text }))}
                    maxDecimals={costCurrency === 'USD' ? 2 : 0}
                    prefix={SYMBOL[costCurrency]}
                    quickValues={QUICK[costCurrency]}
                  />
                </Field>
              ))}
            </div>
            {costMinor('other') > 0 && (
              <Field htmlFor="cost-other-note" label={t('deliveries.otherNote')}>
                <Input
                  id="cost-other-note"
                  value={otherNote}
                  maxLength={200}
                  autoComplete="off"
                  onChange={(event) => setOtherNote(event.target.value)}
                />
              </Field>
            )}
            <p className="text-sm text-slate-600">{t('deliveries.estimatesHint')}</p>
          </section>
        </div>

        {/* FR-D7 live estimate */}
        <aside className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm md:sticky md:top-20">
          <h2 className={heading}>{t('deliveries.estimate')}</h2>
          <dl className="text-base text-slate-700">
            <div className={row}>
              <dt>{t('deliveries.orders')}</dt>
              <dd className="tabular-nums">{chosen.length}</dd>
            </div>
            <div className={row}>
              <dt>{t('deliveries.loadWeight')}</dt>
              <dd className="tabular-nums">{formatWeight(summary.loadKg)}</dd>
            </div>
            <div className={row}>
              <dt>{t('deliveries.dropOffs')}</dt>
              <dd className="tabular-nums">{stops.length}</dd>
            </div>
            {summary.revenueBaseCents != null && (
              <div className={row}>
                <dt>{t('deliveries.revenue')}</dt>
                <dd className="tabular-nums">{money(summary.revenueBaseCents)}</dd>
              </div>
            )}
            {summary.cogsBaseCents != null && (
              <div className={row}>
                <dt>{t('invoices.costOfMaterials')}</dt>
                <dd className="tabular-nums">{money(summary.cogsBaseCents)}</dd>
              </div>
            )}
            <div className={row}>
              <dt>{t('deliveries.tripCost')}</dt>
              <dd className="tabular-nums">{money(tripCostCents)}</dd>
            </div>
            {summary.profitBaseCents != null && (
              <div
                className={cn(
                  row,
                  'border-t border-slate-200 pt-2 text-lg font-bold',
                  summary.profitBaseCents < 0 ? 'text-red-700' : 'text-slate-900',
                )}
              >
                <dt>{t('deliveries.estimatedProfit')}</dt>
                <dd className="text-right tabular-nums">
                  {money(summary.profitBaseCents)}
                  {summary.marginBps != null && (
                    <span className="block text-sm font-normal text-slate-600">
                      {t('deliveries.margin', { percent: formatPercentBps(summary.marginBps) })}
                    </span>
                  )}
                </dd>
              </div>
            )}
          </dl>
          {summary.method === 'revenue_fallback' && chosen.length > 0 && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-100 p-3 text-sm text-amber-950">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {t('deliveries.weightMissing')}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
              {error}
            </p>
          )}
          {problems.length > 0 && (
            <ul className="text-sm text-amber-900">
              {problems.map((problem) => (
                <li key={problem}>• {problem}</li>
              ))}
            </ul>
          )}
          <Button size="lg" disabled={!canSave} onClick={() => void save()}>
            {t('deliveries.save')}
          </Button>
        </aside>
      </div>
    </>
  )
}
