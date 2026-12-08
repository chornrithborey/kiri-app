import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/app/auth-context'
import { BottomSheet } from '@/components/BottomSheet'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { NumberField } from '@/components/NumberField'
import { Button } from '@/components/ui/button'
import { paySupplier } from '@/lib/db/commands/purchasing'
import { PAYMENT_METHODS, type LocalPurchaseOrder, type PaymentMethod } from '@/lib/db/schema'
import { useSettings } from '@/lib/hooks'
import { formatMoney, moneyToInput, parseMoneyInput } from '@/lib/money'
import { newId } from '@/lib/utils'

interface PaySupplierSheetProps {
  po: LocalPurchaseOrder
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Pay a supplier (FR-PO10): partial or full, in the currency of the purchase order. */
export function PaySupplierSheet({ po, open, onOpenChange }: PaySupplierSheetProps) {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const settings = useSettings()
  const owed = Math.max(po.owed_minor ?? 0, 0)
  const [text, setText] = useState(moneyToInput(owed, po.currency))
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amount = parseMoneyInput(text, po.currency) ?? 0
  const offStep = po.currency === 'KHR' && amount % settings.khrRoundingStep !== 0
  const tooMuch = amount > owed
  const symbol = po.currency === 'USD' ? '$' : '៛'

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await paySupplier(
        po.id,
        { id: newId(), method, amount_minor: amount },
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
      title={t('purchasing.paySupplier')}
      description={t('purchasing.owedNow', { amount: formatMoney({ amountMinor: owed, currency: po.currency }) })}
      footer={
        <Button
          size="lg"
          className="w-full"
          disabled={amount <= 0 || offStep || tooMuch || saving}
          onClick={() => void save()}
        >
          {t('purchasing.savePayment')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          htmlFor="supplier-pay-amount"
          label={t('purchasing.amount')}
          error={
            tooMuch ? t('errors.overpayment') : offStep ? t('errors.khr_amount_step') : (error ?? undefined)
          }
        >
          <NumberField
            id="supplier-pay-amount"
            label={t('purchasing.amount')}
            value={text}
            onChange={setText}
            maxDecimals={po.currency === 'USD' ? 2 : 0}
            prefix={symbol}
            invalid={tooMuch || offStep}
            describedBy="supplier-pay-amount-msg"
            quickValues={[moneyToInput(owed, po.currency)]}
          />
        </Field>
        <Chips<PaymentMethod>
          label={t('invoices.method')}
          value={method}
          onChange={setMethod}
          options={PAYMENT_METHODS.map((value) => ({ value, label: t(`method.${value}`) }))}
        />
      </div>
    </BottomSheet>
  )
}
