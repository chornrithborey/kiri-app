import { z } from 'zod'
import { businessToday } from '@/lib/dates'
import { toBaseCents } from '@/lib/money'
import { subQty } from '@/lib/qty'
import { newId } from '@/lib/utils'
import { enqueue } from '../outbox'
import { rateOn } from '../rates'
import {
  db,
  TRIP_EXPENSE_CATEGORIES,
  FAILURE_REASONS,
  type AppRole,
  type DeliveryStatus,
  type LocalDelivery,
  type LocalDeliveryFailure,
  type LocalDeliveryStop,
  type LocalExpense,
  type LocalTripLine,
} from '../schema'
import { readSettings } from '../settings'
import { syncNow } from '../sync'

const currency = z.enum(['USD', 'KHR'])

/** Who is acting; mirrors the role checks in the RPCs so offline use fails the same way. */
export interface Actor {
  id: string | null
  role: AppRole | null
}

/** Mirrors SQL lock_delivery(): owner and office on any trip, a driver on their own. */
function assertCanRun(actor: Actor, delivery: LocalDelivery, driverOk = true): void {
  const office = actor.role === 'owner' || actor.role === 'office'
  const ownDriver = driverOk && actor.role === 'driver' && delivery.driver_id === actor.id
  if (!office && !ownDriver) throw new Error('forbidden')
}

/** Mirrors SQL assert_expenses_open() (FR-D10). */
export function expensesOpen(role: AppRole | null, status: DeliveryStatus): boolean {
  if (status === 'cancelled') return false
  if (role === 'driver') return status === 'scheduled' || status === 'on_the_road'
  return role === 'owner' || role === 'office'
}

async function getDelivery(id: string): Promise<LocalDelivery> {
  const delivery = await db.deliveries.get(id)
  if (!delivery) throw new Error('delivery_not_found')
  return delivery
}

const label = (delivery: LocalDelivery): string => delivery.number ?? delivery.driver_name

// ---------------------------------------------------------------------------
// create_delivery (FR-D1..D6) — owner, office
// ---------------------------------------------------------------------------
export const tripExpenseInputSchema = z.object({
  id: z.uuid(),
  category: z.enum(TRIP_EXPENSE_CATEGORIES),
  currency,
  amount_minor: z.number().int().positive(),
  description: z.string().trim().min(1).max(200).nullable(),
})
export type TripExpenseInput = z.infer<typeof tripExpenseInputSchema>

export const deliveryInputSchema = z.object({
  id: z.uuid(),
  delivery_date: z.iso.date(),
  truck_id: z.uuid(),
  driver_id: z.uuid(),
  destination_province: z.string().min(1).nullable(),
  invoice_ids: z.array(z.uuid()).min(1),
  /** One stop per customer, in drop-off order. */
  stops: z.array(z.object({ id: z.uuid(), customer_id: z.uuid() })).min(1),
  /** Planned trip costs; saved as estimates. */
  expenses: z.array(tripExpenseInputSchema),
})
export type DeliveryInput = z.infer<typeof deliveryInputSchema>

async function buildExpense(
  deliveryId: string,
  input: TripExpenseInput,
  isEstimate: boolean,
  now: string,
  /** Business day of the expense; defaults to the day it is logged. */
  expenseDate?: string,
): Promise<LocalExpense> {
  const { khrRoundingStep: step } = await readSettings()
  if (input.currency === 'KHR' && input.amount_minor % step !== 0) throw new Error('khr_amount_step')
  const date = expenseDate ?? businessToday(new Date(now))
  // The expense keeps the rate in force on its date.
  const rate = await rateOn(date)
  if (rate == null) throw new Error('no_exchange_rate')
  return {
    id: input.id,
    expense_date: date,
    category: input.category,
    overhead_kind: null,
    delivery_id: deliveryId,
    description: input.description,
    currency: input.currency,
    amount_minor: input.amount_minor,
    fx_rate: rate,
    base_cents: toBaseCents(input.amount_minor, input.currency, rate),
    is_estimate: isEstimate,
    deleted_at: null,
    updated_at: now,
    pending: 1,
  }
}

