import { Check, ChevronsRight } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { cn } from '@/lib/utils'

interface SlideToConfirmProps {
  /** Shown on the track and used as the accessible name, e.g. "Slide to save". */
  label: string
  onConfirm: () => void
  disabled?: boolean
  className?: string
}

const KNOB = 56 // px
const THRESHOLD = 0.9 // FR-I9: drag past ~90%

/**
 * Slide left → right to confirm (FR-I9). Releasing early snaps back. Pointer events with
 * capture, so the drag keeps tracking outside the knob. Keyboard alternative: Enter (or
 * Space) on the focused slider. Screen readers (TalkBack, VoiceOver) activate it with a
 * double tap, which arrives as a click without a pointer; a real tap never confirms.
 */
export function SlideToConfirm({ label, onConfirm, disabled = false, className }: SlideToConfirmProps) {
  const track = useRef<HTMLDivElement>(null)
  // The live drag position is kept in a ref: a fast flick can end before React re-renders,
  // so the release decision must not depend on rendered state.
  const drag = useRef<{ startX: number; max: number; x: number } | null>(null)
  const [offset, setOffset] = useState(0)
  const [progress, setProgress] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [confirmed, setConfirmed] = useState(false)

  const locked = disabled || confirmed

  const confirm = (): void => {
    if (locked) return
    setConfirmed(true)
    setProgress(1)
    onConfirm()
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (locked || !track.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { startX: event.clientX - offset, max: track.current.clientWidth - KNOB - 8, x: offset }
    setDragging(true)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return
    const { startX, max } = drag.current
    const next = Math.min(Math.max(event.clientX - startX, 0), max)
    drag.current.x = next
    setOffset(next)
    setProgress(max > 0 ? next / max : 0)
  }
  const onPointerEnd = (): void => {
    if (!drag.current) return
    const { max, x } = drag.current
    drag.current = null
    setDragging(false)
    if (max > 0 && x / max >= THRESHOLD) {
      setOffset(max)
      confirm()
    } else {
      setOffset(0) // released early: snap back
      setProgress(0)
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      confirm()
    }
  }

  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.detail === 0) confirm() // synthesised by assistive technology, not a tap
  }

  return (
    <div
      ref={track}
      className={cn(
        'relative h-16 select-none overflow-hidden rounded-full bg-teal-100 p-1',
        disabled && 'opacity-50',
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 rounded-full bg-teal-600/30"
        style={{ width: offset + KNOB + 4 }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center pl-12 text-base font-semibold text-teal-900"
        style={{ opacity: confirmed ? 1 : Math.max(1 - progress * 1.5, 0) }}
      >
        {label}
      </span>
      <div
        role="slider"
        tabIndex={locked ? -1 : 0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        aria-disabled={locked || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
        onClick={onClick}
        className={cn(
          'relative flex items-center justify-center rounded-full bg-teal-700 text-white shadow-md',
          'touch-none cursor-grab active:cursor-grabbing',
          !dragging && 'transition-transform duration-200',
        )}
        style={{ width: KNOB, height: KNOB, transform: `translateX(${offset}px)` }}
      >
        {confirmed ? (
          <Check aria-hidden="true" className="size-7" />
        ) : (
          <ChevronsRight aria-hidden="true" className="size-7" />
        )}
      </div>
    </div>
  )
}
