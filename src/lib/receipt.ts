import { labelled } from '@/lib/summary'

/** One "label … value" row of a document, used by both the text summary and the image. */
export interface DocRow {
  label: string
  /** Left out when the label says it all ("Paid in full"). */
  value?: string
  /** Small print after the value, e.g. the other-currency equivalent. */
  note?: string
  /** Larger and bold in the image (total, balance due). */
  strong?: boolean
}

export interface ReceiptItem {
  name: string
  /** Second line in grey, e.g. "100 bag × $5.60". */
  detail?: string
  /** Right-hand column: an amount, or a quantity when the document has no money. */
  right: string
}

export interface ReceiptGroup {
  /** Stop heading on a delivery; invoices and purchase orders have a single group without one. */
  heading?: string
  lines?: string[]
  items: ReceiptItem[]
}

/** Everything a receipt image shows, already translated and formatted. */
export interface Receipt {
  /** File name without extension, when the image is shared or saved instead of copied. */
  fileName: string
  businessName: string
  /** Address and phone of the business. */
  businessLines: string[]
  title: string
  number: string
  status?: { text: string; tone: 'neutral' | 'danger' }
  details: DocRow[]
  groups: ReceiptGroup[]
  totals: DocRow[]
  note?: string
  footer?: string
}

/** Drops the rows that do not apply (written as `condition && row`). */
export function docRows(rows: readonly (DocRow | false | null | undefined | '')[]): DocRow[] {
  return rows.filter((row): row is DocRow => Boolean(row))
}

/** The row as a line of the text summary: "Label: value (note)". */
export function rowText({ label, value, note }: DocRow): string {
  if (value === undefined) return label
  return labelled(label, note ? `${value} (${note})` : value)
}
