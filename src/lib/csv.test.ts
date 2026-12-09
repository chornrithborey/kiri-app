import { describe, expect, it } from 'vitest'
import { bpsToPercent, centsToDecimal, parseCsv, toCsv } from './csv'

describe('toCsv (FR-R5)', () => {
  it('quotes commas, quotes and line breaks, and writes numbers plainly', () => {
    expect(toCsv([['Name', 'Amount'], ['Chan, "Big" Co', 1234.56], [null, 0]])).toBe(
      'Name,Amount\r\n"Chan, ""Big"" Co",1234.56\r\n,0\r\n',
    )
  })

  it('stops a cell from running as a spreadsheet formula', () => {
    expect(toCsv([['=SUM(A1:A9)', '+855 12 345 678', '-5', '@x']])).toBe("'=SUM(A1:A9),'+855 12 345 678,'-5,'@x\r\n")
  })

  it('converts cents and basis points for a spreadsheet', () => {
    expect(centsToDecimal(123456)).toBe(1234.56)
    expect(bpsToPercent(1512)).toBe(15.1)
    expect(bpsToPercent(null)).toBeNull()
  })
})

describe('parseCsv (data import)', () => {
  it('reads what toCsv writes', () => {
    const rows = [['name', 'note'], ['Chan, "Big" Co', 'two\nlines'], ['ស៊ីម៉ងត៍', '']]
    expect(parseCsv('﻿' + toCsv(rows))).toEqual(rows)
  })

  it('accepts LF line ends, a missing last line break and spaces around cells', () => {
    expect(parseCsv('a , b\n 1,2 \n3,4')).toEqual([['a', 'b'], ['1', '2'], ['3', '4']])
  })

  it('uses the separator of the first line: semicolon or tab', () => {
    expect(parseCsv('name;price\r\nCement;5,60\r\n')).toEqual([['name', 'price'], ['Cement', '5,60']])
    expect(parseCsv('name\tprice\nSand\t14.00\n')).toEqual([['name', 'price'], ['Sand', '14.00']])
  })

  it('drops empty lines and keeps empty cells', () => {
    expect(parseCsv('a,b,c\r\n\r\n,,\r\n1,,3\r\n')).toEqual([['a', 'b', 'c'], ['1', '', '3']])
  })

  it('returns no rows for an empty file', () => {
    expect(parseCsv('')).toEqual([])
    expect(parseCsv('﻿\r\n')).toEqual([])
  })
})
