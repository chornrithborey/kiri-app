import { Check, ClipboardCopy, Image, LoaderCircle, Share2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsDesktop } from '@/lib/hooks'
import type { Receipt } from '@/lib/receipt'
import { canShareImages, copyImage, renderReceipt, shareImage } from '@/lib/receiptImage'
import { copyText } from '@/lib/summary'
import { cn } from '@/lib/utils'

interface CopyButtonsProps {
  /** Both are built on click, so they always have the latest figures. */
  getText: () => string
  getReceipt: () => Receipt
}

type Kind = 'text' | 'image' | 'share'
type Outcome = 'copied' | 'saved' | 'failed' | 'shareFailed'

const MESSAGE = {
  copied: 'share.copied',
  saved: 'share.imageSaved',
  failed: 'share.copyFailed',
  shareFailed: 'share.shareFailed',
} as const

/**
 * App-bar icons that send a document to a chat: copy as text, copy as a receipt image, and on
 * phones share the image straight to another app (Telegram, Messenger).
 * The icon turns into a check and a short toast says what happened.
 */
export function CopyButtons({ getText, getReceipt }: CopyButtonsProps) {
  const { t } = useTranslation()
  const isDesktop = useIsDesktop()
  const [shareSupported] = useState(canShareImages)
  const [result, setResult] = useState<{ kind: Kind; outcome: Outcome } | null>(null)
  const [drawing, setDrawing] = useState<Kind | null>(null)

  useEffect(() => {
    if (!result) return
    const timer = window.setTimeout(() => setResult(null), 2500)
    return () => window.clearTimeout(timer)
  }, [result])

  /** Busy only while drawing, not while the share menu is open. */
  const draw = (kind: Kind, receipt: Receipt): Promise<Blob> => {
    setDrawing(kind)
    return renderReceipt(receipt).finally(() => setDrawing(null))
  }

  const onCopyText = async (): Promise<void> => {
    setResult({ kind: 'text', outcome: (await copyText(getText())) ? 'copied' : 'failed' })
  }
  const onCopyImage = async (): Promise<void> => {
    const receipt = getReceipt()
    const outcome = await copyImage(draw('image', receipt), receipt.fileName)
    setResult(outcome === 'shared' ? null : { kind: 'image', outcome }) // the share menu speaks for itself
  }
  const onShare = async (): Promise<void> => {
    const receipt = getReceipt()
    const ok = await shareImage(draw('share', receipt), receipt.fileName)
    setResult(ok ? null : { kind: 'share', outcome: 'shareFailed' })
  }

  const failed = result?.outcome === 'failed' || result?.outcome === 'shareFailed'
  const button = (kind: Kind, label: string, icon: ReactNode, onClick: () => Promise<void>): ReactNode => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-busy={drawing === kind}
      disabled={drawing !== null}
      onClick={() => void onClick()}
      className="flex size-11 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 active:bg-slate-200 disabled:opacity-60"
    >
      {drawing === kind ? (
        <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />
      ) : result?.kind === kind && !failed ? (
        <Check aria-hidden="true" className="size-5 text-emerald-700" />
      ) : (
        icon
      )}
    </button>
  )

  return (
    <>
      <div className="flex shrink-0">
        {button('text', t('share.copySummary'), <ClipboardCopy aria-hidden="true" className="size-5" />, onCopyText)}
        {button('image', t('share.copyImage'), <Image aria-hidden="true" className="size-5" />, onCopyImage)}
        {!isDesktop &&
          shareSupported &&
          button('share', t('share.shareImage'), <Share2 aria-hidden="true" className="size-5" />, onShare)}
      </div>
      <div
        role="status"
        aria-live="polite"
        className={cn(
          'pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 transition-opacity',
          result ? 'opacity-100' : 'opacity-0',
        )}
      >
        {result && (
          <span
            className={cn(
              'rounded-full px-4 py-2 text-sm font-medium text-white shadow-lg',
              failed ? 'bg-red-700' : 'bg-slate-900',
            )}
          >
            {t(MESSAGE[result.outcome])}
          </span>
        )}
      </div>
    </>
  )
}
