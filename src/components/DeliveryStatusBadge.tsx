import { useTranslation } from 'react-i18next'
import type { DeliveryStatus } from '@/lib/db/schema'
import { cn } from '@/lib/utils'

const STATUS_TONE: Record<DeliveryStatus, string> = {
  scheduled: 'bg-slate-200 text-slate-800',
  on_the_road: 'bg-blue-100 text-blue-900',
  delivered: 'bg-emerald-100 text-emerald-900',
  cancelled: 'bg-slate-200 text-slate-600',
}

export function DeliveryStatusBadge({ status }: { status: DeliveryStatus }) {
  const { t } = useTranslation()
  return (
    <span className={cn('inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold', STATUS_TONE[status])}>
      {t(`deliveries.status.${status}`)}
    </span>
  )
}
