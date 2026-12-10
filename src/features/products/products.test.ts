import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@/lib/db/schema'
import { canAdjustStock, isMarginLow, productMarginBps, productStatus, qtyDecimals } from './productUtils'
import { productFormSchema, type ProductFormInput } from './schemas'

const form: ProductFormInput = {
  name_en: ' Portland cement 50 kg ',
  name_km: '',
  sku: 'CEM-50',
  category: 'cement',
  unit: 'bag',
  sell_price: '5.60',
  last_buy_cost: '4.7',
  reorder_level: '200',
  weight_kg: '50',
  default_supplier_id: null,
  active: true,
  allow_sell_without_stock: false,
  opening_qty: '',
}

describe('productFormSchema', () => {
  it('turns typed text into integer cents and quantities', () => {
    const result = productFormSchema.parse(form)
    expect(result).toMatchObject({
      name_en: 'Portland cement 50 kg',
      sell_price: 560,
      last_buy_cost: 4.7,
      reorder_level: 200,
      weight_kg: 50,
      opening_qty: 0,
    })
  })
  it('requires a name, a price and a load weight above zero (FR-P1)', () => {
    const issues = (input: ProductFormInput): string[] => {
      const result = productFormSchema.safeParse(input)
      return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join('.')}:${issue.message}`)
    }
    expect(issues({ ...form, name_en: '  ' })).toEqual(['name_en:validation.required'])
    expect(issues({ ...form, sell_price: '' })).toEqual(['sell_price:validation.amount'])
    expect(issues({ ...form, weight_kg: '' })).toEqual(['weight_kg:validation.weightRequired'])
    expect(issues({ ...form, weight_kg: '0' })).toEqual(['weight_kg:validation.weightRequired'])
  })
  it('treats a blank buying price as "none"', () => {
    expect(productFormSchema.parse({ ...form, last_buy_cost: '' }).last_buy_cost).toBeNull()
  })
})

describe('product status and margin (FR-P5)', () => {
  it('derives the status', () => {
    expect(productStatus({ active: true, is_low: false })).toBe('in_stock')
    expect(productStatus({ active: true, is_low: true })).toBe('low')
    expect(productStatus({ active: false, is_low: true })).toBe('inactive')
  })
  it('computes margin from average cost and hides it without cost access', () => {
    expect(productMarginBps({ sell_price_cents: 560, avg_cost: 4.7 })).toBe(1607)
    expect(productMarginBps({ sell_price_cents: 560, avg_cost: null })).toBeNull()
  })
  it('highlights margins below 15%', () => {
    expect(isMarginLow(1499, DEFAULT_SETTINGS)).toBe(true)
    expect(isMarginLow(1500, DEFAULT_SETTINGS)).toBe(false)
    expect(isMarginLow(null, DEFAULT_SETTINGS)).toBe(false)
    expect(isMarginLow(1100, { ...DEFAULT_SETTINGS, marginWarningPct: 10 })).toBe(false)
  })
})

describe('stock adjustment permission (FR-S4)', () => {
  it('is owner-only by default', () => {
    expect(canAdjustStock('owner', DEFAULT_SETTINGS)).toBe(true)
    expect(canAdjustStock('office', DEFAULT_SETTINGS)).toBe(false)
    expect(canAdjustStock('warehouse', DEFAULT_SETTINGS)).toBe(false)
    expect(canAdjustStock(null, DEFAULT_SETTINGS)).toBe(false)
  })
  it('includes roles the owner allows', () => {
    const settings = { ...DEFAULT_SETTINGS, stockAdjustRoles: ['owner', 'warehouse'] as const }
    expect(canAdjustStock('warehouse', { ...settings, stockAdjustRoles: [...settings.stockAdjustRoles] })).toBe(true)
  })
})

describe('qtyDecimals', () => {
  it('whole units take no decimals; measured units take three', () => {
    expect(qtyDecimals('bag')).toBe(0)
    expect(qtyDecimals('pc')).toBe(0)
    expect(qtyDecimals('m3')).toBe(3)
    expect(qtyDecimals('ton')).toBe(3)
  })
})
