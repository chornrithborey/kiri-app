import type { AppRole, LocalCustomer, LocalProduct, LocalSettings } from '@/lib/db/schema'
import {
  costOfGoodsCents,
  invoiceTotals,
  marginBps,
  overpayTolerance,
  paymentInInvoiceCurrency,
  toBaseCents,
  type Currency,
  type InvoiceTotals,
} from '@/lib/money'

/** A line on the invoice being written. Price is in the invoice currency. */
export interface DraftLine {
  id: string
  product: LocalProduct
  qty: number
  unitPriceMinor: number
}

export interface DraftSummary {
  totals: InvoiceTotals
  /** Paid now, counted in the invoice currency. */
  paidMinor: number
  /** Paid now in USD cents. */
  paidBaseCents: number
  balanceMinor: number
  /** More was entered than the total allows. */
  overpaid: boolean
  /** USD cents; null when the user may not see costs. */
  costBaseCents: number | null
  /** Gross profit before trip costs, USD cents (FR-I6). */
  profitBaseCents: number | null
}

/** FR-I6 live summary. Everything is integer maths from lib/money.ts. */
export function summarizeDraft(input: {
  lines: readonly DraftLine[]
  discountMinor: number
  currency: Currency
  rate: number
  payUsdMinor: number
  payKhrMinor: number
  step: number
}): DraftSummary {
  const { lines, discountMinor, currency, rate, payUsdMinor, payKhrMinor, step } = input
  const totals = invoiceTotals(lines, discountMinor, currency, rate, step)

  const paidMinor =
    paymentInInvoiceCurrency({ amountMinor: payUsdMinor, currency: 'USD' }, currency, rate, step) +
    paymentInInvoiceCurrency({ amountMinor: payKhrMinor, currency: 'KHR' }, currency, rate, step)
  const paidBaseCents = payUsdMinor + toBaseCents(payKhrMinor, 'KHR', rate)

  const costKnown = lines.every((line) => line.product.avg_cost != null)
  const costBaseCents = costKnown
    ? costOfGoodsCents(lines.map((l) => ({ qty: l.qty, unitCostUsd: l.product.avg_cost ?? 0 })))
    : null

  return {
    totals,
    paidMinor,
    paidBaseCents,
    balanceMinor: totals.totalMinor - paidMinor,
    overpaid: paidMinor > totals.totalMinor + overpayTolerance(currency, rate, step),
    costBaseCents,
    profitBaseCents: costBaseCents == null ? null : totals.totalBaseCents - costBaseCents,
  }
}

/** Margin of a line's price over the product's average cost (FR-I3); null if costs are hidden. */
export function lineMarginBps(line: DraftLine, currency: Currency, rate: number): number | null {
  if (line.product.avg_cost == null) return null
  return marginBps(toBaseCents(line.unitPriceMinor, currency, rate), line.product.avg_cost)
}

export interface CreditPosition {
  limitCents: number
  /** Owed before this invoice. */
  balanceCents: number
  /** Owed after this invoice, net of what is paid now. */
  exposureCents: number
  /** Above the limit by this much; 0 when within it. */
  overCents: number
  /** The current role may not save (FR-C5). */
  blocked: boolean
}

/** docs/database.md §5.7. Null when the customer has no limit. */
export function creditPosition(
  customer: Pick<LocalCustomer, 'credit_limit_cents' | 'allow_over_limit'>,
  balanceCents: number,
  totalBaseCents: number,
  paidBaseCents: number,
  role: AppRole | null,
): CreditPosition | null {
  if (customer.credit_limit_cents == null) return null
  const exposureCents = balanceCents + Math.max(totalBaseCents - paidBaseCents, 0)
  const overCents = Math.max(exposureCents - customer.credit_limit_cents, 0)
  return {
    limitCents: customer.credit_limit_cents,
    balanceCents,
    exposureCents,
    overCents,
    blocked: overCents > 0 && role === 'sales' && !customer.allow_over_limit,
  }
}

/** Quantity of each product on the draft (a product may appear once; kept general). */
function qtyByProduct(lines: readonly DraftLine[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const line of lines) map.set(line.product.id, (map.get(line.product.id) ?? 0) + line.qty)
  return map
}

/** Lines that ask for more than is available (FR-S6). */
export function overAvailableIds(lines: readonly DraftLine[]): Set<string> {
  const totals = qtyByProduct(lines)
  return new Set(
    lines.filter((l) => (totals.get(l.product.id) ?? 0) > l.product.available).map((l) => l.id),
  )
}

/**
 * Lines above available stock that block the save (FR-S6): their product is not marked
 * "sell before stock" and the business-wide allow_negative_available is off. Applies to every
 * role, the owner included. Lines of a "sell before stock" product only warn.
 * Mirrors the check in create_invoice (0010_sell_without_stock.sql).
 */
export function stockBlockedIds(
  lines: readonly DraftLine[],
  overIds: ReadonlySet<string>,
  settings: LocalSettings,
): Set<string> {
  if (settings.allowNegativeAvailable) return new Set()
  return new Set(
    lines.filter((l) => overIds.has(l.id) && !l.product.allow_sell_without_stock).map((l) => l.id),
  )
}
