import { describe, expect, it } from 'vitest'
import {
  compareUsers,
  costsAreOptional,
  defaultSeesCosts,
  displayName,
  inviteSchema,
  needsSetup,
  userErrorKey,
  userSchema,
  type ManagedUser,
} from './users'

const ID = '11111111-1111-4111-8111-111111111111'
const user = (over: Partial<ManagedUser>): ManagedUser => ({
  id: ID,
  email: 'a@kiri.test',
  phone: null,
  full_name: 'Dara',
  role: 'driver',
  can_see_costs: false,
  active: true,
  has_profile: true,
  last_sign_in_at: null,
  ...over,
})

describe('schemas', () => {
  it('tidies the name and requires one', () => {
    const base = { id: ID, role: 'driver' as const, can_see_costs: false, active: true }
    expect(userSchema.parse({ ...base, full_name: '  Dara   Sok ' }).full_name).toBe('Dara Sok')
    expect(userSchema.safeParse({ ...base, full_name: '   ' }).success).toBe(false)
  })

  it('lower-cases the email and wants a password of at least 8 characters', () => {
    const base = { full_name: 'Dara', role: 'driver' as const }
    expect(inviteSchema.parse({ ...base, email: ' Dara@Kiri.Test ', password: 'truck-2026' }).email).toBe('dara@kiri.test')
    expect(inviteSchema.safeParse({ ...base, email: 'dara@kiri.test', password: 'short' }).success).toBe(false)
    expect(inviteSchema.safeParse({ ...base, email: 'not-an-email', password: 'truck-2026' }).success).toBe(false)
  })
})

describe('cost visibility (decision D6)', () => {
  it('is a choice only for office and sales', () => {
    expect((['owner', 'office', 'sales', 'warehouse', 'driver'] as const).map(costsAreOptional)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ])
  })

  it('defaults to yes for owner, office and sales', () => {
    expect((['owner', 'office', 'sales', 'warehouse', 'driver'] as const).map(defaultSeesCosts)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ])
  })
})

describe('list helpers', () => {
  it('flags accounts made outside the app', () => {
    expect(needsSetup(user({ has_profile: false, active: false, full_name: '' }))).toBe(true)
    expect(needsSetup(user({ active: false, full_name: '' }))).toBe(true)
    expect(needsSetup(user({ active: false }))).toBe(false) // switched off by the owner
    expect(needsSetup(user({}))).toBe(false)
  })

  it('falls back to the email when there is no name', () => {
    expect(displayName(user({ full_name: ' ' }))).toBe('a@kiri.test')
    expect(displayName(user({}))).toBe('Dara')
  })

  it('sorts setup first, then active, then inactive, by name', () => {
    const list = [
      user({ id: '1', full_name: 'Zed' }),
      user({ id: '2', full_name: 'Off', active: false }),
      user({ id: '3', full_name: '', active: false, email: 'new@kiri.test' }),
      user({ id: '4', full_name: 'Amy' }),
    ]
    expect(list.sort(compareUsers).map((u) => u.id)).toEqual(['3', '4', '1', '2'])
  })
})

describe('userErrorKey', () => {
  it('maps server errors to messages', () => {
    expect(userErrorKey({ code: '22023', message: 'cannot_change_self' })).toBe('cannot_change_self')
    expect(userErrorKey({ code: '42501', message: 'forbidden' })).toBe('forbidden')
    expect(userErrorKey({ code: '42501', message: 'permission denied' })).toBe('forbidden')
    expect(userErrorKey({ code: '', message: 'Failed to fetch' })).toBe('offline')
    expect(userErrorKey({ code: 'XX000', message: 'boom' })).toBe('generic')
  })
})
