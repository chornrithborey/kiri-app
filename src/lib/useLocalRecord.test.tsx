import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearLocalData, db, type LocalCustomer } from './db/schema'
import { useLocalRecord } from './hooks'

const customer = (id: string, name: string): LocalCustomer => ({
  id,
  name,
  phone: null,
  site: null,
  province_code: null,
  credit_limit_cents: null,
  allow_over_limit: false,
  notes: null,
  active: true,
  updated_at: '2026-12-01T00:00:00Z',
})
const A = customer('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Customer A')
const B = customer('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Customer B')

describe('useLocalRecord', () => {
  beforeEach(async () => {
    await clearLocalData()
    await db.customers.bulkPut([A, B])
  })

  it('never returns the previous record after the id changes (desktop list → other customer)', async () => {
    const seen: { id: string | undefined; name: string | null | undefined }[] = []
    const { result, rerender } = renderHook(
      ({ id }: { id: string | undefined }) => {
        const record = useLocalRecord(db.customers, id)
        seen.push({ id, name: record === undefined ? undefined : (record?.name ?? null) })
        return record
      },
      { initialProps: { id: A.id as string | undefined } },
    )
    await waitFor(() => expect(result.current?.name).toBe('Customer A'))

    rerender({ id: B.id })
    await waitFor(() => expect(result.current?.name).toBe('Customer B'))
    expect(seen.filter((s) => s.id === B.id).map((s) => s.name)).not.toContain('Customer A')

    // "New customer" right after viewing one must start empty.
    rerender({ id: undefined })
    expect(result.current).toBeNull()
  })

  it('returns null for an id that is not on this device', async () => {
    const { result } = renderHook(() => useLocalRecord(db.customers, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'))
    await waitFor(() => expect(result.current).toBeNull())
  })
})
