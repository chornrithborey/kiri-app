import { z } from 'zod'
import { addQty, subQty } from '@/lib/qty'
import { newId } from '@/lib/utils'
import { enqueue } from '../outbox'
import { db, PRODUCT_CATEGORIES, PRODUCT_UNITS, type LocalProduct } from '../schema'
import { syncNow } from '../sync'

// ---------------------------------------------------------------------------
// upsert_product (FR-P1, FR-P4) — owner, office
// ---------------------------------------------------------------------------
export const productPayloadSchema = z.object({
  id: z.uuid(),
  sku: z.string().trim().min(1).max(40).nullable(),
  name_en: z.string().trim().min(1).max(120),
  name_km: z.string().trim().min(1).max(120).nullable(),
  category: z.enum(PRODUCT_CATEGORIES),
  unit: z.enum(PRODUCT_UNITS),
  sell_price_cents: z.number().int().min(0), // USD cents
  /** USD per unit; null keeps the stored value (users who cannot see costs). */
  last_buy_cost: z.number().min(0).nullable(),
  reorder_level: z.number().min(0),
  weight_kg: z.number().positive(),
  default_supplier_id: z.uuid().nullable(),
  active: z.boolean(),
  /** "Sell before stock" (FR-S6). Absent keeps the stored value; new products default to false. */
  allow_sell_without_stock: z.boolean().optional(),
  /** Only used when the product is new. */
  opening_qty: z.number().min(0),
})
export type ProductPayload = z.infer<typeof productPayloadSchema>

function isLow(active: boolean, available: number, reorderLevel: number): boolean {
  return active && available < reorderLevel
}

export async function upsertProduct(input: ProductPayload): Promise<void> {
  const payload = productPayloadSchema.parse(input)
  const key = newId()

  await db.transaction('rw', [db.products, db.outbox], async () => {
    const existing = await db.products.get(payload.id)
    const onHand = existing ? existing.on_hand : payload.opening_qty
    const reserved = existing?.reserved ?? 0
    const available = subQty(onHand, reserved)
    const { opening_qty: _opening, ...fields } = payload
    void _opening

    const row: LocalProduct = {
      ...fields,
      last_buy_cost: payload.last_buy_cost ?? existing?.last_buy_cost ?? null,
      allow_sell_without_stock: payload.allow_sell_without_stock ?? existing?.allow_sell_without_stock ?? false,
      updated_at: existing?.updated_at ?? new Date().toISOString(),
      on_hand: onHand,
      reserved,
      available,
      is_low: isLow(payload.active, available, payload.reorder_level),
      avg_cost: existing ? existing.avg_cost : payload.last_buy_cost,
      pending: 1,
    }
    await db.products.put(row)
    await enqueue({
      id: key,
      rpc: 'upsert_product',
      args: { p_idempotency_key: key, p_payload: payload },
      table: 'products',
      rowId: payload.id,
      created: !existing,
      label: payload.name_en,
    })
  })
  void syncNow()
}

// ---------------------------------------------------------------------------
// adjust_stock (FR-S4) — owner and roles the owner allows
// ---------------------------------------------------------------------------
export const ADJUST_REASONS = ['adjustment', 'damaged', 'customer_return', 'internal_use'] as const
export type AdjustReason = (typeof ADJUST_REASONS)[number]

/** Reasons that can only take stock out / only bring it in. */
export function adjustDirection(reason: AdjustReason): 'in' | 'out' | 'both' {
  if (reason === 'damaged' || reason === 'internal_use') return 'out'
  if (reason === 'customer_return') return 'in'
  return 'both'
}

export const adjustStockSchema = z
  .object({
    product_id: z.uuid(),
    /** Signed: + adds stock, − removes it. */
    qty: z.number().refine((q) => q !== 0, 'qty_zero'),
    reason: z.enum(ADJUST_REASONS),
    note: z.string().trim().max(200).nullable(),
  })
  .refine((v) => v.reason !== 'adjustment' || (v.note ?? '') !== '', {
    message: 'note_required',
    path: ['note'],
  })
  .refine(
    (v) => {
      const direction = adjustDirection(v.reason)
      return direction === 'both' || (direction === 'in' ? v.qty > 0 : v.qty < 0)
    },
    { message: 'invalid_qty_sign', path: ['qty'] },
  )
export type AdjustStockInput = z.infer<typeof adjustStockSchema>

export async function adjustStock(input: AdjustStockInput): Promise<void> {
  const payload = adjustStockSchema.parse(input)
  const key = newId()

  await db.transaction('rw', [db.products, db.outbox], async () => {
    const product = await db.products.get(payload.product_id)
    if (!product) throw new Error('product_not_found')
    const onHand = addQty(product.on_hand, payload.qty)
    if (onHand < 0) throw new Error('insufficient_stock')
    const available = subQty(onHand, product.reserved)

    await db.products.update(product.id, {
      on_hand: onHand,
      available,
      is_low: isLow(product.active, available, product.reorder_level),
      pending: 1,
    })
    await enqueue({
      id: key,
      rpc: 'adjust_stock',
      args: {
        p_idempotency_key: key,
        p_product_id: payload.product_id,
        p_qty: payload.qty,
        p_reason: payload.reason,
        p_note: payload.note,
      },
      table: 'products',
      rowId: product.id,
      created: false,
      label: product.name_en,
    })
  })
  void syncNow()
}
