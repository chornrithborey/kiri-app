import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Pickers read only the local cache. The server is unreachable in these tests.
vi.mock('@/lib/db/remote', () => ({
  supabaseRemote: {
    rpc: async () => ({ ok: false, transient: true, message: 'offline' }),
    fetchPage: async () => ({ ok: false, transient: true, message: 'offline' }),
  },
}))

import { clearLocalData, db, type LocalCustomer, type LocalProduct } from '@/lib/db/schema'
import { syncNow } from '@/lib/db/sync'
import { CustomerPicker } from './CustomerPicker'
import { ProductPicker, type PickedLine } from './ProductPicker'

const cement: LocalProduct = {
  id: '11111111-1111-4111-8111-111111111111',
  sku: 'CEM-50',
  name_en: 'Portland cement 50 kg',
  name_km: null,
  category: 'cement',
  unit: 'bag',
  sell_price_cents: 560,
  reorder_level: 200,
  weight_kg: 50,
  default_supplier_id: null,
  active: true,
  updated_at: '2026-12-07T00:00:00+00:00',
  on_hand: 640,
  reserved: 40,
  available: 600,
  is_low: false,
  avg_cost: 4.7,
  last_buy_cost: 4.7,
}
const sand: LocalProduct = {
  ...cement,
  id: '33333333-3333-4333-8333-333333333333',
  sku: 'AGG-SAND',
  name_en: 'River sand',
  category: 'aggregates',
  unit: 'm3',
  sell_price_cents: 1400,
  available: 85,
}
const retired: LocalProduct = { ...cement, id: '44444444-4444-4444-8444-444444444444', sku: 'OLD', name_en: 'Old cement', active: false }

const chan: LocalCustomer = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Chan Construction',
  phone: '012 345 678',
  site: 'St. 271',
  province_code: 'PNH',
  credit_limit_cents: 500_000,
  allow_over_limit: false,
  notes: null,
  active: true,
  updated_at: '2026-12-07T00:00:00+00:00',
}
const sok: LocalCustomer = { ...chan, id: '55555555-5555-4555-8555-555555555555', name: 'Sok Builders', phone: '011 222 333', site: null }

beforeEach(async () => {
  await syncNow()
  await clearLocalData()
  await db.products.bulkPut([cement, sand, retired])
  await db.customers.bulkPut([chan, sok])
})

describe('ProductPicker (FR-M2) from the local cache', () => {
  it('lists active products with price and stock, and searches by name or code', async () => {
    const user = userEvent.setup()
    render(<ProductPicker open onOpenChange={() => {}} onPick={() => {}} />)

    expect(await screen.findByText('Portland cement 50 kg')).toBeInTheDocument()
    expect(screen.getByText('600 bag available')).toBeInTheDocument()
    expect(screen.getByText('$5.60')).toBeInTheDocument()
    expect(screen.queryByText('Old cement')).not.toBeInTheDocument()

    await user.type(screen.getByRole('searchbox'), 'agg')
    await waitFor(() => expect(screen.queryByText('Portland cement 50 kg')).not.toBeInTheDocument())
    expect(screen.getByText('River sand')).toBeInTheDocument()
  })

  it('quantity step: quick amount, −/+, number pad, then add', async () => {
    const user = userEvent.setup()
    const onPick = vi.fn<(line: PickedLine) => void>()
    render(<ProductPicker open onOpenChange={() => {}} onPick={onPick} />)

    await user.click(await screen.findByText('Portland cement 50 kg'))
    expect(screen.getByRole('button', { name: /^Add 0 bag$/ })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: '100' }))
    await user.click(screen.getByRole('button', { name: 'Add one' }))
    await user.click(screen.getByRole('button', { name: 'Take one off' }))
    await user.click(screen.getByRole('button', { name: 'Take one off' }))
    expect(screen.getByRole('button', { name: 'Add 99 bag' })).toBeEnabled()

    // Number pad replaces the quantity (fresh), no decimal key for bags.
    expect(screen.queryByRole('button', { name: 'Decimal point' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '2' }))
    await user.click(screen.getByRole('button', { name: '5' }))

    // Change the unit price on the same pad.
    await user.click(screen.getByRole('button', { name: /Unit price/ }))
    for (const key of ['5', 'Decimal point', '7', '5']) {
      await user.click(screen.getByRole('button', { name: key }))
    }

    await user.click(screen.getByRole('button', { name: 'Add 25 bag' }))
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ qty: 25, unitPriceMinor: 575, currency: 'USD' }),
    )
    expect(onPick.mock.calls[0]?.[0].product.id).toBe(cement.id)
  })

  it('warns when the quantity is more than available (FR-S6) but still allows it', async () => {
    const user = userEvent.setup()
    render(<ProductPicker open onOpenChange={() => {}} onPick={() => {}} />)
    await user.click(await screen.findByText('River sand'))
    for (const key of ['9', '0']) await user.click(screen.getByRole('button', { name: key }))
    expect(screen.getByText('More than is available in stock.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add 90 m³' })).toBeEnabled()
  })

  it('prices in riel step by ៛100', async () => {
    const user = userEvent.setup()
    const onPick = vi.fn<(line: PickedLine) => void>()
    render(<ProductPicker open onOpenChange={() => {}} onPick={onPick} currency="KHR" rate={4100} />)

    // $5.60 × 4100 = ៛22,960 → ៛23,000
    expect(await screen.findByText('៛23,000')).toBeInTheDocument()
    await user.click(screen.getByText('Portland cement 50 kg'))
    await user.click(screen.getByRole('button', { name: '50' }))

    await user.click(screen.getByRole('button', { name: /Unit price/ }))
    for (const key of ['2', '2', '9', '5', '0']) await user.click(screen.getByRole('button', { name: key }))
    expect(screen.getByText('Riel prices go in steps of ៛100')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add 50 bag' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Delete last digit' }))
    await user.click(screen.getByRole('button', { name: 'Delete last digit' }))
    for (const key of ['0', '0']) await user.click(screen.getByRole('button', { name: key }))
    await user.click(screen.getByRole('button', { name: 'Add 50 bag' }))
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ qty: 50, unitPriceMinor: 22_900, currency: 'KHR' }),
    )
  })
})

