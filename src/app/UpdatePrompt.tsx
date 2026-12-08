import { useTranslation } from 'react-i18next'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { Button } from '@/components/ui/button'

/** Registers the service worker and offers a reload when a new version is waiting. */
export function UpdatePrompt() {
  const { t } = useTranslation()
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW()

  if (!needRefresh) return null
  return (
    <div
      role="alert"
      className="fixed inset-x-3 bottom-20 z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-slate-900 p-3 text-white shadow-xl"
    >
      <p className="flex-1 text-sm">{t('app.updateAvailable')}</p>
      <Button variant="secondary" onClick={() => void updateServiceWorker(true)}>
        {t('app.reload')}
      </Button>
    </div>
  )
}
