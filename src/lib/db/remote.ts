import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import type { RpcName } from './schema'

/**
 * Why a call failed:
 * - network: no answer at all (offline, DNS, CORS, timeout)
 * - auth: the session expired or was refused; signing in again fixes it
 * - server: the server answered with a 5xx error (bug, timeout, deadlock)
 * - rejected: the server refused the command (validation, permission, business rule)
 */
export type FailureReason = 'network' | 'auth' | 'server' | 'rejected'

export interface RemoteFailure {
  ok: false
  /** transient = network / server / auth problem: keep the command and try again later. */
  transient: boolean
  message: string
  /** Absent in older fakes; treat as network when transient, rejected otherwise. */
  reason?: FailureReason
}

export type RemoteResult<T> = { ok: true; data: T } | RemoteFailure

export interface PageRequest {
  source: string
  columns: string
  /** Column the incremental cursor runs on; null pulls the whole table. */
  cursorColumn: string | null
  cursor: string | null
  idColumn: string
  offset: number
  limit: number
}

/** The server as the sync engine sees it. Tests replace this with a fake. */
export interface Remote {
  rpc(name: RpcName, args: Record<string, unknown>): Promise<RemoteResult<unknown>>
  fetchPage(request: PageRequest): Promise<RemoteResult<Record<string, unknown>[]>>
}

interface ApiError {
  message: string
  code?: string
}

export function failure(error: ApiError, status: number): RemoteFailure {
  // No Postgres/PostgREST code means the request never got an answer (offline, DNS, CORS).
  // 401 or a JWT error means the session expired; 5xx is the server's problem.
  let reason: FailureReason
  if (!error.code || status === 0) reason = 'network'
  else if (status === 401 || error.code === 'PGRST301' || error.code === 'PGRST303') reason = 'auth'
  // PostgREST answers 500 for every PL/pgSQL code except P0001, but our RPCs raise P0002
  // on purpose ('po_not_found', 'supplier_not_found'): that is a refusal, not a crash.
  else if (status >= 500 && !error.code.startsWith('P0')) reason = 'server'
  else reason = 'rejected'
  return { ok: false, transient: reason !== 'rejected', message: error.message, reason }
}

// The sync engine addresses tables and RPCs by name at runtime, so it uses the client
// without the generated row types; rows are validated by the mappers in sync.ts.
const client = supabase as unknown as SupabaseClient

export const supabaseRemote: Remote = {
  async rpc(name, args) {
    try {
      const { data, error, status } = await client.rpc(name, args)
      if (error) return failure(error, status)
      return { ok: true, data }
    } catch (cause) {
      return { ok: false, transient: true, message: String(cause), reason: 'network' }
    }
  },

  async fetchPage({ source, columns, cursorColumn, cursor, idColumn, offset, limit }) {
    try {
      let query = client.from(source).select(columns)
      if (cursorColumn) {
        // gte (not gt) so rows sharing the cursor timestamp are never skipped; upserts are idempotent.
        if (cursor) query = query.gte(cursorColumn, cursor)
        query = query.order(cursorColumn, { ascending: true })
      }
      const { data, error, status } = await query
        .order(idColumn, { ascending: true })
        .range(offset, offset + limit - 1)
      if (error) return failure(error, status)
      return { ok: true, data: (data ?? []) as unknown as Record<string, unknown>[] }
    } catch (cause) {
      return { ok: false, transient: true, message: String(cause), reason: 'network' }
    }
  },
}
