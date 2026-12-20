import { useState, useRef, useEffect, useCallback } from 'react'
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import { useTranslation } from 'react-i18next'
import { useMapTiles } from '@/hooks/useMapTiles'
import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'

const MOCK_MARKER_ICON = L.divIcon({
  className: '',
  html: '<div style="width:16px;height:16px;border-radius:50%;background:#3b82f6;border:3px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.45)"></div>',
  iconSize: [16, 16],
  iconAnchor: [8, 8],
})

const PAN_STEP_PX = 48
const MOVEEND_DEBOUNCE_MS = 120
const BACK_KEYS = new Set(['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'XF86Back'])

function MapController({
  mapRef,
  onPick,
  onCenterChange,
}: {
  mapRef: React.MutableRefObject<L.Map | null>
  onPick: (lat: number, lon: number) => void
  onCenterChange: (lat: number, lon: number) => void
}) {
  const map = useMap()
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    mapRef.current = map
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
      if (mapRef.current === map) mapRef.current = null
    }
  }, [map, mapRef])

  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng)
    },
    moveend() {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null
        const c = map.getCenter()
        onCenterChange(c.lat, c.lng)
      }, MOVEEND_DEBOUNCE_MS)
    },
  })
  return null
}

export interface MockLocationPickerProps {
  initialLat: number
  initialLon: number
  onPick: (lat: number, lon: number) => void
  heightClassName?: string
}

/**
 * Interactive mock GPS coordinate picker supporting BOTH click/tap selection
 * AND full D-pad / keyboard navigation via center crosshair pan-to-pick mode.
 */
