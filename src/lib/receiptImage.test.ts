import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyImage, wrapText } from './receiptImage'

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
