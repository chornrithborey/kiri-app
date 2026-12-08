import { useLiveQuery } from 'dexie-react-hooks'
import { Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/components/BottomSheet'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { SearchInput } from '@/components/SearchInput'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { db, PO_TERMS, type LocalSupplier, type PoTerms } from '@/lib/db/schema'
import type { Currency } from '@/lib/money'
import { searchCustomers } from '@/lib/search'
import { newId } from '@/lib/utils'
import { addSupplier, type SupplierError } from './suppliers'

interface SupplierPickerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (supplier: LocalSupplier) => void
}

/** Searchable supplier picker with "add new" inside it. A new supplier is saved online. */
export function SupplierPicker({ open, onOpenChange, onPick }: SupplierPickerProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [currency, setCurrency] = useState<Currency>('USD')
  const [terms, setTerms] = useState<PoTerms>('pay_on_delivery')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<SupplierError | null>(null)

  const suppliers = useLiveQuery(() => db.suppliers.filter((s) => s.active).toArray()) ?? []
  const results = searchCustomers(suppliers, query)

  const close = (next: boolean): void => {
    if (!next) {
      setQuery('')
      setAdding(false)
      setName('')
      setPhone('')
      setError(null)
    }
    onOpenChange(next)
  }
  const pick = (supplier: LocalSupplier): void => {
    onPick(supplier)
    close(false)
  }

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (name.trim() === '' || saving) return
    setSaving(true)
    setError(null)
    const result = await addSupplier({
      id: newId(),
      name,
      phone,
      default_currency: currency,
      default_terms: terms,
    })
    setSaving(false)
    if (result.ok) pick(result.supplier)
    else setError(result.error)
  }

  if (adding) {
    return (
      <BottomSheet fullScreen open={open} onOpenChange={close} title={t('suppliers.new')}>
        <form onSubmit={(event) => void save(event)} className="flex flex-col gap-4">
          <Field
            htmlFor="supplier-name"
            label={t('suppliers.name')}
            required
            error={error === 'name_taken' ? t('suppliers.error.name_taken') : undefined}
          >
            <Input
              id="supplier-name"
              value={name}
              autoFocus
              required
              autoComplete="off"
              aria-describedby="supplier-name-msg"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field htmlFor="supplier-phone" label={t('suppliers.phone')}>
            <Input
              id="supplier-phone"
              type="tel"
              inputMode="tel"
              value={phone}
              autoComplete="off"
              onChange={(event) => setPhone(event.target.value)}
            />
          </Field>
          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">{t('suppliers.currency')}</p>
            <Chips<Currency>
              variant="segmented"
              label={t('suppliers.currency')}
              value={currency}
              onChange={setCurrency}
              options={[
                { value: 'USD', label: 'USD $' },
                { value: 'KHR', label: 'KHR ៛' },
              ]}
            />
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">{t('suppliers.terms')}</p>
            <Chips<PoTerms>
              label={t('suppliers.terms')}
              value={terms}
              onChange={setTerms}
              options={PO_TERMS.map((value) => ({ value, label: t(`terms.${value}`) }))}
            />
          </div>
          {error && error !== 'name_taken' && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
              {t(`suppliers.error.${error}`)}
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setAdding(false)}>
              {t('common.back')}
            </Button>
            <Button type="submit" className="flex-1" disabled={name.trim() === '' || saving}>
              {t('suppliers.addAndSelect')}
            </Button>
          </div>
        </form>
      </BottomSheet>
    )
  }

  return (
    <BottomSheet fullScreen open={open} onOpenChange={close} title={t('suppliers.pick')}>
      <SearchInput value={query} onChange={setQuery} label={t('suppliers.search')} />
      <ul className="mt-2 divide-y divide-slate-100">
        {results.map((supplier) => (
          <li key={supplier.id}>
            <button
              type="button"
              onClick={() => pick(supplier)}
              className="flex min-h-14 w-full flex-col justify-center px-1 py-2 text-left"
            >
              <span className="text-base font-medium text-slate-900">{supplier.name}</span>
              <span className="text-sm text-slate-600">
                {[supplier.phone, supplier.default_currency, t(`terms.${supplier.default_terms}`)]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {results.length === 0 && <p className="py-6 text-center text-slate-600">{t('common.noResults')}</p>}
      <Button
        variant="secondary"
        className="mt-3 w-full"
        onClick={() => {
          setName(query.trim())
          setAdding(true)
        }}
      >
        <Plus aria-hidden="true" className="size-5" />
        {query.trim() === '' ? t('suppliers.new') : t('suppliers.addTyped', { value: query.trim() })}
      </Button>
    </BottomSheet>
  )
}
