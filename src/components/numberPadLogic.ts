export type PadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back'

export interface PadOptions {
  /** 0 = whole numbers only (KHR, counts). */
  maxDecimals: number
  /** Longest integer part accepted. */
  maxIntegerDigits?: number
  /** "Fresh" mode: the first key replaces the current value instead of appending. */
  fresh?: boolean
}

/** The next text value after pressing a key. Never produces an invalid number. */
export function applyPadKey(value: string, key: PadKey, options: PadOptions): string {
  const { maxDecimals, maxIntegerDigits = 9, fresh = false } = options
  const current = fresh && key !== 'back' ? '' : value

  if (key === 'back') return fresh ? '' : current.slice(0, -1)

  if (key === '.') {
    if (maxDecimals === 0 || current.includes('.')) return current
    return current === '' ? '0.' : `${current}.`
  }

  const [whole = '', fraction] = current.split('.')
  if (fraction !== undefined) {
    return fraction.length >= maxDecimals ? current : current + key
  }
  if (whole === '0') return key // no leading zeros
  if (whole.length >= maxIntegerDigits) return current
  return current + key
}

/** Keep only what the pad itself could have produced (for typed / pasted desktop input). */
export function sanitizeNumberText(text: string, maxDecimals: number): string {
  let out = ''
  for (const char of text) {
    if (/\d/.test(char) || char === '.') {
      out = applyPadKey(out, char as PadKey, { maxDecimals, maxIntegerDigits: 12 })
    }
  }
  return out
}
