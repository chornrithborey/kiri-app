/**
 * Quantities are numeric(14,3) in the database. Arithmetic goes through integer
 * thousandths so 0.1 + 0.2 style float drift never reaches the screen or the server.
 */

const SCALE = 1000

function toMilli(qty: number): number {
  return Math.round(qty * SCALE)
}

export function addQty(a: number, b: number): number {
  return (toMilli(a) + toMilli(b)) / SCALE
}

export function subQty(a: number, b: number): number {
  return (toMilli(a) - toMilli(b)) / SCALE
}

/** Parse typed text ("1,250", "2.5") to a quantity with at most 3 decimals; null if invalid. */
export function parseQty(input: string): number | null {
  const text = input.replace(/[\s,]/g, '')
  const match = /^(\d*)(?:\.(\d{0,3}))?$/.exec(text)
  if (!match || text === '' || text === '.') return null
  const milli = Number((match[1] || '0') + (match[2] ?? '').padEnd(3, '0'))
  return Number.isSafeInteger(milli) ? milli / SCALE : null
}

/** 22000 → "22,000", 2.5 → "2.5", 10.700 → "10.7". */
export function formatQty(qty: number): string {
  const milli = toMilli(qty)
  const sign = milli < 0 ? '-' : ''
  const abs = Math.abs(milli)
  const whole = String(Math.trunc(abs / SCALE)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const fraction = String(abs % SCALE)
    .padStart(3, '0')
    .replace(/0+$/, '')
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`
}

/** Plain editable text without separators ("22000", "2.5"). */
export function qtyToInput(qty: number): string {
  return formatQty(qty).replace(/,/g, '')
}

/**
 * Suggested quantity to reorder (FR-S5): 2 × reorder level − on hand, rounded up to a whole
 * unit. Zero when the stock already covers twice the reorder level.
 */
export function suggestedReorderQty(reorderLevel: number, onHand: number): number {
  const milli = 2 * toMilli(reorderLevel) - toMilli(onHand)
  return milli <= 0 ? 0 : Math.ceil(milli / SCALE)
}
