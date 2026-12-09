import { describe, expect, it } from 'vitest'
import { AUDIT_GROUPS, changedFields, entrySubject, rowFacts, showValue } from './audit'

describe('audit log helpers (NFR-4)', () => {
  it('lists what an update changed, ignoring timestamps', () => {
    const changes = changedFields({
      action: 'update',
      old_data: { id: 'x', sell_price_cents: 560, name_en: 'Cement', updated_at: 'a', note: null },
      new_data: { id: 'x', sell_price_cents: 590, name_en: 'Cement', updated_at: 'b', note: null },
    })
    expect(changes).toEqual([{ field: 'sell_price_cents', from: '560', to: '590' }])
  })

  it('shows empty and long values readably', () => {
    expect(showValue(null)).toBe('—')
    expect(showValue(true)).toBe('true')
    expect(showValue({ a: 1 })).toBe('{"a":1}')
    expect(showValue('x'.repeat(80))).toHaveLength(58)
    expect(
      changedFields({ action: 'update', old_data: { active: true }, new_data: { active: false } }),
    ).toEqual([{ field: 'active', from: 'true', to: 'false' }])
  })

  it('has no field list for inserts and deletes, but shows the facts of the row', () => {
    const insert = {
      action: 'insert' as const,
      old_data: null,
      new_data: { id: 'p1', invoice_id: 'i1', method: 'cash', amount_minor: 143500, currency: 'KHR', note: null, created_at: 'z' },
    }
    expect(changedFields(insert)).toEqual([])
    expect(rowFacts(insert).map((fact) => `${fact.field}=${fact.to}`)).toEqual(['method=cash', 'amount_minor=143500', 'currency=KHR'])
    expect(rowFacts({ action: 'delete', old_data: { plate: 'PP 1A-0001' }, new_data: null })).toEqual([
      { field: 'plate', from: '', to: 'PP 1A-0001' },
    ])
  })

  it('names the row by number, name or plate, else a short id', () => {
    expect(entrySubject({ row_id: 'abcdef12-0000', old_data: null, new_data: { number: 'INV-1048', name: 'x' } })).toBe('INV-1048')
    expect(entrySubject({ row_id: 'abcdef12-0000', old_data: { plate: 'PP 3A-4821' }, new_data: null })).toBe('PP 3A-4821')
    expect(entrySubject({ row_id: 'abcdef12-0000', old_data: null, new_data: { qty: 5 } })).toBe('abcdef12')
    expect(entrySubject({ row_id: null, old_data: null, new_data: null })).toBe('')
  })

  it('puts every audited table in exactly one group', () => {
    const tables = Object.values(AUDIT_GROUPS).flat()
    expect(new Set(tables).size).toBe(tables.length)
    expect(tables).toContain('exchange_rates')
    expect(tables).toContain('stock_movements')
  })
})
