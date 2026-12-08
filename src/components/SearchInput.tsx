import { Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

interface SearchInputProps {
  value: string
  onChange: (value: string) => void
  /** Accessible name and placeholder. */
  label: string
  autoFocus?: boolean
  className?: string
}

export function SearchInput({ value, onChange, label, autoFocus, className }: SearchInputProps) {
  const { t } = useTranslation()
  return (
    <div className={cn('relative', className)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-slate-500"
      />
      <input
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        aria-label={label}
        placeholder={label}
        onChange={(event) => onChange(event.target.value)}
        className="block min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-11 text-base placeholder:text-slate-500 [&::-webkit-search-cancel-button]:hidden"
      />
      {value !== '' && (
        <button
          type="button"
          aria-label={t('common.clearSearch')}
          onClick={() => onChange('')}
          className="absolute right-0 top-0 flex size-11 items-center justify-center text-slate-600"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      )}
    </div>
  )
}
