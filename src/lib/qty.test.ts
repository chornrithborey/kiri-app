import { describe, expect, it } from 'vitest'
import { addQty, formatQty, parseQty, qtyToInput, subQty } from './qty'

describe('qty', () => {
  it('adds and subtracts without float drift', () => {
    expect(addQty(0.1, 0.2)).toBe(0.3)
    expect(subQty(10, 0.7)).toBe(9.3)
    expect(addQty(640, -4)).toBe(636)
  })
  it('parses up to 3 decimals', () => {
    expect(parseQty('1,250')).toBe(1250)
    expect(parseQty('2.5')).toBe(2.5)
    expect(parseQty('.125')).toBe(0.125)
    expect(parseQty('1.2345')).toBeNull()
    expect(parseQty('')).toBeNull()
    expect(parseQty('-3')).toBeNull()
  })
  it('formats with separators and no trailing zeros', () => {
    expect(formatQty(22000)).toBe('22,000')
    expect(formatQty(2.5)).toBe('2.5')
    expect(formatQty(10.7)).toBe('10.7')
    expect(formatQty(0)).toBe('0')
    expect(formatQty(-4.25)).toBe('-4.25')
  })
  it('gives plain text for inputs', () => {
    expect(qtyToInput(22000)).toBe('22000')
    expect(qtyToInput(1500.5)).toBe('1500.5')
  })
})
