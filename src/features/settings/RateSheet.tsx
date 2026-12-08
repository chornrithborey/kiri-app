import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/components/BottomSheet'
import { NumberPad } from '@/components/NumberPad'
import { Button } from '@/components/ui/button'
import { businessToday, formatDate } from '@/lib/dates'
import { setExchangeRate } from '@/lib/db/commands/rates'
import { formatMoney } from '@/lib/money'

interface RateSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Today's rate, if one is set (KHR per 1 USD). */
  current: number | null
}

const QUICK = ['4000', '4050', '4100', '4150']

/**
 * Owner sets today's exchange rate (§3.1) on the number pad with quick amounts (FR-M4).
 * Documents already saved keep the rate they were created with.
 */
export function RateSheet({ open, onOpenChange, current }: RateSheetProps) {
  const { t, i18n } = useTranslation()
  const [text, setText] = useState(current != null ? String(current) : '')
  const [padKey, setPadKey] = useState(0)
  const [saving, setSaving] = useState(false)

  const rate = Number(text)
  const valid = text !== '' && Number.isFinite(rate) && rate >= 1000 && rate <= 100_000
  const today = businessToday()

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await setExchangeRate({ rate_date: today, khr_per_usd: rate })
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('rate.title')}
      description={t('rate.hint', { date: formatDate(today, i18n.language) })}
      footer={
        <Button size="lg" className="w-full" disabled={!valid || saving} onClick={() => void save()}>
          {t('rate.save')}
        </Button>
      }
    >
      <output
        aria-live="polite"
        className="mb-3 flex items-baseline justify-center gap-2 rounded-xl bg-slate-50 py-4 text-3xl font-semibold tabular-nums"
      >
        <span className="text-xl text-slate-600">$1 =</span>
        {valid ? formatMoney({ amountMinor: Math.round(rate), currency: 'KHR' }) : `៛${text || '0'}`}
      </output>
      <div className="mb-3 flex gap-2">
        {QUICK.map((quick) => (
          <button
            key={quick}
            type="button"
            onClick={() => {
              setText(quick)
              setPadKey((k) => k + 1)
            }}
            className="min-h-11 flex-1 rounded-full border border-slate-300 text-base font-medium text-slate-800 active:bg-slate-200"
          >
            {quick}
          </button>
        ))}
      </div>
      <NumberPad key={padKey} value={text} onChange={setText} maxDecimals={2} fresh />
    </BottomSheet>
  )
}
