import type { Table } from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { businessToday } from './dates'
import { db, SETTINGS_KEY, type LocalSettings } from './db/schema'
import { parseSettings } from './db/settings'
import { getSyncState, subscribeSync, type SyncState } from './db/sync'
import { presetPeriod, type Period, type PeriodPreset } from './periods'
import { protectStorage, type StorageProtection } from './storage'

const DESKTOP_QUERY = '(min-width: 769px)'

/** > 768 px = desktop layout (docs/architecture.md Â§3.1). */
export function useIsDesktop(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const media = window.matchMedia(DESKTOP_QUERY)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])
  return useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP_QUERY).matches)
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(subscribeSync, getSyncState)
}

export function useOutboxCounts(): { pending: number; failed: number } {
  return (
    useLiveQuery(async () => ({
      pending: await db.outbox.where('status').equals('pending').count(),
      failed: await db.outbox.where('status').equals('failed').count(),
    })) ?? { pending: 0, failed: 0 }
  )
}

export function useSettings(): LocalSettings {
  const raw = useLiveQuery(() => db.meta.get(SETTINGS_KEY))
  return useMemo(() => parseSettings(raw?.value), [raw?.value])
}

/** The rate in force today (KHR per 1 USD), or null if none is cached. */
export function useCurrentRate(): number | null {
  const today = businessToday()
  const rate = useLiveQuery(
    () => db.rates.where('rate_date').belowOrEqual(today).last(),
    [today],
  )
  return rate?.khr_per_usd ?? null
}

/** Picks the Khmer name when the UI is in Khmer and one exists. */
export function useLocalName(): (item: { name_en: string; name_km: string | null }) => string {
  const { i18n } = useTranslation()
  const khmer = i18n.language === 'km'
  return useCallback((item) => (khmer && item.name_km ? item.name_km : item.name_en), [khmer])
}

export interface PeriodChoice {
  preset: PeriodPreset
  /** The dates in use; for a custom range that is not valid yet, the last valid one. */
  period: Period
}

/** Period state for a screen with a PeriodPicker: starts on today (FR-R1, owner's choice). */
export function usePeriodChoice(
  initial: Exclude<PeriodPreset, 'custom'> = 'today',
): [PeriodChoice, (choice: PeriodChoice) => void] {
  return useState<PeriodChoice>(() => ({ preset: initial, period: presetPeriod(initial) }))
}

/** Whether the browser promised to keep this device's unsynced work (see lib/storage.ts). */
export function useStorageProtection(): StorageProtection {
  const [protection, setProtection] = useState<StorageProtection>('unknown')
  useEffect(() => {
    let live = true
    void protectStorage().then((value) => {
      if (live) setProtection(value)
    })
    return () => {
      live = false
    }
  }, [])
  return protection
}

/**
 * Live local record by id: undefined while loading, null when missing.
 * useLiveQuery keeps the previous result for a moment after `id` changes; that
 * stale record is reported as loading so a form never opens with another
 * record's values (or a "new" form with the last record's).
 */
export function useLocalRecord<T extends { id: string }, TInsert>(
  table: Table<T, string, TInsert>,
  id: string | undefined,
): T | null | undefined {
  const record = useLiveQuery(async () => (id ? ((await table.get(id)) ?? null) : null), [table, id])
  if (id === undefined) return null
  if (record != null && record.id !== id) return undefined
  return record
}
