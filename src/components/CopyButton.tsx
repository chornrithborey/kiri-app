import { Check, ClipboardCopy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { copyText } from '@/lib/summary'
import { cn } from '@/lib/utils'

interface CopyButtonProps {
  /** Built on click, so it always has the latest figures. */
  getText: () => string
  className?: string
}

/**
 * App-bar icon that copies a document summary for pasting into a chat. The icon turns into a
 * check and a short toast confirms (or says the copy failed).
 */
export function CopyButton({ getText, className }: CopyButtonProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (state === 'idle') return
    const timer = window.setTimeout(() => setState('idle'), 2500)
    return () => window.clearTimeout(timer)
  }, [state])

  const onCopy = async (): Promise<void> => {
    setState((await copyText(getText())) ? 'copied' : 'failed')
  }

  return (
    <>
      <button
        type="button"
        aria-label={t('share.copySummary')}
        title={t('share.copySummary')}
        onClick={() => void onCopy()}
        className={cn(
          'flex size-11 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 active:bg-slate-200',
          className,
        )}
      >
        {state === 'copied' ? (
          <Check aria-hidden="true" className="size-5 text-emerald-700" />
        ) : (
          <ClipboardCopy aria-hidden="true" className="size-5" />
        )}
      </button>
      <div
        role="status"
        aria-live="polite"
        className={cn(
          'pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 transition-opacity',
          state === 'idle' ? 'opacity-0' : 'opacity-100',
        )}
      >
        {state !== 'idle' && (
          <span
            className={cn(
              'rounded-full px-4 py-2 text-sm font-medium text-white shadow-lg',
              state === 'copied' ? 'bg-slate-900' : 'bg-red-700',
            )}
          >
            {state === 'copied' ? t('share.copied') : t('share.copyFailed')}
          </span>
        )}
      </div>
    </>
  )
}
