import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { businessToday, formatDate } from '@/lib/dates'
import type { PeriodChoice } from '@/lib/hooks'
import { isValidPeriod, PERIOD_PRESETS, presetPeriod, type Period, type PeriodPreset } from '@/lib/periods'
import { Chips } from './Chips'
import { Input } from './ui/input'

interface PeriodPickerProps {
  value: PeriodChoice
  onChange: (choice: PeriodChoice) => void
  /** Prefix for the ids of the two date inputs. */
  id: string
}

/** Today / this week / last week / this month / last month chips, or two dates for any range. */
export function PeriodPicker({ value, onChange, id }: PeriodPickerProps) {
  const { t, i18n } = useTranslation()
  const [draft, setDraft] = useState<Period>(value.period)

  const choose = (preset: PeriodPreset): void => {
    if (preset === 'custom') {
      setDraft(value.period)
      onChange({ preset, period: value.period })
    } else {
      onChange({ preset, period: presetPeriod(preset) })
    }
  }
  const setDate = (key: keyof Period, date: string): void => {
    const next = { ...draft, [key]: date }
    setDraft(next)
    if (isValidPeriod(next)) onChange({ preset: 'custom', period: next })
  }

  const today = businessToday()
  return (
    <div className="flex flex-col gap-2">
      <Chips<PeriodPreset>
        scroll
        label={t('period.label')}
        value={value.preset}
        onChange={choose}
        options={PERIOD_PRESETS.map((preset) => ({ value: preset, label: t(`period.${preset}`) }))}
      />
      {value.preset === 'custom' ? (
        <div className="grid grid-cols-2 gap-2">
          <label htmlFor={`${id}-from`} className="flex flex-col gap-1 text-sm font-medium text-slate-700">
            {t('period.from')}
            <Input
              id={`${id}-from`}
              type="date"
              value={draft.from}
              max={today}
              aria-invalid={!isValidPeriod(draft) || undefined}
              onChange={(event) => setDate('from', event.target.value)}
            />
          </label>
          <label htmlFor={`${id}-to`} className="flex flex-col gap-1 text-sm font-medium text-slate-700">
            {t('period.to')}
            <Input
              id={`${id}-to`}
              type="date"
              value={draft.to}
              aria-invalid={!isValidPeriod(draft) || undefined}
              onChange={(event) => setDate('to', event.target.value)}
            />
          </label>
          {!isValidPeriod(draft) && (
            <p role="alert" className="col-span-2 text-sm text-red-700">
              {t('period.invalid')}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-slate-600">
          {formatDate(value.period.from, i18n.language)} – {formatDate(value.period.to, i18n.language)}
        </p>
      )}
    </div>
  )
}
