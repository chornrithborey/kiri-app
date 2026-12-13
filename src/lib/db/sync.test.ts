import Dexie from 'dexie'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PageRequest, RemoteResult } from './remote'

// A fake server: records RPC calls, serves pages per source.
const server = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> }[],
  requests: [] as PageRequest[],
  rpcResults: [] as RemoteResult<unknown>[],
  pages: {} as Record<string, Record<string, unknown>[]>,
}))

vi.mock('./remote', () => ({
  supabaseRemote: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      server.calls.push({ name, args })
      return server.rpcResults.shift() ?? { ok: true, data: {} }
    },
    fetchPage: async (request: PageRequest) => {
      server.requests.push(request)
      const rows = server.pages[request.source] ?? []
      return { ok: true, data: rows.slice(request.offset, request.offset + request.limit) }
    },
  },
}))

import { upsertCustomer } from './commands/customers'
import { adjustStock, upsertProduct, type ProductPayload } from './commands/products'
import { dependentCount, discardCommand, retryAllFailed, retryCommand, skipCommand } from './outbox'
import { clearLocalData, db, KiriDb } from './schema'
import { getSyncState, MAX_SERVER_ATTEMPTS, syncNow } from './sync'

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111'
const CUSTOMER_ID = '22222222-2222-4222-8222-222222222222'

const product: ProductPayload = {
  id: PRODUCT_ID,
  sku: 'CEM-50',
  name_en: 'Portland cement 50 kg',
  name_km: null,
  category: 'cement',
  unit: 'bag',
  sell_price_cents: 560,
  last_buy_cost: 4.7,
  reorder_level: 200,
  weight_kg: 50,
  default_supplier_id: null,
  active: true,
  opening_qty: 640,
}

const customer = {
  id: CUSTOMER_ID,
  name: 'Chan Construction',
  phone: '012 345 678',
  site: null,
  province_code: 'PNH',
  notes: null,
  active: true,
  credit_limit_cents: 500_000,
  allow_over_limit: true,
}

const serverProduct = {
  id: PRODUCT_ID,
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
  updated_at: '2026-12-07T03:00:00.123456+00:00',
  on_hand: 640,
  reserved: 40,
  available: 600,
  is_low: false,
  avg_cost: 4.7,
  last_buy_cost: 4.7,
}

/** Wait for the sync the command started, plus one more full pass. */
async function settle(): Promise<void> {
  await syncNow()
  await syncNow()
}

beforeEach(async () => {
  await settle()
  await clearLocalData()
  server.calls.length = 0
  server.requests.length = 0
  server.rpcResults.length = 0
  server.pages = {}
})

