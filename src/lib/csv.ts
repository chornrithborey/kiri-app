// CSV export (FR-R5). Files open in Excel: UTF-8 with a byte-order mark so Khmer text shows
// correctly, CRLF line ends, and money written as plain decimals (no symbols or separators).

export type CsvCell = string | number | null

/** Cells starting with these would run as formulas in a spreadsheet. */
const FORMULA_START = /^[=+\-@\t\r]/

function cell(value: CsvCell): string {
  if (value == null) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  const text = FORMULA_START.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function toCsv(rows: readonly (readonly CsvCell[])[]): string {
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

/** USD cents as a decimal number for a spreadsheet: 123456 → 1234.56. */
export function centsToDecimal(cents: number): number {
  return Math.round(cents) / 100
}

/** Basis points as a percentage with one decimal: 1512 → 15.1. */
export function bpsToPercent(bps: number | null): number | null {
  return bps == null ? null : Math.round(bps / 10) / 10
}

export function downloadCsv(filename: string, rows: readonly (readonly CsvCell[])[]): void {
  const blob = new Blob(['﻿', toCsv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
