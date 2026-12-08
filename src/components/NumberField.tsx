import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsDesktop } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import { BottomSheet } from './BottomSheet'
import { NumberPad } from './NumberPad'
import { sanitizeNumberText } from './numberPadLogic'
import { Button } from './ui/button'
import { inputClass } from './ui/input'

interface NumberFieldProps {
  id: string
  /** Text value ("12.50"); parse it with money.ts / qty.ts. */
  value: string
  onChange: (value: string) => void
  /** Title of the number pad sheet; usually the field label. */
  label: string
  maxDecimals: number
  /** Shown before the number, e.g. "$" or "៛". */
  prefix?: string
  /** Shown after the number, e.g. "kg" or "bag". */
  suffix?: string
  placeholder?: string
  /** One-tap values shown above the pad. */
  quickValues?: string[]
  invalid?: boolean
  disabled?: boolean
  describedBy?: string
  className?: string
}

/**
 * Numeric entry. On phones it opens the on-screen NumberPad in a bottom sheet (no system
 * keyboard, FR-M2/M4/M6); on desktop it is a plain text input restricted to digits.
 */
export function NumberField({
  id,
  value,
  onChange,
  label,
  maxDecimals,
  prefix,
  suffix,
  placeholder = '0',
  quickValues,
  invalid,
  disabled,
  describedBy,
  className,
}: NumberFieldProps) {
  const { t } = useTranslation()
  const isDesktop = useIsDesktop()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  const [padKey, setPadKey] = useState(0)

  const adornment = 'pointer-events-none shrink-0 text-slate-600'

  if (isDesktop) {
    return (
      <div className={cn(inputClass, 'flex items-center gap-1.5', disabled && 'bg-slate-100', className)}>
        {prefix && <span className={adornment}>{prefix}</span>}
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(sanitizeNumberText(event.target.value, maxDecimals))}
          className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-slate-500"
        />
        {suffix && <span className={adornment}>{suffix}</span>}
      </div>
    )
  }

  const openPad = (): void => {
    setDraft(value)
    setPadKey((k) => k + 1) // fresh pad: first key replaces the old value
    setOpen(true)
  }
  const commit = (): void => {
    onChange(draft.endsWith('.') ? draft.slice(0, -1) : draft)
    setOpen(false)
  }

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onClick={openPad}
        className={cn(inputClass, 'flex items-center gap-1.5 text-left', className)}
      >
        {prefix && <span className={adornment}>{prefix}</span>}
        <span className={cn('min-w-0 flex-1 truncate', value === '' && 'text-slate-500')}>
          {value === '' ? placeholder : value}
        </span>
        {suffix && <span className={adornment}>{suffix}</span>}
      </button>

      <BottomSheet
        open={open}
        onOpenChange={setOpen}
        title={label}
        footer={
          <Button size="lg" className="w-full" onClick={commit}>
            {t('common.done')}
          </Button>
        }
      >
        <output
          aria-live="polite"
          className="mb-3 flex items-baseline justify-center gap-2 rounded-xl bg-slate-50 py-4 text-4xl font-semibold tabular-nums"
        >
          {prefix && <span className="text-2xl text-slate-600">{prefix}</span>}
          <span className={cn(draft === '' && 'text-slate-500')}>{draft === '' ? '0' : draft}</span>
          {suffix && <span className="text-xl text-slate-600">{suffix}</span>}
        </output>
        {quickValues && quickValues.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {quickValues.map((quick) => (
              <button
                key={quick}
                type="button"
                onClick={() => {
                  setDraft(quick)
                  setPadKey((k) => k + 1)
                }}
                className="min-h-11 flex-1 rounded-full border border-slate-300 px-4 text-base font-medium text-slate-800 active:bg-slate-200"
              >
                {quick}
              </button>
            ))}
          </div>
        )}
        <NumberPad key={padKey} value={draft} onChange={setDraft} maxDecimals={maxDecimals} fresh />
      </BottomSheet>
    </>
  )
}
