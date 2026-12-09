/**
 * ALL money math and formatting lives here. No floating point for money:
 * amounts are integers in minor units (USD cents, KHR whole riel) and the
 * arithmetic is done with BigInt so it matches the SQL helpers exactly
 * (to_base_cents, from_base_cents, round_khr in supabase/migrations/0001_core.sql).
 *
 * Rate = KHR per 1 USD, numeric(12,4). Rounding is half away from zero, the same
 * as Postgres numeric round().
 */

export type Currency = 'USD' | 'KHR'

export interface Money {
  amountMinor: number
  currency: Currency
}

export const KHR_STEP = 100

const RATE_SCALE = 10_000n // rate has 4 decimals
const COST_SCALE = 10_000 // unit costs are USD with 4 decimals

function assertInt(value: number, name: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${name} must be a safe integer, got ${value}`)
  }
}

/** Integer division, rounding half away from zero. */
function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError('division by zero')
  const negative = n < 0n !== d < 0n
  const an = n < 0n ? -n : n
  const ad = d < 0n ? -d : d
  const q = (an * 2n + ad) / (ad * 2n)
  return negative ? -q : q
}

function rateE4(rate: number): bigint {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new RangeError(`exchange rate must be positive, got ${rate}`)
  }
  return BigInt(Math.round(rate * 10_000))
}

/** Amount in its own currency → USD cents. */
export function toBaseCents(amountMinor: number, currency: Currency, rate: number): number {
  assertInt(amountMinor, 'amountMinor')
  if (currency === 'USD') return amountMinor
  return Number(divRound(BigInt(amountMinor) * 100n * RATE_SCALE, rateE4(rate)))
}

/** USD cents → amount in the given currency (KHR is not rounded to ៛100 here). */
export function fromBaseCents(cents: number, currency: Currency, rate: number): number {
  assertInt(cents, 'cents')
  if (currency === 'USD') return cents
  return Number(divRound(BigInt(cents) * rateE4(rate), 100n * RATE_SCALE))
}

/** Convert between currencies through the USD base. */
export function convertMoney(money: Money, to: Currency, rate: number): Money {
  if (money.currency === to) return money
  const cents = toBaseCents(money.amountMinor, money.currency, rate)
  return { amountMinor: fromBaseCents(cents, to, rate), currency: to }
}

/** Round to the nearest step (៛100 by default), half up. */
export function roundToStep(amountMinor: number, step: number = KHR_STEP): number {
  assertInt(amountMinor, 'amountMinor')
  assertInt(step, 'step')
  if (step <= 0) throw new RangeError('step must be positive')
  return Number(divRound(BigInt(amountMinor), BigInt(step)) * BigInt(step))
}

/**
 * KHR totals, payments and balances round to the nearest ៛100 (decision D3).
 * Returns the rounded total and the difference to store in rounding_minor.
 */
export function roundKhr(
  rawMinor: number,
  step: number = KHR_STEP,
): { totalMinor: number; roundingMinor: number } {
  const totalMinor = roundToStep(rawMinor, step)
  return { totalMinor, roundingMinor: totalMinor - rawMinor }
}

/**
 * A USD selling price in another currency. KHR unit prices step by ៛100 (FR-I2).
 */
export function convertUnitPrice(
  priceMinor: number,
  from: Currency,
  to: Currency,
  rate: number,
  step: number = KHR_STEP,
): number {
  const converted = convertMoney({ amountMinor: priceMinor, currency: from }, to, rate).amountMinor
  return to === 'KHR' ? roundToStep(converted, step) : converted
}

// ---------------------------------------------------------------------------
// Formatting and parsing
// ---------------------------------------------------------------------------

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** USD `$1,234.56`, KHR `៛5,061,700`. */
export function formatMoney(money: Money): string {
  assertInt(money.amountMinor, 'amountMinor')
  const sign = money.amountMinor < 0 ? '-' : ''
  const abs = Math.abs(money.amountMinor)
  if (money.currency === 'KHR') {
    return `${sign}៛${groupThousands(String(abs))}`
  }
  const dollars = Math.trunc(abs / 100)
  const cents = String(abs % 100).padStart(2, '0')
  return `${sign}$${groupThousands(String(dollars))}.${cents}`
}

/**
 * Short USD for chart axes and labels, where cents do not matter: `$0`, `$850`, `$1.5K`,
 * `$12K`, `$1.2M`. Display only; never parse it back.
 */
export function formatUsdCompact(cents: number): string {
  assertInt(cents, 'cents')
  const sign = cents < 0 ? '-' : ''
  const dollars = Math.round(Math.abs(cents) / 100)
  const short = (value: number, unit: string): string => {
    const tenths = Math.round(value * 10) / 10
    return `${tenths >= 100 ? Math.round(tenths) : tenths}${unit}`
  }
  if (dollars < 1000) return `${sign}$${dollars}`
  if (dollars < 999_950) return `${sign}$${short(dollars / 1000, 'K')}`
  return `${sign}$${short(dollars / 1_000_000, 'M')}`
}

/** `≈ $615.21` – the other-currency equivalent of an amount. */
export function formatEquivalent(money: Money, rate: number): string {
  const other: Currency = money.currency === 'USD' ? 'KHR' : 'USD'
  let converted = convertMoney(money, other, rate)
  if (other === 'KHR') converted = { ...converted, amountMinor: roundToStep(converted.amountMinor) }
  return `≈ ${formatMoney(converted)}`
}

/**
 * Parse what a user typed ("1,234.5", "5000") into minor units.
 * Returns null when it is not a valid non-negative amount for the currency
 * (USD: up to 2 decimals, KHR: whole riel).
 */
export function parseMoneyInput(input: string, currency: Currency): number | null {
  const text = input.replace(/[\s,]/g, '')
  const match = /^(\d*)(?:\.(\d*))?$/.exec(text)
  if (!match || text === '' || text === '.') return null
  const whole = match[1] === '' ? '0' : (match[1] ?? '0')
  const fraction = match[2] ?? ''
  const decimals = currency === 'USD' ? 2 : 0
  if (fraction.length > decimals) return null
  const minor = Number(whole + fraction.padEnd(decimals, '0'))
  return Number.isSafeInteger(minor) ? minor : null
}

/** Minor units → plain editable text ("12.50", "5000"). */
export function moneyToInput(amountMinor: number, currency: Currency): string {
  assertInt(amountMinor, 'amountMinor')
  if (currency === 'KHR') return String(amountMinor)
  const abs = Math.abs(amountMinor)
  const text = `${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
  return amountMinor < 0 ? `-${text}` : text
}

// ---------------------------------------------------------------------------
// Unit costs (USD per unit, 4 decimals) and margin
// ---------------------------------------------------------------------------

/** Unit cost in USD (e.g. 4.7) → integer ten-thousandths of a dollar. */
function costE4(unitCostUsd: number): number {
  if (!Number.isFinite(unitCostUsd) || unitCostUsd < 0) {
    throw new RangeError(`unit cost must be a non-negative number, got ${unitCostUsd}`)
  }
  return Math.round(unitCostUsd * COST_SCALE)
}

/** Unit cost in USD → USD cents (rounded half up) for display. */
export function unitCostToCents(unitCostUsd: number): number {
  return Number(divRound(BigInt(costE4(unitCostUsd)), 100n))
}

/** Parse a typed unit cost ("4.7", "0.0625") to USD with at most 4 decimals. */
export function parseUnitCost(input: string): number | null {
  const text = input.replace(/[\s,]/g, '')
  const match = /^(\d*)(?:\.(\d{0,4}))?$/.exec(text)
  if (!match || text === '' || text === '.') return null
  const e4 = Number((match[1] || '0') + (match[2] ?? '').padEnd(4, '0'))
  return Number.isSafeInteger(e4) ? e4 / COST_SCALE : null
}

/**
 * Margin of a selling price over a unit cost, in basis points (1500 = 15.00%).
 * Returns null when the price is zero.
 */
export function marginBps(sellPriceCents: number, unitCostUsd: number): number | null {
  assertInt(sellPriceCents, 'sellPriceCents')
  if (sellPriceCents <= 0) return null
  const sellE4 = BigInt(sellPriceCents) * 100n
  const cost = BigInt(costE4(unitCostUsd))
  return Number(divRound((sellE4 - cost) * 10_000n, sellE4))
}

/** 1534 → "15.3%". */
export function formatPercentBps(bps: number): string {
  const tenths = Number(divRound(BigInt(Math.round(bps)), 10n))
  const sign = tenths < 0 ? '-' : ''
  const abs = Math.abs(tenths)
  return `${sign}${Math.trunc(abs / 10)}.${abs % 10}%`
}

// ---------------------------------------------------------------------------
// Invoices and payments. These mirror create_invoice / apply_payments in
// supabase/migrations/0003_sales.sql; the server recomputes everything and rejects a
// mismatch (total_mismatch), so the two must stay identical.
// ---------------------------------------------------------------------------

/** round(qty × unit price), half away from zero. qty has at most 3 decimals. */
export function lineTotalMinor(qty: number, unitPriceMinor: number): number {
  assertInt(unitPriceMinor, 'unitPriceMinor')
  if (!Number.isFinite(qty) || qty < 0) throw new RangeError(`qty must be non-negative, got ${qty}`)
  const milli = BigInt(Math.round(qty * 1000))
  return Number(divRound(milli * BigInt(unitPriceMinor), 1000n))
}

export interface InvoiceTotals {
  subtotalMinor: number
  discountMinor: number
  /** KHR only: adjustment to reach the nearest ៛100 (can be ±). */
  roundingMinor: number
  totalMinor: number
  /** USD cents at the invoice rate. */
  totalBaseCents: number
}

/** docs/database.md §5.4: total = subtotal − discount, KHR rounded to ៛100. */
export function invoiceTotals(
  lines: readonly { qty: number; unitPriceMinor: number }[],
  discountMinor: number,
  currency: Currency,
  rate: number,
  step: number = KHR_STEP,
): InvoiceTotals {
  assertInt(discountMinor, 'discountMinor')
  const subtotalMinor = lines.reduce((sum, l) => sum + lineTotalMinor(l.qty, l.unitPriceMinor), 0)
  const raw = subtotalMinor - discountMinor
  const totalMinor = currency === 'KHR' ? roundToStep(raw, step) : raw
  return {
    subtotalMinor,
    discountMinor,
    roundingMinor: totalMinor - raw,
    totalMinor,
    totalBaseCents: toBaseCents(totalMinor, currency, rate),
  }
}

/**
 * What a payment counts for on an invoice, in the invoice currency.
 * Dollars paid on a riel invoice are rounded to ៛100 (decision D3).
 */
export function paymentInInvoiceCurrency(
  payment: Money,
  invoiceCurrency: Currency,
  rate: number,
  step: number = KHR_STEP,
): number {
  if (payment.currency === invoiceCurrency) return payment.amountMinor
  if (invoiceCurrency === 'USD') return toBaseCents(payment.amountMinor, 'KHR', rate)
  return roundToStep(fromBaseCents(payment.amountMinor, 'KHR', rate), step)
}

/** How far a payment in the other currency may overshoot the balance (under one ៛100 step). */
export function overpayTolerance(invoiceCurrency: Currency, rate: number, step: number = KHR_STEP): number {
  return invoiceCurrency === 'USD' ? toBaseCents(step, 'KHR', rate) + 1 : step
}

export type InvoicePayStatus = 'unpaid' | 'partial' | 'paid'

/** docs/database.md §5.6 */
export function invoiceStatusFor(totalMinor: number, paidMinor: number): InvoicePayStatus {
  if (totalMinor - paidMinor <= 0) return 'paid'
  return paidMinor > 0 ? 'partial' : 'unpaid'
}

/**
 * The amount to hand over in `payCurrency` to clear a balance held in `invoiceCurrency`.
 * Riel is rounded up to the next ៛100 so the balance is fully covered.
 */
export function amountToSettle(
  balanceMinor: number,
  invoiceCurrency: Currency,
  payCurrency: Currency,
  rate: number,
  step: number = KHR_STEP,
): number {
  if (balanceMinor <= 0) return 0
  if (payCurrency === invoiceCurrency) return balanceMinor
  if (payCurrency === 'KHR') {
    const riel = fromBaseCents(balanceMinor, 'KHR', rate)
    const up = Math.ceil(riel / step) * step
    // Stay inside the overpayment tolerance: fall back to the nearest step if rounding up overshoots.
    return toBaseCents(up, 'KHR', rate) - balanceMinor <= overpayTolerance('USD', rate, step)
      ? up
      : roundToStep(riel, step)
  }
  return toBaseCents(balanceMinor, 'KHR', rate)
}

/**
 * Cost of materials in USD cents: Σ qty × unit cost (USD, 4 decimals), rounded once at the end.
 */
export function costOfGoodsCents(lines: readonly { qty: number; unitCostUsd: number }[]): number {
  const total = lines.reduce(
    (sum, l) => sum + BigInt(Math.round(l.qty * 1000)) * BigInt(costE4(l.unitCostUsd)),
    0n,
  )
  return Number(divRound(total, 100_000n)) // ÷1000 (qty) ÷100 (ten-thousandths → cents)
}

// ---------------------------------------------------------------------------
// Sharing an amount (trip costs over invoices, decision D2). Mirrors the view
// invoice_trip_allocation in supabase/migrations/0005_deliveries.sql.
// ---------------------------------------------------------------------------

/**
 * Split an amount over parts in proportion to their (non-negative, integer) shares, with
 * largest-remainder rounding: every part gets the floor of its exact share, and the units
 * left over go one each to the parts with the largest remainders (ties: smallest key first).
 * The parts always add up to the amount. With no shares at all, every part gets 0.
 */
export function allocateByShare(
  amountMinor: number,
  parts: readonly { key: string; share: bigint }[],
): Map<string, number> {
  assertInt(amountMinor, 'amountMinor')
  if (amountMinor < 0) throw new RangeError(`amount must be non-negative, got ${amountMinor}`)
  if (parts.some((p) => p.share < 0n)) throw new RangeError('shares must be non-negative')

  const total = parts.reduce((sum, p) => sum + p.share, 0n)
  const result = new Map<string, number>()
  if (total === 0n) {
    for (const part of parts) result.set(part.key, 0)
    return result
  }

  const amount = BigInt(amountMinor)
  let given = 0n
  const ranked = parts.map((part) => {
    const exact = amount * part.share
    const floor = exact / total
    given += floor
    result.set(part.key, Number(floor))
    return { key: part.key, remainder: exact % total }
  })
  ranked.sort((a, b) =>
    a.remainder === b.remainder ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : a.remainder > b.remainder ? -1 : 1,
  )
  let left = Number(amount - given)
  for (const part of ranked) {
    if (left <= 0) break
    result.set(part.key, (result.get(part.key) ?? 0) + 1)
    left -= 1
  }
  return result
}

/** Profit as a share of revenue in basis points (1050 = 10.50%); null without revenue. */
export function profitMarginBps(profitCents: number, revenueCents: number): number | null {
  assertInt(profitCents, 'profitCents')
  assertInt(revenueCents, 'revenueCents')
  if (revenueCents <= 0) return null
  return Number(divRound(BigInt(profitCents) * 10_000n, BigInt(revenueCents)))
}

// ---------------------------------------------------------------------------
// Purchasing. These mirror create_purchase_order / receive_goods / landed_unit_cost /
// weighted_avg_cost in supabase/migrations/0006_purchasing.sql (docs/database.md §5.2, §5.3).
// ---------------------------------------------------------------------------

export interface PurchaseTotals {
  /** Goods ordered, PO currency. */
  subtotalMinor: number
  /** Transport + unloading + other fees, PO currency. */
  landedMinor: number
  /** KHR only: adjustment to reach the nearest ៛100 (can be ±). */
  roundingMinor: number
  totalMinor: number
  /** USD cents at the PO rate. */
  totalBaseCents: number
}

/** Total of a purchase order: goods + landed costs, KHR rounded to ៛100. */
export function purchaseTotals(
  lines: readonly { qty: number; unitPriceMinor: number }[],
  landedMinor: number,
  currency: Currency,
  rate: number,
  step: number = KHR_STEP,
): PurchaseTotals {
  assertInt(landedMinor, 'landedMinor')
  const subtotalMinor = lines.reduce((sum, l) => sum + lineTotalMinor(l.qty, l.unitPriceMinor), 0)
  const raw = subtotalMinor + landedMinor
  const totalMinor = currency === 'KHR' ? roundToStep(raw, step) : raw
  return {
    subtotalMinor,
    landedMinor,
    roundingMinor: totalMinor - raw,
    totalMinor,
    totalBaseCents: toBaseCents(totalMinor, currency, rate),
  }
}

/**
 * What the supplier is owed for: per line the larger of what is still ordered (ordered −
 * cancelled by "close short") and what was received (extra units are billed), plus the
 * landed costs. KHR rounded to ៛100.
 */
export function purchasePayableMinor(
  lines: readonly { qtyOrdered: number; qtyReceived: number; qtyCancelled: number; unitPriceMinor: number }[],
  landedMinor: number,
  currency: Currency,
  step: number = KHR_STEP,
): number {
  assertInt(landedMinor, 'landedMinor')
  const goods = lines.reduce((sum, l) => {
    const billable = Math.max(Math.round((l.qtyOrdered - l.qtyCancelled) * 1000), Math.round(l.qtyReceived * 1000))
    return sum + lineTotalMinor(billable / 1000, l.unitPriceMinor)
  }, 0)
  const raw = goods + landedMinor
  return currency === 'KHR' ? roundToStep(raw, step) : raw
}

/**
 * Landed unit cost in USD (4 decimals) of a line bought at `priceMinor` per unit, on an order
 * with `subtotalMinor` of goods and `landedMinor` of fees spread by value (FR-PO8):
 * price × (subtotal + landed) / subtotal, converted with the PO rate.
 * With a zero subtotal there is nothing to spread over and the price itself is returned.
 */
export function landedUnitCost(
  priceMinor: number,
  currency: Currency,
  rate: number,
  subtotalMinor: number,
  landedMinor: number,
): number {
  assertInt(priceMinor, 'priceMinor')
  assertInt(subtotalMinor, 'subtotalMinor')
  assertInt(landedMinor, 'landedMinor')
  const spread = subtotalMinor > 0
  const numerator = BigInt(priceMinor) * (spread ? BigInt(subtotalMinor + landedMinor) : 1n)
  const denominator = spread ? BigInt(subtotalMinor) : 1n
  const e4 =
    currency === 'USD'
      ? divRound(numerator * 100n, denominator)
      : divRound(numerator * BigInt(COST_SCALE) * RATE_SCALE, denominator * rateE4(rate))
  return Number(e4) / COST_SCALE
}

/** A unit price in the PO currency → USD per unit (4 decimals), without landed costs. */
export function unitPriceToUsd(priceMinor: number, currency: Currency, rate: number): number {
  return landedUnitCost(priceMinor, currency, rate, 0, 0)
}

/**
 * A USD unit cost (e.g. the last buying price 4.7) as a unit price in the PO currency.
 * KHR prices step by ៛100.
 */
export function unitCostToPrice(unitCostUsd: number, currency: Currency, rate: number, step: number = KHR_STEP): number {
  const e4 = BigInt(costE4(unitCostUsd))
  if (currency === 'USD') return Number(divRound(e4, 100n))
  return roundToStep(Number(divRound(e4 * rateE4(rate), BigInt(COST_SCALE) * RATE_SCALE)), step)
}

/**
 * Weighted average cost after a receipt (FR-S3):
 * (on hand × old average + received × landed unit cost) / (on hand + received).
 * Stock at or below zero carries no cost forward.
 */
export function weightedAverageCost(onHand: number, oldAvgUsd: number, qty: number, unitCostUsd: number): number {
  if (!Number.isFinite(qty) || qty <= 0) throw new RangeError(`qty must be positive, got ${qty}`)
  const cost = BigInt(costE4(unitCostUsd))
  const onHandMilli = BigInt(Math.round(onHand * 1000))
  if (onHandMilli <= 0n) return Number(cost) / COST_SCALE
  const qtyMilli = BigInt(Math.round(qty * 1000))
  const e4 = divRound(onHandMilli * BigInt(costE4(oldAvgUsd)) + qtyMilli * cost, onHandMilli + qtyMilli)
  return Number(e4) / COST_SCALE
}

/**
 * Change of a buying price against the last one, in basis points (300 = +3.00%).
 * Null when there is no last price to compare with.
 */
export function priceChangeBps(newUnitCostUsd: number, lastUnitCostUsd: number): number | null {
  const last = BigInt(costE4(lastUnitCostUsd))
  if (last <= 0n) return null
  return Number(divRound((BigInt(costE4(newUnitCostUsd)) - last) * 10_000n, last))
}
