/** Lower-case and strip Latin accents (Khmer marks are left alone). */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

export function digitsOnly(text: string): string {
  return text.replace(/\D/g, '')
}

/** True when the query is only digits, spaces and phone punctuation. */
export function looksLikePhone(query: string): boolean {
  return /^[\d\s+\-()]+$/.test(query) && digitsOnly(query).length > 0
}

/**
 * Rank: 0 = a field starts with the query, 1 = a word starts with it, 2 = contains it,
 * -1 = no match.
 */
function rank(haystacks: (string | null | undefined)[], query: string): number {
  let best = -1
  for (const raw of haystacks) {
    if (!raw) continue
    const text = fold(raw)
    const index = text.indexOf(query)
    if (index === -1) continue
    const score = index === 0 ? 0 : /\s/.test(text.charAt(index - 1)) ? 1 : 2
    if (best === -1 || score < best) best = score
  }
  return best
}

function filterRanked<T>(
  items: readonly T[],
  score: (item: T) => number,
  label: (item: T) => string,
): T[] {
  return items
    .map((item) => ({ item, score: score(item) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => a.score - b.score || label(a.item).localeCompare(label(b.item)))
    .map((entry) => entry.item)
}

export interface SearchableCustomer {
  name: string
  phone: string | null
  site?: string | null
}

/** FR-C2: search by name or phone digits. An empty query returns everything, by name. */
export function searchCustomers<T extends SearchableCustomer>(items: readonly T[], query: string): T[] {
  const q = fold(query)
  if (q === '') return [...items].sort((a, b) => a.name.localeCompare(b.name))

  const phoneQuery = looksLikePhone(query) ? digitsOnly(query) : ''
  return filterRanked(
    items,
    (c) => {
      if (phoneQuery) {
        const index = digitsOnly(c.phone ?? '').indexOf(phoneQuery)
        if (index !== -1) return index === 0 ? 0 : 2
      }
      // A match on the name always ranks above a match on the delivery site.
      const byName = rank([c.name], q)
      if (byName >= 0) return byName
      const bySite = rank([c.site], q)
      return bySite >= 0 ? 3 + bySite : -1
    },
    (c) => c.name,
  )
}

export interface SearchableProduct {
  name_en: string
  name_km: string | null
  sku: string | null
}

/** FR-P5: search by name (English or Khmer) or code. */
export function searchProducts<T extends SearchableProduct>(items: readonly T[], query: string): T[] {
  const q = fold(query)
  if (q === '') return [...items].sort((a, b) => a.name_en.localeCompare(b.name_en))
  return filterRanked(
    items,
    (p) => rank([p.name_en, p.name_km, p.sku], q),
    (p) => p.name_en,
  )
}

export interface SearchableProvince {
  code: string
  name_en: string
  name_km: string
  sort: number
}

/** Province search with accent folding; suggested provinces come first. */
export function searchProvinces<T extends SearchableProvince>(
  items: readonly T[],
  query: string,
  suggestedCodes: readonly string[] = [],
): T[] {
  const q = fold(query)
  const suggested = new Set(suggestedCodes)
  const matches = q === '' ? [...items] : items.filter((p) => rank([p.name_en, p.name_km], q) >= 0)
  return matches.sort(
    (a, b) => Number(suggested.has(b.code)) - Number(suggested.has(a.code)) || a.sort - b.sort,
  )
}

/** What an invoice, purchase order or trip can be found by. */
export interface SearchableDocument {
  /** Document numbers and plates: also found without the dash ("inv1042"). */
  numbers: (string | null | undefined)[]
  texts: (string | null | undefined)[]
  phones: (string | null | undefined)[]
}

/** Fewer digits than this mean a document number, not a phone number. */
const MIN_PHONE_DIGITS = 6

/**
 * Khmer digits count as 0-9, and the invisible spaces some keyboards put between Khmer
 * words are dropped: people cannot see why a name with them would not match.
 */
function foldDocumentText(text: string): string {
  return fold(
    text
      .replace(/\u200B|\u200C|\u200D|\uFEFF/g, '')
      .replace(/[\u17E0-\u17E9]/g, (digit) => String(digit.charCodeAt(0) - 0x17e0)),
  )
}

/** Every word of the query must be found, in any order ("sok cement"). Empty matches all. */
export function matchesDocument(document: SearchableDocument, query: string): boolean {
  const q = foldDocumentText(query)
  if (q === '') return true
  const digits = digitsOnly(q)
  if (
    looksLikePhone(q) &&
    digits.length >= MIN_PHONE_DIGITS &&
    document.phones.some((phone) => phone && digitsOnly(foldDocumentText(phone)).includes(digits))
  ) {
    return true
  }
  const numbers = document.numbers.filter((n): n is string => Boolean(n)).map(foldDocumentText)
  const haystack = [
    ...numbers,
    ...numbers.map((n) => n.replace(/[\s-]/g, '')),
    ...document.texts.filter((text): text is string => Boolean(text)).map(foldDocumentText),
  ]
  return q.split(/\s+/).every((word) => haystack.some((text) => text.includes(word)))
}
