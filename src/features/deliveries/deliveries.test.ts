import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@/lib/db/remote'

const server = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> }[],
  rpcResults: [] as RemoteResult<unknown>[],
}))

vi.mock('@/lib/db/remote', () => ({
  supabaseRemote: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      server.calls.push({ name, args })
      return server.rpcResults.shift() ?? { ok: true, data: {} }
    },
    fetchPage: async () => ({ ok: true, data: [] }),
  },
}))

import { addDays, businessToday } from '@/lib/dates'
import {
  cancelDelivery,
  createDelivery,
  deleteExpense,
  expensesOpen,
  markNotDelivered,
  markStopDropped,
  reorderStops,
  saveTripExpense,
  setDeliveryDestination,
  setDeliveryStatus,
  tripExpenseDate,
  undoNotDelivered,
  type Actor,
  type DeliveryInput,
} from '@/lib/db/commands/deliveries'
import { createInvoice, voidInvoice } from '@/lib/db/commands/invoices'
import { discardCommand } from '@/lib/db/outbox'
import { clearLocalData, db, type LocalCustomer, type LocalProduct } from '@/lib/db/schema'
import { syncNow } from '@/lib/db/sync'
import { deliveryOfInvoice, loadTrip, openFailures, waitingCount, waitingInvoices } from '@/lib/db/trips'
import { loadByProduct, moveItem, stopOrder } from './deliveryUtils'

const uuid = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const CEMENT = uuid(1)
const SAND = uuid(2)
const [C1, C2, C3] = [uuid(11), uuid(12), uuid(13)]
const [I1, I2, I3] = [uuid(21), uuid(22), uuid(23)]
const [S1, S2, S3] = [uuid(31), uuid(32), uuid(33)]
const TRUCK = uuid(41)
const DRIVER = uuid(51)
const OTHER_DRIVER = uuid(52)
const TRIP = uuid(61)
const FUEL = uuid(71)
const today = businessToday()

const office: Actor = { id: uuid(99), role: 'office' }
const driver: Actor = { id: DRIVER, role: 'driver' }

const cement: LocalProduct = {
  id: CEMENT,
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
  on_hand: 1000,
  reserved: 0,
  available: 1000,
  is_low: false,
  avg_cost: 4.7,
  last_buy_cost: 4.7,
}
const sand: LocalProduct = {
  ...cement,
  id: SAND,
  sku: 'AGG-SAND',
  name_en: 'River sand',
  unit: 'm3',
  sell_price_cents: 1400,
  reorder_level: 30,
  weight_kg: 1500,
  on_hand: 100,
  available: 100,
  avg_cost: 9.5,
}
const customer = (id: string, name: string, province: string): LocalCustomer => ({
  id,
  name,
  phone: null,
  site: `${name} site`,
  province_code: province,
  credit_limit_cents: null,
  allow_over_limit: false,
  notes: null,
  active: true,
  updated_at: '2026-12-07T00:00:00+00:00',
})

async function settle(): Promise<void> {
  await syncNow()
  await syncNow()
}

async function invoice(id: string, customerId: string, lines: [string, number, number][]): Promise<void> {
  await createInvoice(
    {
      id,
      customer_id: customerId,
      invoice_date: today,
      terms: 'on_receipt',
      currency: 'USD',
      discount_minor: 0,
      note: null,
      lines: lines.map(([product_id, qty, unit_price_minor], index) => ({
        id: uuid(Number(id.slice(0, 8)) * 10 + index),
        product_id,
        qty,
        unit_price_minor,
      })),
      payments: [],
    },
    { createdBy: office.id },
  )
}

const plan: DeliveryInput = {
  id: TRIP,
  delivery_date: today,
  truck_id: TRUCK,
  driver_id: DRIVER,
  destination_province: null,
  invoice_ids: [I1, I2, I3],
  stops: [
    { id: S2, customer_id: C2 },
    { id: S1, customer_id: C1 },
    { id: S3, customer_id: C3 },
  ],
  expenses: [{ id: FUEL, category: 'fuel', currency: 'USD', amount_minor: 3333, description: 'Diesel' }],
}

