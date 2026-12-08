import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

interface BottomSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  /** Sticks to the bottom of the sheet (primary action). */
  footer?: ReactNode
  /** Fill the whole screen on phones (long pickers); a tall dialog on desktop. */
  fullScreen?: boolean
  className?: string
  children: ReactNode
}

/**
 * Slide-up dialog on phones, centred dialog on desktop. Radix Dialog provides the
 * focus trap, Escape to close, scroll lock and dialog semantics.
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  footer,
  fullScreen = false,
  className,
  children,
}: BottomSheetProps) {
  const { t } = useTranslation()
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-900/50 animate-[fade-in_150ms_ease-out]" />
        <Dialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 flex flex-col bg-white shadow-2xl',
            fullScreen ? 'h-dvh pt-safe md:h-[85vh]' : 'max-h-[92dvh] rounded-t-2xl',
            'animate-[sheet-up_200ms_ease-out] pb-safe',
            'md:inset-x-auto md:bottom-auto md:left-1/2 md:top-1/2 md:w-full md:max-w-lg md:-translate-x-1/2',
            'md:-translate-y-1/2 md:rounded-2xl md:animate-[fade-in_150ms_ease-out]',
            className,
          )}
        >
          <div className="flex items-start gap-2 border-b border-slate-200 px-4 py-2">
            <div className="min-w-0 flex-1 py-2">
              <Dialog.Title className="text-lg font-semibold text-slate-900">{title}</Dialog.Title>
              {description && (
                <Dialog.Description className="text-sm text-slate-600">{description}</Dialog.Description>
              )}
            </div>
            <Dialog.Close
              aria-label={t('common.close')}
              className="flex size-11 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
            >
              <X aria-hidden="true" className="size-5" />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{children}</div>
          {footer && <div className="border-t border-slate-200 px-4 py-3">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
