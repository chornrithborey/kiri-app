import { formatDate } from '@/lib/dates'
import type { LocalProduct, LocalPurchaseOrder, LocalSettings, LocalSupplier } from '@/lib/db/schema'
import { formatMoney } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { docRows, rowText, type DocRow, type Receipt } from '@/lib/receipt'
import { joinSections, labelled, type SummaryContext } from '@/lib/summary'

export interface PoSummaryInput {
  business: Pick<LocalSettings, 'businessName' | 'address' | 'phone'>
  po: LocalPurchaseOrder
  supplier: LocalSupplier | null
  products: ReadonlyMap<string, LocalProduct>
}

interface PoItem {
  name: string
  qty: string
  /** Null for a role that receives the order without amounts. */
  price: { unit: string; total: string } | null
  received: string | null
}

/** What the text and the image both show. Never contains the landed unit cost. */
function poParts(
  { po, supplier, products }: PoSummaryInput,
  { t, language, localName }: SummaryContext,
): { number: string; status: string; details: DocRow[]; items: PoItem[]; totals: DocRow[] } {
  const money = (amountMinor: number): string => formatMoney({ amountMinor, currency: po.currency })
  const showReceived = po.status === 'partially_received' || po.status === 'received' || po.status === 'closed_short'
  const fees = (po.landed ?? []).filter((c) => c.amount_minor > 0)

  return {
    number: po.number ?? t('purchasing.pendingNumber'),
    status: t(`purchasing.status.${po.status}`),
    details: docRows([
      { label: t('purchasing.supplier'), value: supplier?.name ?? '—' },
      supplier?.phone && { label: t('share.phone'), value: supplier.phone },
      { label: t('share.date'), value: formatDate(po.order_date, language) },
      po.expected_date && { label: t('purchasing.expectedDate'), value: formatDate(po.expected_date, language) },
      { label: t('invoices.terms'), value: t(`terms.${po.terms}`) },
    ]),
    items: [...po.lines]
      .sort((a, b) => a.sort - b.sort)
      .map((line) => {
        const product = products.get(line.product_id)
        return {
          name: product ? localName(product) : '—',
          qty: `${formatQty(line.qty_ordered)}${product ? ` ${t(`unit.${product.unit}`)}` : ''}`,
          price:
            line.unit_price_minor != null && line.line_total_minor != null
              ? { unit: money(line.unit_price_minor), total: money(line.line_total_minor) }
              : null,
          received: showReceived ? `(${t('share.received', { qty: formatQty(line.qty_received) })})` : null,
        }
      }),
    totals: docRows([
      po.subtotal_minor != null &&
        fees.length > 0 && { label: t('invoices.subtotal'), value: money(po.subtotal_minor) },
      ...fees.map((c) => ({ label: t(`purchasing.landed.${c.kind}`), value: money(c.amount_minor) })),
      po.rounding_minor != null &&
        po.rounding_minor !== 0 && { label: t('invoices.rounding'), value: money(po.rounding_minor) },
      po.total_minor != null && { label: t('invoices.total'), value: money(po.total_minor), strong: true },
    ]),
  }
}

/**
 * Purchase order summary to send to a supplier: what to deliver, when, and (for roles that
 * see amounts) the prices, fees (transport, unloading, other) and total. Warehouse receives
 * the order without amounts (null), so its summary has none either.
 */
export function poSummaryText(input: PoSummaryInput, ctx: SummaryContext): string {
  const { t } = ctx
  const { number, status, details, items, totals } = poParts(input, ctx)
  return joinSections([
    [input.business.businessName, `${t('share.purchaseOrder')} ${number}`, labelled(t('share.status'), status)],
    details.map(rowText),
    items.map(
      ({ name, qty, price, received }) =>
        `• ${name}: ${qty}${price ? ` × ${price.unit} = ${price.total}` : ''}${received ? ` ${received}` : ''}`,
    ),
    totals.map(rowText),
    [input.po.note && labelled(t('invoices.note'), input.po.note)],
  ])
}

/** The same order as a receipt image. Without amounts, the quantity takes the right-hand column. */
export function poReceipt(input: PoSummaryInput, ctx: SummaryContext): Receipt {
  const { t } = ctx
  const { po, business } = input
  const { number, status, details, items, totals } = poParts(input, ctx)
  return {
    fileName: po.number ?? 'purchase-order',
    businessName: business.businessName,
    businessLines: [business.address, business.phone].filter((line): line is string => Boolean(line)),
    title: t('share.purchaseOrder'),
    number,
    status: { text: status, tone: po.status === 'cancelled' ? 'danger' : 'neutral' },
    details,
    groups: [
      {
        items: items.map(({ name, qty, price, received }) => ({
          name,
          detail: [price && `${qty} × ${price.unit}`, received].filter(Boolean).join(' ') || undefined,
          right: price ? price.total : qty,
        })),
      },
    ],
    totals,
    note: po.note ? labelled(t('invoices.note'), po.note) : undefined,
  }
}
