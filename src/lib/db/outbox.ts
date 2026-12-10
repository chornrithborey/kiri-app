import { db, type OutboxEntry } from './schema'
import { resetCursors, syncNow } from './sync'

export type NewOutboxEntry = Pick<
  OutboxEntry,
  'id' | 'rpc' | 'args' | 'table' | 'rowId' | 'created' | 'label' | 'createdRows'
>

/** Append a command. Call inside the same Dexie transaction as the optimistic write. */
export async function enqueue(entry: NewOutboxEntry): Promise<void> {
  await db.outbox.add({
    ...entry,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: Date.now(),
  })
}

/** Put a failed command back in the queue and sync. */
export async function retryCommand(seq: number): Promise<void> {
  await db.outbox.update(seq, { status: 'pending', attempts: 0, lastError: null, lastErrorReason: null })
  void syncNow()
}

/** Put every failed command back in the queue (oldest first) and sync. */
export async function retryAllFailed(): Promise<void> {
  await db.outbox
    .where('status')
    .equals('failed')
    .modify({ status: 'pending', attempts: 0, lastError: null, lastErrorReason: null })
  void syncNow()
}

/**
 * Set a waiting command aside (as failed) so the commands behind it can sync. Nothing is
 * lost: it stays on this device until the user retries or discards it.
 */
export async function skipCommand(seq: number): Promise<void> {
  const entry = await db.outbox.get(seq)
  if (!entry || entry.status !== 'pending') return
  await db.outbox.update(seq, { status: 'failed', lastError: entry.lastError ?? 'skipped' })
  void syncNow()
}

/**
 * Later queued commands that refer to the row this command changed (a payment on a new
 * invoice, a trip carrying it). They will likely fail too if this one is discarded.
 */
export async function dependentCount(seq: number): Promise<number> {
  const entry = await db.outbox.get(seq)
  if (!entry) return 0
  return db.outbox
    .filter((e) => e.seq > seq && (e.rowId === entry.rowId || JSON.stringify(e.args).includes(entry.rowId)))
    .count()
}

/**
 * Drop a command the server rejected and undo its local effect: rows the command created
 * are removed, and everything else (edited rows, stock figures, balances) is re-read from
 * the server on the next pull.
 */
export async function discardCommand(seq: number): Promise<void> {
  const entry = await db.outbox.get(seq)
  if (!entry) return

  await db.transaction('rw', db.tables, async () => {
    await db.outbox.delete(seq)
    const others = await db.outbox.filter((e) => e.rowId === entry.rowId).count()
    if (entry.created && others === 0) {
      await db.table(entry.table).delete(entry.rowId)
    }
    for (const rows of entry.createdRows ?? []) {
      await db.table(rows.table).bulkDelete(rows.ids)
    }
    await resetCursors()
  })
  void syncNow()
}
