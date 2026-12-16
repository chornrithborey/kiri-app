import { supabase } from '@/lib/supabase'

// Audit log viewer (NFR-4). The server writes one row per insert, update or delete on every
// business table; only the owner can read them (RLS). Read online, newest first, in pages.
export type AuditAction = 'insert' | 'update' | 'delete'
type Json = Record<string, unknown>

export interface AuditEntry {
  id: number
  table_name: string
  row_id: string | null
  action: AuditAction
  old_data: Json | null
  new_data: Json | null
  actor: string | null
  at: string
}

/** Tables grouped the way the business talks about them. */
export const AUDIT_GROUPS = {
  sales: ['invoices', 'invoice_lines', 'payments', 'customers'],
  stock: ['products', 'stock_movements'],
  deliveries: ['deliveries', 'delivery_invoices', 'delivery_stops', 'delivery_failures', 'expenses', 'trucks'],
  purchasing: ['purchase_orders', 'po_lines', 'po_landed_costs', 'goods_receipts', 'receipt_lines', 'supplier_payments', 'suppliers'],
  settings: ['app_settings', 'exchange_rates', 'profiles'],
} as const satisfies Record<string, readonly string[]>
export type AuditGroup = keyof typeof AUDIT_GROUPS
export type AuditFilter = 'all' | AuditGroup
export const AUDIT_FILTERS: readonly AuditFilter[] = ['all', 'sales', 'stock', 'deliveries', 'purchasing', 'settings']

export const AUDIT_PAGE = 50

/** Columns that change on every write and say nothing. */
const NOISE = new Set(['updated_at', 'created_at'])

export interface FieldChange {
  field: string
  from: string
  to: string
}

/** Short text for a stored value. Long text is cut; objects are shown as JSON. */
export function showValue(value: unknown): string {
  if (value == null) return '—'
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value as string | number | boolean)
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}

/** What an update changed, field by field. Inserts and deletes list nothing here. */
export function changedFields(entry: Pick<AuditEntry, 'action' | 'old_data' | 'new_data'>): FieldChange[] {
  if (entry.action !== 'update' || !entry.old_data || !entry.new_data) return []
  const changes: FieldChange[] = []
  for (const field of Object.keys(entry.new_data)) {
    if (NOISE.has(field)) continue
    const before = entry.old_data[field]
    const after = entry.new_data[field]
    if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) {
      changes.push({ field, from: showValue(before), to: showValue(after) })
    }
  }
  return changes
}

const NAME_FIELDS = ['number', 'name', 'name_en', 'full_name', 'plate', 'rate_date', 'description'] as const

/** A human name for the row an entry is about: its number, name or plate, else a short id. */
export function entrySubject(entry: Pick<AuditEntry, 'old_data' | 'new_data' | 'row_id'>): string {
  const data = entry.new_data ?? entry.old_data ?? {}
  for (const field of NAME_FIELDS) {
    const value = data[field]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return entry.row_id ? entry.row_id.slice(0, 8) : ''
}

/** The fields worth showing for a new or removed row: plain values, without ids and noise. */
export function rowFacts(entry: Pick<AuditEntry, 'action' | 'old_data' | 'new_data'>): FieldChange[] {
  const data = entry.action === 'delete' ? entry.old_data : entry.new_data
  if (entry.action === 'update' || !data) return []
  return Object.entries(data)
    .filter(([field, value]) => !NOISE.has(field) && field !== 'id' && !field.endsWith('_id') && value != null && typeof value !== 'object')
    .map(([field, value]) => ({ field, from: '', to: showValue(value) }))
}

export type AuditError = 'forbidden' | 'offline' | 'generic'

export async function fetchAudit(
  filter: AuditFilter,
  beforeId: number | null,
): Promise<{ ok: true; entries: AuditEntry[] } | { ok: false; error: AuditError }> {
  if (!navigator.onLine) return { ok: false, error: 'offline' }
  try {
    let query = supabase
      .from('audit_log')
      .select('id,table_name,row_id,action,old_data,new_data,actor,at')
      .order('id', { ascending: false })
      .limit(AUDIT_PAGE)
    if (filter !== 'all') query = query.in('table_name', [...AUDIT_GROUPS[filter]])
    if (beforeId != null) query = query.lt('id', beforeId)
    const { data, error } = await query.returns<AuditEntry[]>()
    if (error) return { ok: false, error: error.code === '42501' ? 'forbidden' : error.code ? 'generic' : 'offline' }
    return { ok: true, entries: data ?? [] }
  } catch {
    return { ok: false, error: 'offline' }
  }
}
