import { useLiveQuery } from 'dexie-react-hooks'
import { Minus, Plus } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { db, type LocalProduct } from '@/lib/db/schema'
import { useLocalName } from '@/lib/hooks'
import {
  convertUnitPrice,
  formatMoney,
  KHR_STEP,
  moneyToInput,
  parseMoneyInput,
  unitCostToPrice,
  type Currency,
} from '@/lib/money'
import { addQty, formatQty, parseQty, qtyToInput, subQty } from '@/lib/qty'
import { searchProducts } from '@/lib/search'
import { cn } from '@/lib/utils'
import { BottomSheet } from './BottomSheet'
import { NumberPad } from './NumberPad'
import { quickAmounts, WHOLE_UNITS } from './productPickerLogic'
import { SearchInput } from './SearchInput'
import { Button } from './ui/button'

export interface PickedLine {
  product: LocalProduct
  qty: number
  /** Unit price in minor units of `currency`. */
  unitPriceMinor: number
  currency: Currency
}

interface ProductPickerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (line: PickedLine) => void
  /** Document currency; prices are shown and entered in it. */
  currency?: Currency
  /** KHR per 1 USD; required when currency is KHR. */
  rate?: number | null
  /**
   * Open straight on the quantity step to change an existing line. The picker reads this
   * when it mounts, so give it a new `key` for each line being edited.
   */
  initial?: { product: LocalProduct; qty: number; unitPriceMinor: number } | null
  /**
   * sell (default): selling prices and what is available to sell. buy: last buying prices
   * and stock on hand, for purchase orders (FR-PO2); ordering more than is in stock is normal.
   */
  pricing?: 'sell' | 'buy'
}

type ActiveField = 'qty' | 'price'

/**
 * Product picker (FR-M2): searchable list with price and stock, then a quantity step with
 * large −/+, quick amounts and the on-screen number pad for quantity and price.
 * Reads the local cache, so it works offline.
 */
