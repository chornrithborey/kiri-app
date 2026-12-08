import { useTranslation } from 'react-i18next'
import { BottomSheet } from '@/components/BottomSheet'
import { MoneyText } from '@/components/MoneyText'
import { SlideToConfirm } from '@/components/SlideToConfirm'
import { Button } from '@/components/ui/button'
import { dueDateFor, formatDate } from '@/lib/dates'
import type { InvoiceTerms, LocalCustomer } from '@/lib/db/schema'
import { useIsDesktop, useLocalName } from '@/lib/hooks'
import { formatMoney, lineTotalMinor, parseMoneyInput, type Currency } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { cn } from '@/lib/utils'
import type { CreditPosition, DraftLine, DraftSummary } from './invoiceUtils'
import type { PaymentDraft } from './PaymentFields'

interface ReviewSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  customer: LocalCustomer
  lines: DraftLine[]
  currency: Currency
  rate: number
  terms: InvoiceTerms
  date: string
  summary: DraftSummary
  payment: PaymentDraft
  credit: CreditPosition | null
  saving: boolean
  onConfirm: () => void
}

/**
 * Review & save (FR-I8..I10). On phones saving needs slide-to-confirm; on desktop a button.
 * "Edit invoice" just closes the sheet, so nothing typed is lost.
 */
export function ReviewSheet({
  open,
  onOpenChange,
  customer,
  lines,
  currency,
  rate,
  terms,
  date,
  summary,
  payment,
  credit,
  saving,
  onConfirm,
}: ReviewSheetProps) {
  const { t, i18n } = useTranslation()
  const isDesktop = useIsDesktop()
  const localName = useLocalName()
  const { totals } = summary
  const money = (amountMinor: number, cur: Currency = currency): string =>
    formatMoney({ amountMinor, currency: cur })
  const usd = parseMoneyInput(payment.usdText, 'USD') ?? 0
  const khr = parseMoneyInput(payment.khrText, 'KHR') ?? 0
  const row = 'flex items-baseline justify-between gap-3 py-1'

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('invoices.reviewTitle')}
      description={t('invoices.numberOnSave')}
      footer={
        <div className="flex flex-col gap-2">
          {isDesktop ? (
            <Button size="lg" disabled={saving} onClick={onConfirm}>
              {t('invoices.save')}
            </Button>
          ) : (
            <SlideToConfirm label={t('invoices.slideToSave')} disabled={saving} onConfirm={onConfirm} />
          )}
          <Button variant="ghost" disabled={saving} onClick={() => onOpenChange(false)}>
            {t('invoices.edit')}
          </Button>
        </div>
      }
    >
      <p className="text-lg font-semibold text-slate-900">{customer.name}</p>
      <p className="text-sm text-slate-600">
        {formatDate(date, i18n.language)} · {t(`terms.${terms}`)} ·{' '}
        {t('invoices.dueOn', { date: formatDate(dueDateFor(date, terms), i18n.language) })}
      </p>

      <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-200">
        {lines.map((line) => (
          <li key={line.id} className="flex items-baseline justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block text-base text-slate-900">{localName(line.product)}</span>
              <span className="block text-sm text-slate-600">
                {formatQty(line.qty)} {t(`unit.${line.product.unit}`)} × {money(line.unitPriceMinor)}
              </span>
            </span>
            <span className="shrink-0 tabular-nums">{money(lineTotalMinor(line.qty, line.unitPriceMinor))}</span>
          </li>
        ))}
      </ul>

      <dl className="mt-3 text-base text-slate-700">
        {totals.discountMinor > 0 && (
          <div className={row}>
            <dt>{t('invoices.discount')}</dt>
            <dd className="tabular-nums">−{money(totals.discountMinor)}</dd>
          </div>
        )}
        {totals.roundingMinor !== 0 && (
          <div className={row}>
            <dt>{t('invoices.rounding')}</dt>
            <dd className="tabular-nums">{money(totals.roundingMinor)}</dd>
          </div>
        )}
        <div className={cn(row, 'text-xl font-bold text-slate-900')}>
          <dt>{t('invoices.total')}</dt>
          <dd>
            <MoneyText
              money={{ amountMinor: totals.totalMinor, currency }}
              equivalentRate={rate}
              className="block text-right"
            />
          </dd>
        </div>
        {(usd > 0 || khr > 0) && (
          <div className={row}>
            <dt>
              {t('invoices.paidNow')} · {t(`method.${payment.method}`)}
            </dt>
            <dd className="text-right tabular-nums">
              {[usd > 0 ? money(usd, 'USD') : null, khr > 0 ? money(khr, 'KHR') : null]
                .filter(Boolean)
                .join(' + ')}
            </dd>
          </div>
        )}
        <div className={cn(row, 'font-semibold text-slate-900')}>
          <dt>{t('invoices.balanceDue')}</dt>
          <dd className="tabular-nums">{money(Math.max(summary.balanceMinor, 0))}</dd>
        </div>
      </dl>

      {credit && credit.overCents > 0 && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-900">
          {t('invoices.creditOver', { over: money(credit.overCents, 'USD') })}
        </p>
      )}
    </BottomSheet>
  )
}
