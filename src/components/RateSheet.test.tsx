import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The server is unreachable: the rate stays in the local cache and the outbox.
vi.mock('@/lib/db/remote', () => ({
  supabaseRemote: {
    rpc: async () => ({ ok: false, transient: true, reason: 'network', message: 'offline' }),
    fetchPage: async () => ({ ok: false, transient: true, reason: 'network', message: 'offline' }),
  },
}))

import { businessToday } from '@/lib/dates'
import { rateOn } from '@/lib/db/rates'
import { clearLocalData, db } from '@/lib/db/schema'
import { syncNow } from '@/lib/db/sync'
import { RateSheet } from './RateSheet'

beforeEach(async () => {
  await syncNow()
  await clearLocalData()
})

describe('RateSheet', () => {
  it('saves a rate for a past date, which backdated documents then use', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(<RateSheet open onOpenChange={onOpenChange} current={null} date="2026-01-01" />)

    expect(screen.getByLabelText('Date')).toHaveValue('2026-01-01')
    await user.click(screen.getByRole('button', { name: '4100' }))
    await user.click(screen.getByRole('button', { name: /save rate/i }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(await db.rates.get('2026-01-01')).toMatchObject({ khr_per_usd: 4100 })
    expect(await rateOn('2026-03-15')).toBe(4100)
    expect(await db.outbox.toArray()).toMatchObject([
      { rpc: 'set_exchange_rate', args: { p_date: '2026-01-01', p_rate: 4100 } },
    ])
  })

  it('defaults to today and warns when a rate for the chosen date will be replaced', async () => {
    await db.rates.put({ rate_date: '2026-02-01', khr_per_usd: 4050, updated_at: '2026-02-01T00:00:00Z' })
    render(<RateSheet open onOpenChange={() => undefined} current={null} />)

    const field = screen.getByLabelText('Date')
    expect(field).toHaveValue(businessToday())
    fireEvent.change(field, { target: { value: '2026-02-01' } })
    expect(await screen.findByText(/replaces the rate already set/i)).toBeInTheDocument()
  })
})
