import { formatDate } from '@/lib/dates'
import type { TripData } from '@/lib/db/trips'
import { formatQty } from '@/lib/qty'
import { joinSections, labelled, type SummaryContext } from '@/lib/summary'
import { formatWeight } from '@/lib/trips'
import { loadByProduct } from './deliveryUtils'

export interface TripSummaryInput {
  trip: Pick<TripData, 'delivery' | 'truck' | 'stops' | 'lines' | 'invoices' | 'products' | 'summary'>
  /** Province / city name for a code, in the user's language. */
  provinceName: (code: string) => string
}

/**
 * Trip sheet to send to the driver or a group chat: date, truck, driver, destination, and each
 * stop in drop-off order with phone, site, what to drop and the invoice numbers.
 * Contains no money, so it can go to anyone who rides or loads the truck.
 */
export function tripSummaryText(input: TripSummaryInput, ctx: SummaryContext): string {
  const { t, language, localName } = ctx
  const { delivery, truck, stops, lines, invoices, products, summary } = input.trip
  const number = delivery.number ?? t('deliveries.pendingNumber')

  const items = (stopLines: readonly { product_id: string; qty: number }[]): string =>
    loadByProduct(stopLines, products)
      .map(({ product, qty }) => `${formatQty(qty)} ${t(`unit.${product.unit}`)} ${localName(product)}`)
      .join(' · ')

  const stopBlocks = stops.map((stop, index) => {
    const stopLines = lines.filter((line) => line.customer_id === stop.customer_id)
    const numbers = [
      ...new Set(
        stopLines.map((line) => invoices.get(line.invoice_id)?.number ?? line.invoice_number ?? t('invoices.pendingNumber')),
      ),
    ]
    const place = [stop.customer_site, stop.customer_province && input.provinceName(stop.customer_province)]
      .filter(Boolean)
      .join(', ')
    return [
      `${index + 1}. ${stop.customer_name}${stop.customer_phone ? ` · ${stop.customer_phone}` : ''}${stop.dropped_at ? ' ✓' : ''}`,
      place && `   ${place}`,
      stopLines.length > 0 && `   ${items(stopLines)}`,
      numbers.length > 0 && `   ${numbers.join(', ')}`,
    ]
      .filter((line): line is string => typeof line === 'string' && line !== '')
      .join('\n')
  })

  return joinSections([
    [
      `${t('share.delivery')} ${number} · ${formatDate(delivery.delivery_date, language)}`,
      t(`deliveries.status.${delivery.status}`),
    ],
    [
      labelled(t('deliveries.truck'), [truck?.label, truck?.plate].filter(Boolean).join(' · ') || '—'),
      labelled(t('deliveries.driver'), delivery.driver_name || '—'),
      [
        delivery.destination_province && `→ ${input.provinceName(delivery.destination_province)}`,
        t('deliveries.stopCount', { count: stops.length }),
        formatWeight(summary.loadKg),
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    stopBlocks.length > 0 ? [stopBlocks.join('\n\n')] : [],
  ])
}