beforeEach(async () => {
  await settle()
  await clearLocalData()
  server.calls.length = 0
  server.rpcResults.length = 0

  await db.rates.put({ rate_date: today, khr_per_usd: 4100, updated_at: '' })
  await db.products.bulkPut([cement, sand])
  await db.customers.bulkPut([customer(C1, 'One', 'PNH'), customer(C2, 'Two', 'KDL'), customer(C3, 'Three', 'TKO')])
  await db.trucks.put({ id: TRUCK, plate: 'PP 1A-0001', label: '10-wheel', active: true, updated_at: '' })
  await db.staff.bulkPut([
    { id: DRIVER, full_name: 'Rith', role: 'driver', active: true, updated_at: '' },
    { id: OTHER_DRIVER, full_name: 'Bora', role: 'driver', active: true, updated_at: '' },
  ])
  // The same orders as supabase/tests/0005_deliveries.test.sql: 5,000 / 3,000 / 2,000 kg.
  await invoice(I1, C1, [[CEMENT, 100, 560]])
  await invoice(I2, C2, [[SAND, 2, 1400]])
  await invoice(I3, C3, [[CEMENT, 10, 560], [SAND, 1, 1400]])
  await settle()
  server.calls.length = 0
})

describe('createDelivery (FR-D1..D6)', () => {
  it('saves the trip, stops, load and estimates locally and queues one RPC', async () => {
    expect((await waitingInvoices()).map((i) => i.id)).toEqual([I1, I2, I3])
    await createDelivery(plan, office)

    const trip = await loadTrip(TRIP, { showMoney: true })
    expect(trip?.delivery).toMatchObject({
      number: null, // only the server assigns DLV numbers
      status: 'scheduled',
      driver_name: 'Rith',
      destination_province: 'TKO', // the last stop's customer (FR-D4)
      pending: 1,
    })
    expect(trip?.stops.map((s) => [s.seq, s.customer_name])).toEqual([[1, 'Two'], [2, 'One'], [3, 'Three']])
    expect(trip?.lines).toHaveLength(4)
    expect(trip?.expenses).toMatchObject([{ id: FUEL, is_estimate: true, base_cents: 3333, fx_rate: 4100 }])
    expect(await waitingInvoices()).toEqual([])
    expect((await deliveryOfInvoice(I2))?.id).toBe(TRIP)

    await settle()
    expect(server.calls.map((c) => c.name)).toEqual(['create_delivery'])
    expect(server.calls[0]?.args.p_idempotency_key).toMatch(/^[0-9a-f-]{36}$/)
    expect(server.calls[0]?.args.p_payload).toMatchObject({ id: TRIP, invoice_ids: [I1, I2, I3], stops: plan.stops })
  })

  it('a past trip dates its planned costs on the trip day, at that day\'s rate', async () => {
    const past = addDays(today, -20)
    await db.rates.put({ rate_date: addDays(today, -30), khr_per_usd: 4000, updated_at: '' })
    await createDelivery({ ...plan, delivery_date: past }, office)

    const trip = await loadTrip(TRIP, { showMoney: true })
    expect(trip?.delivery.delivery_date).toBe(past)
    expect(trip?.expenses).toMatchObject([{ id: FUEL, expense_date: past, fx_rate: 4000 }])
    await settle()
    expect(server.calls[0]?.args.p_payload).toMatchObject({ delivery_date: past })
  })

  it('a future trip dates its planned costs today', () => {
    expect(tripExpenseDate(addDays(today, 3))).toBe(today)
    expect(tripExpenseDate(today)).toBe(today)
    expect(tripExpenseDate('2026-01-05')).toBe('2026-01-05')
  })

  it('shows the same trip figures as the SQL views', async () => {
    await createDelivery(plan, office)
    await saveTripExpense(
      { id: uuid(72), delivery_id: TRIP, category: 'fuel', currency: 'KHR', amount_minor: 41_000, description: null },
      office,
    )
    const trip = await loadTrip(TRIP, { showMoney: true })
    expect(trip?.summary).toMatchObject({
      loadKg: 10_000,
      revenueBaseCents: 65_800,
      cogsBaseCents: 54_550,
      tripCostBaseCents: 4_333,
      profitBaseCents: 6_917,
      method: 'weight',
    })
    expect(trip?.summary.orders.map((o) => [o.invoiceId, o.allocBaseCents])).toEqual([
      [I1, 2166],
      [I2, 1300],
      [I3, 867],
    ])
  })

  it('hides revenue, cost and profit from roles without trip money', async () => {
    await createDelivery(plan, office)
    const trip = await loadTrip(TRIP, { showMoney: false })
    expect(trip?.summary).toMatchObject({ loadKg: 10_000, revenueBaseCents: null, cogsBaseCents: null, profitBaseCents: null })
  })

  it('only the owner and office plan; an order rides on one truck; stops must match', async () => {
    await expect(createDelivery(plan, driver)).rejects.toThrow('forbidden')
    await expect(createDelivery(plan, { id: uuid(98), role: 'sales' })).rejects.toThrow('forbidden')
    await expect(createDelivery({ ...plan, stops: [{ id: S1, customer_id: C1 }] }, office)).rejects.toThrow('invalid_stops')
    await expect(createDelivery({ ...plan, driver_id: uuid(99) }, office)).rejects.toThrow('driver_not_found')
    expect(await db.deliveries.count()).toBe(0)

    await createDelivery(plan, office)
    await expect(
      createDelivery({ ...plan, id: uuid(62), invoice_ids: [I1], stops: [{ id: uuid(34), customer_id: C1 }], expenses: [] }, office),
    ).rejects.toThrow('invoice_on_delivery')
  })

  it('an invoice on a truck cannot be voided', async () => {
    await createDelivery(plan, office)
    await expect(voidInvoice({ invoice_id: I1, reason: 'x' })).rejects.toThrow('invoice_on_delivery')
  })

  it('discarding a rejected plan removes it and puts the orders back in the waiting list', async () => {
    server.rpcResults.push({ ok: false, transient: false, message: 'invoice_on_delivery' })
    await createDelivery(plan, office)
    await settle()
    const failed = await db.outbox.where('status').equals('failed').first()
    expect(failed?.rpc).toBe('create_delivery')

    await discardCommand(failed?.seq ?? -1)
    await settle()
    expect(await db.deliveries.count()).toBe(0)
    expect(await db.deliveryStops.count()).toBe(0)
    expect(await db.tripLines.count()).toBe(0)
    expect(await db.expenses.count()).toBe(0)
    expect(await waitingInvoices()).toHaveLength(3)
  })
})

