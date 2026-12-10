import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { dependentCount, discardCommand, retryAllFailed, retryCommand, skipCommand } from '@/lib/db/outbox'
import { db, type OutboxEntry } from '@/lib/db/schema'
import { syncNow } from '@/lib/db/sync'
import { useSyncState } from '@/lib/hooks'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

/**
 * Every change still on this device (NFR-1): what is waiting, what failed and why, with
 * retry / skip / discard so the user can unblock the queue themselves.
 */
export function SyncScreen() {
  const { t, i18n } = useTranslation()
  const sync = useSyncState()
  const outbox = useLiveQuery(() => db.outbox.orderBy('seq').toArray())
  const [reconnect, setReconnect] = useState<'idle' | 'busy' | 'failed'>('idle')

  const failed = outbox?.filter((entry) => entry.status === 'failed') ?? []
  const pending = outbox?.filter((entry) => entry.status === 'pending') ?? []
  // The queue is sent oldest first: when the first waiting change has an error, it holds the rest.
  const head = pending[0]
  const blocked = head && head.attempts > 0 && head.lastError != null ? head : undefined
  // Skipping only helps when this command is the problem, not the connection or the sign-in.
  const stuck = blocked && blocked.lastErrorReason !== 'network' && blocked.lastErrorReason !== 'auth' ? blocked : undefined

  const onReconnect = async (): Promise<void> => {
    setReconnect('busy')
    const { error } = await supabase.auth.refreshSession()
    setReconnect(error ? 'failed' : 'idle')
    if (!error) void syncNow()
  }

  const when = (at: number): string =>
    new Date(at).toLocaleString(i18n.language === 'km' ? 'km-KH' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })

  return (
    <>
      <PageHeader title={t('sync.title')} backTo="/settings" />
      <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
        <section className="rounded-2xl bg-white p-4 shadow-sm">
          <p role="status" className="text-base text-slate-700">
            {sync.status === 'syncing'
              ? t('sync.syncing')
              : sync.status === 'offline'
                ? t('sync.offline')
                : outbox && outbox.length === 0
                  ? t('sync.empty')
                  : t('sync.pendingCount', { count: pending.length })}
          </p>
          {blocked?.lastErrorReason === 'auth' && (
            <div role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              <p>{t('sync.authHint')}</p>
              {reconnect === 'failed' && <p className="mt-1 font-medium">{t('sync.reconnectFailed')}</p>}
              <Button
                variant="secondary"
                className="mt-2 w-full"
                disabled={reconnect === 'busy'}
                onClick={() => void onReconnect()}
              >
                {t('sync.reconnect')}
              </Button>
            </div>
          )}
          <Button
            variant="secondary"
            className="mt-3 w-full"
            disabled={sync.status === 'syncing'}
            onClick={() => void syncNow()}
          >
            {t('sync.syncNow')}
          </Button>
        </section>

        {failed.length > 0 && (
          <section aria-labelledby="sync-failed" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 id="sync-failed" className="text-base font-semibold text-red-800">
                {t('sync.failedTitle')} ({failed.length})
              </h2>
              {failed.length > 1 && (
                <Button variant="ghost" onClick={() => void retryAllFailed()}>
                  {t('sync.retryAll')}
                </Button>
              )}
            </div>
            <ul className="flex flex-col gap-2">
              {failed.map((entry) => (
                <EntryRow key={entry.seq} entry={entry} when={when} busy={false} />
              ))}
            </ul>
          </section>
        )}

        {pending.length > 0 && (
          <section aria-labelledby="sync-pending" className="flex flex-col gap-2">
            <h2 id="sync-pending" className="text-base font-semibold text-slate-900">
              {t('sync.queueTitle')} ({pending.length})
            </h2>
            <ul className="flex flex-col gap-2">
              {pending.map((entry) => (
                <EntryRow
                  key={entry.seq}
                  entry={entry}
                  when={when}
                  stuck={entry === stuck}
                  busy={sync.status === 'syncing'}
                />
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  )
}

function EntryRow({
  entry,
  when,
  stuck = false,
  busy,
}: {
  entry: OutboxEntry
  when: (at: number) => string
  stuck?: boolean
  /** A sync is running: it may be sending this very command, so do not discard it now. */
  busy: boolean
}) {
  const { t } = useTranslation()
  const [confirm, setConfirm] = useState<{ dependents: number } | null>(null)
  const isFailed = entry.status === 'failed'

  const askDiscard = async (): Promise<void> => {
    setConfirm({ dependents: await dependentCount(entry.seq) })
  }

  return (
    <li
      className={cn(
        'rounded-xl border p-3',
        isFailed ? 'border-red-200 bg-red-50' : stuck ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white',
      )}
    >
      <p className="text-base font-medium text-slate-900">
        {t(`sync.command.${entry.rpc}`, { defaultValue: entry.rpc })}
        {entry.label ? ` · ${entry.label}` : ''}
      </p>
      <p className="text-sm text-slate-600">
        {t('sync.savedAt', { time: when(entry.createdAt) })}
        {entry.attempts > 0 && ` · ${t('sync.attempts', { count: entry.attempts })}`}
      </p>
      {entry.lastError != null && (
        <p className={cn('mt-1 text-sm', isFailed ? 'text-red-800' : 'text-amber-900')}>
          {entry.lastErrorReason && entry.lastErrorReason !== 'rejected' && (
            <span className="font-medium">{t(`sync.reason.${entry.lastErrorReason}`)}: </span>
          )}
          {t(`errors.${entry.lastError}`, { defaultValue: entry.lastError })}
        </p>
      )}
      {stuck && <p className="mt-1 text-sm text-amber-900">{t('sync.stuck')}</p>}

      {confirm ? (
        <div role="alert" className="mt-2 rounded-lg bg-white p-3 text-sm text-slate-800">
          <p>{t('sync.discardConfirm')}</p>
          {confirm.dependents > 0 && (
            <p className="mt-1 font-medium text-red-800">
              {t('sync.discardDependents', { count: confirm.dependents })}
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setConfirm(null)}>
              {t('sync.cancel')}
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              disabled={busy}
              onClick={() => void discardCommand(entry.seq)}
            >
              {t('sync.discard')}
            </Button>
          </div>
        </div>
      ) : (
        (isFailed || stuck) && (
          <div className="mt-2 flex gap-2">
            {isFailed ? (
              <Button variant="secondary" className="flex-1" onClick={() => void retryCommand(entry.seq)}>
                {t('sync.retry')}
              </Button>
            ) : (
              <Button variant="secondary" className="flex-1" onClick={() => void skipCommand(entry.seq)}>
                {t('sync.skip')}
              </Button>
            )}
            <Button variant="ghost" className="flex-1 text-red-800" disabled={busy && !isFailed} onClick={() => void askDiscard()}>
              {t('sync.discard')}
            </Button>
          </div>
        )
      )}
    </li>
  )
}
