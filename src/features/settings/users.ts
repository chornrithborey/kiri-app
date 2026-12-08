import { z } from 'zod'
import { syncNow } from '@/lib/db/sync'
import { supabase } from '@/lib/supabase'
import type { Database } from '@/types/database'

// User management is owner-only office work, done online: the list comes from the
// list_users RPC, changes go through save_user, and accounts are created by the
// invite-user Edge Function (the only place that holds the service role key).
export type AppRole = Database['public']['Enums']['app_role']
export const ROLES: readonly AppRole[] = ['owner', 'office', 'sales', 'warehouse', 'driver']
export const MIN_PASSWORD = 8

export interface ManagedUser {
  id: string
  email: string | null
  phone: string | null
  full_name: string
  role: AppRole
  can_see_costs: boolean
  active: boolean
  /** False for an account made outside the app that has no profile yet. */
  has_profile: boolean
  last_sign_in_at: string | null
}

const name = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(1).max(80))
const password = z.string().min(MIN_PASSWORD).max(72)

export const userSchema = z.object({
  id: z.uuid(),
  full_name: name,
  role: z.enum(ROLES),
  can_see_costs: z.boolean(),
  active: z.boolean(),
})
export type UserInput = z.input<typeof userSchema>

export const inviteSchema = z.object({
  email: z
    .string()
    .transform((value) => value.trim().toLowerCase())
    .pipe(z.email()),
  password,
  full_name: name,
  role: z.enum(ROLES),
})
export type InviteInput = z.input<typeof inviteSchema>

export const resetPasswordSchema = z.object({ user_id: z.uuid(), password })

export type UserError =
  | 'forbidden'
  | 'offline'
  | 'email_taken'
  | 'weak_password'
  | 'invalid_email'
  | 'invalid_name'
  | 'cannot_change_self'
  | 'user_not_found'
  | 'not_deployed'
  | 'generic'

const KNOWN: readonly UserError[] = [
  'forbidden',
  'email_taken',
  'weak_password',
  'invalid_email',
  'invalid_name',
  'cannot_change_self',
  'user_not_found',
]

/** Maps an RPC error to a message key. No code means the request never arrived. */
export function userErrorKey(error: { code?: string | null; message?: string | null }): UserError {
  const known = KNOWN.find((key) => key === error.message)
  if (known) return known
  if (error.code === '42501') return 'forbidden'
  if (!error.code) return 'offline'
  return 'generic'
}

/** Whether the "can see costs" switch applies: owners always do, warehouse and drivers never (D6). */
export const costsAreOptional = (role: AppRole): boolean => role === 'office' || role === 'sales'

/** What cost visibility a role gets unless the owner switches it off. */
export const defaultSeesCosts = (role: AppRole): boolean => role === 'owner' || costsAreOptional(role)

/** Accounts waiting to be set up first, then active before inactive, then by name. */
export function compareUsers(a: ManagedUser, b: ManagedUser): number {
  const rank = (user: ManagedUser): number => (needsSetup(user) ? 0 : user.active ? 1 : 2)
  if (rank(a) !== rank(b)) return rank(a) - rank(b)
  return displayName(a).localeCompare(displayName(b))
}

/** An account made outside the app: no profile, or an inactive one that was never named. */
export const needsSetup = (user: ManagedUser): boolean =>
  !user.has_profile || (!user.active && user.full_name.trim() === '')

export const displayName = (user: ManagedUser): string =>
  user.full_name.trim() || user.email || user.phone || user.id.slice(0, 8)

type Result<T = undefined> = (T extends undefined ? { ok: true } : { ok: true; value: T }) | { ok: false; error: UserError }

export async function listUsers(): Promise<Result<ManagedUser[]>> {
  if (!navigator.onLine) return { ok: false, error: 'offline' }
  try {
    const { data, error } = await supabase.rpc('list_users')
    if (error) return { ok: false, error: userErrorKey(error) }
    const users: ManagedUser[] = (data ?? []).map((row) => ({
      id: row.id,
      email: row.email ?? null,
      phone: row.phone ?? null,
      full_name: row.full_name ?? '',
      role: row.role,
      can_see_costs: row.can_see_costs,
      active: row.active,
      has_profile: row.has_profile,
      last_sign_in_at: row.last_sign_in_at ?? null,
    }))
    return { ok: true, value: users }
  } catch {
    return { ok: false, error: 'offline' }
  }
}

export async function saveUser(input: UserInput): Promise<Result> {
  const user = userSchema.parse(input)
  if (!navigator.onLine) return { ok: false, error: 'offline' }
  try {
    const { error } = await supabase.rpc('save_user', {
      p_user_id: user.id,
      p_full_name: user.full_name,
      p_role: user.role,
      p_can_see_costs: user.can_see_costs,
      p_active: user.active,
    })
    if (error) return { ok: false, error: userErrorKey(error) }
    void syncNow() // the driver picker reads the local staff cache
    return { ok: true }
  } catch {
    return { ok: false, error: 'offline' }
  }
}

/** Calls the invite-user Edge Function and reads its `{ error: code }` replies. */
async function callInviteFunction(body: Record<string, unknown>): Promise<Result> {
  if (!navigator.onLine) return { ok: false, error: 'offline' }
  try {
    const { error } = await supabase.functions.invoke('invite-user', { body })
    if (!error) return { ok: true }
    const response: unknown = (error as { context?: unknown }).context
    if (!(response instanceof Response)) return { ok: false, error: 'offline' }
    const reply = (await response.json().catch(() => null)) as { error?: string } | null
    const known = KNOWN.find((key) => key === reply?.error)
    if (known) return { ok: false, error: known }
    // A 404 that is not ours means the function is not on this server yet.
    return { ok: false, error: response.status === 404 ? 'not_deployed' : 'generic' }
  } catch {
    return { ok: false, error: 'offline' }
  }
}

export async function inviteUser(input: InviteInput): Promise<Result> {
  const invite = inviteSchema.parse(input)
  const result = await callInviteFunction({ action: 'invite', ...invite })
  if (result.ok) void syncNow()
  return result
}

export async function resetPassword(userId: string, newPassword: string): Promise<Result> {
  const reset = resetPasswordSchema.parse({ user_id: userId, password: newPassword })
  return callInviteFunction({ action: 'reset_password', ...reset })
}