describe('CustomerPicker (FR-C2, FR-C3) from the local cache', () => {
  it('searches by name and by phone digits, and returns the pick', async () => {
    const user = userEvent.setup()
    const onPick = vi.fn<(customer: LocalCustomer) => void>()
    render(<CustomerPicker open onOpenChange={() => {}} onPick={onPick} canCreate />)

    expect(await screen.findByText('Chan Construction')).toBeInTheDocument()
    expect(screen.getByText('012 345 678 · St. 271')).toBeInTheDocument()

    await user.type(screen.getByRole('searchbox'), '0112')
    await waitFor(() => expect(screen.queryByText('Chan Construction')).not.toBeInTheDocument())
    await user.click(screen.getByText('Sok Builders'))
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: sok.id }))
  })

  it('adds a new customer offline, pre-filled with the typed name, and queues it', async () => {
    const user = userEvent.setup()
    const onPick = vi.fn<(customer: LocalCustomer) => void>()
    render(<CustomerPicker open onOpenChange={() => {}} onPick={onPick} canCreate />)

    await user.type(await screen.findByRole('searchbox'), 'Dara Homes')
    await user.click(screen.getByRole('button', { name: 'Add "Dara Homes" as a new customer' }))
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Dara Homes')
    await user.type(screen.getByLabelText('Phone'), '017 800 900')
    await user.click(screen.getByRole('button', { name: 'Add and select' }))

    await waitFor(() => expect(onPick).toHaveBeenCalled())
    const picked = onPick.mock.calls[0]?.[0]
    expect(picked).toMatchObject({ name: 'Dara Homes', phone: '017 800 900', credit_limit_cents: null })

    await syncNow() // the server is unreachable: the command must stay queued
    expect(await db.customers.get(picked!.id)).toMatchObject({ name: 'Dara Homes', pending: 1 })
    const outbox = await db.outbox.toArray()
    expect(outbox).toHaveLength(1)
    expect(outbox[0]).toMatchObject({ rpc: 'upsert_customer', status: 'pending', created: true })
  })

  it('pre-fills the phone when digits were typed', async () => {
    const user = userEvent.setup()
    render(<CustomerPicker open onOpenChange={() => {}} onPick={() => {}} canCreate />)
    await user.type(await screen.findByRole('searchbox'), '099 111 222')
    await user.click(screen.getByRole('button', { name: /as a new customer/ }))
    expect(screen.getByLabelText('Phone')).toHaveValue('099 111 222')
    expect(screen.getByLabelText(/^Name/)).toHaveValue('')
  })

  it('hides "add new" for roles that cannot create customers', async () => {
    render(<CustomerPicker open onOpenChange={() => {}} onPick={() => {}} canCreate={false} />)
    expect(await screen.findByText('Chan Construction')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New customer' })).not.toBeInTheDocument()
  })
})
