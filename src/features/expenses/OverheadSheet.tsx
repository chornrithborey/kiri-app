import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/app/auth-context'
import { BottomSheet } from '@/components/BottomSheet'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { NumberField } from '@/components/NumberField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { businessToday } from '@/lib/dates'
import { addOverheadExpense } from '@/lib/db/commands/expenses'
import { OVERHEAD_KINDS, type OverheadKind } from '@/lib/db/schema'
import { useSettings } from '@/lib/hooks'
import { parseMoneyInput, type Currency } from '@/lib/money'
import { newId } from '@/lib/utils'

interface OverheadSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Add an overhead expense (FR-E1, FR-E2): rent, wages, utilities, maintenance or other. */
export function OverheadSheet({ open, onOpenChange }: OverheadSheetProps) {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const settings = useSettings()
  const today = businessToday()
  const [kind, setKind] = useState<OverheadKind>('rent')
  const [currency, setCurrency] = useState<Currency>('USD')
  const [amountText, setAmountText] = useState('')
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amount = parseMoneyInput(amountText, currency) ?? 0
  const offStep = currency === 'KHR' && amount % settings.khrRoundingStep !== 0
  const badDate = !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today
  const canSave = amount > 0 && !offStep && !badDate && !saving

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await addOverheadExpense(
        { id: newId(), kind, currency, amount_minor: amount, description: note, expense_date: date },
        { id: profile?.id ?? null, role: profile?.role ?? null },
      )
      onOpenChange(false)
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'generic'
      setError(t(`errors.${code}`, { defaultValue: t('errors.generic') }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('expenses.addOverhead')}
      footer={
        <Button size="lg" className="w-full" disabled={!canSave} onClick={() => void save()}>
          {t('deliveries.saveExpense')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">{t('expenses.kind')}</p>
          <Chips<OverheadKind>
            label={t('expenses.kind')}
            value={kind}
            onChange={setKind}
            options={OVERHEAD_KINDS.map((value) => ({ value, label: t(`overhead.${value}`) }))}
          />
        </div>
        <Chips<Currency>
          variant="segmented"
          label={t('invoices.currency')}
          value={currency}
          onChange={(next) => {
            setCurrency(next)
            setAmountText('')
          }}
          options={[
            { value: 'USD', label: t('deliveries.dollar') },
            { value: 'KHR', label: t('deliveries.riel') },
          ]}
        />
        <Field
          htmlFor="overhead-amount"
          label={t('deliveries.amount')}
          error={offStep ? t('errors.khr_amount_step') : undefined}
        >
          <NumberField
            id="overhead-amount"
            label={t('deliveries.amount')}
            value={amountText}
            onChange={setAmountText}
            maxDecimals={currency === 'USD' ? 2 : 0}
            prefix={currency === 'USD' ? '$' : '៛'}
            invalid={offStep}
            describedBy="overhead-amount-msg"
          />
        </Field>
        <Field
          htmlFor="overhead-date"
          label={t('expenses.date')}
          error={badDate ? t('expenses.dateInvalid') : undefined}
        >
          <Input
            id="overhead-date"
            type="date"
            value={date}
            max={today}
            aria-invalid={badDate || undefined}
            aria-describedby="overhead-date-msg"
            onChange={(event) => setDate(event.target.value)}
          />
        </Field>
        <Field htmlFor="overhead-note" label={`${t('expenses.description')} ${t('common.optional')}`}>
          <Input
            id="overhead-note"
            value={note}
            maxLength={200}
            autoComplete="off"
            placeholder={t('expenses.descriptionExample')}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {error}
          </p>
        )}
      </div>
    </BottomSheet>
  )
}
