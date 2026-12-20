import { useEffect, useRef, useState, useCallback } from 'react'
import { useMap } from 'react-leaflet'
import type L from 'leaflet'
import { useTranslation } from 'react-i18next'

export interface DpadMapPin {
  id: string
  label: string
  lat: number
  lon: number
  kind: 'stop' | 'bus'
  onSelect: () => void
}

const PAN_STEP_PX = 64
const EMPTY_PINS: DpadMapPin[] = []

/**
 * Tiny child mounted inside <MapContainer> to expose the Leaflet map instance
 * to an external <MapDpadControls /> rendered outside .leaflet-container.
 */
export function MapInstanceBridge({
  mapRef,
}: {
  mapRef: React.MutableRefObject<L.Map | null>
}) {
  const map = useMap()
  useEffect(() => {
    mapRef.current = map
    return () => {
      if (mapRef.current === map) mapRef.current = null
    }
  }, [map, mapRef])
  return null
}

export interface MapDpadControlsProps {
  mapRef: React.MutableRefObject<L.Map | null>
  pins?: DpadMapPin[]
  /**
   * Optional viewport-aware resolver for large pin sets (e.g. fleet map).
   * Receives current map bounds (or null if unavailable) and returns ONLY
   * pins eligible for cycling (already filtered to the viewport).
   */
  resolvePins?: (bounds: L.LatLngBounds | null) => DpadMapPin[]
  className?: string
  compact?: boolean
}

function getSafeBounds(map: L.Map | null): L.LatLngBounds | null {
  if (!map || typeof map.getBounds !== 'function') return null
  try {
    const bounds = map.getBounds()
    if (bounds && typeof bounds.contains === 'function') {
      return bounds
    }
  } catch {
    // Map may not have initialized bounds yet in headless/test renders
  }
  return null
}

/**
 * D-pad / keyboard map navigation shell rendered OUTSIDE `.leaflet-container`
 * so `useDpadNavigation` can reach it, enter map mode cleanly, pan/zoom the map,
 * cycle through visible bus/stop pins, activate them with Enter, and exit with Escape.
 */
