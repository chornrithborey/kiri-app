import { AlertTriangle, CloudOff, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useOutboxCounts, useSyncState } from '@/lib/hooks'
import { cn } from '@/lib/utils'

/**
 * Pending / failed sync state (NFR-1: "3 waiting to sync"). Hidden when everything is
 * synced and the app is online. Opens the sync screen with every waiting change.
 */
export function SyncBadge({ className }: { className?: string }) {
  const { t } = useTranslation()
  const { status } = useSyncState()
  const { pending, failed } = useOutboxCounts()

  let tone = 'bg-slate-200 text-slate-800'
  let icon = <RefreshCw aria-hidden="true" className={cn('size-4', status === 'syncing' && 'animate-spin')} />
  let text: string

  if (failed > 0) {
    tone = 'bg-red-100 text-red-800'
    icon = <AlertTriangle aria-hidden="true" className="size-4" />
    text = t('sync.failedCount', { count: failed })
  } else if (pending > 0) {
    tone = 'bg-amber-100 text-amber-900'
    text = t('sync.pendingCount', { count: pending })
  } else if (status === 'offline') {
    icon = <CloudOff aria-hidden="true" className="size-4" />
    text = t('sync.offline')
  } else {
    return null
  }

  return (
    <Link
      to="/settings/sync"
      role="status"
      className={cn(
        'inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium',
        tone,
        className,
      )}
    >
      {icon}
      {text}
    </Link>
  )
}
