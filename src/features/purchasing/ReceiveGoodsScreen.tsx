import { useLiveQuery } from 'dexie-react-hooks'
import { Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { NumberField } from '@/components/NumberField'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { WHOLE_UNITS } from '@/components/productPickerLogic'
import { receiveGoods } from '@/lib/db/commands/purchasing'
import { db, type LocalProduct, type LocalPurchaseOrder, type ShortAction } from '@/lib/db/schema'
import { useLocalName, useSettings } from '@/lib/hooks'
import { addQty, formatQty, parseQty, qtyToInput, subQty } from '@/lib/qty'
import { cn, newId } from '@/lib/utils'
import { arrival, canReceive, outstanding } from './purchasingUtils'

/**
 * Receive goods against a purchase order (FR-PO7, FR-PO9). Each line starts at what is still
 * expected; the receiver adjusts it for short, damaged or extra goods. Works offline.
 */
export function ReceiveGoodsScreen() {
  const { t } = useTranslation()
  const { id } = useParams()
  const { canReceiveGoods } = usePermissions()

  const data = useLiveQuery(async () => {
    const po = id ? await db.purchaseOrders.get(id) : undefined
    if (!po) return null
    const products = new Map<string, LocalProduct>()
    for (const product of await db.products.bulkGet(po.lines.map((line) => line.product_id))) {
      if (product) products.set(product.id, product)
    }
    return { po, products, supplier: (await db.suppliers.get(po.supplier_id)) ?? null }
  }, [id])

  const back = id ? `/purchasing/${id}` : '/purchasing'
  if (data === undefined) {
    return (
      <p role="status" className="p-8 text-center text-slate-600">
        {t('common.loading')}
      </p>
    )
  }
  if (!canReceiveGoods || data === null || !canReceive(data.po.status)) {
    return (
      <>
        <PageHeader title={t('purchasing.receiveGoods')} backTo={back} />
        <p className="p-8 text-center text-slate-600">
          {t(!canReceiveGoods ? 'purchasing.noAccess' : data === null ? 'purchasing.notFound' : 'errors.po_not_receivable')}
        </p>
      </>
    )
  }
  // Keyed by the number of receipts so the form starts fresh after each one.
  return (
    <ReceiveForm
      key={`${data.po.id}-${data.po.receipts.length}`}
      po={data.po}
      products={data.products}
      supplierName={data.supplier?.name ?? '—'}
      back={back}
    />
  )
}

interface ReceiveFormProps {
  po: LocalPurchaseOrder
  products: Map<string, LocalProduct>
  supplierName: string
  back: string
}

function ReceiveForm({ po, products, supplierName, back }: ReceiveFormProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const localName = useLocalName()
  const settings = useSettings()
  const { profile } = useAuth()

  const expected = po.lines.filter((line) => outstanding(line) > 0)
  const [text, setText] = useState<Record<string, string>>(() =>
    Object.fromEntries(expected.map((line) => [line.id, qtyToInput(outstanding(line))])),
  )
  const [shortAction, setShortAction] = useState<ShortAction>(po.short_action ?? settings.defaultShortAction)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const qtyOf = (lineId: string): number => parseQty(text[lineId] ?? '') ?? 0
  const setQty = (lineId: string, qty: number): void =>
    setText((current) => ({ ...current, [lineId]: qty <= 0 ? '0' : qtyToInput(qty) }))

  const shortLines = expected.filter((line) => qtyOf(line.id) < outstanding(line))
  const anyShort = shortLines.length > 0
  const anyReceived = expected.some((line) => qtyOf(line.id) > 0)
  const canSave = !saving && (anyReceived || (anyShort && shortAction === 'close_short'))

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await receiveGoods(
        po.id,
        {
          receipt_id: newId(),
          lines: expected.map((line) => ({ po_line_id: line.id, qty_received: qtyOf(line.id) })),
          short_action: shortAction,
          note: note.trim() || null,
        },
        { id: profile?.id ?? null, role: profile?.role ?? null, name: profile?.full_name ?? null },
      )
      void navigate(back, { replace: true })
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title={t('purchasing.receiveGoods')} backTo={back} />
      <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
        <p className="text-base text-slate-700">
          <span className="font-semibold text-slate-900">{po.number ?? t('purchasing.pendingNumber')}</span> · {supplierName}
        </p>

        <ul className="flex flex-col gap-3">
          {expected.map((line) => {
            const product = products.get(line.product_id)
            const name = product ? localName(product) : '—'
            const unit = product ? t(`unit.${product.unit}`) : ''
            const want = outstanding(line)
            const got = qtyOf(line.id)
            const state = arrival(want, got)
            return (
              <li key={line.id} className="rounded-2xl bg-white p-4 shadow-sm">
                <p className="text-base font-semibold text-slate-900">{name}</p>
                <p className="text-sm text-slate-600">{t('purchasing.expectedQty', { qty: formatQty(want), unit })}</p>
                <div className="mt-3 flex items-stretch gap-2">
                  <Button
                    variant="secondary"
                    className="h-auto w-14"
                    aria-label={t('purchasing.fewer', { name })}
                    disabled={got <= 0}
                    onClick={() => setQty(line.id, subQty(got, Math.min(1, got)))}
                  >
                    <Minus aria-hidden="true" className="size-6" />
                  </Button>
                  <NumberField
                    id={`receive-${line.id}`}
                    label={t('purchasing.receivedQty', { name })}
                    value={text[line.id] ?? ''}
                    onChange={(value) => setText((current) => ({ ...current, [line.id]: value }))}
                    maxDecimals={product && WHOLE_UNITS.includes(product.unit) ? 0 : 3}
                    suffix={unit}
                    className="min-h-14 flex-1 text-xl font-semibold"
                  />
                  <Button
                    variant="secondary"
                    className="h-auto w-14"
                    aria-label={t('purchasing.more', { name })}
                    onClick={() => setQty(line.id, addQty(got, 1))}
                  >
                    <Plus aria-hidden="true" className="size-6" />
                  </Button>
                </div>
                <p
                  aria-live="polite"
                  className={cn(
                    'mt-2 text-base font-semibold',
                    state.kind === 'all' ? 'text-emerald-800' : state.kind === 'short' ? 'text-amber-800' : 'text-blue-800',
                  )}
                >
                  {t(`purchasing.arrival.${state.kind}`, { qty: formatQty(state.diff), unit })}
                </p>
              </li>
            )
          })}
        </ul>

        {/* Decision D5: what happens to what did not come. */}
        {anyShort && (
          <section className="rounded-2xl bg-amber-50 p-4">
            <h2 className="text-base font-semibold text-amber-950">{t('purchasing.shortTitle')}</h2>
            <Chips<ShortAction>
              className="mt-2"
              label={t('purchasing.shortTitle')}
              value={shortAction}
              onChange={setShortAction}
              options={[
                { value: 'backorder', label: t('purchasing.shortAction.backorder') },
                { value: 'close_short', label: t('purchasing.shortAction.close_short') },
              ]}
            />
            <p className="mt-2 text-sm text-amber-950">{t(`purchasing.shortHint.${shortAction}`)}</p>
          </section>
        )}

        <Field htmlFor="receive-note" label={`${t('invoices.note')} ${t('common.optional')}`}>
          <Textarea id="receive-note" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
        </Field>

        {error && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
        <Button size="lg" className="w-full" disabled={!canSave} onClick={() => void save()}>
          {t('purchasing.confirmReceipt')}
        </Button>
      </div>
    </>
  )
}
