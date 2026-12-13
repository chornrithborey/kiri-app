import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Receipt } from '@/lib/receipt'
import { CopyButtons } from './CopyButtons'

const receipt: Receipt = {
  fileName: 'INV-1048',
  businessName: 'Kiri Materials',
  businessLines: [],
  title: 'Invoice',
  number: 'INV-1048',
  details: [],
  groups: [],
  totals: [],
}
const share = vi.fn<(data: ShareData) => Promise<void>>()

/** jsdom has neither the Web Share API nor a canvas. */
const setShare = (supported: boolean): void => {
  Object.defineProperty(navigator, 'share', { configurable: true, value: supported ? share : undefined })
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: supported ? () => true : undefined })
}
const setDesktop = (desktop: boolean): void => {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({ matches: desktop, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList,
  )
}
const show = (): void => {
  render(<CopyButtons getText={() => 'text'} getReceipt={() => receipt} />)
}

beforeEach(() => {
  share.mockReset().mockResolvedValue(undefined)
  const context = new Proxy({}, { get: (_, key) => (key === 'measureText' ? () => ({ width: 10 }) : vi.fn()), set: () => true })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['x'], { type: 'image/png' })))
})
afterEach(() => {
  setShare(false)
  vi.restoreAllMocks()
})

describe('Share button', () => {
  it('opens the share menu with the receipt image on a phone', async () => {
    setShare(true)
    setDesktop(false)
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Share image' }))
    await waitFor(() => expect(share).toHaveBeenCalledOnce())
    expect(share.mock.calls[0]![0].files![0]!.name).toBe('INV-1048.png')
  })

  it('says nothing when the user closes the share menu, and reports a real failure', async () => {
    setShare(true)
    setDesktop(false)
    show()
    const button = screen.getByRole('button', { name: 'Share image' })
    share.mockRejectedValueOnce(new DOMException('closed', 'AbortError'))
    await userEvent.click(button)
    await waitFor(() => expect(share).toHaveBeenCalledOnce())
    expect(screen.getByRole('status')).toBeEmptyDOMElement()

    share.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
    await userEvent.click(button)
    expect(await screen.findByText('Could not share. Try again.')).toBeInTheDocument()
  })

  it('is hidden on desktop and where the browser cannot share images', () => {
    setShare(true)
    setDesktop(true)
    show()
    expect(screen.queryByRole('button', { name: 'Share image' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Copy as image' })).toBeInTheDocument()
  })

  it('is hidden on a phone whose browser cannot share images', () => {
    setShare(false)
    setDesktop(false)
    show()
    expect(screen.queryByRole('button', { name: 'Share image' })).toBeNull()
  })
})
