import { z } from 'zod'
import { PRODUCT_CATEGORIES, PRODUCT_UNITS } from '@/lib/db/schema'
import { parseMoneyInput, parseUnitCost } from '@/lib/money'
import { parseQty } from '@/lib/qty'

/** Messages are i18n keys; the screen translates them. */
const usdAmount = z.string().transform((text, ctx) => {
  const cents = parseMoneyInput(text, 'USD')
  if (cents == null) {
    ctx.addIssue({ code: 'custom', message: 'validation.amount' })
    return z.NEVER
  }
  return cents
})

/** Blank = keep / none. */
const optionalUnitCost = z.string().transform((text, ctx) => {
  if (text.trim() === '') return null
  const cost = parseUnitCost(text)
  if (cost == null) {
    ctx.addIssue({ code: 'custom', message: 'validation.amount' })
    return z.NEVER
  }
  return cost
})

/** Blank = 0. */
const optionalQty = z.string().transform((text, ctx) => {
  if (text.trim() === '') return 0
  const qty = parseQty(text)
  if (qty == null) {
    ctx.addIssue({ code: 'custom', message: 'validation.quantity' })
    return z.NEVER
  }
  return qty
})

/** Load weight is required and must be above zero (FR-P1, decision D2). */
const weight = z.string().transform((text, ctx) => {
  const kg = parseQty(text)
  if (kg == null || kg <= 0) {
    ctx.addIssue({ code: 'custom', message: 'validation.weightRequired' })
    return z.NEVER
  }
  return kg
})

export const productFormSchema = z.object({
  name_en: z.string().trim().min(1, 'validation.required').max(120, 'validation.tooLong'),
  name_km: z.string().trim().max(120, 'validation.tooLong'),
  sku: z.string().trim().max(40, 'validation.tooLong'),
  category: z.enum(PRODUCT_CATEGORIES),
  unit: z.enum(PRODUCT_UNITS),
  sell_price: usdAmount,
  last_buy_cost: optionalUnitCost,
  reorder_level: optionalQty,
  weight_kg: weight,
  default_supplier_id: z.string().nullable(),
  active: z.boolean(),
  allow_sell_without_stock: z.boolean(),
  opening_qty: optionalQty,
})

export type ProductFormInput = z.input<typeof productFormSchema>
export type ProductFormOutput = z.output<typeof productFormSchema>
