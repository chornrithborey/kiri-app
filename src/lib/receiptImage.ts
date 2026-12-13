import type { DocRow, Receipt } from '@/lib/receipt'

/**
 * Draws a receipt on a canvas and returns it as a PNG. Runs on the device, so it works offline,
 * and uses the bundled fonts, so Khmer is shaped the same as in the app.
 */

const WIDTH = 480
const PAD = 24
const INNER = WIDTH - PAD * 2
const GAP = 16
/** Sharp on phone screens; lowered for very long documents (see MAX_PIXELS). */
const SCALE = 2.5
/** iOS Safari refuses canvases above 16.7 million pixels. */
const MAX_PIXELS = 16_000_000
const FAMILY = "'Inter Variable', 'Noto Sans Khmer', ui-sans-serif, system-ui, sans-serif"

const INK = '#0f172a'
const MUTED = '#475569'
const RULE = '#cbd5e1'
const DANGER = '#b91c1c'

interface TextStyle {
  size: number
  weight: 400 | 600 | 700
  color: string
}

const font = ({ size, weight }: Pick<TextStyle, 'size' | 'weight'>): string => `${weight} ${size}px ${FAMILY}`
/** Tall enough for stacked Khmer glyphs. */
const lineHeight = (size: number): number => Math.round(size * 1.6)

/** Splits a word that has no spaces: Khmer at its word boundaries, anything else by character. */
function splitLong(token: string, byWord: boolean): string[] {
  if (typeof Intl.Segmenter !== 'function') return Array.from(token)
  const segmenter = new Intl.Segmenter('km', { granularity: byWord ? 'word' : 'grapheme' })
  return Array.from(segmenter.segment(token), (part) => part.segment)
}

/** Breaks text into lines no wider than maxWidth. Khmer is written without spaces between words. */
export function wrapText(text: string, maxWidth: number, measure: (text: string) => number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = ''
    const add = (piece: string, depth: 'token' | 'word' | 'character'): void => {
      if (measure((line + piece).trimEnd()) <= maxWidth) {
        line += piece
        return
      }
      const khmer = depth === 'token' && /\p{Script=Khmer}/u.test(piece)
      const tooWide = depth !== 'character' && measure(piece.trim()) > maxWidth
      if (khmer || tooWide) {
        for (const part of splitLong(piece, khmer)) add(part, khmer ? 'word' : 'character')
        return
      }
      if (line.trim() !== '') lines.push(line.trimEnd())
      line = piece.trimStart()
    }
    for (const token of paragraph.match(/\s*\S+/g) ?? []) add(token, 'token')
    lines.push(line.trimEnd())
  }
  return lines
}

/** Canvas does not wait for web fonts, so load every weight for the characters in use first. */
async function loadFonts(receipt: Receipt): Promise<void> {
  if (!document.fonts) return
  const text = JSON.stringify(receipt)
  try {
    await Promise.all(([400, 600, 700] as const).map((weight) => document.fonts.load(font({ size: 16, weight }), text)))
  } catch {
    // Not cached and offline: draw with the system font instead of failing.
  }
}

type Measure = (text: string, style: TextStyle) => number

/**
 * Measures text with the page's own layout. Mobile Safari gets the width of Khmer wrong on a
 * canvas, which also breaks textAlign 'right' and 'center', so the canvas is never asked.
 */
function createMeasure(): { measure: Measure; dispose: () => void } {
  const span = document.createElement('span')
  span.setAttribute('aria-hidden', 'true')
  span.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;white-space:pre;pointer-events:none'
  document.body.appendChild(span)
  const widths = new Map<string, number>()
  return {
    measure: (text, style) => {
      const css = font(style)
      const key = `${css}|${text}`
      let width = widths.get(key)
      if (width === undefined) {
        span.style.font = css
        span.textContent = text
        width = span.getBoundingClientRect().width
        widths.set(key, width)
      }
      return width
    },
    dispose: () => span.remove(),
  }
}

type Draw = (ctx: CanvasRenderingContext2D) => void