/** Date of the costs planned with a trip: the trip day if it is in the past, else today. */
export function tripExpenseDate(deliveryDate: string, now: string = new Date().toISOString()): string {
  const today = businessToday(new Date(now))
  return deliveryDate < today ? deliveryDate : today
}

/**
 * Plan a delivery on this device and queue it for the server. The trip has no number until
 * the server assigns one.
 */
export async function createDelivery(input: DeliveryInput, actor: Actor): Promise<string> {
  const payload = deliveryInputSchema.parse(input)
  if (actor.role !== 'owner' && actor.role !== 'office') throw new Error('forbidden')
  const key = newId()
  const now = new Date().toISOString()
  // Planned costs of a trip in the past are dated on the trip day (as create_delivery does,
  // 0011_backdated_delivery.sql); otherwise on the day they are logged.
  const expenseDate = tripExpenseDate(payload.delivery_date, now)
  const expenses = await Promise.all(
    payload.expenses.map((e) => buildExpense(payload.id, e, true, now, expenseDate)),
  )

  await db.transaction(
    'rw',
    [db.deliveries, db.deliveryStops, db.tripLines, db.expenses, db.invoices, db.invoiceLines,
     db.customers, db.staff, db.trucks, db.outbox],
    async () => {
      const [driver, truck] = await Promise.all([db.staff.get(payload.driver_id), db.trucks.get(payload.truck_id)])
      if (!driver || driver.role !== 'driver' || !driver.active) throw new Error('driver_not_found')
      if (!truck || !truck.active) throw new Error('truck_not_found')

      const customerIds = new Set<string>()
      const lines: LocalTripLine[] = []
      for (const invoiceId of payload.invoice_ids) {
        const invoice = await db.invoices.get(invoiceId)
        if (!invoice) throw new Error('invoice_not_found')
        if (invoice.status === 'void') throw new Error('invoice_void')
        const riding = await db.tripLines.where('invoice_id').equals(invoiceId).filter((l) => l.active).count()
        if (riding > 0) throw new Error('invoice_on_delivery')
        customerIds.add(invoice.customer_id)

        for (const line of await db.invoiceLines.where('invoice_id').equals(invoiceId).toArray()) {
          lines.push({
            line_id: line.id,
            delivery_id: payload.id,
            invoice_id: invoiceId,
            invoice_number: invoice.number,
            customer_id: invoice.customer_id,
            product_id: line.product_id,
            qty: line.qty,
            sort: line.sort,
            active: true,
            unit_cost: line.unit_cost_snapshot,
            updated_at: now,
          })
        }
      }

      // FR-D5: the stops must be exactly the customers of the chosen orders.
      const stopCustomers = new Set(payload.stops.map((s) => s.customer_id))
      if (stopCustomers.size !== payload.stops.length || stopCustomers.size !== customerIds.size
          || [...customerIds].some((id) => !stopCustomers.has(id))) {
        throw new Error('invalid_stops')
      }
      const stops: LocalDeliveryStop[] = []
      for (const [index, stop] of payload.stops.entries()) {
        const customer = await db.customers.get(stop.customer_id)
        stops.push({
          id: stop.id,
          delivery_id: payload.id,
          customer_id: stop.customer_id,
          seq: index + 1,
          dropped_at: null,
          updated_at: now,
          customer_name: customer?.name ?? '',
          customer_phone: customer?.phone ?? null,
          customer_site: customer?.site ?? null,
          customer_province: customer?.province_code ?? null,
        })
      }

      await db.deliveries.add({
        id: payload.id,
        number: null, // assigned by the server only
        delivery_date: payload.delivery_date,
        truck_id: payload.truck_id,
        driver_id: payload.driver_id,
        driver_name: driver.full_name,
        // FR-D4: defaults to the province of the last stop's customer.
        destination_province:
          payload.destination_province ?? stops[stops.length - 1]?.customer_province ?? null,
        status: 'scheduled',
        started_at: null,
        delivered_at: null,
        created_at: now,
        updated_at: now,
        pending: 1,
      })
      await db.deliveryStops.bulkAdd(stops)
      await db.tripLines.bulkPut(lines)
      await db.expenses.bulkAdd(expenses)

      await enqueue({
        id: key,
        rpc: 'create_delivery',
        args: { p_idempotency_key: key, p_payload: payload },
        table: 'deliveries',
        rowId: payload.id,
        created: true,
        label: driver.full_name,
        createdRows: [
          { table: 'deliveryStops', ids: stops.map((s) => s.id) },
          { table: 'tripLines', ids: lines.map((l) => l.line_id) },
          { table: 'expenses', ids: expenses.map((e) => e.id) },
        ],
      })
    },
  )
  void syncNow()
  return payload.id
}

