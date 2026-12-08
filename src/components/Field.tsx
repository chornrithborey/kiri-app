import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface FieldProps {
  /** id of the control the label points at. */
  htmlFor: string
  label: string
  hint?: string
  error?: string
  required?: boolean
  className?: string
  children: ReactNode
}

/** Label + control + hint/error. The control should set aria-describedby={`${id}-msg`}. */
export function Field({ htmlFor, label, hint, error, required, className, children }: FieldProps) {
  const message = error ?? hint
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-slate-700">
        {label}
        {required && (
          <span aria-hidden="true" className="text-red-700">
            {' '}
            *
          </span>
        )}
      </label>
      {children}
      {message && (
        <p
          id={`${htmlFor}-msg`}
          role={error ? 'alert' : undefined}
          className={cn('text-sm', error ? 'text-red-700' : 'text-slate-600')}
        >
          {message}
        </p>
      )}
    </div>
  )
}
