// invite-user — the owner creates staff accounts and resets their passwords.
//
// This is the only place that uses the service role key; it never reaches the client. The
// caller must be signed in as an active owner. A new account gets its role in app_metadata
// and an active profile with that role and name.
//
// POST { action: 'invite', email, password, full_name, role }   → { id }
// POST { action: 'reset_password', user_id, password }           → { id }
// Errors: { error: <code> } with codes forbidden, invalid_request, invalid_email, invalid_name,
// invalid_role, weak_password, email_taken, user_not_found, generic.
import { createClient } from 'npm:@supabase/supabase-js@2'

const ROLES = ['owner', 'office', 'sales', 'warehouse', 'driver']
const MIN_PASSWORD = 8

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const reply = (status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (request.method !== 'POST') return reply(405, { error: 'invalid_request' })

  const url = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceKey) return reply(500, { error: 'generic' })
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  // Who is calling? The token is checked by the auth server, then the profile must be an
  // active owner.
  const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return reply(401, { error: 'forbidden' })
  const { data: caller, error: callerError } = await admin.auth.getUser(token)
  if (callerError || !caller.user) return reply(401, { error: 'forbidden' })
  const { data: profile } = await admin
    .from('profiles')
    .select('role,active')
    .eq('id', caller.user.id)
    .maybeSingle()
  if (!profile || !profile.active || profile.role !== 'owner') return reply(403, { error: 'forbidden' })

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return reply(400, { error: 'invalid_request' })
  }

  // The password is not trimmed: spaces in it are the user's choice.
  const password = typeof body.password === 'string' ? body.password : ''
  if (password.length < MIN_PASSWORD || password.length > 72) return reply(400, { error: 'weak_password' })

  if (body.action === 'reset_password') {
    const userId = text(body.user_id)
    if (!/^[0-9a-f-]{36}$/i.test(userId)) return reply(400, { error: 'invalid_request' })
    const { error } = await admin.auth.admin.updateUserById(userId, { password })
    if (error) return reply(error.status === 404 ? 404 : 400, { error: error.status === 404 ? 'user_not_found' : codeOf(error) })
    return reply(200, { id: userId })
  }

  if (body.action !== 'invite') return reply(400, { error: 'invalid_request' })

  const email = text(body.email).toLowerCase()
  const fullName = text(body.full_name)
  const role = text(body.role)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(400, { error: 'invalid_email' })
  if (fullName === '' || fullName.length > 80) return reply(400, { error: 'invalid_name' })
  if (!ROLES.includes(role)) return reply(400, { error: 'invalid_role' })

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true, // the owner hands over the password; no confirmation e-mail is sent
    app_metadata: { role },
    user_metadata: { full_name: fullName },
  })
  if (error || !data.user) return reply(400, { error: error ? codeOf(error) : 'generic' })

  // The auth server may add app_metadata after the row is inserted, in which case the
  // handle_new_user trigger saw no role and made an inactive profile. Set it here so the
  // result does not depend on that order. Warehouse and driver never see costs (D6).
  const { error: profileError } = await admin.from('profiles').upsert({
    id: data.user.id,
    full_name: fullName,
    role,
    can_see_costs: role === 'owner' || role === 'office' || role === 'sales',
    active: true,
  })
  if (profileError) {
    // Do not leave a half-made account behind.
    await admin.auth.admin.deleteUser(data.user.id)
    return reply(500, { error: 'generic' })
  }
  return reply(200, { id: data.user.id })
})

function codeOf(error: { code?: string; message?: string }): string {
  const code = error.code ?? ''
  const message = (error.message ?? '').toLowerCase()
  if (code === 'email_exists' || code === 'user_already_exists' || message.includes('already been registered')) {
    return 'email_taken'
  }
  if (code === 'weak_password') return 'weak_password'
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'invalid_email'
  return 'generic'
}
