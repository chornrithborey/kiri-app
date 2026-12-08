import { bpsToPercent, centsToDecimal, type CsvCell } from '@/lib/csv'
import type { Period } from '@/lib/periods'
import type { CustomerProfitRow, PnlStatement, ProductProfitRow } from '@/lib/reports'

// CSV versions of the three reports (FR-R5). Amounts are US dollars as plain decimals.
// `label` turns a message key into the text of the current language.
type Label = (key: string) => string

const head = (title: string, period: Period, label: Label): CsvCell[][] => [
  [title],
  [label('period.from'), period.from, label('period.to'), period.to],
  [label('reports.usdNote')],
  [],
]

export function pnlCsv(pnl: PnlStatement, period: Period, label: Label): CsvCell[][] {
  const money = (key: string, cents: number, bps?: number | null): CsvCell[] => [
    label(key),
    centsToDecimal(cents),
    bps === undefined ? null : bpsToPercent(bps),
  ]
  return [
    ...head(label('reports.pnl'), period, label),
    [label('reports.line'), 'USD', label('reports.marginPct')],
    money('reports.revenue', pnl.revenue),
    money('reports.cogs', pnl.cogs, pnl.cogsShareBps),
    money('reports.grossProfit', pnl.grossProfit, pnl.grossMarginBps),
    money('expense.fuel', pnl.fuel),
    money('expense.loading', pnl.loading),
    money('expense.unloading', pnl.unloading),
    money('expenses.otherTrip', pnl.otherTrip),
    money('reports.tripCosts', pnl.tripCosts),
    money('reports.afterDeliveries', pnl.profitAfterDeliveries),
    money('expense.overhead', pnl.overhead),
    money('reports.netProfit', pnl.netProfit, pnl.netMarginBps),
  ]
}

export function productCsv(
  rows: readonly ProductProfitRow[],
  adjustment: number,
  period: Period,
  label: Label,
  name: (row: ProductProfitRow) => string,
): CsvCell[][] {
  return [
    ...head(label('reports.byProduct'), period, label),
    [
      label('products.sku'),
      label('reports.product'),
      label('reports.qtySold'),
      label('products.unit'),
      label('reports.revenue'),
      label('reports.cogs'),
      label('reports.grossProfit'),
      label('reports.marginPct'),
    ],
    ...rows.map((row): CsvCell[] => [
      row.sku,
      name(row),
      row.qty,
      label(`unit.${row.unit}`),
      centsToDecimal(row.revenue),
      centsToDecimal(row.cogs),
      centsToDecimal(row.grossProfit),
      bpsToPercent(row.marginBps),
    ]),
    ...(adjustment !== 0
      ? [[null, label('reports.discounts'), null, null, centsToDecimal(adjustment), null, centsToDecimal(adjustment), null]]
      : []),
  ]
}

export function customerCsv(rows: readonly CustomerProfitRow[], period: Period, label: Label): CsvCell[][] {
  return [
    ...head(label('reports.byCustomer'), period, label),
    [
      label('reports.customer'),
      label('reports.invoices'),
      label('reports.revenue'),
      label('reports.cogs'),
      label('reports.tripCosts'),
      label('reports.netProfit'),
      label('reports.owed'),
    ],
    ...rows.map((row): CsvCell[] => [
      row.name,
      row.invoices,
      centsToDecimal(row.revenue),
      centsToDecimal(row.cogs),
      centsToDecimal(row.trip),
      centsToDecimal(row.net),
      centsToDecimal(row.owed),
    ]),
  ]
}
