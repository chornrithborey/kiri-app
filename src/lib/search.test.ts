import { describe, expect, it } from 'vitest'
import { fold, looksLikePhone, matchesDocument, searchCustomers, searchProducts, searchProvinces } from './search'

const customers = [
  { name: 'Sok Builders', phone: '011 222 333', site: 'National Road 4' },
  { name: 'Chan Construction', phone: '012 345 678', site: 'St. 271' },
  { name: 'Mr. Vuthy (house)', phone: null, site: 'Ta Khmau' },
  { name: 'Lim Hardware Shop', phone: '010 999 444', site: 'Road 6A' },
]

describe('fold', () => {
  it('lower-cases and strips Latin accents', () => {
    expect(fold('  Kratié ')).toBe('kratie')
  })
  it('leaves Khmer text intact', () => {
    expect(fold('ភ្នំពេញ')).toBe('ភ្នំពេញ')
  })
})

describe('searchCustomers (FR-C2)', () => {
  it('returns everyone by name for an empty query', () => {
    expect(searchCustomers(customers, '').map((c) => c.name)).toEqual([
      'Chan Construction',
      'Lim Hardware Shop',
      'Mr. Vuthy (house)',
      'Sok Builders',
    ])
  })
  it('matches names case-insensitively, prefix matches first', () => {
    expect(searchCustomers(customers, 'co').map((c) => c.name)).toEqual(['Chan Construction'])
    expect(searchCustomers(customers, 's').map((c) => c.name)[0]).toBe('Sok Builders')
  })
  it('matches phone digits regardless of spacing', () => {
    expect(searchCustomers(customers, '012345').map((c) => c.name)).toEqual(['Chan Construction'])
    expect(searchCustomers(customers, '999 4').map((c) => c.name)).toEqual(['Lim Hardware Shop'])
  })
  it('matches the delivery site', () => {
    expect(searchCustomers(customers, 'khmau').map((c) => c.name)).toEqual(['Mr. Vuthy (house)'])
  })
  it('returns nothing when there is no match', () => {
    expect(searchCustomers(customers, 'zzz')).toEqual([])
  })
})

describe('looksLikePhone (FR-C3 prefill)', () => {
  it('tells digits from names', () => {
    expect(looksLikePhone('012 345')).toBe(true)
    expect(looksLikePhone('+855 12')).toBe(true)
    expect(looksLikePhone('Dara 012')).toBe(false)
    expect(looksLikePhone('')).toBe(false)
  })
})

describe('searchProducts (FR-P5)', () => {
  const products = [
    { name_en: 'Rebar 12 mm x 12 m', name_km: 'ដែកសរសៃ ១២ ម.ម', sku: 'STL-R12' },
    { name_en: 'Portland cement 50 kg', name_km: 'ស៊ីម៉ងត៍ ៥០ គ.ក', sku: 'CEM-50' },
    { name_en: 'White cement 40 kg', name_km: null, sku: 'CEM-W40' },
  ]
  it('searches by English name', () => {
    expect(searchProducts(products, 'cement').map((p) => p.sku)).toEqual(['CEM-50', 'CEM-W40'])
  })
  it('searches by code', () => {
    expect(searchProducts(products, 'stl').map((p) => p.sku)).toEqual(['STL-R12'])
  })
  it('searches by Khmer name', () => {
    expect(searchProducts(products, 'ដែក').map((p) => p.sku)).toEqual(['STL-R12'])
  })
})

describe('matchesDocument (FR-M8)', () => {
  const invoice = {
    numbers: ['INV-1042', 'DLV-217', null],
    texts: ['ពូចាម\u200Bនៅត្រចេស', 'Sok Builders', 'Portland cement 50 kg', 'CEM-50', undefined],
    phones: ['012 345 678', null],
  }
  it('finds the number in any way people type it', () => {
    for (const query of ['INV-1042', 'inv1042', 'inv 1042', '1042', '១០៤២', 'dlv217', '  1042 ']) {
      expect(matchesDocument(invoice, query), query).toBe(true)
    }
    expect(matchesDocument(invoice, 'INV-1043')).toBe(false)
  })
  it('finds Khmer names with or without invisible spaces', () => {
    expect(matchesDocument(invoice, 'ពូចាមនៅ')).toBe(true)
    expect(matchesDocument(invoice, 'ពូចាម\u200Bនៅ')).toBe(true)
  })
  it('needs every word, in any order', () => {
    expect(matchesDocument(invoice, 'cement sok')).toBe(true)
    expect(matchesDocument(invoice, 'cement chan')).toBe(false)
  })
  it('matches a phone number, but not a few digits of one', () => {
    expect(matchesDocument(invoice, '012345')).toBe(true)
    expect(matchesDocument(invoice, '345')).toBe(false)
  })
  it('an empty query matches everything', () => {
    expect(matchesDocument(invoice, ' ')).toBe(true)
  })
})

describe('searchProvinces', () => {
  const provinces = [
    { code: 'PNH', name_en: 'Phnom Penh', name_km: 'ភ្នំពេញ', sort: 1 },
    { code: 'KDL', name_en: 'Kandal', name_km: 'កណ្ដាល', sort: 9 },
    { code: 'KRT', name_en: 'Kratie', name_km: 'ក្រចេះ', sort: 12 },
    { code: 'TKO', name_en: 'Takeo', name_km: 'តាកែវ', sort: 24 },
  ]
  it('keeps the standard order', () => {
    expect(searchProvinces(provinces, '').map((p) => p.code)).toEqual(['PNH', 'KDL', 'KRT', 'TKO'])
  })
  it('puts suggested provinces first', () => {
    expect(searchProvinces(provinces, '', ['TKO', 'KDL']).map((p) => p.code)).toEqual([
      'KDL',
      'TKO',
      'PNH',
      'KRT',
    ])
  })
  it('folds accents and matches Khmer', () => {
    expect(searchProvinces(provinces, 'Kratié').map((p) => p.code)).toEqual(['KRT'])
    expect(searchProvinces(provinces, 'តាកែវ').map((p) => p.code)).toEqual(['TKO'])
  })
})
