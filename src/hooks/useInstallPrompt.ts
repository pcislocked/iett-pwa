import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import { isIOSDevice } from '@/utils/platform'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
}

type InstallAction = (() => void) | 'https' | 'ios' | 'menu' | null
export const InstallPromptContext = createContext<InstallAction>(null)

/** Capture the browser's one-shot offer even if the welcome screen is opened later from Settings. */
export function useInstallPrompt(enabled: boolean): InstallAction {
  const pending = useRef<BeforeInstallPromptEvent | null>(null)
  const [available, setAvailable] = useState(false)
  const [installed, setInstalled] = useState(false)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone
  const hidden = !enabled || standalone || installed

  const clear = useCallback(() => {
    pending.current = null
    setAvailable(false)
  }, [])

  useEffect(() => {
    if (hidden || isIOSDevice()) return

    const capture = (event: Event) => {
      event.preventDefault()
      pending.current = event as BeforeInstallPromptEvent
      setAvailable(true)
    }
    const finish = () => {
      clear()
      setInstalled(true)
    }
    window.addEventListener('beforeinstallprompt', capture)
    window.addEventListener('appinstalled', finish)
    return () => {
      window.removeEventListener('beforeinstallprompt', capture)
      window.removeEventListener('appinstalled', finish)
      clear()
    }
  }, [hidden, clear])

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

  if (hidden) return null
  if (available) return install
  if (window.isSecureContext === false) return 'https'
  return isIOSDevice() ? 'ios' : 'menu'
}
