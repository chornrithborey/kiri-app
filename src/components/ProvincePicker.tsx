import { useLiveQuery } from 'dexie-react-hooks'
import { Check, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { db } from '@/lib/db/schema'
import { useLocalName } from '@/lib/hooks'
import { searchProvinces } from '@/lib/search'
import { cn } from '@/lib/utils'
import { BottomSheet } from './BottomSheet'
import { SearchInput } from './SearchInput'
import { inputClass } from './ui/input'

interface ProvincePickerProps {
  id: string
  value: string | null
  onChange: (code: string | null) => void
  /** Province codes to list first (e.g. provinces of the trip's customers). */
  suggested?: readonly string[]
  allowClear?: boolean
  disabled?: boolean
  describedBy?: string
}

/** Phnom Penh + 24 provinces in a searchable bottom sheet (FR-D4, FR-C1). */
export function ProvincePicker({
  id,
  value,
  onChange,
  suggested = [],
  allowClear = true,
  disabled,
  describedBy,
}: ProvincePickerProps) {
  const { t } = useTranslation()
  const localName = useLocalName()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const provinces = useLiveQuery(() => db.provinces.orderBy('sort').toArray()) ?? []
  const selected = provinces.find((p) => p.code === value)
  const results = searchProvinces(provinces, query, suggested)

  const pick = (code: string | null): void => {
    onChange(code)
    setOpen(false)
    setQuery('')
  }

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-describedby={describedBy}
        onClick={() => setOpen(true)}
        className={cn(inputClass, 'flex items-center gap-2 text-left')}
      >
        <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-slate-500')}>
          {selected ? localName(selected) : t('province.choose')}
        </span>
        <ChevronDown aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
      </button>

      <BottomSheet open={open} onOpenChange={setOpen} title={t('province.title')}>
        <SearchInput value={query} onChange={setQuery} label={t('province.search')} />
        <ul className="mt-2 divide-y divide-slate-100">
          {allowClear && query === '' && (
            <li>
              <button
                type="button"
                onClick={() => pick(null)}
                className="flex min-h-12 w-full items-center px-1 text-left text-base text-slate-600"
              >
                {t('province.none')}
              </button>
            </li>
          )}
          {results.map((province) => (
            <li key={province.code}>
              <button
                type="button"
                aria-current={province.code === value || undefined}
                onClick={() => pick(province.code)}
                className="flex min-h-12 w-full items-center gap-2 px-1 text-left text-base"
              >
                <span className="min-w-0 flex-1">
                  {localName(province)}
                  {suggested.includes(province.code) && (
                    <span className="ml-2 rounded-full bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800">
                      {t('province.suggested')}
                    </span>
                  )}
                </span>
                {province.code === value && <Check aria-hidden="true" className="size-5 text-teal-700" />}
              </button>
            </li>
          ))}
          {results.length === 0 && (
            <li className="py-6 text-center text-slate-600">{t('common.noResults')}</li>
          )}
        </ul>
      </BottomSheet>
    </>
  )
}
