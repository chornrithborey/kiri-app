import type { ProductUnit } from '@/lib/db/schema'

/** Units sold in whole numbers only. */
export const WHOLE_UNITS: ProductUnit[] = ['bag', 'pc', 'sheet', 'roll', 'lot']

/** Quick amounts per unit (FR-M2). */
export function quickAmounts(unit: ProductUnit): number[] {
  switch (unit) {
    case 'bag':
    case 'pc':
      return [50, 100, 200, 500]
    case 'm3':
    case 'ton':
      return [2, 5, 10, 20]
    case 'kg':
      return [10, 50, 100, 500]
    case 'sheet':
    case 'roll':
      return [10, 20, 50, 100]
    case 'lot':
      return [1, 2, 5, 10]
  }
}
