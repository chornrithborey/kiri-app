import { useLiveQuery } from 'dexie-react-hooks'
import { useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAuth, usePermissions } from '@/app/auth-context'
import { Chips } from '@/components/Chips'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { downloadCsv, parseCsv } from '@/lib/csv'
import { businessToday } from '@/lib/dates'
import { upsertCustomer } from '@/lib/db/commands/customers'
import { importOpenInvoice } from '@/lib/db/commands/invoices'
import { upsertProduct } from '@/lib/db/commands/products'
import { db } from '@/lib/db/schema'
import { useOutboxCounts, useSettings } from '@/lib/hooks'
import {
  checkCustomers,
  checkOpenInvoices,
  checkProducts,
  IMPORT_COLUMNS,
  IMPORT_KINDS,
  templateRows,
  type ImportCheck,
  type ImportContext,
  type ImportKind,
} from './importData'

interface Checked {
  fileName: string
  check: ImportCheck<unknown>
  /** Saves one checked row on this device and queues it for the server. */
  save: (value: unknown) => Promise<unknown>
}

type Progress = { state: 'idle' } | { state: 'saving'; done: number; total: number } | { state: 'done'; saved: number; failed: number }

/** Bring in products with opening stock, customers and unpaid invoices from CSV files. */
export function ImportScreen() {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const { canEditProducts: isOffice } = usePermissions()
  const settings = useSettings()
  const outbox = useOutboxCounts()
  const [kind, setKind] = useState<ImportKind>('products')
  const [checked, setChecked] = useState<Checked | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [progress, setProgress] = useState<Progress>({ state: 'idle' })

  const context = useLiveQuery(async (): Promise<Omit<ImportContext, 'today' | 'khrStep'>> => {
    const [products, customers, provinces, invoices] = await Promise.all([
      db.products.toArray(),
      db.customers.toArray(),
      db.provinces.toArray(),
      db.invoices.filter((invoice) => invoice.is_opening === true && invoice.status !== 'void').toArray(),
    ])
    return { products, customers, provinces, openInvoices: invoices }
  }, [])

  if (!isOffice) {
    return (
      <>
        <PageHeader title={t('import.title')} backTo="/settings" />
        <p className="p-6 text-center text-slate-600">{t('import.notAllowed')}</p>
      </>
    )
  }

  const reset = (): void => {
    setChecked(null)
    setUnreadable(false)
    setProgress({ state: 'idle' })
  }

  const onFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = '' // choosing the same file again must check it again
    if (!file || !context) return
    reset()
    let table: string[][]
    try {
      table = parseCsv(await file.text())
    } catch {
      setUnreadable(true)
      return
    }
    if (table.length < 2) {
      setUnreadable(true)
      return
    }
    const full: ImportContext = { ...context, today: businessToday(), khrStep: settings.khrRoundingStep }
    const createdBy = profile?.id ?? null
    if (kind === 'products') {
      setChecked({
        fileName: file.name,
        check: checkProducts(table, full),
        save: (value) => upsertProduct(value as Parameters<typeof upsertProduct>[0]),
      })
    } else if (kind === 'customers') {
      setChecked({
        fileName: file.name,
        check: checkCustomers(table, full),
        save: (value) => upsertCustomer(value as Parameters<typeof upsertCustomer>[0], { canSetCredit: true }),
      })
    } else {
      setChecked({
        fileName: file.name,
        check: checkOpenInvoices(table, full),
        save: (value) => importOpenInvoice(value as Parameters<typeof importOpenInvoice>[0], { createdBy }),
      })
    }
  }

  const ready = checked ? checked.check.rows.filter((row) => row.value != null) : []
  const problems = checked ? checked.check.rows.filter((row) => row.value == null) : []
  const blocked = checked != null && checked.check.missingColumns.length > 0

  const runImport = async (): Promise<void> => {
    if (!checked || progress.state !== 'idle') return
    let saved = 0
    let failed = 0
    setProgress({ state: 'saving', done: 0, total: ready.length })
    for (const row of ready) {
      try {
        await checked.save(row.value)
        saved += 1
      } catch {
        failed += 1
      }
      setProgress({ state: 'saving', done: saved + failed, total: ready.length })
    }
    setProgress({ state: 'done', saved, failed })
  }

  return (
    <>
      <PageHeader title={t('import.title')} backTo="/settings" />
      <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
        <section className="rounded-2xl bg-white p-4 shadow-sm">
          <Chips<ImportKind>
            label={t('import.what')}
            value={kind}
            onChange={(next) => {
              setKind(next)
              reset()
            }}
            options={IMPORT_KINDS.map((value) => ({ value, label: t(`import.kind.${value}`) }))}
          />
          <p className="mt-3 text-base text-slate-700">{t(`import.about.${kind}`)}</p>
          <p className="mt-2 text-sm text-slate-600">
            {t('import.columns')}: <span className="break-words font-mono text-slate-800">{IMPORT_COLUMNS[kind].join(', ')}</span>
          </p>
          <p className="mt-2 text-sm text-slate-600">{t('import.fileHint')}</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <Button
              variant="secondary"
              className="flex-1"
              onClick={() => downloadCsv(`kiri-import-${kind}.csv`, templateRows(kind))}
            >
              {t('import.template')}
            </Button>
            <label
              htmlFor="import-file"
              className="flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-xl bg-teal-700 px-4 text-base font-semibold text-white focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-teal-700"
            >
              {t('import.choose')}
              <input
                id="import-file"
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                disabled={!context || progress.state === 'saving'}
                onChange={(event) => void onFile(event)}
              />
            </label>
          </div>
        </section>

        {unreadable && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            {t('import.unreadable')}
          </p>
        )}

        {checked && (
          <section aria-label={t('import.report')} className="rounded-2xl bg-white p-4 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">
              {t('import.report')} · <span className="font-normal break-all">{checked.fileName}</span>
            </h2>
            {blocked ? (
              <p role="alert" className="mt-2 rounded-xl bg-red-50 p-3 text-sm text-red-800">
                {t('import.missingColumns', { columns: checked.check.missingColumns.join(', ') })}
              </p>
            ) : (
              <>
                <p role="status" className="mt-2 text-base text-slate-800">
                  {t('import.ready', { count: ready.length })}
                  {problems.length > 0 && <> · {t('import.problems', { count: problems.length })}</>}
                </p>
                {problems.length > 0 && (
                  <ul aria-label={t('import.problemList')} className="mt-2 divide-y divide-slate-100 rounded-xl border border-red-200">
                    {problems.map((row) => (
                      <li key={row.line} className="px-3 py-2 text-sm">
                        <p className="font-medium text-slate-900">
                          {t('import.line', { line: row.line })}
                          {row.label && <> · {row.label}</>}
                        </p>
                        <ul className="text-red-800">
                          {row.issues.map((issue) => (
                            <li key={`${issue.column}-${issue.code}`}>
                              <span className="font-mono">{issue.column}</span>:{' '}
                              {t(`import.issue.${issue.code}`, { defaultValue: t('import.issue.invalid') })}
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                )}
                {problems.length > 0 && <p className="mt-2 text-sm text-slate-600">{t('import.problemsHint')}</p>}

                {progress.state === 'idle' && (
                  <Button className="mt-3 w-full" disabled={ready.length === 0} onClick={() => void runImport()}>
                    {t('import.run', { count: ready.length })}
                  </Button>
                )}
                {progress.state === 'saving' && (
                  <p role="status" className="mt-3 text-base text-slate-700">
                    {t('import.saving', { done: progress.done, total: progress.total })}
                  </p>
                )}
                {progress.state === 'done' && (
                  <div role="status" className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
                    <p className="text-base font-medium">{t('import.done', { count: progress.saved })}</p>
                    {progress.failed > 0 && <p className="text-red-800">{t('import.notSaved', { count: progress.failed })}</p>}
                    <p className="mt-1">
                      {outbox.pending > 0
                        ? t('import.syncing', { count: outbox.pending })
                        : outbox.failed > 0
                          ? t('import.refused', { count: outbox.failed })
                          : t('import.synced')}
                    </p>
                    {outbox.failed > 0 && (
                      <Link to="/settings" className="mt-1 inline-flex min-h-11 items-center font-semibold underline">
                        {t('import.seeSync')}
                      </Link>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </>
  )
}
