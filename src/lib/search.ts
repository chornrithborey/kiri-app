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
