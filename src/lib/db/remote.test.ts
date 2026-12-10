import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { failure } from './remote'

describe('failure: why a call failed', () => {
  it.each([
    // [code, status, reason, transient]
    [undefined, 0, 'network', true], // never reached the server
    ['', 0, 'network', true],
    ['PGRST301', 401, 'auth', true], // expired session
    ['PGRST303', 401, 'auth', true],
    ['42501', 401, 'auth', true],
    ['XX000', 500, 'server', true], // a real crash
    ['57014', 500, 'server', true], // statement timeout
    ['P0002', 500, 'rejected', false], // po_not_found / supplier_not_found (PostgREST says 500)
    ['P0001', 400, 'rejected', false],
    ['22023', 400, 'rejected', false], // business rule
    ['23505', 409, 'rejected', false], // name taken
    ['42501', 403, 'rejected', false], // forbidden for this role
  ] as const)('code %s, HTTP %i → %s', (code, status, reason, transient) => {
    expect(failure({ message: 'x', code }, status)).toEqual({ ok: false, message: 'x', reason, transient })
  })
})
