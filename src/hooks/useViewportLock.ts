import { useEffect } from 'react'
import { isIOSDevice } from '@/utils/platform'

/**
 * Guards iOS / iPadOS Safari and standalone PWAs against root viewport scroll
 * drift after virtual-keyboard dismissal (e.g. closing keyboard on /search).
 */
export function useViewportLock(): void {
  useEffect(() => {
    if (!isIOSDevice()) return

    const controller = new AbortController()
    let timerId: number | null = null

    const resetRootScroll = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0)
      }
    }

    const handleFocusOut = () => {
      if (timerId !== null) window.clearTimeout(timerId)
      timerId = window.setTimeout(() => {
        timerId = null
        resetRootScroll()
      }, 50)
    }

    window.addEventListener('focusout', handleFocusOut, { signal: controller.signal })
    window.visualViewport?.addEventListener('resize', resetRootScroll, { signal: controller.signal })
    window.visualViewport?.addEventListener('scroll', resetRootScroll, { signal: controller.signal })

    return () => {
      controller.abort()
      if (timerId !== null) {
        window.clearTimeout(timerId)
        timerId = null
      }
    }
  }, [])
}
