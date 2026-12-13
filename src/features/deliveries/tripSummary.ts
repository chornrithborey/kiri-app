import { formatDate } from '@/lib/dates'
import type { LocalSettings } from '@/lib/db/schema'
import type { TripData } from '@/lib/db/trips'
import { formatQty } from '@/lib/qty'
import { docRows, rowText, type DocRow, type Receipt, type ReceiptItem } from '@/lib/receipt'
import { joinSections, labelled, type SummaryContext } from '@/lib/summary'
import { formatWeight } from '@/lib/trips'
import { loadByProduct } from './deliveryUtils'

export interface TripSummaryInput {
  /** Shown on the image only. */
  business: Pick<LocalSettings, 'businessName' | 'address' | 'phone'>
  trip: Pick<TripData, 'delivery' | 'truck' | 'stops' | 'lines' | 'invoices' | 'products' | 'summary'>
  /** Province / city name for a code, in the user's language. */
  provinceName: (code: string) => string
}

interface TripParts {
  number: string
  date: DocRow
  status: string
  details: DocRow[]
  stops: { heading: string; lines: string[]; items: ReceiptItem[] }[]
}

/**
 * What the text and the image both show: each stop in drop-off order with customer (site,
 * province), phone, invoice numbers, then what to drop. Contains no money, so it can go to
 * anyone who rides or loads the truck.
 */
function tripParts({ trip, provinceName }: TripSummaryInput, { t, language, localName }: SummaryContext): TripParts {
  const { delivery, truck, stops, lines, invoices, products, summary } = trip
  return {
    number: delivery.number ?? t('deliveries.pendingNumber'),
    date: { label: t('share.date'), value: formatDate(delivery.delivery_date, language) },
    status: t(`deliveries.status.${delivery.status}`),
    details: docRows([
      { label: t('deliveries.truck'), value: [truck?.label, truck?.plate].filter(Boolean).join(' ') || '—' },
      { label: t('deliveries.driver'), value: delivery.driver_name || '—' },
      delivery.destination_province && {
        label: t('share.destination'),
        value: provinceName(delivery.destination_province),
      },
      { label: t('share.stops'), value: String(stops.length) },
      { label: t('share.weight'), value: formatWeight(summary.loadKg) },
    ]),
    stops: stops.map((stop, index) => {
      const stopLines = lines.filter((line) => line.customer_id === stop.customer_id)
      const numbers = new Set(
        stopLines.map(
          (line) => invoices.get(line.invoice_id)?.number ?? line.invoice_number ?? t('invoices.pendingNumber'),
        ),
      )
      const place = [stop.customer_site, stop.customer_province && provinceName(stop.customer_province)]
        .filter(Boolean)
        .join(', ')
      return {
        heading: `${index + 1}. ${stop.customer_name}${place ? ` (${place})` : ''}${stop.dropped_at ? ' ✓' : ''}`,
        lines: [stop.customer_phone, [...numbers].join(', ')].filter((line): line is string => Boolean(line)),
        items: loadByProduct(stopLines, products).map(({ product, qty }) => ({
          name: localName(product),
          right: `${formatQty(qty)} ${t(`unit.${product.unit}`)}`,
        })),
      }
    }),
  }
}

/** Trip sheet to paste to the driver or a group chat. */
export function tripSummaryText(input: TripSummaryInput, ctx: SummaryContext): string {
  const { t } = ctx
  const { number, date, status, details, stops } = tripParts(input, ctx)
  return joinSections([
    [`${t('share.delivery')} ${number}`, rowText(date), labelled(t('share.status'), status)],
    details.map(rowText),
    // One line per product, indented under the stop: name first, quantity after it.
    ...stops.map(({ heading, lines, items }) => [
      heading,
      ...lines.map((line) => `   ${line}`),
      ...items.map(({ name, right }) => `   - ${name}: ${right}`),
    ]),
  ])
}

/** The same trip sheet as an image: one block per stop, quantities on the right. */
export function tripReceipt(input: TripSummaryInput, ctx: SummaryContext): Receipt {
  const { business, trip } = input
  const { number, date, status, details, stops } = tripParts(input, ctx)
  return {
    fileName: trip.delivery.number ?? 'delivery',
    businessName: business.businessName,
    businessLines: [business.address, business.phone].filter((line): line is string => Boolean(line)),
    title: ctx.t('share.delivery'),
    number,
    status: { text: status, tone: trip.delivery.status === 'cancelled' ? 'danger' : 'neutral' },
    details: [date, ...details],
    groups: stops,
    totals: [],
  }
}
