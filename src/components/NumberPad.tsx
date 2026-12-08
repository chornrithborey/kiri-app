import { Delete } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { applyPadKey, type PadKey } from './numberPadLogic'

interface NumberPadProps {
  value: string
  onChange: (value: string) => void
  /** 0 hides the decimal key. */
  maxDecimals?: number
  /** First key replaces the value. Remount (change `key`) to make the pad fresh again. */
  fresh?: boolean
  className?: string
}

const KEYS: PadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back']

/**
 * On-screen number pad (FR-M2, FR-M4): 1–9, ., 0, ⌫. Used instead of the system keyboard
 * for quantities, prices and amounts on phones. Hardware keys work too when it has focus.
 */
export function NumberPad({ value, onChange, maxDecimals = 2, fresh = false, className }: NumberPadProps) {
  const { t } = useTranslation()
  const [isFresh, setIsFresh] = useState(fresh)

  const press = (key: PadKey): void => {
    onChange(applyPadKey(value, key, { maxDecimals, fresh: isFresh }))
    setIsFresh(false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (/^\d$/.test(event.key) || event.key === '.') {
      event.preventDefault()
      press(event.key as PadKey)
    } else if (event.key === 'Backspace') {
      event.preventDefault()
      press('back')
    }
  }

  return (
    <div
      role="group"
      aria-label={t('numberPad.label')}
      onKeyDown={onKeyDown}
      className={cn('grid grid-cols-3 gap-2', className)}
    >
      {KEYS.map((key) => {
        const hidden = key === '.' && maxDecimals === 0
        return (
          <button
            key={key}
            type="button"
            disabled={hidden}
            aria-hidden={hidden || undefined}
            aria-label={key === 'back' ? t('numberPad.backspace') : key === '.' ? t('numberPad.decimal') : undefined}
            onClick={() => press(key)}
            className={cn(
              'flex h-14 items-center justify-center rounded-xl bg-slate-100 text-2xl font-semibold text-slate-900',
              'select-none active:bg-slate-300',
              hidden && 'invisible',
            )}
          >
            {key === 'back' ? <Delete aria-hidden="true" className="size-6" /> : key}
          </button>
        )
      })}
    </div>
  )
}
