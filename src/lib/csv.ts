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

/**
 * Read a CSV file as rows of trimmed cells (data import). Handles quoted cells with commas,
 * line breaks and doubled quotes, a byte-order mark, CRLF or LF, and the separator a
 * spreadsheet chose: comma, semicolon or tab (taken from the first line). Empty lines are
 * dropped.
 */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '')
  const firstLine = source.split(/\r?\n/, 1)[0] ?? ''
  const count = (separator: string): number => firstLine.split(separator).length - 1
  const separator = [',', ';', '\t'].reduce((best, next) => (count(next) > count(best) ? next : best))

  const rows: string[][] = []
  let row: string[] = []
  let cellText = ''
  let quoted = false
  const endCell = (): void => {
    row.push(cellText.trim())
    cellText = ''
  }
  const endRow = (): void => {
    endCell()
    if (row.some((value) => value !== '')) rows.push(row)
    row = []
  }

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    if (quoted) {
      if (char !== '"') cellText += char
      else if (source[i + 1] === '"') {
        cellText += '"'
        i += 1
      } else quoted = false
    } else if (char === '"' && cellText.trim() === '') {
      cellText = ''
      quoted = true
    } else if (char === separator) endCell()
    else if (char === '\n') endRow()
    else if (char !== '\r') cellText += char
  }
  endRow()
  return rows
}