export function ProductPicker({
  open,
  onOpenChange,
  onPick,
  currency = 'USD',
  rate = null,
  initial = null,
  pricing = 'sell',
}: ProductPickerProps) {
  const { t } = useTranslation()
  const localName = useLocalName()
  const [query, setQuery] = useState('')
  const [product, setProduct] = useState<LocalProduct | null>(initial?.product ?? null)
  const [qtyText, setQtyText] = useState(initial ? qtyToInput(initial.qty) : '')
  const [priceText, setPriceText] = useState(
    initial ? moneyToInput(initial.unitPriceMinor, currency) : '',
  )
  const [field, setField] = useState<ActiveField>('qty')
  const [padKey, setPadKey] = useState(0)

  const products = useLiveQuery(() => db.products.filter((p) => p.active).toArray()) ?? []
  const results = searchProducts(products, query)
  const symbol = currency === 'USD' ? '$' : '៛'

  const buying = pricing === 'buy'
  const priceIn = (p: LocalProduct): number => {
    if (buying) return unitCostToPrice(p.last_buy_cost ?? 0, currency, rate ?? 1)
    return currency === 'USD' || rate == null
      ? p.sell_price_cents
      : convertUnitPrice(p.sell_price_cents, 'USD', currency, rate)
  }
  const stockOf = (p: LocalProduct): number => (buying ? p.on_hand : p.available)
  const stockKey = buying ? 'products.onHandQty' : 'products.availableQty'

  const reset = (): void => {
    setQuery('')
    setProduct(null)
    setQtyText('')
    setPriceText('')
    setField('qty')
  }
  const close = (next: boolean): void => {
    if (!next) reset()
    onOpenChange(next)
  }
  const freshPad = (): void => setPadKey((k) => k + 1)

  const choose = (p: LocalProduct): void => {
    setProduct(p)
    setQtyText('')
    setPriceText(moneyToInput(priceIn(p), currency))
    setField('qty')
    freshPad()
  }
  const focusField = (next: ActiveField): void => {
    setField(next)
    freshPad()
  }

  if (!product) {
    return (
      <BottomSheet fullScreen open={open} onOpenChange={close} title={t('products.pick')}>
        {/* Not auto-focused: opening the picker must not raise the phone keyboard over the list. */}
        <SearchInput value={query} onChange={setQuery} label={t('products.search')} />
        <ul className="mt-2 divide-y divide-slate-100">
          {results.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => choose(p)}
                className="flex min-h-14 w-full items-center gap-3 px-1 py-2 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium text-slate-900">{localName(p)}</span>
                  <span className={cn('block text-sm', stockOf(p) <= 0 ? 'text-red-700' : 'text-slate-600')}>
                    {t(stockKey, { qty: formatQty(stockOf(p)), unit: t(`unit.${p.unit}`) })}
                  </span>
                </span>
                <span className="shrink-0 text-base font-semibold tabular-nums text-slate-900">
                  {formatMoney({ amountMinor: priceIn(p), currency })}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {results.length === 0 && <p className="py-6 text-center text-slate-600">{t('common.noResults')}</p>}
      </BottomSheet>
    )
  }

  const qtyDecimals = WHOLE_UNITS.includes(product.unit) ? 0 : 3
  const qty = parseQty(qtyText) ?? 0
  const price = parseMoneyInput(priceText, currency)
  const priceOffStep = currency === 'KHR' && price != null && price % KHR_STEP !== 0
  const overAvailable = !buying && qty > product.available
  const canAdd = qty > 0 && price != null && !priceOffStep
  const unit = t(`unit.${product.unit}`)

  const step = (delta: number): void => {
    const next = delta > 0 ? addQty(qty, delta) : subQty(qty, -delta)
    setQtyText(next <= 0 ? '' : qtyToInput(next))
    focusField('qty')
  }

  const fieldButton = (name: ActiveField, label: string, text: string): ReactNode => (
    <button
      type="button"
      aria-pressed={field === name}
      onClick={() => focusField(name)}
      className={cn(
        'flex min-h-16 flex-1 flex-col justify-center rounded-xl border-2 px-3 text-left',
        field === name ? 'border-teal-700 bg-teal-50' : 'border-slate-200 bg-white',
      )}
    >
      <span className="text-sm text-slate-600">{label}</span>
      <span className="text-2xl font-semibold tabular-nums text-slate-900">{text}</span>
    </button>
  )

  return (
    <BottomSheet
      fullScreen
      open={open}
      onOpenChange={close}
      title={localName(product)}
      description={t(stockKey, { qty: formatQty(stockOf(product)), unit })}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setProduct(null)}>
            {t('common.back')}
          </Button>
          <Button
            className="flex-1"
            disabled={!canAdd}
            onClick={() => {
              if (price == null) return
              onPick({ product, qty, unitPriceMinor: price, currency })
              close(false)
            }}
          >
            {t(initial ? 'products.setQty' : 'products.addQty', { qty: formatQty(qty), unit })}
          </Button>
        </div>
      }
    >
      <div className="flex items-stretch gap-2">
        <Button
          variant="secondary"
          className="h-auto w-14"
          aria-label={t('products.decrease')}
          disabled={qty <= 0}
          onClick={() => step(-1)}
        >
          <Minus aria-hidden="true" className="size-6" />
        </Button>
        {fieldButton('qty', t('products.quantity'), `${qtyText === '' ? '0' : qtyText} ${unit}`)}
        <Button variant="secondary" className="h-auto w-14" aria-label={t('products.increase')} onClick={() => step(1)}>
          <Plus aria-hidden="true" className="size-6" />
        </Button>
      </div>

      <div className="mt-2 flex gap-2">
        {quickAmounts(product.unit).map((amount) => (
          <button
            key={amount}
            type="button"
            onClick={() => {
              setQtyText(String(amount))
              focusField('qty')
            }}
            className="min-h-11 flex-1 rounded-full border border-slate-300 text-base font-medium text-slate-800 active:bg-slate-200"
          >
            {formatQty(amount)}
          </button>
        ))}
      </div>

      <div className="mt-2 flex">
        {fieldButton('price', t('products.unitPrice'), `${symbol}${priceText === '' ? '0' : priceText}`)}
      </div>

      <div aria-live="polite" className="min-h-6 py-1 text-sm">
        {overAvailable && <p className="text-amber-800">{t('products.overAvailable')}</p>}
        {priceOffStep && <p className="text-red-700">{t('money.khrStep')}</p>}
      </div>

      <NumberPad
        key={padKey}
        fresh
        value={field === 'qty' ? qtyText : priceText}
        onChange={field === 'qty' ? setQtyText : setPriceText}
        maxDecimals={field === 'qty' ? qtyDecimals : currency === 'USD' ? 2 : 0}
      />
    </BottomSheet>
  )
}
