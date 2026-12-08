import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/components/BottomSheet'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { NumberField } from '@/components/NumberField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { saveTripExpense, type Actor } from '@/lib/db/commands/deliveries'
import { TRIP_EXPENSE_CATEGORIES, type LocalExpense, type TripExpenseCategory } from '@/lib/db/schema'
import { useSettings } from '@/lib/hooks'
import { moneyToInput, parseMoneyInput, type Currency } from '@/lib/money'
import { newId } from '@/lib/utils'

interface ExpenseSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  deliveryId: string
  actor: Actor
  /** The expense being changed; null logs a new one. */
  expense: LocalExpense | null
}

const QUICK: Record<Currency, string[]> = {
  USD: ['10', '25', '50', '100'],
  KHR: ['20000', '50000', '100000', '200000'],
}

/**
 * Log or change a trip expense (FR-D10): fuel, loading, unloading or other, in riel (the
 * default on the road) or dollars, on the number pad. Saved on the device first.
 */
export function ExpenseSheet({ open, onOpenChange, deliveryId, actor, expense }: ExpenseSheetProps) {
  const { t } = useTranslation()
  const settings = useSettings()
  const startCategory = TRIP_EXPENSE_CATEGORIES.find((c) => c === expense?.category) ?? 'fuel'
  const [currency, setCurrency] = useState<Currency>(expense?.currency ?? 'KHR')
  const [category, setCategory] = useState<TripExpenseCategory>(startCategory)
  const [amountText, setAmountText] = useState(expense ? moneyToInput(expense.amount_minor, expense.currency) : '')
  const [note, setNote] = useState(expense?.description ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amount = parseMoneyInput(amountText, currency) ?? 0
  const offStep = currency === 'KHR' && amount % settings.khrRoundingStep !== 0
  const canSave = amount > 0 && !offStep && !saving

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await saveTripExpense(
        {
          id: expense?.id ?? newId(),
          delivery_id: deliveryId,
          category,
          currency,
          amount_minor: amount,
          description: note.trim() === '' ? null : note.trim(),
        },
        actor,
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
      title={expense ? t('deliveries.editExpense') : t('deliveries.logExpense')}
      footer={
        <Button size="lg" className="w-full" disabled={!canSave} onClick={() => void save()}>
          {t('deliveries.saveExpense')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Chips<Currency>
          variant="segmented"
          label={t('invoices.currency')}
          value={currency}
          onChange={(next) => {
            setCurrency(next)
            setAmountText('')
          }}
          options={[
            { value: 'KHR', label: t('deliveries.riel') },
            { value: 'USD', label: t('deliveries.dollar') },
          ]}
        />
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">{t('deliveries.expenseType')}</p>
          <Chips<TripExpenseCategory>
            label={t('deliveries.expenseType')}
            value={category}
            onChange={setCategory}
            options={TRIP_EXPENSE_CATEGORIES.map((c) => ({ value: c, label: t(`expense.${c}`) }))}
          />
        </div>
        <Field
          htmlFor="expense-amount"
          label={t('deliveries.amount')}
          error={offStep ? t('errors.khr_amount_step') : undefined}
        >
          <NumberField
            id="expense-amount"
            label={t('deliveries.amount')}
            value={amountText}
            onChange={setAmountText}
            maxDecimals={currency === 'USD' ? 2 : 0}
            prefix={currency === 'USD' ? '$' : '៛'}
            quickValues={QUICK[currency]}
            invalid={offStep}
            describedBy="expense-amount-msg"
          />
        </Field>
        <Field htmlFor="expense-note" label={`${t('deliveries.expenseNote')} ${t('common.optional')}`}>
          <Input
            id="expense-note"
            value={note}
            maxLength={200}
            autoComplete="off"
            placeholder={t('deliveries.expenseNoteExample')}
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
