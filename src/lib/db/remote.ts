import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import type { RpcName } from './schema'

export type RemoteResult<T> =
  | { ok: true; data: T }
  /** transient = network / server / auth problem: keep the command and try again later. */
  | { ok: false; transient: boolean; message: string }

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

function failure(error: ApiError, status: number): { ok: false; transient: boolean; message: string } {
  // No Postgres/PostgREST code means the request never got an answer (offline, DNS, CORS).
  // 401/403 without a database code means the session expired; 5xx is the server's problem.
  const transient =
    !error.code || status === 0 || status === 401 || status >= 500 || error.code === 'PGRST301'
  return { ok: false, transient, message: error.message }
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
      return { ok: false, transient: true, message: String(cause) }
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
      return { ok: false, transient: true, message: String(cause) }
    }
  },
}
