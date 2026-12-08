import type { AppRole, LocalProduct, LocalSettings, ProductUnit } from '@/lib/db/schema'
import { WHOLE_UNITS } from '@/components/productPickerLogic'
import { marginBps } from '@/lib/money'

export type ProductStatus = 'in_stock' | 'low' | 'inactive'

/** FR-P5 status. Low = active and available below the reorder level (FR-S5). */
export function productStatus(product: Pick<LocalProduct, 'active' | 'is_low'>): ProductStatus {
  if (!product.active) return 'inactive'
  return product.is_low ? 'low' : 'in_stock'
}

/** Margin of the selling price over average cost, in basis points; null if costs are hidden. */
export function productMarginBps(
  product: Pick<LocalProduct, 'sell_price_cents' | 'avg_cost'>,
): number | null {
  if (product.avg_cost == null) return null
  return marginBps(product.sell_price_cents, product.avg_cost)
}

/** True when the margin is below the warning threshold (15% by default, FR-P5). */
export function isMarginLow(bps: number | null, settings: LocalSettings): boolean {
  return bps != null && bps < settings.marginWarningPct * 100
}

/** Owner always; other roles when the owner allows them in settings (FR-S4). */
export function canAdjustStock(role: AppRole | null, settings: LocalSettings): boolean {
  return role != null && (role === 'owner' || settings.stockAdjustRoles.includes(role))
}

/** Decimals allowed when entering a quantity of this unit. */
export function qtyDecimals(unit: ProductUnit): number {
  return WHOLE_UNITS.includes(unit) ? 0 : 3
}
