import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronRight, FileUp, History, Truck, UsersRound } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { discardCommand, retryCommand } from '@/lib/db/outbox'
import { db, type ShortAction } from '@/lib/db/schema'
import { syncNow } from '@/lib/db/sync'
import { formatDate, businessToday } from '@/lib/dates'
import { useIsDesktop, useSettings, useStorageProtection, useSyncState } from '@/lib/hooks'
import { setLanguage, type Language } from '@/lib/i18n'
import { STALE_PENDING_MS } from '@/lib/storage'
import { supabase } from '@/lib/supabase'
import { useInstallPrompt } from './useInstallPrompt'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <h2 className="mb-3 text-base font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  )
}

export function SettingsScreen() {
  const { t, i18n } = useTranslation()
  const { profile, signOut } = useAuth()
  const { canPlanDeliveries, canSetRate: isOwner } = usePermissions()
  const settings = useSettings()
  const [settingsError, setSettingsError] = useState(false)

  // Decision D5: the owner chooses what a short supplier delivery does by default.
  const setShortAction = async (value: ShortAction): Promise<void> => {
    setSettingsError(false)
    const { error } = await supabase.from('app_settings').update({ default_short_action: value }).eq('id', true)
    if (error) setSettingsError(true)
    else void syncNow()
  }
  const truckCount = useLiveQuery(() => db.trucks.filter((truck) => truck.active).count()) ?? 0
  const isDesktop = useIsDesktop()
  const sync = useSyncState()
  const outbox = useLiveQuery(() => db.outbox.orderBy('seq').toArray()) ?? []
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const install = useInstallPrompt()

  const pending = outbox.filter((entry) => entry.status === 'pending')
  const storage = useStorageProtection()
  // Work that has waited a day exists only on this device: say so (storage can be cleared).
  const [openedAt] = useState(() => Date.now())
  const oldest = pending[0]?.createdAt
  const stale = oldest != null && openedAt - oldest > STALE_PENDING_MS
  const failed = outbox.filter((entry) => entry.status === 'failed')

  const statusText =
    sync.status === 'syncing'
      ? t('sync.syncing')
      : sync.status === 'offline'
        ? t('sync.offline')
        : sync.status === 'error'
          ? t('sync.error')
          : sync.lastSyncedAt
            ? t('sync.lastSynced', {
                time: new Date(sync.lastSyncedAt).toLocaleTimeString(i18n.language, {
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              })
            : t('sync.never')

  const onSignOut = (): void => {
    // Unsynced work only exists on this device; signing out would delete it.
    if (outbox.length > 0 && !confirmSignOut) {
      setConfirmSignOut(true)
      return
    }
    void signOut()
  }

  return (
    <>
      <PageHeader title={t('settings.title')} backTo={isDesktop ? undefined : '/'} />
      <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
        <Section title={t('settings.language')}>
          <Chips<Language>
            variant="segmented"
            label={t('settings.language')}
            value={i18n.language === 'km' ? 'km' : 'en'}
            onChange={setLanguage}
            options={[
              { value: 'en', label: 'English' },
              { value: 'km', label: 'ខ្មែរ' },
            ]}
          />
        </Section>

        {canPlanDeliveries && (
          <Section title={t('settings.business')}>
            <Link to="/settings/trucks" className="flex min-h-11 items-center gap-3 rounded-xl text-left">
              <Truck aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
              <span className="min-w-0 flex-1">
                <span className="block text-base font-medium text-slate-900">{t('trucks.title')}</span>
                <span className="block text-sm text-slate-600">{t('trucks.count', { count: truckCount })}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
            </Link>
            {isOwner && (
              <Link to="/settings/users" className="mt-2 flex min-h-11 items-center gap-3 rounded-xl text-left">
                <UsersRound aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-medium text-slate-900">{t('users.title')}</span>
                  <span className="block text-sm text-slate-600">{t('users.linkHint')}</span>
                </span>
                <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
              </Link>
            )}
            {isOwner && (
              <Link to="/settings/activity" className="mt-2 flex min-h-11 items-center gap-3 rounded-xl text-left">
                <History aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-medium text-slate-900">{t('audit.title')}</span>
                  <span className="block text-sm text-slate-600">{t('audit.linkHint')}</span>
                </span>
                <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
              </Link>
            )}
            <Link to="/settings/import" className="mt-2 flex min-h-11 items-center gap-3 rounded-xl text-left">
              <FileUp aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
              <span className="min-w-0 flex-1">
                <span className="block text-base font-medium text-slate-900">{t('import.title')}</span>
                <span className="block text-sm text-slate-600">{t('import.linkHint')}</span>
              </span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
            </Link>
            {isOwner && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <p className="mb-1.5 text-base font-medium text-slate-900">{t('settings.shortDelivery')}</p>
                <Chips<ShortAction>
                  variant="segmented"
                  label={t('settings.shortDelivery')}
                  value={settings.defaultShortAction}
                  onChange={(value) => void setShortAction(value)}
                  options={[
                    { value: 'backorder', label: t('purchasing.shortAction.backorder') },
                    { value: 'close_short', label: t('purchasing.shortAction.close_short') },
                  ]}
                />
                <p className="mt-1.5 text-sm text-slate-600">{t('settings.shortDeliveryHint')}</p>
                {settingsError && (
                  <p role="alert" className="mt-1.5 text-sm text-red-700">
                    {t('settings.saveFailed')}
                  </p>
                )}
              </div>
            )}
          </Section>
        )}

        <Section title={t('sync.title')}>
          <p role="status" className="text-base text-slate-700">
            {statusText}
          </p>
          <p className="mt-1 text-sm text-slate-600">{t('sync.pendingCount', { count: pending.length })}</p>
          {stale && oldest != null && (
            <p role="alert" className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              {t('sync.stale', { date: formatDate(businessToday(new Date(oldest)), i18n.language) })}
            </p>
          )}
          {storage === 'unprotected' && (
            <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t('sync.storageUnprotected')}</p>
          )}
          {storage === 'protected' && <p className="mt-1 text-sm text-slate-600">{t('sync.storageProtected')}</p>}

          {failed.length > 0 && (
            <div className="mt-3">
              <h3 className="text-sm font-semibold text-red-800">{t('sync.failedTitle')}</h3>
              <ul className="mt-2 flex flex-col gap-2">
                {failed.map((entry) => (
                  <li key={entry.seq} className="rounded-xl border border-red-200 bg-red-50 p-3">
                    <p className="text-base font-medium text-slate-900">
                      {t(`sync.command.${entry.rpc}`)} · {entry.label}
                    </p>
                    <p className="text-sm text-red-800">
                      {t(`errors.${entry.lastError ?? 'generic'}`, { defaultValue: entry.lastError ?? '' })}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button variant="secondary" className="flex-1" onClick={() => void retryCommand(entry.seq)}>
                        {t('sync.retry')}
                      </Button>
                      <Button variant="danger" className="flex-1" onClick={() => void discardCommand(entry.seq)}>
                        {t('sync.discard')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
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
        </Section>

        {install.canInstall && (
          <Section title={t('settings.install')}>
            <p className="mb-3 text-sm text-slate-600">{t('settings.installHint')}</p>
            <Button variant="secondary" className="w-full" onClick={() => void install.prompt()}>
              {t('settings.installButton')}
            </Button>
          </Section>
        )}
        {install.isIos && !install.isStandalone && (
          <Section title={t('settings.install')}>
            <p className="text-sm text-slate-600">{t('settings.installIos')}</p>
          </Section>
        )}

        <Section title={t('settings.account')}>
          {profile && (
            <p className="mb-3 text-base text-slate-700">
              {profile.full_name} · {t(`role.${profile.role}`)}
            </p>
          )}
          {confirmSignOut && (
            <p role="alert" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              {t('auth.signOutPending', { count: outbox.length })}
            </p>
          )}
          <Button variant={confirmSignOut ? 'danger' : 'secondary'} className="w-full" onClick={onSignOut}>
            {confirmSignOut ? t('auth.signOutAnyway') : t('auth.signOut')}
          </Button>
        </Section>
      </div>
    </>
  )
}
