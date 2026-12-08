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
  await db.outbox.update(seq, { status: 'pending', lastError: null })
  void syncNow()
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
