import { AlertTriangle, ChevronRight, Info, TrendingUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { cn } from '@/lib/utils'
import { REVENUE_COLOR } from './TrendChart'

// Pieces shared by the sales and delivery insights (FR-R6, FR-R7).

export function Loading() {
  const { t } = useTranslation()
  return (
    <p role="status" className="py-4 text-center text-slate-600">
      {t('common.loading')}
    </p>
  )
}

/** A headline figure in a <dl>: label, value and a line under it. */
export function Tile({
  label,
  value,
  detail,
  negative,
}: {
  label: string
  value: string
  detail?: ReactNode
  negative?: boolean
}) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className={cn('text-xl font-bold tabular-nums', negative ? 'text-red-700' : 'text-slate-900')}>{value}</dd>
      {detail && <dd className="text-sm text-slate-600">{detail}</dd>}
    </div>
  )
}

export type Tone = 'good' | 'warn' | 'info'
const TONE_ICON = { warn: AlertTriangle, good: TrendingUp, info: Info } as const
const TONE_CLASS = { warn: 'text-amber-700', good: 'text-emerald-700', info: 'text-slate-500' } as const

/** One finding in words. The icon repeats the tone; warnings also say so to screen readers. */
export function FindingItem({ tone, children }: { tone: Tone; children: ReactNode }) {
  const { t } = useTranslation()
  const Icon = TONE_ICON[tone]
  return (
    <li className="flex gap-3 rounded-xl bg-slate-50 p-3 text-base text-slate-900">
      <Icon aria-hidden="true" className={cn('mt-0.5 size-5 shrink-0', TONE_CLASS[tone])} />
      <span>
        {tone === 'warn' && <span className="sr-only">{t('reports.insights.attention')}: </span>}
        {children}
      </span>
    </li>
  )
}

export interface BarRow {
  key: string
  name: string
  /** Length of the bar; a negative value draws no bar. */
  value: number
  /** The figure printed beside the name. */
  figure: string
  detail?: string
  negative?: boolean
  /** Opens this row (a trip, …). */
  to?: string
}

/**
 * Horizontal bars on one baseline, one hue, figures always printed (so the list is its own
 * table view and needs no tooltip). Bars have a 4 px rounded data end and a square start.
 */
export function RankedBars({ rows, label, max }: { rows: BarRow[]; label: string; max?: number }) {
  const top = max ?? Math.max(0, ...rows.map((row) => row.value))
  return (
    <ul aria-label={label} className="flex flex-col gap-3">
      {rows.map((row) => {
        const width = top > 0 && row.value > 0 ? Math.max(1, Math.min(100, (row.value / top) * 100)) : 0
        const body = (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <span className="flex min-w-0 items-center gap-1 text-base font-medium text-slate-900">
                {row.name}
                {row.to && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-slate-500" />}
              </span>
              <span className={cn('shrink-0 text-base font-semibold tabular-nums', row.negative ? 'text-red-700' : 'text-slate-900')}>
                {row.figure}
              </span>
            </div>
            <div aria-hidden="true" className="mt-1 h-2.5 w-full">
              {width > 0 && <div className="h-full rounded-r" style={{ width: `${width}%`, backgroundColor: REVENUE_COLOR }} />}
            </div>
            {row.detail && <p className="mt-0.5 text-sm text-slate-600 tabular-nums">{row.detail}</p>}
          </>
        )
        return (
          <li key={row.key}>
            {row.to ? (
              <Link
                to={row.to}
                className="-mx-2 block min-h-11 rounded-lg px-2 py-1 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-teal-700"
              >
                {body}
              </Link>
            ) : (
              body
            )}
          </li>
        )
      })}
    </ul>
  )
}
