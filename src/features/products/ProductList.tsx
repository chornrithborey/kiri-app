import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { MoneyText } from '@/components/MoneyText'
import type { LocalProduct } from '@/lib/db/schema'
import { useIsDesktop, useLocalName, useSettings } from '@/lib/hooks'
import { formatPercentBps, unitCostToCents } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { cn } from '@/lib/utils'
import { isMarginLow, productMarginBps, productStatus, type ProductStatus } from './productUtils'

const STATUS_TONE: Record<ProductStatus, string> = {
  in_stock: 'bg-emerald-100 text-emerald-900',
  low: 'bg-amber-100 text-amber-900',
  inactive: 'bg-slate-200 text-slate-700',
}

export function StatusBadge({ status }: { status: ProductStatus }) {
  const { t } = useTranslation()
  return (
    <span className={cn('inline-block rounded-full px-2 py-0.5 text-xs font-semibold', STATUS_TONE[status])}>
      {t(`products.status.${status}`)}
    </span>
  )
}

interface ProductListProps {
  products: LocalProduct[]
  selectedId?: string
  showCosts: boolean
}

/** FR-P5: cards on phones, a table on desktop. */
export function ProductList({ products, selectedId, showCosts }: ProductListProps) {
  const { t } = useTranslation()
  const isDesktop = useIsDesktop()
  const localName = useLocalName()
  const settings = useSettings()

  if (products.length === 0) {
    return <p className="p-8 text-center text-slate-600">{t('products.empty')}</p>
  }

  const margin = (product: LocalProduct) => {
    const bps = productMarginBps(product)
    if (bps == null) return null
    const low = isMarginLow(bps, settings)
    return (
      <span className={cn('tabular-nums', low ? 'font-semibold text-red-700' : 'text-slate-700')}>
        {formatPercentBps(bps)}
        {low && <span className="sr-only"> {t('products.marginLow')}</span>}
      </span>
    )
  }

  if (!isDesktop) {
    return (
      <ul className="divide-y divide-slate-200 bg-white">
        {products.map((product) => {
          const unit = t(`unit.${product.unit}`)
          return (
            <li key={product.id}>
              <Link
                to={`/stock/${product.id}`}
                className={cn('flex min-h-16 items-center gap-3 px-4 py-3', !product.active && 'opacity-70')}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-base font-medium text-slate-900">{localName(product)}</span>
                    {product.pending && (
                      <span className="shrink-0 text-xs font-medium text-amber-800">{t('sync.pendingTag')}</span>
                    )}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-slate-600">
                    <StatusBadge status={productStatus(product)} />
                    <span>{t('products.availableQty', { qty: formatQty(product.available), unit })}</span>
                    {product.reserved > 0 && (
                      <span>{t('products.reservedQty', { qty: formatQty(product.reserved) })}</span>
                    )}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <MoneyText
                    money={{ amountMinor: product.sell_price_cents, currency: 'USD' }}
                    className="block text-base font-semibold"
                  />
                  {showCosts && <span className="text-sm">{margin(product)}</span>}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    )
  }

  const th = 'px-3 py-2 text-left text-sm font-semibold text-slate-700'
  const thNum = cn(th, 'whitespace-nowrap text-right')
  const td = 'px-3 py-2 text-sm text-slate-900'
  const tdNum = cn(td, 'whitespace-nowrap text-right tabular-nums')

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse bg-white">
        <thead className="border-b border-slate-200 bg-slate-50">
          <tr>
            <th scope="col" className={th}>{t('products.name')}</th>
            <th scope="col" className={th}>{t('products.sku')}</th>
            <th scope="col" className={thNum}>{t('products.onHand')}</th>
            <th scope="col" className={thNum}>{t('products.reserved')}</th>
            <th scope="col" className={thNum}>{t('products.available')}</th>
            <th scope="col" className={thNum}>{t('products.reorderLevel')}</th>
            {showCosts && <th scope="col" className={thNum}>{t('products.avgCost')}</th>}
            <th scope="col" className={thNum}>{t('products.sellPrice')}</th>
            {showCosts && <th scope="col" className={thNum}>{t('products.margin')}</th>}
            <th scope="col" className={th}>{t('products.statusLabel')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {products.map((product) => (
            <tr
              key={product.id}
              className={cn(
                'hover:bg-slate-50',
                product.id === selectedId && 'bg-teal-50 hover:bg-teal-50',
                !product.active && 'text-slate-500',
              )}
            >
              <th scope="row" className={cn(td, 'min-w-48 text-left font-medium')}>
                <Link to={`/stock/${product.id}`} className="text-teal-800 underline-offset-2 hover:underline">
                  {localName(product)}
                </Link>
                {product.pending && (
                  <span className="ml-2 text-xs font-medium text-amber-800">{t('sync.pendingTag')}</span>
                )}
              </th>
              <td className={cn(td, 'whitespace-nowrap')}>{product.sku ?? '—'}</td>
              <td className={tdNum}>
                {formatQty(product.on_hand)} {t(`unit.${product.unit}`)}
              </td>
              <td className={tdNum}>{formatQty(product.reserved)}</td>
              <td className={tdNum}>{formatQty(product.available)}</td>
              <td className={tdNum}>{formatQty(product.reorder_level)}</td>
              {showCosts && (
                <td className={tdNum}>
                  {product.avg_cost == null ? (
                    '—'
                  ) : (
                    <MoneyText money={{ amountMinor: unitCostToCents(product.avg_cost), currency: 'USD' }} />
                  )}
                </td>
              )}
              <td className={tdNum}>
                <MoneyText money={{ amountMinor: product.sell_price_cents, currency: 'USD' }} />
              </td>
              {showCosts && <td className={tdNum}>{margin(product) ?? '—'}</td>}
              <td className={td}>
                <StatusBadge status={productStatus(product)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