describe('commands: optimistic write + outbox', () => {
  it('upsertProduct writes the local row and queues the RPC with an idempotency key', async () => {
    await upsertProduct(product)
    const row = await db.products.get(PRODUCT_ID)
    expect(row).toMatchObject({ on_hand: 640, reserved: 0, available: 640, is_low: false, avg_cost: 4.7 })

    await settle()
    expect(server.calls).toHaveLength(1)
    const call = server.calls[0]
    expect(call?.name).toBe('upsert_product')
    expect(call?.args.p_idempotency_key).toMatch(/^[0-9a-f-]{36}$/)
    expect(call?.args.p_payload).toMatchObject({ id: PRODUCT_ID, opening_qty: 640, sell_price_cents: 560 })
    expect(await db.outbox.count()).toBe(0)
  })

  it('editing a product keeps its stock figures', async () => {
    await upsertProduct(product)
    await upsertProduct({ ...product, sell_price_cents: 600, opening_qty: 999, reorder_level: 700 })
    const row = await db.products.get(PRODUCT_ID)
    expect(row).toMatchObject({ sell_price_cents: 600, on_hand: 640, available: 640, is_low: true })
  })

  it('rejects invalid input before anything is written', async () => {
    await expect(upsertProduct({ ...product, weight_kg: 0 })).rejects.toThrow()
    expect(await db.products.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
  })

  it('adjustStock moves on hand and available, and flags low stock', async () => {
    await upsertProduct(product)
    await adjustStock({ product_id: PRODUCT_ID, qty: -500, reason: 'damaged', note: null })
    expect(await db.products.get(PRODUCT_ID)).toMatchObject({ on_hand: 140, available: 140, is_low: true })

    await settle()
    expect(server.calls.at(-1)).toMatchObject({
      name: 'adjust_stock',
      args: { p_product_id: PRODUCT_ID, p_qty: -500, p_reason: 'damaged', p_note: null },
    })
  })

  it('adjustStock refuses to go below zero and requires a note for a stock count', async () => {
    await upsertProduct(product)
    await settle()
    await expect(
      adjustStock({ product_id: PRODUCT_ID, qty: -641, reason: 'adjustment', note: 'count' }),
    ).rejects.toThrow('insufficient_stock')
    await expect(
      adjustStock({ product_id: PRODUCT_ID, qty: 5, reason: 'adjustment', note: ' ' }),
    ).rejects.toThrow()
    await expect(
      adjustStock({ product_id: PRODUCT_ID, qty: 5, reason: 'damaged', note: null }),
    ).rejects.toThrow()
    expect(await db.outbox.count()).toBe(0)
    expect((await db.products.get(PRODUCT_ID))?.on_hand).toBe(640)
  })

  it('upsertCustomer by sales never sets or sends a credit limit (D7)', async () => {
    const row = await upsertCustomer(customer, { canSetCredit: false })
    expect(row).toMatchObject({ credit_limit_cents: null, allow_over_limit: false, pending: 1 })
    await settle()
    expect(server.calls[0]?.args.p_payload).toMatchObject({
      credit_limit_cents: null,
      allow_over_limit: false,
    })
  })

  it('upsertCustomer by office sets the credit limit; a later sales edit keeps it', async () => {
    await upsertCustomer(customer, { canSetCredit: true })
    const row = await upsertCustomer(
      { ...customer, name: 'Chan Construction Co', credit_limit_cents: null, allow_over_limit: false },
      { canSetCredit: false },
    )
    expect(row).toMatchObject({
      name: 'Chan Construction Co',
      credit_limit_cents: 500_000,
      allow_over_limit: true,
    })
  })
})

describe('sync engine: push', () => {
  it('keeps the command and its key when the network is down, then retries', async () => {
    // The command starts a sync and the call below coalesces into a second pass: both fail.
    const down: RemoteResult<unknown> = { ok: false, transient: true, message: 'Failed to fetch' }
    server.rpcResults.push(down, down)
    await upsertCustomer(customer, { canSetCredit: true })
    await syncNow()

    const [entry] = await db.outbox.toArray()
    expect(entry).toMatchObject({ status: 'pending', lastError: 'Failed to fetch' })
    expect(entry?.attempts).toBeGreaterThanOrEqual(1)

    await settle() // connection is back
    expect(await db.outbox.count()).toBe(0)
    const keys = server.calls.map((call) => call.args.p_idempotency_key)
    expect(new Set(keys).size).toBe(1) // every attempt reused the same idempotency key
  })

  it('re-sends a command whose answer never arrived (app killed mid-sync) with the same key', async () => {
    // The server saved the work, but the app died before it could take the command off the
    // queue. On the next start it is still pending and goes out again unchanged; the server
    // answers the repeat with the stored result (pgTAP covers that side).
    await upsertCustomer(customer, { canSetCredit: true })
    const [queued] = await db.outbox.toArray()
    await settle()
    expect(await db.outbox.count()).toBe(0)

    const { seq: _seq, ...entry } = queued!
    void _seq
    await db.outbox.add(entry) // as if the delete after the first answer never happened
    await settle()
    expect(await db.outbox.count()).toBe(0)
    expect(server.calls).toHaveLength(2)
    expect(server.calls[1]).toEqual(server.calls[0])
    expect(await db.customers.count()).toBe(1)
  })

  it('never sends a command twice when syncs overlap', async () => {
    await upsertProduct(product)
    await Promise.all([syncNow(), syncNow(), syncNow()])
    await settle()
    expect(server.calls.filter((call) => call.name === 'upsert_product')).toHaveLength(1)
  })

  it('a rejected command does not block the ones behind it, and stays visible until handled', async () => {
    server.rpcResults.push({ ok: false, transient: false, message: 'forbidden' })
    await upsertProduct(product)
    await settle()
    await upsertCustomer(customer, { canSetCredit: true })
    await settle()
    await settle()
    // The failed command is not retried on its own: it waits for the user.
    expect(server.calls.map((call) => call.name)).toEqual(['upsert_product', 'upsert_customer'])
    expect(await db.outbox.toArray()).toMatchObject([{ rpc: 'upsert_product', status: 'failed', attempts: 1 }])
  })

  it('marks a rejected command as failed and carries on with the next one', async () => {
    server.rpcResults.push({ ok: false, transient: false, message: 'product_name_taken' })
    await upsertProduct(product)
    await upsertCustomer(customer, { canSetCredit: true })
    await settle()

    const outbox = await db.outbox.toArray()
    expect(outbox).toHaveLength(1)
    expect(outbox[0]).toMatchObject({
      rpc: 'upsert_product',
      status: 'failed',
      lastError: 'product_name_taken',
    })
    expect(server.calls.map((call) => call.name)).toEqual(['upsert_product', 'upsert_customer'])
    expect(getSyncState().status).toBe('idle')
  })

  it('sets a command aside after repeated server errors so the queue keeps moving', async () => {
    const boom: RemoteResult<unknown> = { ok: false, transient: true, reason: 'server', message: 'boom' }
    server.rpcResults.push(boom, boom, boom)
    await upsertProduct(product)
    await upsertCustomer(customer, { canSetCredit: true })
    for (let i = 0; i < MAX_SERVER_ATTEMPTS; i++) await syncNow()
    await settle()

    expect(await db.outbox.toArray()).toMatchObject([
      { rpc: 'upsert_product', status: 'failed', attempts: MAX_SERVER_ATTEMPTS, lastErrorReason: 'server' },
    ])
    expect(server.calls.filter((call) => call.name === 'upsert_customer')).toHaveLength(1)
  })

  it('an expired sign-in pauses the queue without failing the command', async () => {
    const auth: RemoteResult<unknown> = { ok: false, transient: true, reason: 'auth', message: 'JWT expired' }
    server.rpcResults.push(auth, auth, auth, auth, auth)
    await upsertProduct(product)
    await upsertCustomer(customer, { canSetCredit: true })
    for (let i = 0; i < 4; i++) await syncNow()

    const outbox = await db.outbox.toArray()
    expect(outbox.map((e) => e.status)).toEqual(['pending', 'pending'])
    expect(outbox[0]).toMatchObject({ lastErrorReason: 'auth' })
    expect(server.calls.every((call) => call.name === 'upsert_product')).toBe(true)
  })

  it('skip sets a stuck command aside, sends the rest, and retryAll brings it back', async () => {
    const boom: RemoteResult<unknown> = { ok: false, transient: true, reason: 'server', message: 'boom' }
    server.rpcResults.push(boom, boom) // the command's own sync and this one: still under the limit
    await upsertProduct(product)
    await syncNow()
    expect((await db.outbox.toArray())[0]?.status).toBe('pending')
    const [stuck] = await db.outbox.toArray()
    await skipCommand(stuck!.seq)
    await upsertCustomer(customer, { canSetCredit: true })
    await settle()

    expect(await db.outbox.toArray()).toMatchObject([{ rpc: 'upsert_product', status: 'failed' }])
    expect(server.calls.at(-1)?.name).toBe('upsert_customer')

    await retryAllFailed()
    await settle()
    expect(await db.outbox.count()).toBe(0)
  })

  it('counts later commands that refer to the row a command created', async () => {
    // Product refused; afterwards the connection is down, so later commands stay queued.
    const down: RemoteResult<unknown> = { ok: false, transient: true, reason: 'network', message: 'Failed to fetch' }
    server.rpcResults.push({ ok: false, transient: false, message: 'forbidden' }, down, down, down, down)
    await upsertProduct(product)
    await settle()
    await adjustStock({ product_id: PRODUCT_ID, qty: -5, reason: 'damaged', note: null })
    await upsertCustomer(customer, { canSetCredit: true })
    await syncNow()

    const [first, adjust, cust] = await db.outbox.toArray()
    expect([first?.rpc, adjust?.rpc, cust?.rpc]).toEqual(['upsert_product', 'adjust_stock', 'upsert_customer'])
    // adjust_stock refers to the product; the customer does not.
    expect(await dependentCount(first!.seq)).toBe(1)
    expect(await dependentCount(cust!.seq)).toBe(0)
  })

  it('retry puts a failed command back in the queue', async () => {
    server.rpcResults.push({ ok: false, transient: false, message: 'forbidden' })
    await upsertProduct(product)
    await settle()
    const [entry] = await db.outbox.toArray()
    expect(entry?.status).toBe('failed')

    await retryCommand(entry!.seq)
    await settle()
    expect(await db.outbox.count()).toBe(0)
  })

  it('discard removes the command and the row it created', async () => {
    server.rpcResults.push({ ok: false, transient: false, message: 'product_name_taken' })
    await upsertProduct(product)
    await settle()
    const [entry] = await db.outbox.toArray()

    await discardCommand(entry!.seq)
    await settle()
    expect(await db.outbox.count()).toBe(0)
    expect(await db.products.get(PRODUCT_ID)).toBeUndefined()
  })
})

describe('sync engine: pull', () => {
  it('stores server rows, clears the pending flag and remembers the cursor', async () => {
    await upsertProduct(product)
    server.pages.product_stock = [serverProduct]
    await settle()

    const row = await db.products.get(PRODUCT_ID)
    expect(row).toMatchObject({ on_hand: 640, reserved: 40, available: 600 })
    expect(row?.pending).toBeUndefined()

    const productPulls = server.requests.filter((request) => request.source === 'product_stock')
    expect(productPulls[0]?.cursor).toBeNull()
    expect(productPulls.at(-1)?.cursor).toBe(serverProduct.updated_at)
    expect(productPulls.at(-1)).toMatchObject({ cursorColumn: 'updated_at', idColumn: 'id' })
  })

  it('keeps who created a purchase order', async () => {
    server.pages.po_list = [{ id: 'po-1', number: 'PO-322', created_by: 'user-1', updated_at: '2026-12-13T07:59:18+00:00' }]
    await settle()
    expect(await db.purchaseOrders.get('po-1')).toMatchObject({ number: 'PO-322', created_by: 'user-1' })
    expect(server.requests.find((request) => request.source === 'po_list')?.columns).toContain('created_by')
    delete server.pages.po_list
  })

  it('a phone updating from version 5 reads its purchase orders again and keeps its unsent changes', async () => {
    const old = new Dexie('kiri-upgrade')
    old.version(5).stores({ meta: 'key', outbox: '++seq, id, status', purchaseOrders: 'id, status, supplier_id, updated_at' })
    await old.table('meta').bulkPut([
      { key: 'cursor:purchaseOrders', value: 'x' },
      { key: 'cursor:invoices', value: 'y' },
    ])
    await old.table('outbox').add({ id: 'change-1', status: 'pending' })
    old.close()

    const upgraded = new KiriDb('kiri-upgrade')
    expect(await upgraded.meta.get('cursor:purchaseOrders')).toBeUndefined()
    expect(await upgraded.meta.get('cursor:invoices')).toMatchObject({ value: 'y' })
    expect(await upgraded.outbox.count()).toBe(1)
    await upgraded.delete()
  })

  it('caches settings, rates and provinces; provinces are pulled only once', async () => {
    server.pages.app_settings = [
      {
        margin_warning_pct: 12,
        khr_rounding_step: 100,
        allow_negative_available: false,
        stock_adjust_roles: ['owner', 'warehouse'],
      },
    ]
    server.pages.exchange_rates = [
      { rate_date: '2026-12-07', khr_per_usd: 4100, updated_at: '2026-12-07T01:00:00+00:00' },
    ]
    server.pages.provinces = [{ code: 'PNH', name_en: 'Phnom Penh', name_km: 'ភ្នំពេញ', sort: 1 }]
    await settle()

    expect(JSON.parse((await db.meta.get('settings'))?.value ?? '{}')).toMatchObject({
      marginWarningPct: 12,
      stockAdjustRoles: ['owner', 'warehouse'],
    })
    expect(await db.rates.get('2026-12-07')).toMatchObject({ khr_per_usd: 4100 })
    expect(await db.provinces.count()).toBe(1)
    // settle() runs two passes: the second one must skip provinces.
    expect(server.requests.filter((request) => request.source === 'provinces')).toHaveLength(1)
  })
})
