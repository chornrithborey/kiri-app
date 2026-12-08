import { useRef, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'

export interface ChipOption<T extends string> {
  value: T
  label: string
  disabled?: boolean
}

interface ChipsProps<T extends string> {
  options: readonly ChipOption<T>[]
  value: T | null
  onChange: (value: T) => void
  /** Accessible name of the group. */
  label: string
  /** chips = separate pills that wrap; segmented = one joined bar of equal parts. */
  variant?: 'chips' | 'segmented'
  /** Keep chips on one scrollable row instead of wrapping. */
  scroll?: boolean
  disabled?: boolean
  className?: string
}

/**
 * Single-choice chips for short lists instead of a dropdown (FR-M5). Radio-group
 * semantics: one tab stop, arrow keys move and select.
 */
export function Chips<T extends string>({
  options,
  value,
  onChange,
  label,
  variant = 'chips',
  scroll = false,
  disabled = false,
  className,
}: ChipsProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const enabled = options.map((o, i) => (o.disabled || disabled ? -1 : i)).filter((i) => i >= 0)
  const selectedIndex = options.findIndex((o) => o.value === value)
  const tabIndex = selectedIndex >= 0 ? selectedIndex : (enabled[0] ?? 0)

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (step === 0 || enabled.length === 0) return
    event.preventDefault()
    const position = enabled.indexOf(index)
    const next = enabled[(position + step + enabled.length) % enabled.length]
    if (next === undefined) return
    const option = options[next]
    if (option) onChange(option.value)
    refs.current[next]?.focus()
  }

  const segmented = variant === 'segmented'
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cn(
        segmented
          ? 'flex rounded-xl bg-slate-200 p-1'
          : cn('flex gap-2', scroll ? 'overflow-x-auto pb-1' : 'flex-wrap'),
        className,
      )}
    >
      {options.map((option, index) => {
        const checked = option.value === value
        return (
          <button
            key={option.value}
            ref={(element) => {
              refs.current[index] = element
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={disabled || option.disabled}
            tabIndex={index === tabIndex ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              'min-h-11 shrink-0 select-none px-4 text-base font-medium transition-colors disabled:opacity-50',
              segmented
                ? cn(
                    'min-w-0 flex-1 whitespace-nowrap rounded-lg px-2',
                    checked ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-700',
                  )
                : cn(
                    'rounded-full border',
                    checked
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100',
                  ),
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
