import { useTranslation } from 'react-i18next'
import type { PoStatus } from '@/lib/db/schema'
import { cn } from '@/lib/utils'

const STATUS_TONE: Record<PoStatus, string> = {
  draft: 'bg-slate-200 text-slate-800',
  ordered: 'bg-blue-100 text-blue-900',
  partially_received: 'bg-amber-100 text-amber-900',
  received: 'bg-emerald-100 text-emerald-900',
  closed_short: 'bg-emerald-100 text-emerald-900',
  cancelled: 'bg-slate-200 text-slate-600',
}

export function PoStatusBadge({ status }: { status: PoStatus }) {
  const { t } = useTranslation()
  return (
    <span className={cn('inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold', STATUS_TONE[status])}>
      {t(`purchasing.status.${status}`)}
    </span>
  )
}
