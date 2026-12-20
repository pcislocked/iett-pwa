import { useEffect } from 'react'
import { useMap } from 'react-leaflet'

export interface DpadMapOptions {
  /** Pixel distance per arrow-key pan step. Defaults to 80px. */
  panStepPx?: number
  /** Called when Enter or Space confirms the map's current center coordinate (e.g. MockLocationPicker). */
  onPickCenter?: (lat: number, lon: number) => void
  enabled?: boolean
}

/**
 * React-Leaflet keyboard / hardware D-pad navigation helper.
 * Supports Arrow keys to pan, +/- to zoom, and Enter/Space to select center point
 * when the map container has focus.
 */
export function useDpadMapNavigation({
  panStepPx = 80,
  onPickCenter,
  enabled = true,
}: DpadMapOptions = {}) {
  const map = useMap()

  useEffect(() => {
    if (!enabled || !map || typeof map.getContainer !== 'function') return
    const container = map.getContainer()
    if (!container) return

    container.setAttribute('data-dpad-ignore', 'true')
    if (!container.hasAttribute('tabindex')) {
      container.setAttribute('tabindex', '0')
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement !== container && !container.contains(document.activeElement)) {
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        map.panBy([0, -panStepPx], { animate: false })
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        map.panBy([0, panStepPx], { animate: false })
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        map.panBy([-panStepPx, 0], { animate: false })
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        map.panBy([panStepPx, 0], { animate: false })
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        map.zoomIn()
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        map.zoomOut()
      } else if ((e.key === 'Enter' || e.key === ' ') && onPickCenter) {
        e.preventDefault()
        const center = map.getCenter()
        onPickCenter(center.lat, center.lng)
      }
    }

    container.addEventListener('keydown', handleKeyDown)
    return () => {
      container.removeEventListener('keydown', handleKeyDown)
    }
  }, [map, panStepPx, onPickCenter, enabled])
}

export function DpadMapController(props: DpadMapOptions) {
  useDpadMapNavigation(props)
  return null
}