// ---------------------------------------------------------------------------
// set_delivery_status (FR-D8, FR-S6) — owner, office, driver on own trips
// ---------------------------------------------------------------------------
const NEXT_STATUS: Partial<Record<DeliveryStatus, DeliveryStatus>> = {
  scheduled: 'on_the_road',
  on_the_road: 'delivered',
}

/** Start the trip, or mark it delivered. Works offline; the time of the tap is kept. */
export async function setDeliveryStatus(
  deliveryId: string,
  status: 'on_the_road' | 'delivered',
  actor: Actor,
): Promise<void> {
  const now = new Date().toISOString()

  await db.transaction(
    'rw',
    [db.deliveries, db.deliveryStops, db.tripLines, db.products, db.outbox],
    async () => {
      const delivery = await getDelivery(deliveryId)
      assertCanRun(actor, delivery)
      if (delivery.status === status) return
      if (NEXT_STATUS[delivery.status] !== status) throw new Error('invalid_status_change')

      if (status === 'on_the_road') {
        await db.deliveries.update(deliveryId, { status, started_at: now, pending: 1 })
      } else {
        // Delivered (decision D1): stock leaves, the reservation is released, open stops close.
        const lines = await db.tripLines.where('delivery_id').equals(deliveryId).filter((l) => l.active).toArray()
        for (const line of lines) {
          const product = await db.products.get(line.product_id)
          if (!product) continue
          const onHand = subQty(product.on_hand, line.qty)
          const reserved = Math.max(subQty(product.reserved, line.qty), 0)
          const available = subQty(onHand, reserved)
          await db.products.update(product.id, {
            on_hand: onHand,
            reserved,
            available,
            is_low: product.active && available < product.reorder_level,
            pending: 1,
          })
        }
        // Stops whose orders all came back stay open: nothing was dropped there.
        const loaded = new Set(lines.map((line) => line.customer_id))
        await db.deliveryStops
          .where('delivery_id')
          .equals(deliveryId)
          .filter((s) => s.dropped_at == null && loaded.has(s.customer_id))
          .modify({ dropped_at: now })
        await db.deliveries.update(deliveryId, { status, delivered_at: now, pending: 1 })
      }

      await enqueue({
        id: newId(), // the RPC is a no-op when the trip already has the status
        rpc: 'set_delivery_status',
        args: { p_delivery_id: deliveryId, p_status: status, p_at: now },
        table: 'deliveries',
        rowId: deliveryId,
        created: false,
        label: label(delivery),
      })
    },
  )
  void syncNow()
}

