import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/components/BottomSheet'
import { Field } from '@/components/Field'
import { NumberPad } from '@/components/NumberPad'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { businessToday, formatDate } from '@/lib/dates'
import { setExchangeRate } from '@/lib/db/commands/rates'
import { db } from '@/lib/db/schema'
import { formatMoney } from '@/lib/money'

interface RateSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The rate in force on the starting date, if any (KHR per 1 USD); fills the pad. */
  current: number | null
  /** Date to set the rate for; defaults to today. The owner can pick any past date. */
  date?: string
}

const QUICK = ['4000', '4050', '4100', '4150']

/**
 * Owner sets the exchange rate (§3.1) for today or a past date, on the number pad with quick
 * amounts (FR-M4). A past date fills a gap (backdated invoices, first days of use); documents
 * already saved keep the rate they were created with.
 */
export function RateSheet({ open, onOpenChange, current, date }: RateSheetProps) {
  const { t, i18n } = useTranslation()
  const today = businessToday()
  const [rateDate, setRateDate] = useState(date ?? today)
  const [text, setText] = useState(current != null ? String(current) : '')
  const [padKey, setPadKey] = useState(0)
  const [saving, setSaving] = useState(false)
  // A rate already set for exactly this date is replaced by the save.
  const existing = useLiveQuery(async () => (await db.rates.get(rateDate))?.khr_per_usd ?? null, [rateDate])

  const rate = Number(text)
  const valid = text !== '' && Number.isFinite(rate) && rate >= 1000 && rate <= 100_000
  const isToday = rateDate === today

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await setExchangeRate({ rate_date: rateDate, khr_per_usd: rate })
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={isToday ? t('rate.title') : t('rate.titlePast')}
      description={t('rate.hint', { date: formatDate(rateDate, i18n.language) })}
      footer={
        <Button size="lg" className="w-full" disabled={!valid || saving} onClick={() => void save()}>
          {t('rate.save')}
        </Button>
      }
    >
      <Field
        htmlFor="rate-date"
        label={t('rate.date')}
        hint={
          existing != null
            ? t('rate.replaces', { rate: formatMoney({ amountMinor: Math.round(existing), currency: 'KHR' }) })
            : isToday
              ? undefined
              : t('rate.pastHint')
        }
        className="mb-3"
      >
        <Input
          id="rate-date"
          type="date"
          value={rateDate}
          max={today}
          aria-describedby="rate-date-msg"
          onChange={(event) => event.target.value && setRateDate(event.target.value)}
        />
      </Field>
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
