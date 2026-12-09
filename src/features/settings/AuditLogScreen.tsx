import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePermissions } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { db } from '@/lib/db/schema'
import { cn } from '@/lib/utils'
import {
  AUDIT_FILTERS,
  AUDIT_PAGE,
  changedFields,
  entrySubject,
  fetchAudit,
  rowFacts,
  type AuditAction,
  type AuditEntry,
  type AuditError,
  type AuditFilter,
} from './audit'

const ACTION_TONE: Record<AuditAction, string> = {
  insert: 'bg-emerald-100 text-emerald-900',
  update: 'bg-blue-100 text-blue-900',
  delete: 'bg-red-100 text-red-900',
}

/** Who changed what and when (NFR-4). Owner only; read online, newest first. */
export function AuditLogScreen() {
  const { t, i18n } = useTranslation()
  const { canSetRate: isOwner } = usePermissions()
  const [filter, setFilter] = useState<AuditFilter>('all')
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'done'>('loading')
  const [error, setError] = useState<AuditError | null>(null)
  const staff = useLiveQuery(async () => new Map((await db.staff.toArray()).map((s) => [s.id, s.full_name])), [])

  const load = useCallback(async (which: AuditFilter, after: AuditEntry[]): Promise<void> => {
    setState('loading')
    setError(null)
    const result = await fetchAudit(which, after.at(-1)?.id ?? null)
    if (!result.ok) {
      setError(result.error)
      setState('ready')
      return
    }
    setEntries([...after, ...result.entries])
    setState(result.entries.length < AUDIT_PAGE ? 'done' : 'ready')
  }, [])

  useEffect(() => {
    if (!isOwner) return
    // Fetch on open and when the filter changes; the log is not cached on the device.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(filter, [])
  }, [isOwner, filter, load])

  if (!isOwner) {
    return (
      <>
        <PageHeader title={t('audit.title')} backTo="/settings" />
        <p className="p-6 text-center text-slate-600">{t('audit.notAllowed')}</p>
      </>
    )
  }

  const when = (at: string): string =>
    new Date(at).toLocaleString(i18n.language === 'km' ? 'km-KH' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })
  const who = (actor: string | null): string => (actor ? (staff?.get(actor) || t('audit.unknownUser')) : t('audit.system'))

  return (
    <>
      <PageHeader title={t('audit.title')} backTo="/settings" />
      <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
        <Chips<AuditFilter>
          scroll
          label={t('audit.filter')}
          value={filter}
          onChange={(next) => {
            setEntries([])
            setFilter(next)
          }}
          options={AUDIT_FILTERS.map((value) => ({ value, label: t(`audit.group.${value}`) }))}
        />

        {error && (
          <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            <p>{t(`audit.error.${error}`)}</p>
            <Button variant="secondary" className="mt-2" onClick={() => void load(filter, entries)}>
              {t('sync.retry')}
            </Button>
          </div>
        )}

        {entries.length > 0 && (
          <ul aria-label={t('audit.title')} className="divide-y divide-slate-100 rounded-2xl bg-white shadow-sm">
            {entries.map((entry) => {
              const details = entry.action === 'update' ? changedFields(entry) : rowFacts(entry)
              return (
                <li key={entry.id} className="px-4 py-3">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-slate-900">
                    <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', ACTION_TONE[entry.action])}>
                      {t(`audit.action.${entry.action}`)}
                    </span>
                    <span className="font-medium">
                      {t(`audit.table.${entry.table_name}`, { defaultValue: entry.table_name })}
                    </span>
                    <span className="min-w-0 truncate text-slate-700">{entrySubject(entry)}</span>
                  </p>
                  <p className="text-sm text-slate-600">
                    {when(entry.at)} · {who(entry.actor)}
                  </p>
                  {details.length > 0 && (
                    <details className="mt-1">
                      <summary className="min-h-11 cursor-pointer content-center text-sm font-medium text-teal-800">
                        {entry.action === 'update'
                          ? t('audit.changed', { fields: details.map((d) => d.field).join(', ') })
                          : t('audit.details')}
                      </summary>
                      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                        {details.map((detail) => (
                          <div key={detail.field} className="contents">
                            <dt className="text-slate-600">{detail.field}</dt>
                            <dd className="min-w-0 break-words text-slate-900">
                              {entry.action === 'update' ? `${detail.from} → ${detail.to}` : detail.to}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        {state === 'loading' && (
          <p role="status" className="py-4 text-center text-slate-600">
            {t('common.loading')}
          </p>
        )}
        {state !== 'loading' && entries.length === 0 && !error && (
          <p className="py-6 text-center text-slate-600">{t('audit.empty')}</p>
        )}
        {state === 'ready' && entries.length > 0 && !error && (
          <Button variant="secondary" className="w-full" onClick={() => void load(filter, entries)}>
            {t('audit.more')}
          </Button>
        )}
      </div>
    </>
  )
}