/** Lays the receipt out top to bottom; drawing waits until the height is known. */
function layout(receipt: Receipt, widthOf: Measure): { height: number; draws: Draw[] } {
  const draws: Draw[] = []
  let y = PAD

  /** Draws wrapped text from `top` and returns its height. */
  const text = (
    value: string,
    style: TextStyle,
    top: number,
    { x = PAD, width = INNER, align = 'left' }: { x?: number; width?: number; align?: 'left' | 'right' | 'center' } = {},
  ): number => {
    const height = lineHeight(style.size)
    const share = { left: 0, center: 0.5, right: 1 }[align] // of the free space, put before the line
    const lines = wrapText(value, width, (part) => widthOf(part, style)).map((line) => ({
      line,
      left: x + (width - widthOf(line, style)) * share,
    }))
    draws.push((ctx) => {
      ctx.font = font(style)
      ctx.fillStyle = style.color
      ctx.textAlign = 'left'
      ctx.textBaseline = 'alphabetic'
      lines.forEach(({ line, left }, index) => ctx.fillText(line, left, top + index * height + height * 0.7))
    })
    return lines.length * height
  }
  /** Left and right text side by side. The right one keeps its width, up to 60 %. */
  const pair = (left: string, leftStyle: TextStyle, right: string, rightStyle: TextStyle): void => {
    const rightWidth = Math.min(Math.ceil(widthOf(right, rightStyle)) + 1, INNER * 0.6)
    const leftHeight = text(left, leftStyle, y, { width: INNER - rightWidth - GAP })
    const rightHeight = text(right, rightStyle, y, { x: PAD + INNER - rightWidth, width: rightWidth, align: 'right' })
    y += Math.max(leftHeight, rightHeight)
  }
  const rule = (thickness: number, color: string): void => {
    const top = y
    draws.push((ctx) => {
      ctx.fillStyle = color
      ctx.fillRect(PAD, top, INNER, thickness)
    })
    y += thickness
  }
  const row = ({ label, value, note, strong }: DocRow): void => {
    const size = strong ? 19 : 15
    const valueStyle: TextStyle = { size, weight: strong ? 700 : 600, color: INK }
    if (value === undefined) y += text(label, valueStyle, y, { align: 'right' })
    else pair(label, strong ? valueStyle : { size, weight: 400, color: MUTED }, value, valueStyle)
    if (note) y += text(note, { size: 14, weight: 400, color: MUTED }, y, { align: 'right' })
  }

  if (receipt.businessName) y += text(receipt.businessName, { size: 22, weight: 700, color: INK }, y)
  for (const line of receipt.businessLines) y += text(line, { size: 14, weight: 400, color: MUTED }, y)
  y += 8
  rule(2, INK)
  y += 12

  const numberStyle: TextStyle = { size: 18, weight: 700, color: INK }
  pair(receipt.title, numberStyle, receipt.number, numberStyle)
  if (receipt.status) {
    const color = receipt.status.tone === 'danger' ? DANGER : MUTED
    y += text(receipt.status.text, { size: 15, weight: 700, color }, y, { align: 'right' })
  }
  y += 4
  receipt.details.forEach(row)

  for (const group of receipt.groups) {
    y += 12
    rule(1, RULE)
    y += 10
    if (group.heading) y += text(group.heading, { size: 16, weight: 700, color: INK }, y)
    for (const line of group.lines ?? []) y += text(line, { size: 14, weight: 400, color: MUTED }, y)
    for (const item of group.items) {
      y += 4
      const style: TextStyle = { size: 15, weight: 600, color: INK }
      pair(item.name, style, item.right, style)
      if (item.detail) y += text(item.detail, { size: 14, weight: 400, color: MUTED }, y)
    }
  }

  if (receipt.totals.length > 0) {
    y += 12
    rule(2, INK)
    y += 10
    receipt.totals.forEach(row)
  }
  if (receipt.note) {
    y += 12
    y += text(receipt.note, { size: 14, weight: 400, color: INK }, y)
  }
  if (receipt.footer) {
    y += 12
    rule(1, RULE)
    y += 10
    y += text(receipt.footer, { size: 14, weight: 400, color: MUTED }, y, { align: 'center' })
  }
  return { height: Math.ceil(y + PAD), draws }
}

export async function renderReceipt(receipt: Receipt): Promise<Blob> {
  await loadFonts(receipt)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas_unavailable')

  const { measure, dispose } = createMeasure()
  let height: number
  let draws: Draw[]
  try {
    ;({ height, draws } = layout(receipt, measure))
  } finally {
    dispose()
  }
  const scale = Math.min(SCALE, Math.sqrt(MAX_PIXELS / (WIDTH * height)))
  canvas.width = Math.floor(WIDTH * scale)
  canvas.height = Math.floor(height * scale)
  ctx.scale(scale, scale)
  ctx.fillStyle = '#ffffff' // a PNG is transparent otherwise: unreadable in a dark chat
  ctx.fillRect(0, 0, WIDTH, height)
  for (const draw of draws) draw(ctx)

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas_export_failed'))), 'image/png')
  })
}

const pngFile = (parts: BlobPart[], fileName: string): File =>
  new File(parts, `${fileName}.png`, { type: 'image/png' })

/** Whether this browser can hand an image to another app (phones, over https). */
export function canShareImages(): boolean {
  try {
    return typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files: [pngFile(['x'], 'test')] }))
  } catch {
    return false
  }
}

/** Opens the phone's share menu (Telegram, Messenger, …) with the image. False when it could not. */
export async function shareImage(image: Promise<Blob>, fileName: string): Promise<boolean> {
  try {
    await navigator.share({ files: [pngFile([await image], fileName)] })
    return true
  } catch (cause) {
    return cause instanceof DOMException && cause.name === 'AbortError' // closed by the user: not a failure
  }
}

export type CopyImageResult ='copied' | 'shared' | 'saved' | 'failed'

/**
 * Copy an image to the clipboard. Where the browser cannot, opens the share sheet, and
 * failing that downloads the file.
 */
export async function copyImage(image: Promise<Blob>, fileName: string): Promise<CopyImageResult> {
  image.catch(() => undefined) // handled below; avoids an unhandled rejection meanwhile
  try {
    if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
      // Safari only allows this during the tap itself, so it gets the promise, not the result.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })])
      return 'copied'
    }
  } catch {
    // fall through to sharing
  }
  let file: File
  try {
    file = pngFile([await image], fileName)
  } catch {
    return 'failed'
  }
  if (canShareImages() && (await shareImage(image, fileName))) return 'shared'
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return 'saved'
}
