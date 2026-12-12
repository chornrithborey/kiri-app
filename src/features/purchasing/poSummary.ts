import { formatDate } from '@/lib/dates'
import type { LocalProduct, LocalPurchaseOrder, LocalSupplier } from '@/lib/db/schema'
import { formatMoney } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { joinSections, labelled, type SummaryContext } from '@/lib/summary'

export interface PoSummaryInput {
  businessName: string
  po: LocalPurchaseOrder
  supplier: LocalSupplier | null
  products: ReadonlyMap<string, LocalProduct>
}

/**
 * Purchase order summary to send to a supplier: what to deliver, when, and (for roles that
 * see amounts) the prices, fees (transport, unloading, other) and total. Warehouse receives
 * the order without amounts (null), so its summary has none either.
 */
export function poSummaryText(input: PoSummaryInput, ctx: SummaryContext): string {
  const { t, language, localName } = ctx
  const { po, supplier, products } = input
  const money = (amountMinor: number): string => formatMoney({ amountMinor, currency: po.currency })
  const number = po.number ?? t('purchasing.pendingNumber')
  const showReceived = po.status === 'partially_received' || po.status === 'received' || po.status === 'closed_short'

  const items = [...po.lines]
    .sort((a, b) => a.sort - b.sort)
    .map((line) => {
      const product = products.get(line.product_id)
      const name = product ? localName(product) : '—'
      const qty = `${formatQty(line.qty_ordered)}${product ? ` ${t(`unit.${product.unit}`)}` : ''}`
      const price =
        line.unit_price_minor != null && line.line_total_minor != null
          ? ` × ${money(line.unit_price_minor)} = ${money(line.line_total_minor)}`
          : ''
      const received = showReceived ? ` (${t('share.received', { qty: formatQty(line.qty_received) })})` : ''
      return `• ${name}: ${qty}${price}${received}`
    })

  return joinSections([
    [
      input.businessName,
      `${t('share.purchaseOrder')} ${number}`,
      labelled(t('share.status'), t(`purchasing.status.${po.status}`)),
    ],
    [
      labelled(t('purchasing.supplier'), supplier?.name ?? '—'),
      supplier?.phone && labelled(t('share.phone'), supplier.phone),
      labelled(t('share.date'), formatDate(po.order_date, language)),
      po.expected_date && labelled(t('purchasing.expectedDate'), formatDate(po.expected_date, language)),
      labelled(t('invoices.terms'), t(`terms.${po.terms}`)),
    ],
    items,
    [
      po.subtotal_minor != null &&
        (po.landed ?? []).some((c) => c.amount_minor > 0) &&
        labelled(t('invoices.subtotal'), money(po.subtotal_minor)),
      ...(po.landed ?? [])
        .filter((c) => c.amount_minor > 0)
        .map((c) => labelled(t(`purchasing.landed.${c.kind}`), money(c.amount_minor))),
      po.rounding_minor != null && po.rounding_minor !== 0 && labelled(t('invoices.rounding'), money(po.rounding_minor)),
      po.total_minor != null && labelled(t('invoices.total'), money(po.total_minor)),
    ],
    [po.note && labelled(t('invoices.note'), po.note)],
  ])
}
