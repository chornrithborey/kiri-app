import { formatEquivalent, formatMoney, type Money } from '@/lib/money'
import { cn } from '@/lib/utils'

interface MoneyTextProps {
  money: Money
  /** Pass the document's rate (KHR per USD) to show the other-currency equivalent underneath. */
  equivalentRate?: number | null
  className?: string
}

/** Formats `{ amountMinor, currency }`: `$1,234.56` or `៛5,061,700`, optionally with `≈ …`. */
export function MoneyText({ money, equivalentRate, className }: MoneyTextProps) {
  return (
    <span className={cn('tabular-nums', className)}>
      {formatMoney(money)}
      {equivalentRate != null && (
        <span className="block text-sm font-normal text-slate-600">
          {formatEquivalent(money, equivalentRate)}
        </span>
      )}
    </span>
  )
}
