import { describe, expect, it } from 'vitest'
import { applyPadKey, sanitizeNumberText, type PadKey } from './numberPadLogic'

function type(keys: string, maxDecimals: number, start = ''): string {
  return [...keys].reduce(
    (value, key) => applyPadKey(value, (key === '<' ? 'back' : key) as PadKey, { maxDecimals }),
    start,
  )
}

describe('applyPadKey', () => {
  it('appends digits', () => {
    expect(type('125', 2)).toBe('125')
  })
  it('allows one decimal point and limits decimals', () => {
    expect(type('12.5', 2)).toBe('12.5')
    expect(type('12.505', 2)).toBe('12.50')
    expect(type('1.2.3', 2)).toBe('1.23')
    expect(type('0.0625', 4)).toBe('0.0625')
  })
  it('starts a decimal with 0.', () => {
    expect(type('.5', 2)).toBe('0.5')
  })
  it('ignores the decimal key for whole numbers (KHR, bags)', () => {
    expect(type('50.5', 0)).toBe('505')
  })
  it('has no leading zeros', () => {
    expect(type('007', 0)).toBe('7')
    expect(type('0', 0)).toBe('0')
  })
  it('deletes the last character', () => {
    expect(type('125<', 2)).toBe('12')
    expect(type('<', 2)).toBe('')
    expect(type('1.<', 2)).toBe('1')
  })
  it('limits the integer part', () => {
    expect(type('1234567890', 0)).toBe('123456789')
  })
  it('fresh mode replaces the value on the first key', () => {
    expect(applyPadKey('640', '5', { maxDecimals: 0, fresh: true })).toBe('5')
    expect(applyPadKey('640', '.', { maxDecimals: 2, fresh: true })).toBe('0.')
    expect(applyPadKey('640', 'back', { maxDecimals: 0, fresh: true })).toBe('')
  })
})

describe('sanitizeNumberText', () => {
  it('keeps only a valid number', () => {
    expect(sanitizeNumberText('$1,234.567', 2)).toBe('1234.56')
    expect(sanitizeNumberText('abc', 2)).toBe('')
    expect(sanitizeNumberText('12.5kg', 0)).toBe('125')
  })
})
