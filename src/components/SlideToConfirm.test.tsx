import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SlideToConfirm } from './SlideToConfirm'

// jsdom has no layout: give the track a width (300 px → 236 px of travel) and stub capture.
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 300 })
  HTMLElement.prototype.setPointerCapture = vi.fn()
})
afterAll(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original)
})

function drag(slider: HTMLElement, distance: number): void {
  fireEvent.pointerDown(slider, { pointerId: 1, clientX: 10 })
  fireEvent.pointerMove(slider, { pointerId: 1, clientX: 10 + distance })
  fireEvent.pointerUp(slider, { pointerId: 1, clientX: 10 + distance })
}

describe('SlideToConfirm (FR-I9)', () => {
  it('confirms when dragged past 90%', () => {
    const onConfirm = vi.fn()
    render(<SlideToConfirm label="Slide to save" onConfirm={onConfirm} />)
    drag(screen.getByRole('slider', { name: 'Slide to save' }), 230) // 230 / 236 = 97%
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('confirms a fast flick whose release arrives before the next render', () => {
    const onConfirm = vi.fn()
    render(<SlideToConfirm label="Slide to save" onConfirm={onConfirm} />)
    const slider = screen.getByRole('slider')
    // Dispatch move and up in the same tick, without letting React re-render in between.
    act(() => {
      slider.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 10 }))
      slider.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 250 }))
      slider.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 250 }))
    })
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('snaps back when released early', () => {
    const onConfirm = vi.fn()
    render(<SlideToConfirm label="Slide to save" onConfirm={onConfirm} />)
    const slider = screen.getByRole('slider')
    drag(slider, 200) // 85%
    expect(onConfirm).not.toHaveBeenCalled()
    expect(slider).toHaveAttribute('aria-valuenow', '0')
    expect(slider.style.transform).toBe('translateX(0px)')
  })

  it('reports progress while dragging and cannot go past the end', () => {
    render(<SlideToConfirm label="Slide to save" onConfirm={() => {}} />)
    const slider = screen.getByRole('slider')
    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 10 })
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 128 })
    expect(slider).toHaveAttribute('aria-valuenow', '50')
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 900 })
    expect(slider).toHaveAttribute('aria-valuenow', '100')
  })

  it('keyboard alternative: Enter on the focused slider, once only', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    render(<SlideToConfirm label="Slide to save" onConfirm={onConfirm} />)
    await user.tab()
    expect(screen.getByRole('slider')).toHaveFocus()
    await user.keyboard('{Enter}{Enter}')
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('does nothing while disabled', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    render(<SlideToConfirm label="Slide to save" onConfirm={onConfirm} disabled />)
    const slider = screen.getByRole('slider')
    drag(slider, 236)
    slider.focus()
    await user.keyboard('{Enter}')
    expect(onConfirm).not.toHaveBeenCalled()
    expect(slider).toHaveAttribute('aria-disabled', 'true')
  })
})
