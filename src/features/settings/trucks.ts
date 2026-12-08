import { z } from 'zod'
import { db, type LocalTruck } from '@/lib/db/schema'
import { supabase } from '@/lib/supabase'

// Trucks are office master data (owner and office, RLS in 0002_catalog.sql). It is a
// single-table write and not a field flow, so it is saved online, straight to the table.
export const truckSchema = z.object({
  id: z.uuid(),
  plate: z
    .string()
    .transform((value) => value.trim().replace(/\s+/g, ' ').toUpperCase())
    .pipe(z.string().min(1).max(20)),
  label: z
    .string()
    .nullable()
    .transform((value) => {
      const text = value?.trim() ?? ''
      return text === '' ? null : text
    })
    .pipe(z.string().max(40).nullable()),
  active: z.boolean(),
})
export type TruckInput = z.input<typeof truckSchema>

export type TruckError = 'plate_taken' | 'forbidden' | 'offline' | 'generic'

/** Maps a PostgREST error to a message key. No code means the request never arrived. */
export function truckErrorKey(error: { code?: string | null }): TruckError {
  if (error.code === '23505') return 'plate_taken'
  if (error.code === '42501') return 'forbidden'
  if (!error.code) return 'offline'
  return 'generic'
}

/** Active trucks first, then by plate. */
export function compareTrucks(a: LocalTruck, b: LocalTruck): number {
  if (a.active !== b.active) return a.active ? -1 : 1
  return a.plate.localeCompare(b.plate)
}

export async function saveTruck(input: TruckInput): Promise<{ ok: true } | { ok: false; error: TruckError }> {
  const truck = truckSchema.parse(input)
  if (!navigator.onLine) return { ok: false, error: 'offline' }
  try {
    const { data, error } = await supabase
      .from('trucks')
      .upsert({ id: truck.id, plate: truck.plate, label: truck.label, active: truck.active })
      .select('id,plate,label,active,updated_at')
      .single()
    if (error) return { ok: false, error: truckErrorKey(error) }
    await db.trucks.put(data)
    return { ok: true }
  } catch {
    return { ok: false, error: 'offline' }
  }
}