// ---------------------------------------------------------------------------
// mark_stop_dropped (FR-D9) — only while on the road
// ---------------------------------------------------------------------------
export async function markStopDropped(stopId: string, dropped: boolean, actor: Actor): Promise<void> {
  const now = new Date().toISOString()

  await db.transaction('rw', [db.deliveries, db.deliveryStops, db.outbox], async () => {
    const stop = await db.deliveryStops.get(stopId)
    if (!stop) throw new Error('delivery_not_found')
    const delivery = await getDelivery(stop.delivery_id)
    assertCanRun(actor, delivery)
    if (delivery.status !== 'on_the_road') throw new Error('trip_not_on_the_road')

    await db.deliveryStops.update(stopId, { dropped_at: dropped ? (stop.dropped_at ?? now) : null })
    await enqueue({
      id: newId(),
      rpc: 'mark_stop_dropped',
      args: { p_stop_id: stopId, p_dropped: dropped, p_at: now },
      table: 'deliveries',
      rowId: delivery.id,
      created: false,
      label: stop.customer_name || label(delivery),
    })
  })
  void syncNow()
}

// ---------------------------------------------------------------------------
// mark_not_delivered / undo_not_delivered (FR-D14) — only while on the road
// ---------------------------------------------------------------------------
export const notDeliveredSchema = z
  .object({
    id: z.uuid(),
    delivery_id: z.uuid(),
    invoice_id: z.uuid(),
    outcome: z.enum(['retry', 'cancelled']),
    reason: z.enum(FAILURE_REASONS),
    note: z.string().trim().max(200).nullable(),
  })
  .refine((v) => v.reason !== 'other' || Boolean(v.note), { message: 'reason_required' })
export type NotDeliveredInput = z.infer<typeof notDeliveredSchema>

/**
 * Take an order off the trip because it could not be dropped off. It waits for another truck,
 * or for the owner to void it. Stock is untouched: the goods never left it in the books, and
 * they stay reserved.
 */
export async function markNotDelivered(
  input: NotDeliveredInput,
  actor: Actor & { name?: string | null },
): Promise<void> {
  const payload = notDeliveredSchema.parse(input)
  const key = newId()
  const now = new Date().toISOString()

  await db.transaction('rw', [db.deliveries, db.tripLines, db.deliveryStops, db.deliveryFailures, db.outbox], async () => {
    const delivery = await getDelivery(payload.delivery_id)
    assertCanRun(actor, delivery)
    if (delivery.status !== 'on_the_road') throw new Error('trip_not_on_the_road')

    const riding = await db.tripLines
      .where('invoice_id')
      .equals(payload.invoice_id)
      .filter((l) => l.active && l.delivery_id === delivery.id)
      .toArray()
    const first = riding[0]
    if (!first) throw new Error('invoice_not_on_trip')
    const stop = await db.deliveryStops
      .where('delivery_id')
      .equals(delivery.id)
      .filter((s) => s.customer_id === first.customer_id)
      .first()

    for (const line of riding) await db.tripLines.update(line.line_id, { active: false })
    const failure: LocalDeliveryFailure = {
      ...payload,
      invoice_number: first.invoice_number,
      customer_id: first.customer_id,
      customer_name: stop?.customer_name ?? '',
      failed_at: now,
      failed_by_name: actor.name ?? null,
      undone_at: null,
      updated_at: now,
      pending: 1,
    }
    await db.deliveryFailures.put(failure)

    await enqueue({
      id: key,
      rpc: 'mark_not_delivered',
      args: { p_idempotency_key: key, p_payload: { ...payload, failed_at: now } },
      table: 'deliveries',
      rowId: delivery.id,
      created: false,
      label: failure.customer_name || label(delivery),
      createdRows: [{ table: 'deliveryFailures', ids: [failure.id] }],
    })
  })
  void syncNow()
}

