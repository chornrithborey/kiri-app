import { ArrowLeft, Printer } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/dates'
import { useSettings } from '@/lib/hooks'
import i18n from '@/lib/i18n'
import { formatEquivalent, formatMoney, type Currency } from '@/lib/money'
import { formatQty } from '@/lib/qty'
import { useInvoice } from './useInvoice'

const km = i18n.getFixedT('km')
const en = i18n.getFixedT('en')

/** Paper labels are always Khmer and English together, whatever the app language (FR-I14). */
function Both({ k }: { k: string }) {
  return (
    <>
      <span lang="km">{km(k)}</span>
      <span lang="en" className="text-slate-600">
        {' / '}
        {en(k)}
      </span>
    </>
  )
}

/**
 * Printable invoice (/invoices/:id/print). The browser's print dialog saves it as a PDF or
 * sends it to a printer; fonts are bundled, so Khmer renders correctly offline too.
 */
export function InvoicePrintScreen() {
  const { t } = useTranslation()
  const { id } = useParams()
  const settings = useSettings()
  const data = useInvoice(id)

  if (data === undefined) {
    return (
      <p role="status" className="p-8 text-center text-slate-600">
        {t('common.loading')}
      </p>
    )
  }
  if (data === null) return <p className="p-8 text-center text-slate-600">{t('invoices.notFound')}</p>

  const { invoice, customer, lines, payments, products } = data
  const currency = invoice.currency
  const money = (amountMinor: number, cur: Currency = currency): string =>
    formatMoney({ amountMinor, currency: cur })
  const balance = invoice.status === 'void' ? 0 : Math.max(invoice.balance_minor, 0)
  const th = 'border-b-2 border-slate-900 px-2 py-2 text-left text-sm font-semibold'
  const td = 'border-b border-slate-300 px-2 py-2 align-top text-sm'
  const sum = 'flex justify-between gap-6 py-1'

  return (
    <div className="min-h-full bg-slate-200 print:bg-white">
      <div className="flex items-center gap-2 p-3 print:hidden">
        <Link
          to={`/invoices/${invoice.id}`}
          aria-label={t('common.back')}
          className="flex size-11 items-center justify-center rounded-xl bg-white text-slate-700"
        >
          <ArrowLeft aria-hidden="true" className="size-5" />
        </Link>
        <Button className="flex-1 md:flex-none" onClick={() => window.print()}>
          <Printer aria-hidden="true" className="size-5" />
          {t('invoices.printOrPdf')}
        </Button>
      </div>

      <article className="mx-auto max-w-[210mm] bg-white p-6 text-slate-900 shadow print:max-w-none print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
          <div>
            <p className="text-2xl font-bold">{settings.businessName}</p>
            {settings.address && <p className="text-sm">{settings.address}</p>}
            {settings.phone && <p className="text-sm">{settings.phone}</p>}
          </div>
          <div className="text-right">
            <h1 className="text-xl font-bold">
              <Both k="print.invoice" />
            </h1>
            <p className="text-lg font-semibold">{invoice.number ?? t('invoices.pendingNumber')}</p>
            {invoice.status === 'void' && <p className="text-lg font-bold text-red-700">VOID</p>}
          </div>
        </header>

        <section className="grid grid-cols-2 gap-4 py-4 text-sm">
          <div>
            <p className="font-semibold">
              <Both k="print.customer" />
            </p>
            <p className="text-base font-semibold">{customer?.name ?? '—'}</p>
            {customer?.phone && <p>{customer.phone}</p>}
            {customer?.site && <p>{customer.site}</p>}
          </div>
          <dl className="justify-self-end text-right">
            <div>
              <dt className="inline font-semibold">
                <Both k="print.date" />:{' '}
              </dt>
              <dd className="inline">{formatDate(invoice.invoice_date, 'en')}</dd>
            </div>
            <div>
              <dt className="inline font-semibold">
                <Both k="print.due" />:{' '}
              </dt>
              <dd className="inline">{formatDate(invoice.due_date, 'en')}</dd>
            </div>
          </dl>
        </section>

        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th scope="col" className={th}>#</th>
              <th scope="col" className={th}>
                <Both k="print.item" />
              </th>
              <th scope="col" className={`${th} text-right`}>
                <Both k="print.qty" />
              </th>
              <th scope="col" className={`${th} text-right`}>
                <Both k="print.price" />
              </th>
              <th scope="col" className={`${th} text-right`}>
                <Both k="print.amount" />
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const product = products[index]
              return (
                <tr key={line.id}>
                  <td className={td}>{index + 1}</td>
                  <td className={td}>
                    {product?.name_km && (
                      <span lang="km" className="block">
                        {product.name_km}
                      </span>
                    )}
                    <span className="block">{product?.name_en ?? '—'}</span>
                  </td>
                  <td className={`${td} whitespace-nowrap text-right tabular-nums`}>
                    {formatQty(line.qty)} {product ? en(`unit.${product.unit}`) : ''}
                  </td>
                  <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{money(line.unit_price_minor)}</td>
                  <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{money(line.line_total_minor)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>

        <section className="ml-auto mt-4 w-full max-w-sm text-sm">
          <div className={sum}>
            <span>
              <Both k="print.subtotal" />
            </span>
            <span className="tabular-nums">{money(invoice.subtotal_minor)}</span>
          </div>
          {invoice.discount_minor > 0 && (
            <div className={sum}>
              <span>
                <Both k="print.discount" />
              </span>
              <span className="tabular-nums">−{money(invoice.discount_minor)}</span>
            </div>
          )}
          {invoice.rounding_minor !== 0 && (
            <div className={sum}>
              <span>
                <Both k="print.rounding" />
              </span>
              <span className="tabular-nums">{money(invoice.rounding_minor)}</span>
            </div>
          )}
          <div className={`${sum} border-t-2 border-slate-900 text-lg font-bold`}>
            <span>
              <Both k="print.total" />
            </span>
            <span className="tabular-nums">{money(invoice.total_minor)}</span>
          </div>
          <p className="text-right text-slate-600">
            {formatEquivalent({ amountMinor: invoice.total_minor, currency }, invoice.fx_rate)} · $1 ={' '}
            {money(Math.round(invoice.fx_rate), 'KHR')}
          </p>
          {payments.map((payment) => (
            <div key={payment.id} className={sum}>
              <span>
                <Both k="print.paid" /> · {en(`method.${payment.method}`)}
              </span>
              <span className="tabular-nums">{money(payment.amount_minor, payment.currency)}</span>
            </div>
          ))}
          <div className={`${sum} border-t border-slate-900 text-base font-bold`}>
            <span>
              <Both k="print.balance" />
            </span>
            <span className="tabular-nums">{money(balance)}</span>
          </div>
        </section>

        {invoice.note && <p className="mt-6 whitespace-pre-wrap text-sm">{invoice.note}</p>}
        {settings.invoiceFooter && (
          <footer className="mt-8 border-t border-slate-300 pt-3 text-center text-sm text-slate-700">
            {settings.invoiceFooter}
          </footer>
        )}
      </article>
    </div>
  )
}
