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
  className?: string
  compact?: boolean
}

/**
 * D-pad / keyboard map navigation shell rendered OUTSIDE `.leaflet-container`
 * so `useDpadNavigation` can reach it, enter map mode cleanly, pan/zoom the map,
 * cycle through visible bus/stop pins, activate them with Enter, and exit with Escape.
 */
export default function MapDpadControls({
  mapRef,
  pins = [],
  className = '',
  compact = false,
}: MapDpadControlsProps) {
  const { t } = useTranslation()
  const [active, setActive] = useState(false)
  const [focusedPinIdx, setFocusedPinIdx] = useState<number>(-1)
  const captureRef = useRef<HTMLDivElement>(null)
  const triggerBtnRef = useRef<HTMLButtonElement>(null)

  const getVisiblePins = useCallback((): DpadMapPin[] => {
    const map = mapRef.current
    if (!map || pins.length === 0) return pins
    const bounds = map.getBounds()
    const inView = pins.filter((p) => bounds.contains([p.lat, p.lon]))
    return inView.length > 0 ? inView : pins
  }, [mapRef, pins])

  const currentPin =
    focusedPinIdx >= 0 && focusedPinIdx < pins.length ? pins[focusedPinIdx] : null

  const cyclePin = useCallback(
    (delta: 1 | -1) => {
      const visible = getVisiblePins()
      if (visible.length === 0) return
      const curId = currentPin?.id
      const curVisibleIdx = curId ? visible.findIndex((p) => p.id === curId) : -1
      const nextVisibleIdx =
        curVisibleIdx === -1
          ? delta > 0
            ? 0
            : visible.length - 1
          : (curVisibleIdx + delta + visible.length) % visible.length
      const nextPin = visible[nextVisibleIdx]
      const fullIdx = pins.findIndex((p) => p.id === nextPin.id)
      setFocusedPinIdx(fullIdx)
      mapRef.current?.panTo([nextPin.lat, nextPin.lon], { animate: true })
    },
    [currentPin?.id, getVisiblePins, mapRef, pins],
  )

  const exitMode = useCallback(() => {
    setActive(false)
    setFocusedPinIdx(-1)
    requestAnimationFrame(() => triggerBtnRef.current?.focus())
  }, [])

  useEffect(() => {
    if (active) {
      captureRef.current?.focus()
    }
  }, [active])

  // Reset focused index if pin list shrinks
  useEffect(() => {
    if (focusedPinIdx >= pins.length) {
      setFocusedPinIdx(-1)
    }
  }, [focusedPinIdx, pins.length])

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
        if (pins.length > 0) {
          e.preventDefault()
          e.stopPropagation()
          cyclePin(e.shiftKey ? -1 : 1)
        }
        break
      case '[':
        if (pins.length > 0) {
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
          const target = currentPin
          exitMode()
          target.onSelect()
        } else if (pins.length > 0) {
          e.preventDefault()
          e.stopPropagation()
          cyclePin(1)
        }
        break
      case 'Escape':
      case 'Backspace':
        e.preventDefault()
        e.stopPropagation()
        exitMode()
        break
      default:
        break
    }
  }

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`} data-testid="map-dpad-controls">
      <button
        ref={triggerBtnRef}
        type="button"
        data-testid="map-dpad-toggle"
        onClick={() => (active ? exitMode() : setActive(true))}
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
          {pins.length > 0 && (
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
              onClick={() => {
                const target = currentPin
                exitMode()
                target.onSelect()
              }}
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
            className="px-2 py-1 rounded-lg bg-brand-950/90 border border-brand-500/50 text-[10px] text-brand-200 focus:outline-none focus:ring-2 focus:ring-brand-400"
          >
            {t('map.dpadHint')}
          </div>
        </>
      )}
    </div>
  )
}
