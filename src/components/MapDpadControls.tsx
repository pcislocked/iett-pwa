import { useEffect, useRef, useState, useCallback } from 'react'
import { useMap } from 'react-leaflet'
import type L from 'leaflet'
import { useTranslation } from 'react-i18next'
import { prefersReducedMotionFromBrowser } from '@/hooks/useUserPrefs'

export interface DpadMapPin {
  id: string
  label: string
  lat: number
  lon: number
  kind: 'stop' | 'bus'
  onSelect: (triggerEl?: HTMLElement | null) => void
}

const PAN_STEP_PX = 64
const VIEWPORT_SYNC_DEBOUNCE_MS = 120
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
  /** Optional ref to expose the stable map D-pad trigger button for focus restoration. */
  triggerRef?: React.MutableRefObject<HTMLButtonElement | null>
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

const BACK_KEYS = new Set(['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'XF86Back'])

/**
 * D-pad / keyboard map navigation shell rendered OUTSIDE `.leaflet-container`
 * so `useDpadNavigation` can reach it, enter pan mode or arrow-accessible command
 * toolbar mode, pan/zoom the map, cycle strictly through visible bus/stop pins,
 * activate them with Enter, and exit cleanly with Escape.
 */
export default function MapDpadControls({
  mapRef,
  pins = EMPTY_PINS,
  resolvePins,
  triggerRef,
  className = '',
  compact = false,
}: MapDpadControlsProps) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'idle' | 'pan' | 'toolbar'>('idle')
  const [focusedPinId, setFocusedPinId] = useState<string | null>(null)
  const [currentPin, setCurrentPin] = useState<DpadMapPin | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const captureRef = useRef<HTMLDivElement>(null)
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null)
  const zoomInBtnRef = useRef<HTMLButtonElement>(null)

  const active = mode !== 'idle'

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

  const syncFocusedPinToViewport = useCallback(() => {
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

  // Re-sync the focused pin by stable ID in an effect when pins/polling data updates.
  // Bail out if displayed pin metadata is unchanged so fresh resolver objects never loop.
  useEffect(() => {
    syncFocusedPinToViewport()
  }, [syncFocusedPinToViewport])

  // Subscribe to debounced Leaflet viewport changes (moveend / zoomend) while active
  // so pins that pan/zoom out of the viewport are invalidated automatically.
  useEffect(() => {
    if (!active) return
    const map = mapRef.current
    if (!map || typeof map.on !== 'function' || typeof map.off !== 'function') return
    let timer: ReturnType<typeof setTimeout> | null = null
    const handleViewportChange = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        syncFocusedPinToViewport()
      }, VIEWPORT_SYNC_DEBOUNCE_MS)
    }
    map.on('moveend', handleViewportChange)
    map.on('zoomend', handleViewportChange)
    return () => {
      if (timer) clearTimeout(timer)
      map.off('moveend', handleViewportChange)
      map.off('zoomend', handleViewportChange)
    }
  }, [active, mapRef, syncFocusedPinToViewport])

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
      mapRef.current?.panTo([nextPin.lat, nextPin.lon], {
        animate: !prefersReducedMotionFromBrowser(),
      })
    },
    [focusedPinId, getVisiblePins, mapRef],
  )

  const exitMode = useCallback((restoreFocus = true) => {
    setMode('idle')
    setFocusedPinId(null)
    setCurrentPin(null)
    if (restoreFocus) {
      requestAnimationFrame(() => triggerBtnRef.current?.focus())
    }
  }, [])

  const selectCurrentPin = useCallback(() => {
    if (!focusedPinId) return
    // Strictly resolve against currently visible pins; never invoke an off-screen/stale pin callback
    const latest = getVisiblePins().find((p) => p.id === focusedPinId) ?? null
    if (!latest) {
      setFocusedPinId(null)
      setCurrentPin(null)
      return
    }
    // Do not steal focus back to trigger button when activating a pin that may open a card/sheet,
    // and pass the stable trigger element so card dismissal can restore focus reliably.
    const stableTrigger = triggerBtnRef.current
    exitMode(false)
    latest.onSelect(stableTrigger)
  }, [exitMode, focusedPinId, getVisiblePins])

  useEffect(() => {
    if (mode === 'pan') {
      captureRef.current?.focus()
    } else if (mode === 'toolbar') {
      zoomInBtnRef.current?.focus()
    }
  }, [mode])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (mode !== 'pan') return
    const map = mapRef.current
    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault()
        e.stopPropagation()
        map?.panBy([0, -PAN_STEP_PX], { animate: false })
        syncFocusedPinToViewport()
        break
      case 'ArrowDown':
        e.preventDefault()
        e.stopPropagation()
        map?.panBy([0, PAN_STEP_PX], { animate: false })
        syncFocusedPinToViewport()
        break
      case 'ArrowLeft':
        e.preventDefault()
        e.stopPropagation()
        map?.panBy([-PAN_STEP_PX, 0], { animate: false })
        syncFocusedPinToViewport()
        break
      case 'ArrowRight':
        e.preventDefault()
        e.stopPropagation()
        map?.panBy([PAN_STEP_PX, 0], { animate: false })
        syncFocusedPinToViewport()
        break
      case '+':
      case '=':
        e.preventDefault()
        e.stopPropagation()
        map?.zoomIn()
        syncFocusedPinToViewport()
        break
      case '-':
      case '_':
        e.preventDefault()
        e.stopPropagation()
        map?.zoomOut()
        syncFocusedPinToViewport()
        break
      case 'Tab':
      case ']':
        if (hasPinSource) {
          const visible = getVisiblePins()
          // Only consume Tab when visible pins actually exist; otherwise let keyboard focus escape naturally
          if (visible.length > 0) {
            e.preventDefault()
            e.stopPropagation()
            cyclePin(e.shiftKey ? -1 : 1)
          }
        }
        break
      case '[':
        if (hasPinSource) {
          const visible = getVisiblePins()
          if (visible.length > 0) {
            e.preventDefault()
            e.stopPropagation()
            cyclePin(-1)
          }
        }
        break
      case '0':
      case 'm':
      case 'M':
        e.preventDefault()
        e.stopPropagation()
        setMode('toolbar')
        break
      case 'Enter':
      case ' ': {
        e.preventDefault()
        e.stopPropagation()
        if (focusedPinId) {
          const visibleMatch = getVisiblePins().find((p) => p.id === focusedPinId) ?? null
          if (visibleMatch) {
            selectCurrentPin()
          } else {
            // Focused pin moved off-screen: clear stale focus instead of invoking its callback
            setFocusedPinId(null)
            setCurrentPin(null)
          }
        } else if (hasPinSource && getVisiblePins().length > 0) {
          cyclePin(1)
        } else {
          // Arrow/OK-only fallback: switch into D-pad-navigable command toolbar
          setMode('toolbar')
        }
        break
      }
      case 'Escape':
      case 'Backspace':
      case 'GoBack':
      case 'BrowserBack':
      case 'XF86Back':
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
      ref={containerRef}
      className={`flex flex-wrap items-center gap-1.5 ${className}`}
      data-testid="map-dpad-controls"
      data-dpad-escape-trap={active ? 'true' : undefined}
      onBlur={(e) => {
        if (active && !containerRef.current?.contains(e.relatedTarget as Node | null)) {
          exitMode(false)
        }
      }}
      onKeyDown={(e) => {
        if (active && BACK_KEYS.has(e.key)) {
          e.preventDefault()
          e.stopPropagation()
          exitMode(true)
        }
      }}
    >
      <button
        ref={(el) => {
          triggerBtnRef.current = el
          if (triggerRef) triggerRef.current = el
        }}
        type="button"
        data-testid="map-dpad-toggle"
        onClick={() => (active ? exitMode(true) : setMode('pan'))}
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

      {!active && (
        <button
          type="button"
          data-testid="map-dpad-toolbar-toggle"
          aria-label={t('map.dpadToolbarMode', { defaultValue: 'Harita araçları' })}
          onClick={() => setMode('toolbar')}
          className={`rounded-lg font-semibold shadow-sm border bg-surface-card/95 text-text-primary border-surface-border hover:bg-surface-muted transition-colors ${
            compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
          }`}
        >
          🎛️
        </button>
      )}

      {active && (
        <>
          {mode === 'toolbar' && (
            <button
              type="button"
              data-testid="map-dpad-enter-pan"
              onClick={() => setMode('pan')}
              className="px-2 py-1 rounded-lg bg-surface-card/95 border border-surface-border text-text-primary text-[10px] font-semibold"
            >
              ✋ {t('map.dpadPanMode', { defaultValue: 'Kaydır' })}
            </button>
          )}
          <button
            ref={zoomInBtnRef}
            type="button"
            aria-label={t('map.dpadZoomIn')}
            data-testid="map-dpad-zoom-in"
            onClick={() => {
              mapRef.current?.zoomIn()
              syncFocusedPinToViewport()
            }}
            className="w-7 h-7 rounded-lg bg-surface-card/95 border border-surface-border text-text-primary text-xs font-bold flex items-center justify-center"
          >
            +
          </button>
          <button
            type="button"
            aria-label={t('map.dpadZoomOut')}
            data-testid="map-dpad-zoom-out"
            onClick={() => {
              mapRef.current?.zoomOut()
              syncFocusedPinToViewport()
            }}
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
              aria-label={`${currentPin.kind === 'bus' ? '🚌' : '🚏'} ${currentPin.label}`}
              onClick={selectCurrentPin}
              className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-semibold truncate max-w-[160px]"
            >
              {currentPin.kind === 'bus' ? '🚌' : '🚏'} {currentPin.label}
            </button>
          )}
          <span className="sr-only" role="status" aria-live="polite" data-testid="map-dpad-pin-status">
            {currentPin ? `${currentPin.label}` : ''}
          </span>
          {mode === 'pan' && (
            <div
              ref={captureRef}
              tabIndex={0}
              role="application"
              aria-label={t('map.dpadHint')}
              data-dpad-ignore="true"
              data-testid="map-dpad-surface"
              onKeyDown={handleKeyDown}
              className="w-full px-2 py-1 rounded-lg bg-brand-600/90 text-white text-[10px] font-medium shadow focus:outline-none focus:ring-2 focus:ring-white"
            >
              {currentPin
                ? `${currentPin.kind === 'bus' ? '🚌' : '🚏'} ${currentPin.label} · ${t('map.dpadHint')}`
                : t('map.dpadHint')}
            </div>
          )}
        </>
      )}
    </div>
  )
}