/** Put an order reported by mistake back on the truck. */
export async function undoNotDelivered(failureId: string, actor: Actor): Promise<void> {
  const now = new Date().toISOString()

  await db.transaction('rw', [db.deliveries, db.tripLines, db.deliveryFailures, db.invoices, db.outbox], async () => {
    const failure = await db.deliveryFailures.get(failureId)
    if (!failure) throw new Error('delivery_not_found')
    const delivery = await getDelivery(failure.delivery_id)
    assertCanRun(actor, delivery)
    if (failure.undone_at != null) return
    if (delivery.status !== 'on_the_road') throw new Error('trip_not_on_the_road')
    if ((await db.invoices.get(failure.invoice_id))?.status === 'void') throw new Error('invoice_void')

    const lines = await db.tripLines.where('invoice_id').equals(failure.invoice_id).toArray()
    if (lines.some((l) => l.active || l.delivery_id !== delivery.id)) throw new Error('invoice_on_delivery')
    for (const line of lines) await db.tripLines.update(line.line_id, { active: true })
    await db.deliveryFailures.update(failureId, { undone_at: now, pending: 1 })

    await enqueue({
      id: newId(), // undoing twice is a no-op on the server
      rpc: 'undo_not_delivered',
      args: { p_failure_id: failureId },
      table: 'deliveries',
      rowId: delivery.id,
      created: false,
      label: failure.customer_name || label(delivery),
    })
  })
  void syncNow()
}

// ---------------------------------------------------------------------------
// reorder_stops (FR-D5)
// ---------------------------------------------------------------------------
export async function reorderStops(deliveryId: string, shownIds: string[], actor: Actor): Promise<void> {
  await db.transaction('rw', [db.deliveries, db.deliveryStops, db.tripLines, db.outbox], async () => {
    const delivery = await getDelivery(deliveryId)
    assertCanRun(actor, delivery)
    if (delivery.status !== 'scheduled' && delivery.status !== 'on_the_road') throw new Error('delivery_closed')

    const stops = await db.deliveryStops.where('delivery_id').equals(deliveryId).toArray()
    // Stops whose orders all came back are not on the screen; the server wants every stop, so
    // they go last.
    const loaded = new Set(
      (await db.tripLines.where('delivery_id').equals(deliveryId).filter((l) => l.active).toArray()).map(
        (line) => line.customer_id,
      ),
    )
    const hidden = stops
      .sort((a, b) => a.seq - b.seq)
      .map((s) => s.customer_id)
      .filter((id) => !loaded.has(id) && !shownIds.includes(id))
    const customerIds = [...shownIds, ...hidden]
    const order = new Map(customerIds.map((id, index) => [id, index + 1]))
    if (order.size !== customerIds.length || order.size !== stops.length
        || stops.some((s) => !order.has(s.customer_id))) {
      throw new Error('invalid_stops')
    }
    for (const stop of stops) {
      await db.deliveryStops.update(stop.id, { seq: order.get(stop.customer_id) ?? stop.seq })
    }
    await enqueue({
      id: newId(),
      rpc: 'reorder_stops',
      args: { p_delivery_id: deliveryId, p_customer_ids: customerIds },
      table: 'deliveries',
      rowId: deliveryId,
      created: false,
      label: label(delivery),
    })
  })
  void syncNow()
}

// ---------------------------------------------------------------------------
// set_delivery_destination (FR-D11) — until delivered
// ---------------------------------------------------------------------------
export async function setDeliveryDestination(deliveryId: string, province: string, actor: Actor): Promise<void> {
  await db.transaction('rw', [db.deliveries, db.outbox], async () => {
    const delivery = await getDelivery(deliveryId)
    assertCanRun(actor, delivery)
    if (delivery.status !== 'scheduled' && delivery.status !== 'on_the_road') throw new Error('delivery_closed')

    await db.deliveries.update(deliveryId, { destination_province: province, pending: 1 })
    await enqueue({
      id: newId(),
      rpc: 'set_delivery_destination',
      args: { p_delivery_id: deliveryId, p_province: province },
      table: 'deliveries',
      rowId: deliveryId,
      created: false,
      label: label(delivery),
    })
  })
  void syncNow()
}

