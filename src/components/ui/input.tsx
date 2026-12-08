import type { InputHTMLAttributes, Ref, TextareaHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

// 16 px text so iOS does not zoom on focus; 44 px tall.
export const inputClass =
  'block w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 ' +
  'placeholder:text-slate-500 disabled:bg-slate-100 disabled:text-slate-600 ' +
  'aria-invalid:border-red-600'

export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input className={cn(inputClass, className)} {...props} />
}

export function Textarea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea rows={3} className={cn(inputClass, 'py-2', className)} {...props} />
}
