import { z } from 'zod'
import { db, PO_TERMS, type LocalSupplier } from '@/lib/db/schema'
import { supabase } from '@/lib/supabase'

// Suppliers are office master data (owner and office, RLS in 0002_catalog.sql): a
// single-table write that is saved online, straight to the table.
export const supplierSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  phone: z
    .string()
    .nullable()
    .transform((value) => value?.trim() || null),
  default_currency: z.enum(['USD', 'KHR']),
  default_terms: z.enum(PO_TERMS),
})
export type SupplierInput = z.input<typeof supplierSchema>

export type SupplierError = 'name_taken' | 'forbidden' | 'offline' | 'generic'

/** Maps a PostgREST error to a message key. No code means the request never arrived. */
export function supplierErrorKey(error: { code?: string | null }): SupplierError {
  if (error.code === '23505') return 'name_taken'
  if (error.code === '42501') return 'forbidden'
  if (!error.code) return 'offline'
  return 'generic'
}

export async function addSupplier(
  input: SupplierInput,
): Promise<{ ok: true; supplier: LocalSupplier } | { ok: false; error: SupplierError }> {
  const supplier = supplierSchema.parse(input)
  if (!navigator.onLine) return { ok: false, error: 'offline' }
  try {
    const { data, error } = await supabase
      .from('suppliers')
      .insert(supplier)
      .select('id,name,phone,default_currency,default_terms,active,updated_at')
      .single()
    if (error) return { ok: false, error: supplierErrorKey(error) }
    await db.suppliers.put(data)
    return { ok: true, supplier: data }
  } catch {
    return { ok: false, error: 'offline' }
  }
}
