import { useTranslation } from 'react-i18next'
import { PageHeader } from '@/components/PageHeader'

/** Placeholder for tabs whose screens arrive in a later phase of docs/development-plan.md. */
export function ComingSoon({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader title={t(titleKey)} />
      <p className="p-8 text-center text-slate-600">{t('common.comingSoon')}</p>
    </>
  )
}
