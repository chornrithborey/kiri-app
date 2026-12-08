import { describe, expect, it } from 'vitest'
import { compareTrucks, truckErrorKey, truckSchema } from './trucks'

const ID = '11111111-1111-4111-8111-111111111111'

describe('truckSchema', () => {
  it('tidies the plate and turns an empty label into null', () => {
    expect(truckSchema.parse({ id: ID, plate: '  pp  3a-1234 ', label: '   ', active: true })).toEqual({
      id: ID,
      plate: 'PP 3A-1234',
      label: null,
      active: true,
    })
  })

  it('keeps a label and rejects an empty plate', () => {
    expect(truckSchema.parse({ id: ID, plate: '2B-77', label: ' 10-wheel ', active: false }).label).toBe('10-wheel')
    expect(truckSchema.safeParse({ id: ID, plate: '   ', label: null, active: true }).success).toBe(false)
  })
})

describe('truckErrorKey', () => {
  it('maps server errors to messages', () => {
    expect(truckErrorKey({ code: '23505' })).toBe('plate_taken')
    expect(truckErrorKey({ code: '42501' })).toBe('forbidden')
    expect(truckErrorKey({ code: '' })).toBe('offline')
    expect(truckErrorKey({ code: 'XX000' })).toBe('generic')
  })
})

describe('compareTrucks', () => {
  it('lists trucks in use first, then by plate', () => {
    const truck = (plate: string, active: boolean) => ({ id: plate, plate, label: null, active, updated_at: '' })
    const sorted = [truck('B', false), truck('C', true), truck('A', true)].sort(compareTrucks)
    expect(sorted.map((t) => t.plate)).toEqual(['A', 'C', 'B'])
  })
})
