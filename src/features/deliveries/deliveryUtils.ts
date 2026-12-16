import type { DeliveryStatus, ExpenseCategory, LocalDelivery, LocalProduct } from '@/lib/db/schema'
import { addQty } from '@/lib/qty'

/** Pill colours per expense category. */
export const EXPENSE_TONE: Record<ExpenseCategory, string> = {
  fuel: 'bg-orange-100 text-orange-900',
  loading: 'bg-blue-100 text-blue-900',
  unloading: 'bg-indigo-100 text-indigo-900',
  other: 'bg-slate-200 text-slate-800',
  overhead: 'bg-purple-100 text-purple-900',
}

export interface LoadItem {
  product: LocalProduct
  qty: number
}

/** Total quantity per product, heaviest first: "190 bag cement · 6 m³ sand" (FR-D3). */
export function loadByProduct(
  lines: readonly { product_id: string; qty: number }[],
  products: ReadonlyMap<string, LocalProduct>,
): LoadItem[] {
  const totals = new Map<string, number>()
  for (const line of lines) totals.set(line.product_id, addQty(totals.get(line.product_id) ?? 0, line.qty))
  const items: LoadItem[] = []
  for (const [productId, qty] of totals) {
    const product = products.get(productId)
    if (product) items.push({ product, qty })
  }
  return items.sort((a, b) => b.qty * b.product.weight_kg - a.qty * a.product.weight_kg)
}

const STATUS_ORDER: Record<DeliveryStatus, number> = { on_the_road: 0, scheduled: 1, delivered: 2, cancelled: 3 }

/** On the road first, then scheduled by date, then delivered and cancelled (latest first). */
export function compareDeliveries(a: LocalDelivery, b: LocalDelivery): number {
  if (a.status !== b.status) return STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
  if (a.status === 'delivered') {
    return (b.delivered_at ?? b.delivery_date).localeCompare(a.delivered_at ?? a.delivery_date)
  }
  if (a.status === 'cancelled') {
    return b.delivery_date.localeCompare(a.delivery_date) || b.created_at.localeCompare(a.created_at)
  }
  return a.delivery_date.localeCompare(b.delivery_date) || a.created_at.localeCompare(b.created_at)
}

/** Move one entry of a list up (-1) or down (+1); returns the same list at the edges. */
export function moveItem<T>(items: readonly T[], index: number, step: -1 | 1): T[] {
  const target = index + step
  const next = [...items]
  const a = next[index]
  const b = next[target]
  if (a === undefined || b === undefined) return next
  next[index] = b
  next[target] = a
  return next
}

/**
 * Drop-off order while planning (FR-D5): customers the planner already arranged keep their
 * place; customers of newly ticked orders are added at the end; unticked ones drop out.
 */
export function stopOrder(arranged: readonly string[], selectedCustomers: readonly string[]): string[] {
  const selected = new Set(selectedCustomers)
  const kept = arranged.filter((id) => selected.has(id))
  const keptSet = new Set(kept)
  return [...kept, ...[...selected].filter((id) => !keptSet.has(id))]
}
