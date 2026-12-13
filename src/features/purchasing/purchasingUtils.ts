import type {
  LandedKind,
  LocalPoLine,
  LocalProduct,
  LocalPurchaseOrder,
  LocalSettings,
  PoStatus,
} from '@/lib/db/schema'
import {
  landedUnitCost,
  marginBps,
  priceChangeBps,
  purchaseTotals,
  unitCostToCents,
  unitCostToPrice,
  unitPriceToUsd,
  type Currency,
  type PurchaseTotals,
} from '@/lib/money'
import { subQty, suggestedReorderQty } from '@/lib/qty'
import { newId } from '@/lib/utils'

/** A line on the purchase order form. */
export interface PoDraftLine {
  id: string
  product: LocalProduct
  qty: number
  /** PO currency. */
  unitPriceMinor: number
}

/**
 * How a line's landed unit cost is made up, in USD cents: buying price + its share of the
 * order's fees. The fee part is the difference, so the three shown amounts always add up.
 * Null when the order has no fees or the user may not see costs.
 */
export function landedBreakdown(
  line: Pick<LocalPoLine, 'unit_price_minor' | 'landed_unit_cost'>,
  po: Pick<LocalPurchaseOrder, 'currency' | 'fx_rate' | 'landed'>,
): { priceCents: number; feeCents: number; kinds: LandedKind[] } | null {
  if (line.unit_price_minor == null || line.landed_unit_cost == null) return null
  const kinds = (po.landed ?? []).filter((cost) => cost.amount_minor > 0).map((cost) => cost.kind)
  if (kinds.length === 0) return null
  const priceCents = unitCostToCents(landedUnitCost(line.unit_price_minor, po.currency, po.fx_rate, 0, 0))
  return { priceCents, feeCents: unitCostToCents(line.landed_unit_cost) - priceCents, kinds }
}

export type LandedDraft = Record<LandedKind, number>

export interface PoDraftSummary {
  totals: PurchaseTotals
  paidMinor: number
  owedMinor: number
  overpaid: boolean
}

export function summarizePoDraft(input: {
  lines: readonly PoDraftLine[]
  landed: LandedDraft
  paidMinor: number
  currency: Currency
  rate: number
  step: number
}): PoDraftSummary {
  const landedMinor = input.landed.transport + input.landed.unloading + input.landed.other
  const totals = purchaseTotals(
    input.lines.map((line) => ({ qty: line.qty, unitPriceMinor: line.unitPriceMinor })),
    landedMinor,
    input.currency,
    input.rate,
    input.step,
  )
  return {
    totals,
    paidMinor: input.paidMinor,
    owedMinor: totals.totalMinor - input.paidMinor,
    overpaid: input.paidMinor > totals.totalMinor,
  }
}

export interface LineInsight {
  /** USD per unit including the line's share of the landed costs. */
  landedUnitUsd: number
  /** Margin of the selling price over the landed cost; null when the product has no price. */
  marginBps: number | null
  /** FR-PO4: red below the margin warning. */
  lowMargin: boolean
  /** FR-PO4: landed cost at or above the selling price. */
  atOrAboveSelling: boolean
  /** Change against the last buying price in basis points; null without a last price. */
  priceChangeBps: number | null
  /** FR-PO2: the buying price rose by more than the warning threshold. */
  priceUp: boolean
}

/** FR-PO2 and FR-PO4 for one line of the form. */
export function lineInsight(
  line: PoDraftLine,
  currency: Currency,
  rate: number,
  totals: Pick<PurchaseTotals, 'subtotalMinor' | 'landedMinor'>,
  settings: Pick<LocalSettings, 'marginWarningPct' | 'priceIncreaseWarningPct'>,
): LineInsight {
  const landedUnitUsd = landedUnitCost(line.unitPriceMinor, currency, rate, totals.subtotalMinor, totals.landedMinor)
  const margin = marginBps(line.product.sell_price_cents, landedUnitUsd)
  const change =
    line.product.last_buy_cost == null
      ? null
      : priceChangeBps(unitPriceToUsd(line.unitPriceMinor, currency, rate), line.product.last_buy_cost)
  return {
    landedUnitUsd,
    marginBps: margin,
    lowMargin: margin != null && margin < settings.marginWarningPct * 100,
    atOrAboveSelling: margin != null && margin <= 0,
    priceChangeBps: change,
    priceUp: change != null && change > settings.priceIncreaseWarningPct * 100,
  }
}

/** FR-PO2: the buy price a new line starts with (last buying price in the PO currency). */
export function defaultBuyPrice(product: LocalProduct, currency: Currency, rate: number, step: number): number {
  return unitCostToPrice(product.last_buy_cost ?? 0, currency, rate, step)
}

/** A draft line for a product with its suggested reorder quantity (at least 1). */
export function reorderLine(product: LocalProduct, currency: Currency, rate: number, step: number): PoDraftLine {
  return {
    id: newId(),
    product,
    qty: Math.max(suggestedReorderQty(product.reorder_level, product.on_hand), 1),
    unitPriceMinor: defaultBuyPrice(product, currency, rate, step),
  }
}

/**
 * FR-PO3: every low product not on the order yet, with its suggested quantity. With a
 * supplier chosen, products that have another default supplier are left out.
 */
export function lowStockLines(
  products: readonly LocalProduct[],
  existing: readonly PoDraftLine[],
  supplierId: string | null,
  currency: Currency,
  rate: number,
  step: number,
): PoDraftLine[] {
  const taken = new Set(existing.map((line) => line.product.id))
  return products
    .filter(
      (p) =>
        p.active &&
        p.is_low &&
        !taken.has(p.id) &&
        (supplierId == null || p.default_supplier_id == null || p.default_supplier_id === supplierId),
    )
    .sort((a, b) => a.name_en.localeCompare(b.name_en))
    .map((p) => reorderLine(p, currency, rate, step))
}

/** Quantity of a line that is still expected. */
export function outstanding(line: Pick<LocalPoLine, 'qty_ordered' | 'qty_received' | 'qty_cancelled'>): number {
  return Math.max(subQty(subQty(line.qty_ordered, line.qty_cancelled), line.qty_received), 0)
}

export type ArrivalKind = 'all' | 'short' | 'extra'

/** FR-PO7: All arrived / Short n / Extra n for a line being received. */
export function arrival(expected: number, received: number): { kind: ArrivalKind; diff: number } {
  const diff = subQty(received, expected)
  if (diff < 0) return { kind: 'short', diff: -diff }
  if (diff > 0) return { kind: 'extra', diff }
  return { kind: 'all', diff: 0 }
}

export const canReceive = (status: PoStatus): boolean => status === 'ordered' || status === 'partially_received'

export type PoFilter = 'all' | 'to_receive' | 'owed' | 'draft'

export function matchesFilter(po: LocalPurchaseOrder, filter: PoFilter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'to_receive':
      return canReceive(po.status)
    case 'owed':
      return (po.owed_minor ?? 0) > 0
    case 'draft':
      return po.status === 'draft'
  }
}

/** Newest first; orders not yet numbered by the server on top. */
export function comparePurchaseOrders(a: LocalPurchaseOrder, b: LocalPurchaseOrder): number {
  return b.order_date.localeCompare(a.order_date) || b.created_at.localeCompare(a.created_at)
}

/** What is owed to suppliers across orders, in USD cents (FR-PO10). */
export function totalOwedCents(orders: readonly LocalPurchaseOrder[]): number {
  return orders.reduce((sum, po) => sum + (po.owed_base_cents ?? 0), 0)
}
