import { useLiveQuery } from 'dexie-react-hooks'
import { Check, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/components/BottomSheet'
import { inputClass } from '@/components/ui/input'
import { db } from '@/lib/db/schema'
import { cn } from '@/lib/utils'

interface SupplierSelectProps {
  id: string
  value: string | null
  onChange: (id: string | null) => void
  disabled?: boolean
}

/** Default supplier of a product (FR-P1), chosen from the cached supplier list. */
export function SupplierSelect({ id, value, onChange, disabled }: SupplierSelectProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const suppliers = useLiveQuery(() => db.suppliers.orderBy('name').toArray()) ?? []
  const selected = suppliers.find((s) => s.id === value)
  const choices = suppliers.filter((s) => s.active || s.id === value)

  const pick = (next: string | null): void => {
    onChange(next)
    setOpen(false)
  }
  const row = 'flex min-h-12 w-full items-center gap-2 px-1 text-left text-base'

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(inputClass, 'flex items-center gap-2 text-left')}
      >
        <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-slate-500')}>
          {selected ? selected.name : t('products.noSupplier')}
        </span>
        <ChevronDown aria-hidden="true" className="size-5 shrink-0 text-slate-500" />
      </button>
      <BottomSheet open={open} onOpenChange={setOpen} title={t('products.defaultSupplier')}>
        <ul className="divide-y divide-slate-100">
          <li>
            <button type="button" onClick={() => pick(null)} className={cn(row, 'text-slate-600')}>
              {t('products.noSupplier')}
            </button>
          </li>
          {choices.map((supplier) => (
            <li key={supplier.id}>
              <button type="button" onClick={() => pick(supplier.id)} className={row}>
                <span className="min-w-0 flex-1">{supplier.name}</span>
                {supplier.id === value && <Check aria-hidden="true" className="size-5 text-teal-700" />}
              </button>
            </li>
          ))}
        </ul>
      </BottomSheet>
    </>
  )
}