describe('running a trip offline (FR-D8..D11)', () => {
  beforeEach(async () => {
    await createDelivery(plan, office)
    await settle()
    server.calls.length = 0
  })

  it('a 3-stop trip queues every step in order', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    try {
      await setDeliveryStatus(TRIP, 'on_the_road', driver)
      for (const stop of [S2, S1, S3]) await markStopDropped(stop, true, driver)
      await saveTripExpense(
        { id: uuid(72), delivery_id: TRIP, category: 'fuel', currency: 'KHR', amount_minor: 120_000, description: 'Diesel' },
        driver,
      )
      await setDeliveryStatus(TRIP, 'delivered', driver)
      await settle()
      expect(server.calls).toHaveLength(0) // nothing leaves the phone without a connection
      expect(await db.outbox.where('status').equals('pending').count()).toBe(6)
    } finally {
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    }

    const trip = await loadTrip(TRIP, { showMoney: false })
    expect(trip?.delivery.status).toBe('delivered')
    expect(trip?.stops.every((s) => s.dropped_at != null)).toBe(true)
    expect(trip?.expenses.find((e) => e.id === uuid(72))).toMatchObject({
      currency: 'KHR',
      amount_minor: 120_000,
      fx_rate: 4100,
      base_cents: 2927, // ៛120,000 ÷ 4,100
      is_estimate: false,
    })

    await settle()
    expect(server.calls.map((c) => c.name)).toEqual([
      'set_delivery_status',
      'mark_stop_dropped',
      'mark_stop_dropped',
      'mark_stop_dropped',
      'add_trip_expense',
      'set_delivery_status',
    ])
    expect(server.calls[0]?.args).toMatchObject({ p_delivery_id: TRIP, p_status: 'on_the_road' })
    expect(server.calls[5]?.args).toMatchObject({ p_delivery_id: TRIP, p_status: 'delivered' })
    expect(await db.outbox.count()).toBe(0)
  })

  it('delivered takes the stock out and releases the reservation (decision D1)', async () => {
    expect(await db.products.get(CEMENT)).toMatchObject({ on_hand: 1000, reserved: 110, available: 890 })
    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await setDeliveryStatus(TRIP, 'delivered', driver)
    expect(await db.products.get(CEMENT)).toMatchObject({ on_hand: 890, reserved: 0, available: 890 })
    expect(await db.products.get(SAND)).toMatchObject({ on_hand: 97, reserved: 0, available: 97 })
  })

  it('enforces scheduled → on the road → delivered', async () => {
    await expect(setDeliveryStatus(TRIP, 'delivered', driver)).rejects.toThrow('invalid_status_change')
    await expect(markStopDropped(S1, true, driver)).rejects.toThrow('trip_not_on_the_road')
    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await setDeliveryStatus(TRIP, 'on_the_road', driver) // same status again: nothing queued
    await settle()
    expect(server.calls.filter((c) => c.name === 'set_delivery_status')).toHaveLength(1)

    await markStopDropped(S1, true, driver)
    await markStopDropped(S1, false, driver)
    expect((await db.deliveryStops.get(S1))?.dropped_at).toBeNull()
  })

  it('another driver cannot touch the trip', async () => {
    const other: Actor = { id: OTHER_DRIVER, role: 'driver' }
    await expect(setDeliveryStatus(TRIP, 'on_the_road', other)).rejects.toThrow('forbidden')
    await expect(reorderStops(TRIP, [C1, C2, C3], other)).rejects.toThrow('forbidden')
    await expect(deleteExpense(FUEL, other)).rejects.toThrow('forbidden')
    await expect(cancelDelivery(TRIP, driver)).rejects.toThrow('forbidden')
  })

  it('reorders stops and changes the destination until delivered', async () => {
    await reorderStops(TRIP, [C3, C2, C1], driver)
    expect((await loadTrip(TRIP, { showMoney: false }))?.stops.map((s) => s.customer_id)).toEqual([C3, C2, C1])
    await expect(reorderStops(TRIP, [C3, C3, C1], driver)).rejects.toThrow('invalid_stops')

    await setDeliveryDestination(TRIP, 'PNH', driver)
    expect((await db.deliveries.get(TRIP))?.destination_province).toBe('PNH')

    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await setDeliveryStatus(TRIP, 'delivered', driver)
    await expect(reorderStops(TRIP, [C1, C2, C3], driver)).rejects.toThrow('delivery_closed')
    await expect(setDeliveryDestination(TRIP, 'KDL', driver)).rejects.toThrow('delivery_closed')
  })

  it('expenses: riel in ៛100 steps, edit keeps the rate, remove keeps the row', async () => {
    await expect(
      saveTripExpense(
        { id: uuid(72), delivery_id: TRIP, category: 'fuel', currency: 'KHR', amount_minor: 41_050, description: null },
        driver,
      ),
    ).rejects.toThrow('khr_amount_step')

    // The estimate was saved at 4,100; the rate changes, the edited expense keeps 4,100.
    await db.rates.put({ rate_date: today, khr_per_usd: 4000, updated_at: '' })
    await saveTripExpense(
      { id: FUEL, delivery_id: TRIP, category: 'fuel', currency: 'KHR', amount_minor: 82_000, description: 'Diesel 20 L' },
      driver,
    )
    expect(await db.expenses.get(FUEL)).toMatchObject({ fx_rate: 4100, base_cents: 2000, is_estimate: false })
    expect(await db.expenses.count()).toBe(1)

    await deleteExpense(FUEL, driver)
    expect((await db.expenses.get(FUEL))?.deleted_at).not.toBeNull()
    expect((await loadTrip(TRIP, { showMoney: false }))?.summary.tripCostBaseCents).toBe(0)

    await settle()
    expect(server.calls.map((c) => c.name)).toEqual(['add_trip_expense', 'delete_expense'])
  })

  it('a driver cannot change expenses after delivery; the office still can (FR-D10)', async () => {
    expect(expensesOpen('driver', 'on_the_road')).toBe(true)
    expect(expensesOpen('driver', 'delivered')).toBe(false)
    expect(expensesOpen('office', 'delivered')).toBe(true)
    expect(expensesOpen('owner', 'cancelled')).toBe(false)
    expect(expensesOpen('sales', 'scheduled')).toBe(false)

    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await setDeliveryStatus(TRIP, 'delivered', driver)
    const extra = { id: uuid(73), delivery_id: TRIP, category: 'other' as const, currency: 'USD' as const, amount_minor: 100, description: null }
    await expect(saveTripExpense(extra, driver)).rejects.toThrow('delivery_closed')
    await saveTripExpense(extra, office)
    expect((await loadTrip(TRIP, { showMoney: false }))?.summary.tripCostBaseCents).toBe(3433)
  })

  it('cancelling a scheduled trip puts the orders back in the waiting list, still reserved', async () => {
    await cancelDelivery(TRIP, office)
    expect((await db.deliveries.get(TRIP))?.status).toBe('cancelled')
    expect(await waitingInvoices()).toHaveLength(3)
    expect(await deliveryOfInvoice(I1)).toBeNull()
    expect((await db.products.get(CEMENT))?.reserved).toBe(110)
    expect((await loadTrip(TRIP, { showMoney: false }))?.expenses).toEqual([])
  })

  it('a trip that left cannot be cancelled', async () => {
    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await expect(cancelDelivery(TRIP, office)).rejects.toThrow('delivery_started')
  })
})

