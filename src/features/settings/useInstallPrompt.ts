import { useEffect, useState } from 'react'

/** Chrome/Android install event; not part of the standard DOM types. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()

if (typeof window !== 'undefined') {
  // Captured at module load: the browser fires this once, often before any screen mounts.
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferred = event as BeforeInstallPromptEvent
    listeners.forEach((listener) => listener())
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    listeners.forEach((listener) => listener())
  })
}

export interface InstallPrompt {
  canInstall: boolean
  /** iOS has no install event: the user adds the app from the Share menu. */
  isIos: boolean
  isStandalone: boolean
  prompt: () => Promise<void>
}

export function useInstallPrompt(): InstallPrompt {
  const [, rerender] = useState(0)
  useEffect(() => {
    const listener = (): void => rerender((n) => n + 1)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true

  return {
    canInstall: deferred !== null,
    isIos,
    isStandalone,
    async prompt() {
      if (!deferred) return
      await deferred.prompt()
      await deferred.userChoice
      deferred = null
      rerender((n) => n + 1)
    },
  }
}
