import { useLiveQuery } from 'dexie-react-hooks'
import { UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { upsertCustomer } from '@/lib/db/commands/customers'
import { db, type LocalCustomer } from '@/lib/db/schema'
import { looksLikePhone, searchCustomers } from '@/lib/search'
import { newId } from '@/lib/utils'
import { BottomSheet } from './BottomSheet'
import { Field } from './Field'
import { ProvincePicker } from './ProvincePicker'
import { SearchInput } from './SearchInput'
import { Button } from './ui/button'
import { Input } from './ui/input'

interface CustomerPickerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (customer: LocalCustomer) => void
  /** Offer "Add new customer" (owner, office, sales). */
  canCreate: boolean
}

/**
 * Searchable customer picker (FR-C2) with "add new" inside it (FR-C3). Reads the local
 * cache, so it works offline; a new customer is queued and synced later.
 */
export function CustomerPicker({ open, onOpenChange, onPick, canCreate }: CustomerPickerProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [province, setProvince] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const customers = useLiveQuery(() => db.customers.filter((c) => c.active).toArray()) ?? []
  const results = searchCustomers(customers, query)

  const reset = (): void => {
    setQuery('')
    setAdding(false)
    setName('')
    setPhone('')
    setProvince(null)
  }
  const close = (next: boolean): void => {
    if (!next) reset()
    onOpenChange(next)
  }
  const pick = (customer: LocalCustomer): void => {
    onPick(customer)
    close(false)
  }

  // FR-C3: what was typed pre-fills the form (text → name, digits → phone).
  const startAdding = (): void => {
    const typed = query.trim()
    if (looksLikePhone(typed)) setPhone(typed)
    else setName(typed)
    setAdding(true)
  }

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (name.trim() === '' || saving) return
    setSaving(true)
    try {
      const customer = await upsertCustomer(
        {
          id: newId(),
          name: name.trim(),
          phone: phone.trim() || null,
          site: null,
          province_code: province,
          notes: null,
          active: true,
          credit_limit_cents: null,
          allow_over_limit: false,
        },
        { canSetCredit: false },
      )
      pick(customer)
    } finally {
      setSaving(false)
    }
  }

  if (adding) {
    return (
      <BottomSheet fullScreen open={open} onOpenChange={close} title={t('customers.new')}>
        <form onSubmit={(event) => void save(event)} className="flex flex-col gap-4">
          <Field htmlFor="picker-customer-name" label={t('customers.name')} required>
            <Input
              id="picker-customer-name"
              value={name}
              autoFocus
              required
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field htmlFor="picker-customer-phone" label={t('customers.phone')}>
            <Input
              id="picker-customer-phone"
              type="tel"
              inputMode="tel"
              value={phone}
              autoComplete="off"
              onChange={(event) => setPhone(event.target.value)}
            />
          </Field>
          <Field htmlFor="picker-customer-province" label={t('customers.province')}>
            <ProvincePicker id="picker-customer-province" value={province} onChange={setProvince} />
          </Field>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setAdding(false)}>
              {t('common.back')}
            </Button>
            <Button type="submit" className="flex-1" disabled={name.trim() === '' || saving}>
              {t('customers.addAndSelect')}
            </Button>
          </div>
        </form>
      </BottomSheet>
    )
  }

  return (
    <BottomSheet fullScreen open={open} onOpenChange={close} title={t('customers.pick')}>
      {/* Not auto-focused: opening the picker must not raise the phone keyboard over the list. */}
      <SearchInput value={query} onChange={setQuery} label={t('customers.search')} />
      <ul className="mt-2 divide-y divide-slate-100">
        {results.map((customer) => (
          <li key={customer.id}>
            <button
              type="button"
              onClick={() => pick(customer)}
              className="flex min-h-14 w-full flex-col justify-center px-1 py-2 text-left"
            >
              <span className="text-base font-medium text-slate-900">{customer.name}</span>
              <span className="text-sm text-slate-600">
                {[customer.phone, customer.site].filter(Boolean).join(' · ') || t('customers.noPhone')}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {results.length === 0 && <p className="py-6 text-center text-slate-600">{t('common.noResults')}</p>}
      {canCreate && (
        <Button variant="secondary" className="mt-3 w-full" onClick={startAdding}>
          <UserPlus aria-hidden="true" className="size-5" />
          {query.trim() === ''
            ? t('customers.new')
            : t('customers.addTyped', { value: query.trim() })}
        </Button>
      )}
    </BottomSheet>
  )
}
