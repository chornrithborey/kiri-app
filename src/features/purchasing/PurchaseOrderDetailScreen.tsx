import { useLiveQuery } from 'dexie-react-hooks'
import { PackageCheck } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { BottomSheet } from '@/components/BottomSheet'
import { CopyButtons } from '@/components/CopyButtons'
import { MoneyText } from '@/components/MoneyText'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/dates'
import { cancelPurchaseOrder, receiveGoods, sendPurchaseOrder } from '@/lib/db/commands/purchasing'
import { db, type LocalProduct, type LocalPurchaseOrder } from '@/lib/db/schema'
import { useIsDesktop, useLocalName, useSettings } from '@/lib/hooks'
import { formatMoney, unitCostToCents, type Currency } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { cn, newId } from '@/lib/utils'
import { PaySupplierSheet } from './PaySupplierSheet'
import { poReceipt, poSummaryText } from './poSummary'
import { PoStatusBadge } from './PoStatusBadge'
import { canReceive, landedBreakdown, outstanding } from './purchasingUtils'

const card = 'rounded-2xl bg-white p-4 shadow-sm'
const heading = 'text-base font-semibold text-slate-900'
const row = 'flex items-baseline justify-between gap-3 py-1'

/** A purchase order: lines, amounts, receipts, payments and what can be done next (FR-PO6..PO10). */
export function PurchaseOrderDetailScreen() {
  const { t, i18n } = useTranslation()
  const { id } = useParams()
  const isDesktop = useIsDesktop()
  const localName = useLocalName()
  const settings = useSettings()
  const { profile } = useAuth()
  const { canManagePurchasing, canReceiveGoods } = usePermissions()
  const actor = { id: profile?.id ?? null, role: profile?.role ?? null, name: profile?.full_name ?? null }

  const [paying, setPaying] = useState(false)
  const [confirm, setConfirm] = useState<'cancel' | 'close' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const data = useLiveQuery(async () => {
    const po = id ? await db.purchaseOrders.get(id) : undefined
    if (!po) return null
    const products = new Map<string, LocalProduct>()
    for (const product of await db.products.bulkGet(po.lines.map((line) => line.product_id))) {
      if (product) products.set(product.id, product)
    }
    return {
      po,
      products,
      supplier: (await db.suppliers.get(po.supplier_id)) ?? null,
      // Owner and office have the whole staff list; other roles only themselves.
      creator: po.created_by ? ((await db.staff.get(po.created_by))?.full_name ?? null) : null,
    }
  }, [id])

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
        <PageHeader title={t('purchasing.title')} backTo={isDesktop ? undefined : '/purchasing'} />
        <p className="p-8 text-center text-slate-600">{t('purchasing.notFound')}</p>
      </>
    )
  }

  const { po, products, supplier, creator } = data
  const money = (amountMinor: number, currency: Currency = po.currency): string => formatMoney({ amountMinor, currency })
  const productName = (productId: string): string => {
    const product = products.get(productId)
    return product ? localName(product) : '—'
  }
  const unitOf = (productId: string): string => {
    const product = products.get(productId)
    return product ? t(`unit.${product.unit}`) : ''
  }
  const lineOf = (lineId: string): LocalPurchaseOrder['lines'][number] | undefined => po.lines.find((l) => l.id === lineId)

  const receivable = canReceiveGoods && canReceive(po.status)
  const owed = po.owed_minor ?? 0
  const expenses = (po.landed ?? []).filter((cost) => cost.amount_minor > 0)
  const canPay = canManagePurchasing && po.status !== 'draft' && po.status !== 'cancelled' && owed > 0
  const untouched = po.receipts.length === 0 && (po.payments?.length ?? 0) === 0
  const canCancel = canManagePurchasing && (po.status === 'draft' || po.status === 'ordered') && untouched

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await action()
      setConfirm(null)
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
    } finally {
      setBusy(false)
    }
  }

  const summaryInput = { business: settings, po, supplier, products }
  const summaryContext = { t, language: i18n.language, localName }

  return (
    <>
      <PageHeader
        title={po.number ?? t('purchasing.pendingNumber')}
        backTo={isDesktop ? undefined : '/purchasing'}
        actions={
          <CopyButtons
            getText={() => poSummaryText(summaryInput, summaryContext)}
            getReceipt={() => poReceipt(summaryInput, summaryContext)}
          />
        }
      />
      <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
        <section className={card}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900">{po.number ?? t('purchasing.pendingNumber')}</h2>
            <PoStatusBadge status={po.status} />
            {po.pending && <span className="text-xs font-medium text-amber-800">{t('sync.pendingTag')}</span>}
          </div>
          <p className="mt-1 text-base font-medium text-slate-900">{supplier?.name ?? '—'}</p>
          <p className="text-sm text-slate-600">
            {t('purchasing.orderedOn', { date: formatDate(po.order_date, i18n.language) })}
            {po.expected_date && ` · ${t('purchasing.expected', { date: formatDate(po.expected_date, i18n.language) })}`}
            {' · '}
            {t(`terms.${po.terms}`)}
          </p>
          {creator && (
            <p className="text-sm text-slate-600">
              {t('purchasing.createdBy', {
                name: creator,
                at: new Date(po.created_at).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
              })}
            </p>
          )}
          {po.note && <p className="mt-2 text-sm text-slate-700">{po.note}</p>}
        </section>

        {error && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}

        {/* What can be done next */}
        {(receivable || canPay || canManagePurchasing) && po.status !== 'cancelled' && (
          <div className="flex flex-col gap-2">
            {receivable && (
              <Link
                to={`/purchasing/${po.id}/receive`}
                className="inline-flex min-h-13 items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 text-lg font-semibold text-white hover:bg-teal-800"
              >
                <PackageCheck aria-hidden="true" className="size-5" />
                {t('purchasing.receiveGoods')}
              </Link>
            )}
            {canManagePurchasing && po.status === 'draft' && (
              <>
                <Button size="lg" disabled={busy} onClick={() => void run(() => sendPurchaseOrder(po.id, actor))}>
                  {t('purchasing.send')}
                </Button>
                <Link
                  to={`/purchasing/${po.id}/edit`}
                  className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-base font-semibold text-slate-900 hover:bg-slate-100"
                >
                  {t('purchasing.editDraft')}
                </Link>
              </>
            )}
            {canPay && (
              <Button variant="secondary" onClick={() => setPaying(true)}>
                {t('purchasing.paySupplier')}
              </Button>
            )}
            {canManagePurchasing && po.status === 'partially_received' && (
              <Button variant="secondary" onClick={() => setConfirm('close')}>
                {t('purchasing.closeShort')}
              </Button>
            )}
            {canCancel && (
              <Button variant="ghost" className="text-red-700" onClick={() => setConfirm('cancel')}>
                {t('purchasing.cancel')}
              </Button>
            )}
          </div>
        )}

        {/* Lines */}
        <section className={card} aria-label={t('invoices.items')}>
          <h3 className={heading}>{t('invoices.items')}</h3>
          <ul className="divide-y divide-slate-100">
            {po.lines.map((line) => {
              const left = outstanding(line)
              const unit = unitOf(line.product_id)
              const breakdown = landedBreakdown(line, po)
              return (
                <li key={line.id} className="flex items-start justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block text-base font-medium text-slate-900">{productName(line.product_id)}</span>
                    <span className="block text-sm text-slate-600">
                      {formatQty(line.qty_ordered)} {unit}
                      {line.unit_price_minor != null && ` × ${money(line.unit_price_minor)}`}
                    </span>
                    {po.status !== 'draft' && po.status !== 'cancelled' && (
                      <span
                        className={cn(
                          'block text-sm',
                          left > 0 ? 'text-amber-800' : line.qty_cancelled > 0 ? 'text-slate-600' : 'text-emerald-800',
                        )}
                      >
                        {t('purchasing.receivedOf', { qty: formatQty(line.qty_received), unit })}
                        {left > 0 && ` · ${t('purchasing.stillExpected', { qty: formatQty(left) })}`}
                        {line.qty_cancelled > 0 && ` · ${t('purchasing.cancelledQty', { qty: formatQty(line.qty_cancelled) })}`}
                      </span>
                    )}
                    {line.landed_unit_cost != null && (
                      <span className="block text-sm text-slate-600">
                        {t('purchasing.landedUnit', {
                          cost: money(unitCostToCents(line.landed_unit_cost), 'USD'),
                          unit,
                        })}
                        {breakdown && (
                          <span className="block">
                            {t('purchasing.landedBreakdown', {
                              price: money(breakdown.priceCents, 'USD'),
                              fee: money(breakdown.feeCents, 'USD'),
                              kinds: breakdown.kinds.map((kind) => t(`purchasing.landed.${kind}`)).join(', '),
                            })}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  {line.line_total_minor != null && (
                    <span className="shrink-0 text-base font-semibold tabular-nums">{money(line.line_total_minor)}</span>
                  )}
                </li>
              )
            })}
          </ul>

          {/* Expenses and total under the items, as on an invoice. Only for users who may see costs. */}
          {po.total_minor != null && (
            <section className="mt-2 border-t border-slate-200 pt-2" aria-label={t('purchasing.summary')}>
              <dl className="text-base">
                <div className={row}>
                  <dt className="text-slate-600">{t('purchasing.materials')}</dt>
                  <dd className="tabular-nums">{money(po.subtotal_minor ?? 0)}</dd>
                </div>
                {expenses.length === 0 ? (
                  <div className={row}>
                    <dt className="text-slate-600">{t('purchasing.expenses')}</dt>
                    <dd className="text-slate-600">{t('purchasing.noExpenses')}</dd>
                  </div>
                ) : (
                  expenses.map((cost) => (
                    <div key={cost.kind} className={row}>
                      <dt className="text-slate-600">
                        {t('purchasing.expenseLine', { kind: t(`purchasing.landed.${cost.kind}`) })}
                      </dt>
                      <dd className="tabular-nums">{money(cost.amount_minor)}</dd>
                    </div>
                  ))
                )}
                {(po.rounding_minor ?? 0) !== 0 && (
                  <div className={row}>
                    <dt className="text-slate-600">{t('invoices.rounding')}</dt>
                    <dd className="tabular-nums">{money(po.rounding_minor ?? 0)}</dd>
                  </div>
                )}
                <div className={cn(row, 'border-t border-slate-200 pt-2 text-lg font-bold')}>
                  <dt>{t('invoices.total')}</dt>
                  <dd className="text-right">
                    <MoneyText money={{ amountMinor: po.total_minor, currency: po.currency }} equivalentRate={po.fx_rate} />
                  </dd>
                </div>
                {po.payable_minor != null && po.payable_minor !== po.total_minor && (
                  <div className={row}>
                    <dt className="text-slate-600">{t('purchasing.payable')}</dt>
                    <dd className="tabular-nums">{money(po.payable_minor)}</dd>
                  </div>
                )}
                <div className={row}>
                  <dt className="text-slate-600">{t('purchasing.paid')}</dt>
                  <dd className="tabular-nums">{money(po.paid_minor ?? 0)}</dd>
                </div>
                <div className={cn(row, 'font-semibold', owed > 0 && 'text-red-700')}>
                  <dt>{t(owed < 0 ? 'purchasing.supplierCredit' : 'purchasing.owed')}</dt>
                  <dd className="tabular-nums">{money(Math.abs(owed))}</dd>
                </div>
              </dl>
            </section>
          )}
        </section>

        {/* Receipts (FR-PO9: "Rebar short 10 pc · back-ordered") */}
        {po.receipts.length > 0 && (
          <section className={card} aria-label={t('purchasing.receipts')}>
            <h3 className={heading}>{t('purchasing.receipts')}</h3>
            <ul className="divide-y divide-slate-100">
              {po.receipts.map((receipt) => (
                <li key={receipt.id} className="py-2">
                  <p className="text-sm text-slate-600">
                    {new Date(receipt.received_at).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })}
                    {receipt.received_by_name && ` · ${receipt.received_by_name}`}
                  </p>
                  <ul className="mt-1 text-base text-slate-900">
                    {receipt.lines.map((line) => {
                      const poLine = lineOf(line.po_line_id)
                      const unit = poLine ? unitOf(poLine.product_id) : ''
                      return (
                        <li key={line.po_line_id}>
                          {poLine ? productName(poLine.product_id) : '—'}: {formatQty(line.qty_received)} {unit}
                          {line.short_qty > 0 && receipt.short_action && (
                            <span className="text-amber-800">
                              {' · '}
                              {t(`purchasing.shortLine.${receipt.short_action}`, { qty: formatQty(line.short_qty), unit })}
                            </span>
                          )}
                        </li>
                      )
                    })}
                    {receipt.lines.length === 0 && receipt.short_action === 'close_short' && (
                      <li className="text-amber-800">{t('purchasing.closedRest')}</li>
                    )}
                  </ul>
                  {receipt.note && <p className="mt-1 text-sm text-slate-700">{receipt.note}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Payments */}
        {po.payments && po.payments.length > 0 && (
          <section className={card} aria-label={t('purchasing.payments')}>
            <h3 className={heading}>{t('purchasing.payments')}</h3>
            <ul className="divide-y divide-slate-100">
              {po.payments.map((payment) => (
                <li key={payment.id} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="text-sm text-slate-600">
                    {formatDate(payment.paid_at.slice(0, 10), i18n.language)} · {t(`method.${payment.method}`)}
                  </span>
                  <span className="text-base font-semibold tabular-nums">{money(payment.amount_minor)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {canPay && <PaySupplierSheet key={`pay-${po.paid_minor}`} po={po} open={paying} onOpenChange={setPaying} />}

      <BottomSheet
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t(confirm === 'close' ? 'purchasing.closeShortTitle' : 'purchasing.cancelTitle')}
        description={t(confirm === 'close' ? 'purchasing.closeShortHint' : 'purchasing.cancelHint')}
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setConfirm(null)}>
              {t('common.back')}
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  confirm === 'close'
                    ? receiveGoods(po.id, { receipt_id: newId(), lines: [], short_action: 'close_short', note: null }, actor)
                    : cancelPurchaseOrder(po.id, actor),
                )
              }
            >
              {t(confirm === 'close' ? 'purchasing.closeShort' : 'purchasing.cancel')}
            </Button>
          </div>
        }
      >
        {confirm === 'close' && (
          <ul className="text-base text-slate-900">
            {po.lines
              .filter((line) => outstanding(line) > 0)
              .map((line) => (
                <li key={line.id}>
                  {productName(line.product_id)}: {formatQty(outstanding(line))} {unitOf(line.product_id)}
                </li>
              ))}
          </ul>
        )}
      </BottomSheet>
    </>
  )
}