// ---------------------------------------------------------------------------
// add_trip_expense / delete_expense (FR-D10) — USD or KHR, also while offline
// ---------------------------------------------------------------------------
export const saveTripExpenseSchema = tripExpenseInputSchema.extend({ delivery_id: z.uuid() })
export type SaveTripExpenseInput = z.infer<typeof saveTripExpenseSchema>

/** Log a trip expense, or change one (same id). A changed expense keeps its original rate. */
export async function saveTripExpense(input: SaveTripExpenseInput, actor: Actor): Promise<void> {
  const payload = saveTripExpenseSchema.parse(input)
  const key = newId()
  const now = new Date().toISOString()
  const fresh = await buildExpense(payload.delivery_id, payload, false, now)

  await db.transaction('rw', [db.deliveries, db.expenses, db.outbox], async () => {
    const delivery = await getDelivery(payload.delivery_id)
    assertCanRun(actor, delivery)
    if (!expensesOpen(actor.role, delivery.status)) throw new Error('delivery_closed')

    const existing = await db.expenses.get(payload.id)
    if (existing && (existing.delivery_id !== payload.delivery_id || existing.deleted_at != null)) {
      throw new Error('expense_not_found')
    }
    const row: LocalExpense = existing
      ? {
          ...existing,
          category: payload.category,
          currency: payload.currency,
          amount_minor: payload.amount_minor,
          base_cents: toBaseCents(payload.amount_minor, payload.currency, existing.fx_rate),
          description: payload.description,
          is_estimate: false,
          pending: 1,
        }
      : fresh
    await db.expenses.put(row)

    await enqueue({
      id: key,
      rpc: 'add_trip_expense',
      args: { p_idempotency_key: key, p_payload: { ...payload, expense_date: row.expense_date } },
      table: 'expenses',
      rowId: payload.id,
      created: !existing,
      label: label(delivery),
    })
  })
  void syncNow()
}

export async function deleteExpense(expenseId: string, actor: Actor): Promise<void> {
  const now = new Date().toISOString()

  await db.transaction('rw', [db.deliveries, db.expenses, db.outbox], async () => {
    const expense = await db.expenses.get(expenseId)
    if (!expense || expense.delivery_id == null) throw new Error('expense_not_found')
    const delivery = await getDelivery(expense.delivery_id)
    assertCanRun(actor, delivery)
    if (!expensesOpen(actor.role, delivery.status)) throw new Error('delivery_closed')
    if (expense.deleted_at != null) return

    await db.expenses.update(expenseId, { deleted_at: now, pending: 1 })
    await enqueue({
      id: newId(), // removing twice is a no-op on the server
      rpc: 'delete_expense',
      args: { p_id: expenseId },
      table: 'expenses',
      rowId: expenseId,
      created: false,
      label: label(delivery),
    })
  })
  void syncNow()
}

// ---------------------------------------------------------------------------
// cancel_delivery — owner, office; only before the truck leaves
// ---------------------------------------------------------------------------
export async function cancelDelivery(deliveryId: string, actor: Actor): Promise<void> {
  const now = new Date().toISOString()

  await db.transaction('rw', [db.deliveries, db.tripLines, db.expenses, db.outbox], async () => {
    const delivery = await getDelivery(deliveryId)
    assertCanRun(actor, delivery, false)
    if (delivery.status === 'cancelled') return
    if (delivery.status !== 'scheduled') throw new Error('delivery_started')

    await db.deliveries.update(deliveryId, { status: 'cancelled', pending: 1 })
    // The orders wait for a truck again (they stay reserved); the planned costs go.
    await db.tripLines.where('delivery_id').equals(deliveryId).modify({ active: false })
    await db.expenses
      .where('delivery_id')
      .equals(deliveryId)
      .filter((e) => e.deleted_at == null)
      .modify({ deleted_at: now })
    await enqueue({
      id: newId(),
      rpc: 'cancel_delivery',
      args: { p_delivery_id: deliveryId },
      table: 'deliveries',
      rowId: deliveryId,
      created: false,
      label: label(delivery),
    })
  })
  void syncNow()
}
