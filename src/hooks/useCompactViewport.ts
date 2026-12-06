import { useEffect, useState } from 'react'
import { useKioskMode } from '@/hooks/useKioskMode'
import { useUserPrefs } from '@/hooks/useUserPrefs'

/**
 * Matches ultra-compact screens such as Qin F22 (480x640 physical -> ~240x270 to 360x427 CSS px
 * depending on DPR & browser chrome) and smartwatch browsers (240x240 - 280x280), while leaving
 * standard phones (375x667, 390x844), tablets, and desktops untouched.
 */
export const COMPACT_VIEWPORT_QUERY =
  '(max-width: 360px) and (max-height: 520px), (max-height: 450px)'

function readCompactMatch(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia(COMPACT_VIEWPORT_QUERY).matches
}

export function useCompactViewport(): boolean {
  const [isCompact, setIsCompact] = useState<boolean>(readCompactMatch)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }
    const mql = window.matchMedia(COMPACT_VIEWPORT_QUERY)
    setIsCompact(mql.matches)

    const onChange = (event: MediaQueryListEvent) => {
      setIsCompact(event.matches)
    }

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange)
      return () => mql.removeEventListener('change', onChange)
    }
    // Legacy Android WebView fallback (e.g. older Qin F22 Chrome < 70)
    if (typeof mql.addListener === 'function') {
      mql.addListener(onChange)
      return () => mql.removeListener(onChange)
    }
  }, [])

  return isCompact
}

/**
 * Returns true when the bottom AppBar should be hidden:
 * kiosk mode, ultra-compact viewport (Qin F22 / smartwatch), or user preference.
 */
export function useIsAppBarHidden(): boolean {
  const isKiosk = useKioskMode()
  const isCompact = useCompactViewport()
  const { prefs } = useUserPrefs()
  return isKiosk || isCompact || prefs.hideBottomBar
}
