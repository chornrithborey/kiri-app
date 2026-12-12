import { Check, ClipboardCopy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { copyText } from '@/lib/summary'
import { cn } from '@/lib/utils'

interface CopyButtonProps {
  /** Built on click, so it always has the latest figures. */
  getText: () => string
  label?: string
  className?: string
}

/** Copies a document summary for pasting into a chat; says "Copied" for a moment. */
export function CopyButton({ getText, label, className }: CopyButtonProps) {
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
    <div className={cn('flex flex-col', className)}>
      <Button variant="secondary" className="w-full" onClick={() => void onCopy()}>
        {state === 'copied' ? (
          <Check aria-hidden="true" className="size-5 text-emerald-700" />
        ) : (
          <ClipboardCopy aria-hidden="true" className="size-5" />
        )}
        {state === 'copied' ? t('share.copied') : (label ?? t('share.copySummary'))}
      </Button>
      <p role="status" aria-live="polite" className={cn('text-sm text-red-700', state !== 'failed' && 'sr-only')}>
        {state === 'failed' ? t('share.copyFailed') : state === 'copied' ? t('share.copied') : ''}
      </p>
    </div>
  )
}
