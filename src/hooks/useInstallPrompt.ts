import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import { isIOSDevice } from '@/utils/platform'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
}

export const InstallPromptContext = createContext<(() => void) | null>(null)

/** Capture the browser's one-shot offer even if the welcome screen is opened later from Settings. */
export function useInstallPrompt(enabled: boolean) {
  const pending = useRef<BeforeInstallPromptEvent | null>(null)
  const [available, setAvailable] = useState(false)

  const clear = useCallback(() => {
    pending.current = null
    setAvailable(false)
  }, [])

  useEffect(() => {
    if (!enabled || isIOSDevice() || window.matchMedia?.('(display-mode: standalone)').matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone) return

    const capture = (event: Event) => {
      event.preventDefault()
      pending.current = event as BeforeInstallPromptEvent
      setAvailable(true)
    }
    window.addEventListener('beforeinstallprompt', capture)
    window.addEventListener('appinstalled', clear)
    return () => {
      window.removeEventListener('beforeinstallprompt', capture)
      window.removeEventListener('appinstalled', clear)
      clear()
    }
  }, [enabled, clear])

  const install = useCallback(async () => {
    const event = pending.current
    if (!event) return
    clear()
    try {
      await event.prompt()
    } catch {
      // The browser may have withdrawn the offer. Only a fresh event can be used again.
    }
  }, [clear])

  return enabled && available ? install : null
}
