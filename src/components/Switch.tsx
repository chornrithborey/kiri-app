import { cn } from '@/lib/utils'

interface SwitchProps {
  id: string
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  description?: string
  disabled?: boolean
}

/** A labelled on/off row; the whole row is the 44 px touch target. */
export function Switch({ id, checked, onChange, label, description, disabled }: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center gap-3 rounded-xl py-1 text-left disabled:opacity-60"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-base font-medium text-slate-900">{label}</span>
        {description && <span className="block text-sm text-slate-600">{description}</span>}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'relative h-7 w-12 shrink-0 rounded-full transition-colors',
          checked ? 'bg-teal-700' : 'bg-slate-400',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 size-6 rounded-full bg-white shadow transition-[left]',
            checked ? 'left-[22px]' : 'left-0.5',
          )}
        />
      </span>
    </button>
  )
}
