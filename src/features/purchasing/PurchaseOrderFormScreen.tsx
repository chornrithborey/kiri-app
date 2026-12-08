import { useLiveQuery } from 'dexie-react-hooks'
import { Building2, Minus, Plus, TriangleAlert, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { NumberField } from '@/components/NumberField'
import { PageHeader } from '@/components/PageHeader'
import { ProductPicker, type PickedLine } from '@/components/ProductPicker'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { businessToday } from '@/lib/dates'
import { savePurchaseOrder } from '@/lib/db/commands/purchasing'
import { rateOn } from '@/lib/db/rates'
import {
  db,
  LANDED_KINDS,
  PAYMENT_METHODS,
  PO_TERMS,
  type LandedKind,
  type LocalProduct,
  type LocalPurchaseOrder,
  type LocalSupplier,
  type PaymentMethod,
  type PoTerms,
} from '@/lib/db/schema'
import { useLocalName, useSettings } from '@/lib/hooks'
import {
  convertMoney,
  convertUnitPrice,
  formatEquivalent,
  formatMoney,
  formatPercentBps,
  lineTotalMinor,
  moneyToInput,
  parseMoneyInput,
  roundToStep,
  unitCostToCents,
  type Currency,
} from '@/lib/money'
import { addQty, formatQty, subQty } from '@/lib/qty'
import { cn, newId } from '@/lib/utils'
import { lineInsight, lowStockLines, reorderLine, summarizePoDraft, type PoDraftLine } from './purchasingUtils'
import { SupplierPicker } from './SupplierPicker'

const SYMBOL: Record<Currency, string> = { USD: '$', KHR: '៛' }
const poTerms = (terms: string): PoTerms => PO_TERMS.find((value) => value === terms) ?? 'pay_on_delivery'

interface FormStart {
  /** The draft being edited, or null for a new order. */
  po: LocalPurchaseOrder | null
  supplier: LocalSupplier | null
  lines: PoDraftLine[]
  rate: number
}

/**
 * New purchase order (FR-PO1..PO5), also used to edit a draft. `?product=<id>` opens it
 * pre-filled with that product, its default supplier and the suggested quantity ("Reorder").
 */
export function PurchaseOrderFormScreen() {
  const { t } = useTranslation()
  const { id } = useParams()
  const [params] = useSearchParams()
  const reorderId = params.get('product')
  const { canManagePurchasing } = usePermissions()
  const settings = useSettings()
  const title = t(id ? 'purchasing.editDraft' : 'purchasing.new')

  const start = useLiveQuery(async (): Promise<FormStart | 'missing' | 'no_rate'> => {
    const po = id ? ((await db.purchaseOrders.get(id)) ?? null) : null
    if (id && (!po || po.status !== 'draft')) return 'missing'
    const rate = po?.fx_rate ?? (await rateOn())
    if (rate == null) return 'no_rate'

    if (po) {
      const lines: PoDraftLine[] = []
      for (const line of po.lines) {
        const product = await db.products.get(line.product_id)
        if (product) lines.push({ id: line.id, product, qty: line.qty_ordered, unitPriceMinor: line.unit_price_minor ?? 0 })
      }
      return { po, supplier: (await db.suppliers.get(po.supplier_id)) ?? null, lines, rate }
    }

    const product = reorderId ? await db.products.get(reorderId) : undefined
    const supplier = product?.default_supplier_id ? await db.suppliers.get(product.default_supplier_id) : undefined
    const currency = supplier?.default_currency ?? 'USD'
    return {
      po: null,
      supplier: supplier?.active ? supplier : null,
      lines: product ? [reorderLine(product, currency, rate, settings.khrRoundingStep)] : [],
      rate,
    }
    // Seeded from the route only: later cache changes must not reset what the user typed.
  }, [id, reorderId])

  if (!canManagePurchasing) {
    return (
      <>
        <PageHeader title={title} backTo="/purchasing" />
        <p className="p-8 text-center text-slate-600">{t('purchasing.officeOnly')}</p>
      </>
    )
  }
  if (start === undefined) {
    return (
      <p role="status" className="p-8 text-center text-slate-600">
        {t('common.loading')}
      </p>
    )
  }
  if (start === 'missing' || start === 'no_rate') {
    return (
      <>
        <PageHeader title={title} backTo="/purchasing" />
        <p role="alert" className="m-4 flex items-start gap-2 rounded-2xl bg-amber-100 p-4 text-amber-950">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          {t(start === 'missing' ? 'purchasing.notDraft' : 'invoices.noRate')}
        </p>
      </>
    )
  }
  return <PurchaseOrderForm key={start.po?.id ?? reorderId ?? 'new'} start={start} title={title} />
}

function PurchaseOrderForm({ start, title }: { start: FormStart; title: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const localName = useLocalName()
  const settings = useSettings()
  const { profile } = useAuth()
  const { po, rate } = start
  const step = settings.khrRoundingStep

  const [supplier, setSupplier] = useState<LocalSupplier | null>(start.supplier)
  const [expectedDate, setExpectedDate] = useState(po?.expected_date ?? '')
  const [terms, setTerms] = useState<PoTerms>(poTerms(po?.terms ?? start.supplier?.default_terms ?? ''))
  const [currency, setCurrency] = useState<Currency>(po?.currency ?? start.supplier?.default_currency ?? 'USD')
  const [lines, setLines] = useState<PoDraftLine[]>(start.lines)
  const [landedText, setLandedText] = useState<Record<LandedKind, string>>(() => {
    const amount = (kind: LandedKind): string => {
      const minor = po?.landed?.find((cost) => cost.kind === kind)?.amount_minor ?? 0
      return minor > 0 ? moneyToInput(minor, po?.currency ?? 'USD') : ''
    }
    return { transport: amount('transport'), unloading: amount('unloading'), other: amount('other') }
  })
  const [paidText, setPaidText] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [note, setNote] = useState(po?.note ?? '')

  const [supplierOpen, setSupplierOpen] = useState(false)
  const [picker, setPicker] = useState<{ key: number; open: boolean; editing: PoDraftLine | null }>({
    key: 0,
    open: false,
    editing: null,
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const products = useLiveQuery(() => db.products.toArray()) ?? []

  const landed = {
    transport: parseMoneyInput(landedText.transport, currency) ?? 0,
    unloading: parseMoneyInput(landedText.unloading, currency) ?? 0,
    other: parseMoneyInput(landedText.other, currency) ?? 0,
  }
  const paidMinor = parseMoneyInput(paidText, currency) ?? 0
  const summary = summarizePoDraft({ lines, landed, paidMinor, currency, rate, step })
  const { totals } = summary
  const lowToAdd = lowStockLines(products, lines, supplier?.id ?? null, currency, rate, step)

  const offStep = (minor: number): boolean => currency === 'KHR' && minor % step !== 0
  const problems: string[] = []
  if (!supplier) problems.push(t('purchasing.needSupplier'))
  if (lines.length === 0) problems.push(t('purchasing.needLine'))
  if (LANDED_KINDS.some((kind) => offStep(landed[kind])) || offStep(paidMinor)) problems.push(t('errors.khr_amount_step'))
  if (totals.landedMinor > 0 && totals.subtotalMinor === 0) problems.push(t('errors.invalid_landed'))
  if (summary.overpaid) problems.push(t('errors.overpayment'))
  const canSave = problems.length === 0 && !saving

  // ---- line editing ---------------------------------------------------------
  const openPicker = (editing: PoDraftLine | null): void =>
    setPicker((current) => ({ key: current.key + 1, open: true, editing }))

  const onPicked = (picked: PickedLine): void => {
    setLines((current) => {
      const index = current.findIndex((l) => l.product.id === picked.product.id)
      const line: PoDraftLine = {
        id: index >= 0 ? (current[index]?.id ?? newId()) : newId(),
        product: picked.product,
        qty: picked.qty,
        unitPriceMinor: picked.unitPriceMinor,
      }
      return index >= 0 ? current.map((l, i) => (i === index ? line : l)) : [...current, line]
    })
  }
  const changeQty = (lineId: string, delta: number): void =>
    setLines((current) =>
      current.flatMap((line) => {
        if (line.id !== lineId) return [line]
        const qty = delta > 0 ? addQty(line.qty, delta) : subQty(line.qty, -delta)
        return qty <= 0 ? [] : [{ ...line, qty }]
      }),
    )

  // Switching currency converts what was already entered.
  const switchCurrency = (next: Currency): void => {
    if (next === currency) return
    const convert = (minor: number): number => {
      const converted = convertMoney({ amountMinor: minor, currency }, next, rate).amountMinor
      return next === 'KHR' ? roundToStep(converted, step) : converted
    }
    const text = (minor: number): string => (minor > 0 ? moneyToInput(convert(minor), next) : '')
    setLines((current) =>
      current.map((line) => ({ ...line, unitPriceMinor: convertUnitPrice(line.unitPriceMinor, currency, next, rate, step) })),
    )
    setLandedText({ transport: text(landed.transport), unloading: text(landed.unloading), other: text(landed.other) })
    setPaidText(text(paidMinor))
    setCurrency(next)
  }

  const pickSupplier = (picked: LocalSupplier): void => {
    setSupplier(picked)
    // A supplier chosen before any line sets how this supplier is usually paid.
    if (lines.length === 0) {
      switchCurrency(picked.default_currency)
      setTerms(poTerms(picked.default_terms))
    }
  }

  const save = async (send: boolean): Promise<void> => {
    if (!supplier || saving) return
    setSaving(true)
    setError(null)
    try {
      const poId = await savePurchaseOrder(
        {
          id: po?.id ?? newId(),
          supplier_id: supplier.id,
          expected_date: expectedDate || null,
          terms,
          currency,
          note: note.trim() || null,
          send,
          lines: lines.map((line) => ({
            id: line.id,
            product_id: line.product.id,
            qty: line.qty,
            unit_price_minor: line.unitPriceMinor,
          })),
          landed: LANDED_KINDS.map((kind) => ({ kind, amount_minor: landed[kind] })),
          payment: send && paidMinor > 0 ? { id: newId(), method, amount_minor: paidMinor } : null,
        },
        { id: profile?.id ?? null, role: profile?.role ?? null },
      )
      void navigate(`/purchasing/${poId}`, { replace: true })
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
      setSaving(false)
    }
  }

  const money = (amountMinor: number, cur: Currency = currency): string => formatMoney({ amountMinor, currency: cur })
  const row = 'flex items-baseline justify-between gap-3 py-1'
  const decimals = currency === 'USD' ? 2 : 0

  return (
    <>
      <PageHeader title={po?.number ? `${title} · ${po.number}` : title} backTo={po ? `/purchasing/${po.id}` : '/purchasing'} />
      <div className="mx-auto max-w-5xl gap-4 p-4 md:grid md:grid-cols-[minmax(0,1fr)_22rem] md:items-start">
        <div className="flex flex-col gap-4">
          {/* Supplier */}
          <section className="rounded-2xl bg-white p-4 shadow-sm">
            <button
              type="button"
              onClick={() => setSupplierOpen(true)}
              className="flex min-h-14 w-full items-center gap-3 text-left"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-teal-50 text-teal-800">
                <Building2 aria-hidden="true" className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-slate-600">{t('purchasing.supplier')}</span>
                <span className={cn('block truncate text-lg font-semibold', !supplier && 'text-teal-800')}>
                  {supplier ? supplier.name : t('suppliers.pick')}
                </span>
                {supplier?.phone && <span className="block text-sm text-slate-600">{supplier.phone}</span>}
              </span>
            </button>
          </section>

          {/* Expected date, currency, terms */}
          <section className="flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field htmlFor="po-expected" label={`${t('purchasing.expectedDate')} ${t('common.optional')}`}>
                <Input
                  id="po-expected"
                  type="date"
                  value={expectedDate}
                  min={businessToday()}
                  onChange={(event) => setExpectedDate(event.target.value)}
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
            <div>
              <p className="mb-1.5 text-sm font-medium text-slate-700">{t('invoices.terms')}</p>
              <Chips<PoTerms>
                label={t('invoices.terms')}
                value={terms}
                onChange={setTerms}
                options={PO_TERMS.map((value) => ({ value, label: t(`terms.${value}`) }))}
              />
              <p className="mt-1.5 text-sm text-slate-600">
                {t('invoices.rateUsed', { rate: money(Math.round(rate), 'KHR') })}
              </p>
            </div>
          </section>

          {/* Lines */}
          <section className="rounded-2xl bg-white shadow-sm">
            <h2 className="px-4 pt-4 text-base font-semibold text-slate-900">{t('invoices.items')}</h2>
            <ul className="divide-y divide-slate-100">
              {lines.map((line) => (
                <PoLineRow
                  key={line.id}
                  line={line}
                  name={localName(line.product)}
                  currency={currency}
                  rate={rate}
                  totals={totals}
                  onEdit={() => openPicker(line)}
                  onChangeQty={(delta) => changeQty(line.id, delta)}
                />
              ))}
            </ul>
            <div className="flex flex-col gap-2 p-4">
              <Button variant="secondary" className="w-full" onClick={() => openPicker(null)}>
                <Plus aria-hidden="true" className="size-5" />
                {t('products.pick')}
              </Button>
              {lowToAdd.length > 0 && (
                // FR-PO3: one tap adds every low product with its suggested quantity.
                <Button variant="secondary" className="w-full" onClick={() => setLines((current) => [...current, ...lowToAdd])}>
                  <TriangleAlert aria-hidden="true" className="size-5 text-amber-700" />
                  {t('purchasing.addLowStock', { count: lowToAdd.length })}
                </Button>
              )}
            </div>
          </section>

          {/* Landed costs (FR-PO1, FR-PO8) */}
          <section className="rounded-2xl bg-white p-4 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">{t('purchasing.landedCosts')}</h2>
            <p className="mb-3 text-sm text-slate-600">{t('purchasing.landedHint')}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {LANDED_KINDS.map((kind) => (
                <Field key={kind} htmlFor={`landed-${kind}`} label={t(`purchasing.landed.${kind}`)}>
                  <NumberField
                    id={`landed-${kind}`}
                    label={t(`purchasing.landed.${kind}`)}
                    value={landedText[kind]}
                    onChange={(value) => setLandedText((current) => ({ ...current, [kind]: value }))}
                    maxDecimals={decimals}
                    prefix={SYMBOL[currency]}
                    invalid={offStep(landed[kind])}
                  />
                </Field>
              ))}
            </div>
          </section>

          {/* Amount paid now */}
          <section className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm">
            <Field htmlFor="po-paid-now" label={t('purchasing.paidNow')} hint={t('purchasing.paidNowHint')}>
              <NumberField
                id="po-paid-now"
                label={t('purchasing.paidNow')}
                value={paidText}
                onChange={setPaidText}
                maxDecimals={decimals}
                prefix={SYMBOL[currency]}
                invalid={offStep(paidMinor) || summary.overpaid}
                describedBy="po-paid-now-msg"
                quickValues={totals.totalMinor > 0 ? [moneyToInput(totals.totalMinor, currency)] : undefined}
              />
            </Field>
            {paidMinor > 0 && (
              <Chips<PaymentMethod>
                label={t('invoices.method')}
                value={method}
                onChange={setMethod}
                options={PAYMENT_METHODS.map((value) => ({ value, label: t(`method.${value}`) }))}
              />
            )}
            <Field htmlFor="po-note" label={`${t('invoices.note')} ${t('common.optional')}`}>
              <Textarea id="po-note" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
            </Field>
          </section>
        </div>

        {/* Summary (FR-PO4) */}
        <aside
          aria-label={t('purchasing.summary')}
          className="mt-4 flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm md:sticky md:top-20 md:mt-0"
        >
          <h2 className="text-base font-semibold text-slate-900">{t('purchasing.summary')}</h2>
          <dl className="text-base">
            <div className={row}>
              <dt className="text-slate-600">{t('purchasing.materials')}</dt>
              <dd className="tabular-nums">{money(totals.subtotalMinor)}</dd>
            </div>
            <div className={row}>
              <dt className="text-slate-600">{t('purchasing.landedCosts')}</dt>
              <dd className="tabular-nums">{money(totals.landedMinor)}</dd>
            </div>
            {totals.roundingMinor !== 0 && (
              <div className={row}>
                <dt className="text-slate-600">{t('invoices.rounding')}</dt>
                <dd className="tabular-nums">{money(totals.roundingMinor)}</dd>
              </div>
            )}
            <div className={cn(row, 'border-t border-slate-200 pt-2 text-lg font-bold')}>
              <dt>{t('invoices.total')}</dt>
              <dd className="text-right tabular-nums">
                {money(totals.totalMinor)}
                <span className="block text-sm font-normal text-slate-600">
                  {formatEquivalent({ amountMinor: totals.totalMinor, currency }, rate)}
                </span>
              </dd>
            </div>
            {paidMinor > 0 && (
              <div className={row}>
                <dt className="text-slate-600">{t('purchasing.paidNow')}</dt>
                <dd className="tabular-nums">{money(paidMinor)}</dd>
              </div>
            )}
            <div className={cn(row, 'font-semibold')}>
              <dt>{t('purchasing.owed')}</dt>
              <dd className="tabular-nums">{money(Math.max(summary.owedMinor, 0))}</dd>
            </div>
          </dl>

          {problems.length > 0 && (
            <ul className="rounded-xl bg-slate-100 p-3 text-sm text-slate-700">
              {problems.map((problem) => (
                <li key={problem}>• {problem}</li>
              ))}
            </ul>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
              {error}
            </p>
          )}
          <Button size="lg" className="w-full" disabled={!canSave} onClick={() => void save(true)}>
            {t('purchasing.saveAndSend')}
          </Button>
          {/* A payment belongs to an order that was sent, so a draft cannot carry one. */}
          <Button variant="secondary" className="w-full" disabled={!canSave || paidMinor > 0} onClick={() => void save(false)}>
            {t('purchasing.saveDraft')}
          </Button>
        </aside>
      </div>

      <SupplierPicker open={supplierOpen} onOpenChange={setSupplierOpen} onPick={pickSupplier} />
      <ProductPicker
        key={`picker-${picker.key}`}
        pricing="buy"
        open={picker.open}
        onOpenChange={(open) => setPicker((current) => ({ ...current, open }))}
        onPick={onPicked}
        currency={currency}
        rate={rate}
        initial={picker.editing}
      />
    </>
  )
}

interface PoLineRowProps {
  line: PoDraftLine
  name: string
  currency: Currency
  rate: number
  totals: { subtotalMinor: number; landedMinor: number }
  onEdit: () => void
  onChangeQty: (delta: number) => void
}

/** One line: quantity and price, stock facts (FR-PO2) and landed cost vs selling price (FR-PO4). */
function PoLineRow({ line, name, currency, rate, totals, onEdit, onChangeQty }: PoLineRowProps) {
  const { t } = useTranslation()
  const settings = useSettings()
  const product: LocalProduct = line.product
  const unit = t(`unit.${product.unit}`)
  const insight = lineInsight(line, currency, rate, totals, settings)
  const money = (amountMinor: number, cur: Currency = currency): string => formatMoney({ amountMinor, currency: cur })

  return (
    <li className="px-4 py-3">
      <button
        type="button"
        onClick={onEdit}
        aria-label={t('invoices.editLine', { name })}
        className="flex w-full items-start justify-between gap-3 text-left"
      >
        <span className="min-w-0">
          <span className="block text-base font-medium text-slate-900">{name}</span>
          <span className="block text-sm text-slate-600">
            {formatQty(line.qty)} {unit} × {money(line.unitPriceMinor)}
          </span>
        </span>
        <span className="shrink-0 text-base font-semibold tabular-nums">
          {money(lineTotalMinor(line.qty, line.unitPriceMinor))}
        </span>
      </button>

      <p className="mt-1 text-sm text-slate-600">
        {t('purchasing.lineStock', {
          onHand: formatQty(product.on_hand),
          reorder: formatQty(product.reorder_level),
          unit,
        })}
        {product.last_buy_cost != null &&
          ` · ${t('purchasing.lastPrice', { price: money(unitCostToCents(product.last_buy_cost), 'USD') })}`}
      </p>
      {insight.priceUp && insight.priceChangeBps != null && (
        <p className="mt-1 flex items-center gap-1 text-sm font-semibold text-amber-800">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          {t('purchasing.priceUp', { pct: formatPercentBps(insight.priceChangeBps) })}
        </p>
      )}
      <p
        className={cn(
          'mt-1 text-sm',
          insight.atOrAboveSelling || insight.lowMargin ? 'font-semibold text-red-700' : 'text-slate-600',
        )}
      >
        {t('purchasing.landedVsSelling', {
          landed: money(unitCostToCents(insight.landedUnitUsd), 'USD'),
          selling: money(product.sell_price_cents, 'USD'),
        })}
        {insight.marginBps != null && ` · ${t('products.margin')} ${formatPercentBps(insight.marginBps)}`}
        {insight.atOrAboveSelling && ` · ${t('purchasing.aboveSelling')}`}
      </p>

      <div className="mt-2 flex items-center gap-2">
        <Button
          variant="secondary"
          size="icon"
          aria-label={line.qty <= 1 ? t('invoices.removeLine', { name }) : t('products.decrease')}
          onClick={() => onChangeQty(-1)}
        >
          {line.qty <= 1 ? <X aria-hidden="true" className="size-5 text-red-700" /> : <Minus aria-hidden="true" className="size-5" />}
        </Button>
        <span className="min-w-16 text-center text-lg font-semibold tabular-nums">{formatQty(line.qty)}</span>
        <Button variant="secondary" size="icon" aria-label={t('products.increase')} onClick={() => onChangeQty(1)}>
          <Plus aria-hidden="true" className="size-5" />
        </Button>
      </div>
    </li>
  )
}
