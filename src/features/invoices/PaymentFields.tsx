import { useTranslation } from 'react-i18next'
import { Chips } from '@/components/Chips'
import { Field } from '@/components/Field'
import { NumberField } from '@/components/NumberField'
import { PAYMENT_METHODS, type PaymentMethod } from '@/lib/db/schema'
import { amountToSettle, moneyToInput, type Currency } from '@/lib/money'

export interface PaymentDraft {
  usdText: string
  khrText: string
  method: PaymentMethod
}

interface PaymentFieldsProps {
  idPrefix: string
  value: PaymentDraft
  onChange: (value: PaymentDraft) => void
  /** Amount still owed, in the invoice currency, before this payment. */
  dueMinor: number
  invoiceCurrency: Currency
  rate: number
}

/**
 * Payment entry (FR-I5, FR-I13): an amount in USD and/or KHR (mixed allowed) and one method,
 * as chips. Quick buttons fill the whole amount due in one currency.
 */
export function PaymentFields({ idPrefix, value, onChange, dueMinor, invoiceCurrency, rate }: PaymentFieldsProps) {
  const { t } = useTranslation()

  const payAll = (currency: Currency): void => {
    const amount = amountToSettle(dueMinor, invoiceCurrency, currency, rate)
    onChange({
      ...value,
      usdText: currency === 'USD' ? moneyToInput(amount, 'USD') : '',
      khrText: currency === 'KHR' ? moneyToInput(amount, 'KHR') : '',
    })
  }
  const quick =
    'min-h-11 flex-1 rounded-full border border-slate-300 bg-white px-3 text-base font-medium text-slate-800 active:bg-slate-200 disabled:opacity-50'

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <Field htmlFor={`${idPrefix}-usd`} label={t('invoices.payUsd')}>
          <NumberField
            id={`${idPrefix}-usd`}
            label={t('invoices.payUsd')}
            value={value.usdText}
            onChange={(usdText) => onChange({ ...value, usdText })}
            maxDecimals={2}
            prefix="$"
            placeholder="0.00"
          />
        </Field>
        <Field htmlFor={`${idPrefix}-khr`} label={t('invoices.payKhr')}>
          <NumberField
            id={`${idPrefix}-khr`}
            label={t('invoices.payKhr')}
            value={value.khrText}
            onChange={(khrText) => onChange({ ...value, khrText })}
            maxDecimals={0}
            prefix="៛"
            quickValues={['10000', '50000', '100000']}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <button type="button" className={quick} disabled={dueMinor <= 0} onClick={() => payAll('USD')}>
          {t('invoices.allInUsd')}
        </button>
        <button type="button" className={quick} disabled={dueMinor <= 0} onClick={() => payAll('KHR')}>
          {t('invoices.allInKhr')}
        </button>
      </div>
      <div>
        <p className="mb-1.5 text-sm font-medium text-slate-700">{t('invoices.method')}</p>
        <Chips<PaymentMethod>
          label={t('invoices.method')}
          value={value.method}
          onChange={(method) => onChange({ ...value, method })}
          options={PAYMENT_METHODS.map((m) => ({ value: m, label: t(`method.${m}`) }))}
        />
      </div>
    </div>
  )
}
