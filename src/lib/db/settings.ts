import { db, DEFAULT_SETTINGS, SETTINGS_KEY, type LocalSettings } from './schema'

export function parseSettings(raw: string | undefined): LocalSettings {
  if (!raw) return DEFAULT_SETTINGS
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<LocalSettings>) }
  } catch {
    return DEFAULT_SETTINGS
  }
}

/** The cached app_settings (defaults until the first sync). */
export async function readSettings(): Promise<LocalSettings> {
  return parseSettings((await db.meta.get(SETTINGS_KEY))?.value)
}
