import { useTranslation } from 'react-i18next'
import type { InvoiceStatus } from '@/lib/db/schema'
import { cn } from '@/lib/utils'

const TONE: Record<InvoiceStatus, string> = {
  unpaid: 'bg-red-100 text-red-900',
  partial: 'bg-amber-100 text-amber-900',
  paid: 'bg-emerald-100 text-emerald-900',
  void: 'bg-slate-200 text-slate-700',
}

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const { t } = useTranslation()
  return (
    <span className={cn('inline-block rounded-full px-2 py-0.5 text-xs font-semibold', TONE[status])}>
      {t(`invoices.status.${status}`)}
    </span>
  )
}
