import type { TFunction } from 'i18next'

/**
 * Plain-text summaries of a document (invoice, purchase order, trip) for pasting into a chat
 * (Telegram, Messenger, SMS). No markdown: chat apps show it as is. Written in the user's
 * language; money as the app shows it ($1,234.56 / ៛5,061,700).
 */
export interface SummaryContext {
  t: TFunction
  language: string
  /** Khmer name when the app is in Khmer and one is set, else English. */
  localName: (item: { name_en: string; name_km: string | null }) => string
}

/** Joins sections with a blank line between them, dropping empty ones. */
export function joinSections(sections: readonly (readonly (string | null | false | undefined)[])[]): string {
  return sections
    .map((lines) => lines.filter((line): line is string => typeof line === 'string' && line !== '').join('\n'))
    .filter((section) => section !== '')
    .join('\n\n')
}

/** "Label: value" */
export function labelled(label: string, value: string): string {
  return `${label}: ${value}`
}

/**
 * Copy text to the clipboard. Uses the async Clipboard API, and falls back to a hidden
 * textarea for browsers that refuse it (older iOS, pages not served over https).
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to the textarea fallback
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    area.setSelectionRange(0, text.length) // iOS needs an explicit range
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}
