// Offline work lives in IndexedDB until it is synced. Browsers may clear that storage when
// space runs low, and Safari clears it for a site that is not opened for about a week unless
// the app was added to the home screen. Asking for "persistent" storage stops the first; the
// user is told when the browser says no, so they install the app and sync every day.
export type StorageProtection = 'protected' | 'unprotected' | 'unknown'

export async function protectStorage(): Promise<StorageProtection> {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
  if (!storage?.persist) return 'unknown'
  try {
    if (storage.persisted && (await storage.persisted())) return 'protected'
    return (await storage.persist()) ? 'protected' : 'unprotected'
  } catch {
    return 'unknown'
  }
}

/** Commands waiting longer than this are worth a warning: the device is their only copy. */
export const STALE_PENDING_MS = 24 * 60 * 60 * 1000