export default function MockLocationPicker({
  initialLat,
  initialLon,
  onPick,
  heightClassName = 'h-[210px]',
}: MockLocationPickerProps) {
  const { t } = useTranslation()
  const { currentUrl, currentAttribution, currentSubdomains, tileClassName } = useMapTiles()
  const [pos, setPos] = useState<[number, number]>([initialLat, initialLon])
  const [centerPos, setCenterPos] = useState<[number, number]>([initialLat, initialLon])
  const [dpadActive, setDpadActive] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const padCaptureRef = useRef<HTMLDivElement>(null)
  const toggleBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setPos([initialLat, initialLon])
    setCenterPos([initialLat, initialLon])
  }, [initialLat, initialLon])

  const commitPick = useCallback(
    (lat: number, lon: number) => {
      const roundedLat = Number(lat.toFixed(6))
      const roundedLon = Number(lon.toFixed(6))
      setPos([roundedLat, roundedLon])
      setCenterPos([roundedLat, roundedLon])
      onPick(roundedLat, roundedLon)
    },
    [onPick],
  )

  const handleConfirmCenter = useCallback(() => {
    const map = mapRef.current
    if (map) {
      const c = map.getCenter()
      commitPick(c.lat, c.lng)
    } else {
      commitPick(centerPos[0], centerPos[1])
    }
  }, [centerPos, commitPick])

  const exitDpadMode = useCallback(() => {
    setDpadActive(false)
    requestAnimationFrame(() => toggleBtnRef.current?.focus())
  }, [])

  useEffect(() => {
    if (dpadActive) {
      padCaptureRef.current?.focus()
    }
  }, [dpadActive])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!dpadActive) return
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
      case 'Enter':
      case ' ':
        e.preventDefault()
        e.stopPropagation()
        handleConfirmCenter()
        exitDpadMode()
        break
      case 'Escape':
      case 'Backspace':
      case 'GoBack':
      case 'BrowserBack':
      case 'XF86Back':
        e.preventDefault()
        e.stopPropagation()
        exitDpadMode()
        break
      default:
        break
    }
  }

  return (
    <div
      ref={containerRef}
      className="flex flex-col gap-2"
      data-testid="mock-location-picker"
      data-dpad-escape-trap={dpadActive ? 'true' : undefined}
      onBlur={(e) => {
        if (dpadActive && !containerRef.current?.contains(e.relatedTarget as Node | null)) {
          setDpadActive(false)
        }
      }}
      onKeyDown={(e) => {
        if (dpadActive && BACK_KEYS.has(e.key)) {
          e.preventDefault()
          e.stopPropagation()
          exitDpadMode()
        }
      }}
    >
      {/* D-pad / Keyboard control bar (rendered outside .leaflet-container so D-pad can reach it) */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <button
          ref={toggleBtnRef}
          type="button"
          aria-pressed={dpadActive}
          data-testid="mock-picker-dpad-toggle"
          onClick={() => setDpadActive((prev) => !prev)}
          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
            dpadActive
              ? 'bg-brand-600 text-white'
              : 'bg-surface-muted text-text-secondary hover:text-text-primary'
          }`}
        >
          {dpadActive ? `✕ ${t('map.dpadExitMap')}` : `🎯 ${t('map.dpadPickMode')}`}
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t('map.dpadZoomIn')}
            onClick={() => mapRef.current?.zoomIn()}
            className="w-7 h-7 rounded-lg bg-surface-muted hover:bg-surface-border text-text-primary text-xs font-bold flex items-center justify-center"
          >
            +
          </button>
          <button
            type="button"
            aria-label={t('map.dpadZoomOut')}
            onClick={() => mapRef.current?.zoomOut()}
            className="w-7 h-7 rounded-lg bg-surface-muted hover:bg-surface-border text-text-primary text-xs font-bold flex items-center justify-center"
          >
            −
          </button>
          <button
            type="button"
            data-testid="mock-picker-confirm-center"
            onClick={handleConfirmCenter}
            className="px-2.5 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 border border-emerald-600/40 text-emerald-900 dark:bg-emerald-600/20 dark:hover:bg-emerald-600/30 dark:border-emerald-500/40 dark:text-emerald-300 text-[11px] font-semibold"
          >
            ✓ {t('map.dpadConfirmCenter')}
          </button>
        </div>
      </div>

      {dpadActive && (
        <div
          ref={padCaptureRef}
          tabIndex={0}
          role="application"
          aria-label={t('map.dpadPickHint')}
          data-dpad-ignore="true"
          data-testid="mock-picker-dpad-surface"
          onKeyDown={handleKeyDown}
          className="px-2.5 py-1.5 rounded-lg bg-brand-600/15 border border-brand-500/40 text-[11px] text-brand-700 dark:text-brand-300 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          {t('map.dpadPickHint')}
        </div>
      )}

      <div className={`relative w-full ${heightClassName} rounded-xl overflow-hidden border border-surface-border`}>
        <MapContainer
          center={pos}
          zoom={13}
          minZoom={MAP_MIN_ZOOM}
          maxZoom={MAP_MAX_ZOOM}
          maxBounds={ISTANBUL_BOUNDS}
          maxBoundsViscosity={1.0}
          style={{ width: '100%', height: '100%' }}
          zoomControl={false}
        >
          <TileLayer
            key={currentUrl}
            url={currentUrl}
            subdomains={currentSubdomains}
            attribution={currentAttribution}
            maxZoom={MAP_MAX_ZOOM}
            className={tileClassName}
            keepBuffer={1}
            updateWhenIdle={true}
            updateWhenZooming={false}
          />
          <Marker position={pos} icon={MOCK_MARKER_ICON} />
          <MapController
            mapRef={mapRef}
            onPick={commitPick}
            onCenterChange={(lat, lon) => setCenterPos([lat, lon])}
          />
        </MapContainer>

        {/* Center crosshair reticle for D-pad pan-to-pick */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 flex items-center justify-center z-[500] transition-opacity ${
            dpadActive ? 'opacity-100' : 'opacity-45'
          }`}
        >
          <div className="relative w-7 h-7 flex items-center justify-center">
            <span className="absolute w-7 h-0.5 bg-brand-400 shadow" />
            <span className="absolute h-7 w-0.5 bg-brand-400 shadow" />
            <span className="w-2 h-2 rounded-full border-2 border-white bg-brand-500" />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between text-[11px] font-mono text-text-muted px-0.5">
        <span>
          📍 {pos[0].toFixed(5)}, {pos[1].toFixed(5)}
        </span>
        {dpadActive && (
          <span className="text-brand-400">
            ⌖ {centerPos[0].toFixed(5)}, {centerPos[1].toFixed(5)}
          </span>
        )}
      </div>
    </div>
  )
}
