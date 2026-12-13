import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { SyncBadge } from './SyncBadge'

interface PageHeaderProps {
  title: string
  /** Route to go back to; shows a back arrow. */
  backTo?: string
  actions?: ReactNode
}

export function PageHeader({ title, backTo, actions }: PageHeaderProps) {
  const { t } = useTranslation()
  return (
    <header className="sticky top-0 z-10 flex min-h-14 items-center gap-1 border-b border-slate-200 bg-white/95 px-3 pt-safe md:gap-2 backdrop-blur">
      {backTo && (
        <Link
          to={backTo}
          aria-label={t('common.back')}
          className="flex size-11 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100"
        >
          <ArrowLeft aria-hidden="true" className="size-5" />
        </Link>
      )}
      <h1 className="min-w-0 flex-1 truncate px-1 text-xl font-semibold text-slate-900">{title}</h1>
      <SyncBadge compact={actions !== undefined} />
      {actions}
    </header>
  )
}