describe('an order that could not be dropped off (FR-D14, FR-D15)', () => {
  const F1 = uuid(81)
  const F2 = uuid(82)
  const report = (
    id: string,
    invoiceId: string,
    outcome: 'retry' | 'cancelled' = 'retry',
  ): Parameters<typeof markNotDelivered>[0] => ({
    id,
    delivery_id: TRIP,
    invoice_id: invoiceId,
    outcome,
    reason: 'not_there',
    note: null,
  })

  beforeEach(async () => {
    await createDelivery(plan, office)
    await settle()
    server.calls.length = 0
  })

  it('leaves the trip, stays reserved and waits for another truck; the rest is sold', async () => {
    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await markNotDelivered(report(F1, I1), { ...driver, name: 'Rith' })

    let trip = await loadTrip(TRIP, { showMoney: true })
    expect(trip?.stops.map((s) => s.customer_id)).toEqual([C2, C3])
    expect(trip?.summary.orders.map((o) => o.invoiceId).sort()).toEqual([I2, I3].sort())
    // The whole trip cost is carried by what was delivered.
    expect(trip?.summary.orders.reduce((sum, o) => sum + o.allocBaseCents, 0)).toBe(3333)
    expect(trip?.failures).toMatchObject([{ invoice_id: I1, customer_name: 'One', failed_by_name: 'Rith' }])
    expect((await waitingInvoices()).map((i) => i.id)).toEqual([I1])
    expect(await waitingCount()).toBe(1)
    expect(await db.products.get(CEMENT)).toMatchObject({ on_hand: 1000, reserved: 110 })

    await setDeliveryStatus(TRIP, 'delivered', driver)
    expect(await db.products.get(CEMENT)).toMatchObject({ on_hand: 990, reserved: 100, available: 890 })
    trip = await loadTrip(TRIP, { showMoney: true })
    expect(trip?.stops.every((s) => s.dropped_at != null)).toBe(true)
    expect((await db.deliveryStops.get(S1))?.dropped_at).toBeNull() // nothing was dropped there

    await settle()
    expect(server.calls.map((c) => c.name)).toEqual([
      'set_delivery_status',
      'mark_not_delivered',
      'set_delivery_status',
    ])
    expect(server.calls[1]?.args.p_payload).toMatchObject({ id: F1, invoice_id: I1, outcome: 'retry' })

    // It can go on another truck, which settles the report.
    expect((await openFailures()).has(I1)).toBe(true)
    await createDelivery(
      { ...plan, id: uuid(62), invoice_ids: [I1], stops: [{ id: uuid(34), customer_id: C1 }], expenses: [] },
      office,
    )
    expect((await openFailures()).size).toBe(0)
    // The first trip still shows what came back, and no empty stop.
    trip = await loadTrip(TRIP, { showMoney: true })
    expect(trip?.failures).toHaveLength(1)
    expect(trip?.stops.map((s) => s.customer_id)).toEqual([C2, C3])
  })

  it('cancelled: not counted as waiting, and the owner can void it', async () => {
    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await expect(voidInvoice({ invoice_id: I1, reason: 'x' })).rejects.toThrow('invoice_on_delivery')
    await markNotDelivered(report(F1, I1, 'cancelled'), driver)
    expect((await openFailures()).get(I1)?.outcome).toBe('cancelled')
    expect(await waitingCount()).toBe(0)

    await voidInvoice({ invoice_id: I1, reason: 'Customer cancelled' })
    expect((await openFailures()).size).toBe(0)
    expect(await db.products.get(CEMENT)).toMatchObject({ on_hand: 1000, reserved: 10, available: 990 })
    await expect(undoNotDelivered(F1, driver)).rejects.toThrow('invoice_void')
  })

  it('can be undone while the truck is on the road, unless it is on another truck', async () => {
    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await markNotDelivered(report(F1, I1), driver)
    await undoNotDelivered(F1, driver)
    await undoNotDelivered(F1, driver) // nothing more to queue
    expect((await loadTrip(TRIP, { showMoney: false }))?.stops).toHaveLength(3)
    expect((await loadTrip(TRIP, { showMoney: false }))?.failures).toEqual([])
    expect(await waitingInvoices()).toEqual([])

    await markNotDelivered(report(F2, I1), driver)
    await createDelivery(
      { ...plan, id: uuid(62), invoice_ids: [I1], stops: [{ id: uuid(34), customer_id: C1 }], expenses: [] },
      office,
    )
    await expect(undoNotDelivered(F2, driver)).rejects.toThrow('invoice_on_delivery')
    await settle()
    expect(server.calls.filter((c) => c.name === 'undo_not_delivered')).toHaveLength(1)
  })

  it('keeps reordering stops after one came back: the server still gets every stop', async () => {
    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await markNotDelivered(report(F1, I1), driver)
    await reorderStops(TRIP, [C3, C2], driver)
    expect((await loadTrip(TRIP, { showMoney: false }))?.stops.map((s) => s.customer_id)).toEqual([C3, C2])
    await settle()
    expect(server.calls.at(-1)?.args).toMatchObject({ p_customer_ids: [C3, C2, C1] })
  })

  it('checks who, when and why', async () => {
    await expect(markNotDelivered(report(F1, I1), driver)).rejects.toThrow('trip_not_on_the_road')
    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await expect(markNotDelivered(report(F1, I1), { id: OTHER_DRIVER, role: 'driver' })).rejects.toThrow('forbidden')
    await expect(markNotDelivered(report(F1, I1), { id: uuid(98), role: 'sales' })).rejects.toThrow('forbidden')
    await expect(markNotDelivered({ ...report(F1, I1), reason: 'other', note: ' ' }, driver)).rejects.toThrow()
    await markNotDelivered(report(F1, I1), driver)
    await expect(markNotDelivered(report(F2, I1), driver)).rejects.toThrow('invoice_not_on_trip')
  })

  it('a report the server refused disappears again when it is discarded', async () => {
    await setDeliveryStatus(TRIP, 'on_the_road', driver)
    await settle()
    server.rpcResults.push({ ok: false, transient: false, message: 'trip_not_on_the_road' })
    await markNotDelivered(report(F1, I1), driver)
    await settle()
    const failed = await db.outbox.where('status').equals('failed').first()
    expect(failed?.rpc).toBe('mark_not_delivered')
    await discardCommand(failed?.seq ?? -1)
    expect(await db.deliveryFailures.count()).toBe(0)
  })
})

describe('planning helpers', () => {
  it('loadByProduct totals quantities, heaviest first (FR-D3)', () => {
    const products = new Map([[CEMENT, cement], [SAND, sand]])
    const load = loadByProduct(
      [
        { product_id: CEMENT, qty: 100 },
        { product_id: SAND, qty: 2 },
        { product_id: CEMENT, qty: 10 },
        { product_id: SAND, qty: 1.5 },
      ],
      products,
    )
    expect(load.map((item) => [item.product.id, item.qty])).toEqual([[CEMENT, 110], [SAND, 3.5]])
  })

  it('stopOrder keeps the arranged order, adds new customers last, drops unticked ones', () => {
    expect(stopOrder([], ['a', 'b', 'a'])).toEqual(['a', 'b'])
    expect(stopOrder(['b', 'a'], ['a', 'b', 'c'])).toEqual(['b', 'a', 'c'])
    expect(stopOrder(['b', 'a', 'c'], ['c', 'a'])).toEqual(['a', 'c'])
  })

  it('moveItem swaps neighbours and ignores the edges', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c'])
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b'])
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c'])
    expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c'])
  })
})
