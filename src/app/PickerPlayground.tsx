import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CustomerPicker } from '@/components/CustomerPicker'
import { Chips } from '@/components/Chips'
import { MoneyText } from '@/components/MoneyText'
import { PageHeader } from '@/components/PageHeader'
import { ProductPicker, type PickedLine } from '@/components/ProductPicker'
import { Button } from '@/components/ui/button'
import type { LocalCustomer } from '@/lib/db/schema'
import { useCurrentRate, useLocalName } from '@/lib/hooks'
import type { Currency } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { usePermissions } from './auth-context'

/**
 * Development-only screen (/dev/pickers) to try CustomerPicker and ProductPicker against the
 * local cache, including offline, until the invoice form uses them in Phase 2.
 */
export function PickerPlayground() {
  const { t } = useTranslation()
  const localName = useLocalName()
  const { canEditCustomers } = usePermissions()
  const rate = useCurrentRate()
  const [currency, setCurrency] = useState<Currency>('USD')
  const [customerOpen, setCustomerOpen] = useState(false)
  const [productOpen, setProductOpen] = useState(false)
  const [customer, setCustomer] = useState<LocalCustomer | null>(null)
  const [lines, setLines] = useState<PickedLine[]>([])

  return (
    <>
      <PageHeader title="Pickers (dev)" backTo="/" />
      <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
        <Button variant="secondary" onClick={() => setCustomerOpen(true)}>
          {customer ? customer.name : t('customers.pick')}
        </Button>
        <Chips<Currency>
          variant="segmented"
          label="Currency"
          value={currency}
          onChange={(next) => {
            setCurrency(next)
            setLines([])
          }}
          options={[
            { value: 'USD', label: 'USD' },
            { value: 'KHR', label: 'KHR', disabled: rate == null },
          ]}
        />
        <Button onClick={() => setProductOpen(true)}>{t('products.pick')}</Button>
        <ul className="divide-y divide-slate-200 rounded-2xl bg-white">
          {lines.map((line, index) => (
            <li key={index} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                {localName(line.product)} × {formatQty(line.qty)} {t(`unit.${line.product.unit}`)}
              </span>
              <MoneyText money={{ amountMinor: line.unitPriceMinor, currency: line.currency }} />
            </li>
          ))}
        </ul>
      </div>
      <CustomerPicker
        open={customerOpen}
        onOpenChange={setCustomerOpen}
        onPick={setCustomer}
        canCreate={canEditCustomers}
      />
      <ProductPicker
        open={productOpen}
        onOpenChange={setProductOpen}
        onPick={(line) => setLines((current) => [...current, line])}
        currency={currency}
        rate={rate}
      />
    </>
  )
}
