import { formatDate } from '@/lib/dates'
import type { LocalCustomer, LocalInvoice, LocalInvoiceLine, LocalProduct, LocalSettings } from '@/lib/db/schema'
import { formatEquivalent, formatMoney } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { docRows, rowText, type DocRow, type Receipt, type ReceiptItem } from '@/lib/receipt'
import { joinSections, labelled, type SummaryContext } from '@/lib/summary'

export interface InvoiceSummaryInput {
  business: Pick<LocalSettings, 'businessName' | 'address' | 'phone' | 'invoiceFooter'>
  invoice: LocalInvoice
  customer: LocalCustomer | null
  lines: readonly LocalInvoiceLine[]
  /** Same order as lines; null when the product is not cached. */
  products: readonly (LocalProduct | null | undefined)[]
}

/** What the text and the image both show. Never contains cost or margin. */
function invoiceParts(
  { invoice, customer, lines, products }: InvoiceSummaryInput,
  { t, language, localName }: SummaryContext,
): { number: string; isVoid: boolean; details: DocRow[]; items: Required<ReceiptItem>[]; totals: DocRow[] } {
  const currency = invoice.currency
  const money = (amountMinor: number): string => formatMoney({ amountMinor, currency })
  const isVoid = invoice.status === 'void'
  const balance = Math.max(invoice.balance_minor, 0)

  return {
    number: invoice.number ?? t('invoices.pendingNumber'),
    isVoid,
    details: docRows([
      { label: t('share.date'), value: formatDate(invoice.invoice_date, language) },
      { label: t('invoices.customer'), value: customer?.name ?? '—' },
      customer?.phone && { label: t('share.phone'), value: customer.phone },
    ]),
    items: invoice.is_opening
      ? []
      : lines.map((line, index) => {
          const product = products[index]
          const unit = product ? ` ${t(`unit.${product.unit}`)}` : ''
          return {
            name: product ? localName(product) : '—',
            detail: `${formatQty(line.qty)}${unit} × ${money(line.unit_price_minor)}`,
            right: money(line.line_total_minor),
          }
        }),
    totals: docRows([
      (invoice.discount_minor > 0 || invoice.rounding_minor !== 0) && {
        label: t('invoices.subtotal'),
        value: money(invoice.subtotal_minor),
      },
      invoice.discount_minor > 0 && { label: t('invoices.discount'), value: `−${money(invoice.discount_minor)}` },
      invoice.rounding_minor !== 0 && { label: t('invoices.rounding'), value: money(invoice.rounding_minor) },
      {
        label: t('invoices.total'),
        value: money(invoice.total_minor),
        note: formatEquivalent({ amountMinor: invoice.total_minor, currency }, invoice.fx_rate),
        strong: true,
      },
      !isVoid && invoice.paid_minor > 0 && { label: t('invoices.paid'), value: money(invoice.paid_minor) },
      !isVoid &&
        (balance > 0
          ? { label: t('invoices.balanceDue'), value: money(balance), strong: true }
          : { label: t('share.paidInFull') }),
      !isVoid && balance > 0 && { label: t('share.dueDate'), value: formatDate(invoice.due_date, language) },
    ]),
  }
}

/**
 * Invoice summary to send to a customer: items, total (with the other-currency equivalent at
 * the invoice's own rate), paid and balance.
 */
export function invoiceSummaryText(input: InvoiceSummaryInput, ctx: SummaryContext): string {
  const { t } = ctx
  const { invoice } = input
  const { number, isVoid, details, items, totals } = invoiceParts(input, ctx)
  return joinSections([
    [input.business.businessName, `${t('share.invoice')} ${number}${isVoid ? ` (${t('invoices.status.void')})` : ''}`],
    details.map(rowText),
    invoice.is_opening
      ? [t('invoices.openingBalance')]
      : items.map(({ name, detail, right }) => `• ${name}: ${detail} = ${right}`),
    totals.map(rowText),
    [invoice.note && labelled(t('invoices.note'), invoice.note)],
  ])
}

/** The same invoice as a receipt image, with the business address, phone and invoice footer. */
export function invoiceReceipt(input: InvoiceSummaryInput, ctx: SummaryContext): Receipt {
  const { t } = ctx
  const { invoice, business } = input
  const { number, isVoid, details, items, totals } = invoiceParts(input, ctx)
  return {
    fileName: invoice.number ?? 'invoice',
    businessName: business.businessName,
    businessLines: [business.address, business.phone].filter((line): line is string => Boolean(line)),
    title: t('share.invoice'),
    number,
    status: isVoid ? { text: t('invoices.status.void'), tone: 'danger' } : undefined,
    details,
    groups: [invoice.is_opening ? { heading: t('invoices.openingBalance'), items: [] } : { items }],
    totals,
    note: invoice.note ? labelled(t('invoices.note'), invoice.note) : undefined,
    footer: business.invoiceFooter || undefined,
  }
}
