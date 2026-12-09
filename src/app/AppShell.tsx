import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { startRealtime } from '@/lib/db/realtime'
import { startSync } from '@/lib/db/sync'
import { protectStorage } from '@/lib/storage'
import { useIsDesktop } from '@/lib/hooks'
import { useAuth } from './auth-context'
import { DesktopShell } from './DesktopShell'
import { MobileShell } from './MobileShell'

/** Shown while the first screen (or a screen loaded on demand) is being fetched. */
export function RouteLoading() {
  const { t } = useTranslation()
  return (
    <div role="status" className="flex h-full items-center justify-center text-slate-600">
      {t('common.loading')}
    </div>
  )
}

/** Gate for signed-in routes. Picks the layout and runs the sync engine while signed in. */
export function AppShell() {
  const { t } = useTranslation()
  const { status, signOut } = useAuth()
  const isDesktop = useIsDesktop()

  useEffect(() => {
    if (status !== 'signedIn') return
    // Ask the browser not to evict our IndexedDB data (matters most on iOS).
    void protectStorage()
    const stopSync = startSync()
    const stopRealtime = startRealtime()
    return () => {
      stopRealtime()
      stopSync()
    }
  }, [status])

  if (status === 'loading') return <RouteLoading />
  if (status === 'signedOut') return <Navigate to="/login" replace />
  if (status === 'inactive') {
    return (
      <div className="mx-auto flex h-full max-w-sm flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-lg font-semibold">{t('auth.inactiveTitle')}</p>
        <p className="text-slate-600">{t('auth.inactiveBody')}</p>
        <Button variant="secondary" onClick={() => void signOut()}>
          {t('auth.signOut')}
        </Button>
      </div>
    )
  }
  return isDesktop ? <DesktopShell /> : <MobileShell />
}
