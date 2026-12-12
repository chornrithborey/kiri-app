import { formatDate } from '@/lib/dates'
import type { LocalCustomer, LocalInvoice, LocalInvoiceLine, LocalProduct } from '@/lib/db/schema'
import { formatEquivalent, formatMoney } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { joinSections, labelled, type SummaryContext } from '@/lib/summary'

export interface InvoiceSummaryInput {
  businessName: string
  invoice: LocalInvoice
  customer: LocalCustomer | null
  lines: readonly LocalInvoiceLine[]
  /** Same order as lines; null when the product is not cached. */
  products: readonly (LocalProduct | null | undefined)[]
}

/**
 * Invoice summary to send to a customer: items, total (with the other-currency equivalent at
 * the invoice's own rate), paid and balance. Never contains cost or margin.
 */
export function invoiceSummaryText(input: InvoiceSummaryInput, ctx: SummaryContext): string {
  const { t, language, localName } = ctx
  const { invoice, customer, lines, products } = input
  const currency = invoice.currency
  const money = (amountMinor: number): string => formatMoney({ amountMinor, currency })
  const number = invoice.number ?? t('invoices.pendingNumber')
  const isVoid = invoice.status === 'void'

  const items = lines.map((line, index) => {
    const product = products[index]
    const name = product ? localName(product) : '—'
    const unit = product ? ` ${t(`unit.${product.unit}`)}` : ''
    return `• ${name}: ${formatQty(line.qty)}${unit} × ${money(line.unit_price_minor)} = ${money(line.line_total_minor)}`
  })

  const balance = Math.max(invoice.balance_minor, 0)
  return joinSections([
    [input.businessName, `${t('share.invoice')} ${number}${isVoid ? ` (${t('invoices.status.void')})` : ''}`],
    [
      labelled(t('share.date'), formatDate(invoice.invoice_date, language)),
      labelled(t('invoices.customer'), customer?.name ?? '—'),
      customer?.phone && labelled(t('share.phone'), customer.phone),
    ],
    invoice.is_opening ? [t('invoices.openingBalance')] : items,
    [
      (invoice.discount_minor > 0 || invoice.rounding_minor !== 0) &&
        labelled(t('invoices.subtotal'), money(invoice.subtotal_minor)),
      invoice.discount_minor > 0 && labelled(t('invoices.discount'), `−${money(invoice.discount_minor)}`),
      invoice.rounding_minor !== 0 && labelled(t('invoices.rounding'), money(invoice.rounding_minor)),
      labelled(
        t('invoices.total'),
        `${money(invoice.total_minor)} (${formatEquivalent({ amountMinor: invoice.total_minor, currency }, invoice.fx_rate)})`,
      ),
      !isVoid && invoice.paid_minor > 0 && labelled(t('invoices.paid'), money(invoice.paid_minor)),
      !isVoid && (balance > 0 ? labelled(t('invoices.balanceDue'), money(balance)) : t('share.paidInFull')),
      !isVoid && balance > 0 && labelled(t('share.dueDate'), formatDate(invoice.due_date, language)),
    ],
    [invoice.note && labelled(t('invoices.note'), invoice.note)],
  ])
}