export default function MapDpadControls({
  mapRef,
  pins = EMPTY_PINS,
  resolvePins,
  className = '',
  compact = false,
}: MapDpadControlsProps) {
  const { t } = useTranslation()
  const [active, setActive] = useState(false)
  const [focusedPinId, setFocusedPinId] = useState<string | null>(null)
  const [currentPin, setCurrentPin] = useState<DpadMapPin | null>(null)
  const captureRef = useRef<HTMLDivElement>(null)
  const triggerBtnRef = useRef<HTMLButtonElement>(null)

  const getVisiblePins = useCallback((): DpadMapPin[] => {
    const bounds = getSafeBounds(mapRef.current)
    if (resolvePins) {
      return resolvePins(bounds)
    }
    if (pins.length === 0) return EMPTY_PINS
    if (!bounds) return pins
    // Strictly keep only pins currently inside the map viewport (never select off-screen pins)
    return pins.filter((p) => bounds.contains([p.lat, p.lon]))
  }, [mapRef, pins, resolvePins])

  // Re-sync the focused pin by stable ID in an effect when pins/polling data updates.
  // Bail out if displayed pin metadata is unchanged so fresh resolver objects never loop.
  useEffect(() => {
    if (!focusedPinId) {
      setCurrentPin((prev) => (prev === null ? prev : null))
      return
    }
    const visible = getVisiblePins()
    const match = visible.find((p) => p.id === focusedPinId) ?? null
    setCurrentPin((prev) => {
      if (prev === match) return prev
      if (
        prev &&
        match &&
        prev.id === match.id &&
        prev.label === match.label &&
        prev.lat === match.lat &&
        prev.lon === match.lon &&
        prev.kind === match.kind
      ) {
        return prev
      }
      return match
    })
    if (!match) {
      setFocusedPinId(null)
    }
  }, [focusedPinId, getVisiblePins])

  const hasPinSource = Boolean(resolvePins) || pins.length > 0

  const cyclePin = useCallback(
    (delta: 1 | -1) => {
      const visible = getVisiblePins()
      if (visible.length === 0) {
        setFocusedPinId(null)
        setCurrentPin(null)
        return
      }
      const curVisibleIdx = focusedPinId ? visible.findIndex((p) => p.id === focusedPinId) : -1
      const nextVisibleIdx =
        curVisibleIdx === -1
          ? delta > 0
            ? 0
            : visible.length - 1
          : (curVisibleIdx + delta + visible.length) % visible.length
      const nextPin = visible[nextVisibleIdx]
      setFocusedPinId(nextPin.id)
      setCurrentPin(nextPin)
      mapRef.current?.panTo([nextPin.lat, nextPin.lon], { animate: true })
    },
    [focusedPinId, getVisiblePins, mapRef],
  )

  const exitMode = useCallback((restoreFocus = true) => {
    setActive(false)
    setFocusedPinId(null)
    setCurrentPin(null)
    if (restoreFocus) {
      requestAnimationFrame(() => triggerBtnRef.current?.focus())
    }
  }, [])

  const selectCurrentPin = useCallback(() => {
    if (!focusedPinId && !currentPin) return
    const latest =
      (focusedPinId ? getVisiblePins().find((p) => p.id === focusedPinId) : null) ?? currentPin
    if (!latest) return
    // Do not steal focus back to trigger button when activating a pin that may open a card/sheet
    exitMode(false)
    latest.onSelect()
  }, [currentPin, exitMode, focusedPinId, getVisiblePins])

  useEffect(() => {
    if (active) {
      captureRef.current?.focus()
    }
  }, [active])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!active) return
    const map = mapRef.current
    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault()
        e.stopPropagation()
        map?.panBy([0, -PAN_STEP_PX], { animate: false })
        break
      case 'ArrowDown':
        e.preventDefault()
        e.stopPropagation()
        map?.panBy([0, PAN_STEP_PX], { animate: false })
        break
      case 'ArrowLeft':
        e.preventDefault()
        e.stopPropagation()
        map?.panBy([-PAN_STEP_PX, 0], { animate: false })
        break
      case 'ArrowRight':
        e.preventDefault()
        e.stopPropagation()
        map?.panBy([PAN_STEP_PX, 0], { animate: false })
        break
      case '+':
      case '=':
        e.preventDefault()
        e.stopPropagation()
        map?.zoomIn()
        break
      case '-':
      case '_':
        e.preventDefault()
        e.stopPropagation()
        map?.zoomOut()
        break
      case 'Tab':
      case ']':
        if (hasPinSource) {
          e.preventDefault()
          e.stopPropagation()
          cyclePin(e.shiftKey ? -1 : 1)
        }
        break
      case '[':
        if (hasPinSource) {
          e.preventDefault()
          e.stopPropagation()
          cyclePin(-1)
        }
        break
      case 'Enter':
      case ' ':
        if (currentPin) {
          e.preventDefault()
          e.stopPropagation()
          selectCurrentPin()
        } else if (hasPinSource) {
          e.preventDefault()
          e.stopPropagation()
          cyclePin(1)
        }
        break
      case 'Escape':
      case 'Backspace':
        e.preventDefault()
        e.stopPropagation()
        exitMode(true)
        break
      default:
        break
    }
  }

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 ${className}`}
      data-testid="map-dpad-controls"
      onKeyDown={(e) => {
        if (active && (e.key === 'Escape' || e.key === 'Backspace')) {
          e.preventDefault()
          e.stopPropagation()
          exitMode(true)
        }
      }}
    >
      <button
        ref={triggerBtnRef}
        type="button"
        data-testid="map-dpad-toggle"
        onClick={() => (active ? exitMode(true) : setActive(true))}
        aria-pressed={active}
        className={`rounded-lg font-semibold shadow-sm border transition-colors ${
          compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
        } ${
          active
            ? 'bg-brand-600 text-white border-brand-400'
            : 'bg-surface-card/95 text-text-primary border-surface-border hover:bg-surface-muted'
        }`}
      >
        {active ? `✕ ${t('map.dpadExitMap')}` : `🧭 ${t('map.dpadEnterMap')}`}
      </button>

      {active && (
        <>
          <button
            type="button"
            aria-label={t('map.dpadZoomIn')}
            data-testid="map-dpad-zoom-in"
            onClick={() => mapRef.current?.zoomIn()}
            className="w-7 h-7 rounded-lg bg-surface-card/95 border border-surface-border text-text-primary text-xs font-bold flex items-center justify-center"
          >
            +
          </button>
          <button
            type="button"
            aria-label={t('map.dpadZoomOut')}
            data-testid="map-dpad-zoom-out"
            onClick={() => mapRef.current?.zoomOut()}
            className="w-7 h-7 rounded-lg bg-surface-card/95 border border-surface-border text-text-primary text-xs font-bold flex items-center justify-center"
          >
            −
          </button>
          {hasPinSource && (
            <button
              type="button"
              data-testid="map-dpad-next-pin"
              onClick={() => cyclePin(1)}
              className="px-2 py-1 rounded-lg bg-surface-card/95 border border-surface-border text-text-primary text-[10px] font-semibold"
            >
              📍 {t('map.dpadNextPin')}
            </button>
          )}
          {currentPin && (
            <button
              type="button"
              data-testid="map-dpad-select-pin"
              onClick={selectCurrentPin}
              className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-semibold truncate max-w-[160px]"
            >
              {currentPin.kind === 'bus' ? '🚌' : '🚏'} {currentPin.label}
            </button>
          )}
          <div
            ref={captureRef}
            tabIndex={0}
            role="application"
            aria-label={t('map.dpadHint')}
            data-dpad-ignore="true"
            data-dpad-escape-trap="true"
            data-testid="map-dpad-surface"
            onKeyDown={handleKeyDown}
            className="w-full px-2 py-1 rounded-lg bg-brand-600/90 text-white text-[10px] font-medium shadow focus:outline-none focus:ring-2 focus:ring-white"
          >
            {currentPin
              ? `${currentPin.kind === 'bus' ? '🚌' : '🚏'} ${currentPin.label} · ${t('map.dpadHint')}`
              : t('map.dpadHint')}
          </div>
        </>
      )}
    </div>
  )
}
