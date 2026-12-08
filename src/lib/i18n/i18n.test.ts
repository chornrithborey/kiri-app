import { describe, expect, it } from 'vitest'
import en from './en.json'
import km from './km.json'

type Tree = { [key: string]: string | Tree }

/** Flat key list; plural suffixes are dropped because Khmer has a single plural form. */
function keys(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [`${prefix}${key.replace(/_(one|other)$/, '')}`]
      : keys(value, `${prefix}${key}.`),
  )
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? '').sort()
}

function flat(tree: Tree, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(tree).flatMap(([key, value]) =>
      typeof value === 'string'
        ? [[`${prefix}${key}`, value] as const]
        : Object.entries(flat(value, `${prefix}${key}.`)),
    ),
  )
}

describe('translations', () => {
  it('English and Khmer have the same keys', () => {
    const enKeys = new Set(keys(en))
    const kmKeys = new Set(keys(km))
    expect([...enKeys].filter((k) => !kmKeys.has(k))).toEqual([])
    expect([...kmKeys].filter((k) => !enKeys.has(k))).toEqual([])
  })

  it('Khmer strings keep the same placeholders', () => {
    const enFlat = flat(en)
    for (const [key, text] of Object.entries(flat(km))) {
      const source = enFlat[key] ?? enFlat[key.replace(/_other$/, '_one')]
      expect(source, key).toBeDefined()
      expect(placeholders(text), key).toEqual(placeholders(source ?? ''))
    }
  })

  it('no Khmer string is empty', () => {
    expect(Object.entries(flat(km)).filter(([, text]) => text.trim() === '')).toEqual([])
  })
})
