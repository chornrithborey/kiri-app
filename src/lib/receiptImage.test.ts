import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyImage, renderReceipt, wrapText } from './receiptImage'

/** Every character is 1 wide. */
const measure = (text: string): number => Array.from(text).length

describe('wrapText', () => {
  it('breaks at spaces and keeps explicit line breaks', () => {
    expect(wrapText('Portland cement 50 kg', 15, measure)).toEqual(['Portland cement', '50 kg'])
    expect(wrapText('one\ntwo', 20, measure)).toEqual(['one', 'two'])
  })

  it('breaks a word that is wider than the line', () => {
    expect(wrapText('ABCDEFGH', 3, measure)).toEqual(['ABC', 'DEF', 'GH'])
  })

  it('wraps Khmer, which has no spaces, without losing characters', () => {
    const text = 'ស៊ីម៉ងត៍សម្រាប់សាងសង់ផ្ទះធំ'
    const lines = wrapText(text, 12, measure)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join('')).toBe(text)
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(12)
  })
})

describe('renderReceipt', () => {
  afterEach(() => vi.restoreAllMocks())

  it('ends right-hand text at the right margin without asking the canvas to align or measure it', async () => {
    // Mobile Safari: canvas measureText / textAlign are wrong for Khmer. Page layout: 8 px a character.
    const fillText = vi.fn<(text: string, x: number, y: number) => void>()
    const ctx = { fillText, fillRect: vi.fn(), scale: vi.fn(), textAlign: '', measureText: () => ({ width: 0 }) }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['x'])))
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { width: measure(this.textContent ?? '') * 8 } as DOMRect
    })

    const date = '13 ធ្នូ 2026'
    await renderReceipt({
      fileName: 'INV-1',
      businessName: 'Kiri',
      businessLines: [],
      title: 'វិក្កយបត្រ',
      number: 'INV-1',
      details: [{ label: 'កាលបរិច្ឆេទ', value: date }],
      groups: [],
      totals: [],
    })

    expect(ctx.textAlign).toBe('left')
    const x = fillText.mock.calls.find(([text]) => text === date)![1]
    expect(x + measure(date) * 8).toBeCloseTo(480 - 24, 5)
    expect(document.querySelector('span')).toBeNull() // the measuring element is cleaned up
  })
})

describe('copyImage', () => {
  const png = new Blob(['x'], { type: 'image/png' })
  const stub = (parts: Record<string, unknown>): unknown => vi.stubGlobal('navigator', parts)
  const stubClipboardItem = (): unknown => vi.stubGlobal('ClipboardItem', class ClipboardItem {})

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('copies to the clipboard when the browser can', async () => {
    stubClipboardItem()
    const write = vi.fn().mockResolvedValue(undefined)
    stub({ clipboard: { write } })
    expect(await copyImage(Promise.resolve(png), 'INV-1')).toBe('copied')
    expect(write).toHaveBeenCalledOnce()
  })

  it('opens the share sheet when the clipboard refuses images', async () => {
    stubClipboardItem()
    const share = vi.fn().mockResolvedValue(undefined)
    stub({ clipboard: { write: vi.fn().mockRejectedValue(new Error('no')) }, canShare: () => true, share })
    expect(await copyImage(Promise.resolve(png), 'INV-1')).toBe('shared')
    expect((share.mock.calls[0]![0] as { files: File[] }).files[0]!.name).toBe('INV-1.png')
  })

  it('downloads the image when it can neither copy nor share', async () => {
    stub({})
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    expect(await copyImage(Promise.resolve(png), 'INV-1')).toBe('saved')
    expect(click).toHaveBeenCalledOnce()
  })

  it('reports a failure when the image could not be drawn', async () => {
    stub({})
    expect(await copyImage(Promise.reject(new Error('canvas_unavailable')), 'INV-1')).toBe('failed')
  })
})
