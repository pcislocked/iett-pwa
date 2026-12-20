import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { MapContainer, TileLayer, CircleMarker, Popup, useMap, Marker, useMapEvents } from 'react-leaflet'
import * as L from 'leaflet'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'


import { api, isDispatchGuardError, sanitizeDiagnosticMessage, type BusDetail, type BusPosition, type NearbyStop, type RouteMetadata } from '@/api/client'
import { useFleet } from '@/hooks/useFleet'
import { DEFAULT_MOCK_LOCATION, useLocationManager } from '@/hooks/useLocationManager'

import CanvasFleetLayer from '@/components/CanvasFleetLayer'
import MapSearchPanel from '@/components/MapSearchPanel'
import MapTileToggle from '@/components/MapTileToggle'
import MapDpadControls, { type DpadMapPin } from '@/components/MapDpadControls'
import CompactBackButton from '@/components/CompactBackButton'
import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'
import MapStopCard from '@/components/MapStopCard'
import MapEntityPicker from '@/components/MapEntityPicker'
import { formatGpsTimestamp } from '@/utils/dateUtils'
import {
  authorizeGpsDispatch,
  hasActivePersistedPrefsKey,
  prefersReducedMotionFromBrowser,
  useUserPrefs,
} from '@/hooks/useUserPrefs'
import { useMapTiles } from '@/hooks/useMapTiles'
import { formatPlate } from '@/utils/plateUtils'
import { formatBusDirectionLabel } from '@/utils/busDirectionLabel'
import LocationConsentModal from '@/components/LocationConsentModal'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'
import {
  getConsentGeneration,
  getResetGeneration,
  subscribeAppReset,
} from '@/utils/appResetBus'
import { registerEphemeralMapCoords } from '@/utils/ephemeralMapCoords'

const MAP_CARD_BACK_KEYS = new Set(['Escape', 'GoBack', 'BrowserBack', 'XF86Back', 'Backspace'])
const DEFAULT_MAP_CENTER: [number, number] = [41.015, 28.98]
const DEFAULT_MAP_ZOOM = 11

function flyToMapPoint(map: L.Map | null, coords: [number, number], zoom = 15, duration = 0.5): void {
  if (!map) return
  const reduced = prefersReducedMotionFromBrowser()
  map.flyTo(coords, zoom, { animate: !reduced, duration: reduced ? 0 : duration })
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function parseIsoDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null

  // Format: "HH:mm:ss" or "HH:mm"
  const timeMatch = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/)
  if (timeMatch) {
    const d = new Date()
    d.setHours(parseInt(timeMatch[1], 10), parseInt(timeMatch[2], 10), parseInt(timeMatch[3] || '0', 10), 0)
    return d
  }

  // Format: "DD-MM-YYYY HH:mm:ss" or "DD.MM.YYYY HH:mm:ss"
  const dmyMatch = trimmed.match(/^(\d{2})[\.\-](\d{2})[\.\-](\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/)
  if (dmyMatch) {
    const [, day, month, year, hh, mm, ss] = dmyMatch
    return new Date(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10), parseInt(hh || '0', 10), parseInt(mm || '0', 10), parseInt(ss || '0', 10))
  }

  // Standard date format parsing without appending 'Z'
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

// ── GPS Button ────────────────────────────────────────────────────────────────
function GpsButton({ onClick, loading, consent }: { onClick: () => void; loading: boolean; consent: 'pending' | 'granted' | 'denied' }) {
  const { t } = useTranslation()

  // If consent is denied, we can make it red or slashed, but for now we'll just style it differently.
  const isDenied = consent === 'denied'
  const colorClass = isDenied ? 'text-red-500 hover:text-red-400' : 'text-brand-500 hover:text-brand-400'

  return (
    <button
      onClick={onClick}
      disabled={loading}
      title={t('map.findMe', { defaultValue: 'Konumumu Bul' })}
      className={`w-10 h-10 bg-surface-card/90 backdrop-blur
                 rounded-xl shadow-lg border border-surface-muted flex items-center justify-center
                 ${colorClass} active:scale-95 disabled:opacity-50 transition-all`}
    >
      <svg className={`w-6 h-6 ${loading ? 'animate-pulse' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        {loading ? (
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
        ) : (
          <>
            <circle cx="12" cy="12" r="4" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 2v4m0 12v4M2 12h4m12 0h4" />
            {isDenied && (
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 4l16 16" stroke="currentColor" strokeWidth={2.5} className="text-red-500 opacity-80" />
            )}
          </>
        )}
      </svg>
    </button>
  )
}

function GpsMarker({
  location,
  isGps,
  onRecenter,
  onFlightSettled,
}: {
  location: [number, number] | null
  isGps: boolean
  onRecenter?: (
    coords: [number, number],
    isGps: boolean,
    map: L.Map,
  ) => { handledSynchronously: boolean; flightId: number | null }
  onFlightSettled?: (
    flightId: number,
    coords: [number, number],
    zoom?: number,
    center?: L.LatLng,
  ) => void
}) {
  const map = useMap()
  const { t } = useTranslation()
  const onRecenterRef = useRef(onRecenter)
  const onFlightSettledRef = useRef(onFlightSettled)
  useEffect(() => {
    onRecenterRef.current = onRecenter
  }, [onRecenter])
  useEffect(() => {
    onFlightSettledRef.current = onFlightSettled
  }, [onFlightSettled])
  useEffect(() => {
    if (!location) return
    const recenterResult = onRecenterRef.current?.(location, isGps, map) ?? {
      handledSynchronously: false,
      flightId: null,
    }
    if (recenterResult.handledSynchronously) return
    const { flightId } = recenterResult
    const reduced = prefersReducedMotionFromBrowser()
    if (reduced && typeof map.setView === 'function') {
      map.setView(location, 15, { animate: false })
      if (isGps && flightId !== null) {
        const cur = typeof map.getCenter === 'function' ? map.getCenter() : undefined
        const zoom = typeof map.getZoom === 'function' ? map.getZoom() : 15
        onFlightSettledRef.current?.(flightId, location, zoom, cur)
      }
      return
    }

    let disposed = false
    let settled = false
    let detachListeners: (() => void) | null = null

    const settle = (arrived: boolean) => {
      if (settled || disposed) return
      settled = true
      detachListeners?.()
      detachListeners = null
      if (arrived && isGps && flightId !== null) {
        const cur = typeof map.getCenter === 'function' ? map.getCenter() : undefined
        const zoom = typeof map.getZoom === 'function' ? map.getZoom() : 15
        onFlightSettledRef.current?.(flightId, location, zoom, cur)
      }
    }

    const beforeCenter = typeof map.getCenter === 'function' ? map.getCenter() : null

    if (isGps && flightId !== null && typeof map.on === 'function') {
      const handleMoveEnd = () => {
        if (disposed) return
        const cur = typeof map.getCenter === 'function' ? map.getCenter() : null
        if (
          cur &&
          Math.abs(cur.lat - location[0]) < 0.002 &&
          Math.abs(cur.lng - location[1]) < 0.002
        ) {
          settle(true)
        }
      }
      const handleUserInterrupt = () => {
        settle(false)
      }
      map.on('moveend', handleMoveEnd)
      map.on('dragstart', handleUserInterrupt)
      detachListeners = () => {
        if (typeof map.off === 'function') {
          map.off('moveend', handleMoveEnd)
          map.off('dragstart', handleUserInterrupt)
        }
      }
    }

    map.flyTo(location, 15, { animate: !reduced, duration: reduced ? 0 : 1.5 })

    if (isGps && flightId !== null && !settled) {
      const afterCenter = typeof map.getCenter === 'function' ? map.getCenter() : null
      const startedAwayFromTarget =
        !beforeCenter ||
        Math.abs(beforeCenter.lat - location[0]) >= 0.0005 ||
        Math.abs(beforeCenter.lng - location[1]) >= 0.0005
      const arrivedSynchronously =
        startedAwayFromTarget &&
        afterCenter !== null &&
        Math.abs(afterCenter.lat - location[0]) < 0.0005 &&
        Math.abs(afterCenter.lng - location[1]) < 0.0005
      if (arrivedSynchronously) {
        settle(true)
      }
    }

    return () => {
      disposed = true
      detachListeners?.()
      detachListeners = null
    }
  }, [location, isGps, map])

  if (!location) return null
  return (
    <CircleMarker
      center={location}
      radius={8}
      pathOptions={{ color: '#3b82f6', fillColor: '#3b82f6', fillOpacity: 0.5, weight: 2 }}
    >
      <Popup>
        <div className="text-sm font-bold">{t('map.yourLocation', { defaultValue: 'Konumunuz' })}</div>
      </Popup>
    </CircleMarker>
  )
}

function MapViewportTracker({
  onUpdate,
  onUserInteract,
  onFlightMoveEnd,
  cancelTimerRef,
}: {
  onUpdate: (zoom: number, center: L.LatLng) => void
  onUserInteract?: () => void
  onFlightMoveEnd?: (zoom: number, center: L.LatLng) => void
  cancelTimerRef?: React.MutableRefObject<(() => void) | null>
}) {
  const timerRef = useRef<number | null>(null)
  const onUpdateRef = useRef(onUpdate)
  const onUserInteractRef = useRef(onUserInteract)
  const onFlightMoveEndRef = useRef(onFlightMoveEnd)
  useEffect(() => { onUpdateRef.current = onUpdate }, [onUpdate])
  useEffect(() => { onUserInteractRef.current = onUserInteract }, [onUserInteract])
  useEffect(() => { onFlightMoveEndRef.current = onFlightMoveEnd }, [onFlightMoveEnd])

  useEffect(() => {
    if (!cancelTimerRef) return
    cancelTimerRef.current = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
    return () => {
      cancelTimerRef.current = null
    }
  }, [cancelTimerRef])

  const map = useMapEvents({
    dragstart: () => {
      onUserInteractRef.current?.()
    },
    zoomend: () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        onUpdateRef.current(map.getZoom(), map.getCenter())
      }, 100)
    },
    moveend: () => {
      onFlightMoveEndRef.current?.(map.getZoom(), map.getCenter())
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        onUpdateRef.current(map.getZoom(), map.getCenter())
      }, 100)
    },
  })

  // Initial sync runs once per map instance. Depending on `onUpdate` here caused an
  // infinite render loop (inline callback + new LatLng each call) that starved
  // React Router v7's startTransition navigations — URL changed but page never did.
  useEffect(() => {
    onUpdateRef.current(map.getZoom(), map.getCenter())
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [map])

  return null
}

function MapClickHandler({ onClick }: { onClick: (latlng: L.LatLng) => void }) {
  useMapEvents({
    click: (e) => onClick(e.latlng),
  })
  return null
}

// ── Main Page ────────────────────────────────────────────────────────────────
interface AmenityItem {
  label: string
  icon: string
  value: boolean | null | undefined
  textOverride?: string | null
}

function AmenityIcons({ bus }: { bus: Partial<BusPosition> | null | undefined }) {
  const { t } = useTranslation()
  const items: AmenityItem[] = [
    { label: t('amenities.usb', 'USB'), icon: '🔌', value: bus?.has_usb },
    { label: t('amenities.wifi', 'Wİ-Fİ'), icon: '🛜', value: bus?.has_wifi },
    { label: t('amenities.ac', 'KLİMA'), icon: '❄️', value: bus?.is_air_conditioned },
    { label: t('amenities.accessible', 'ERİŞİLEBİLİR'), icon: '♿', value: bus?.accessible },
    { label: t('amenities.capacity', 'KAPASİTE'), icon: '👥', value: bus?.full_capacity ? true : null, textOverride: bus?.full_capacity ? t('amenities.capacityCount', { count: bus.full_capacity, defaultValue: '{{count}} Kişi' }) : null },
  ]
  const known = items.filter((i) => i.value != null)
  if (known.length === 0) return null
  return (
    <div className="px-4 py-3 flex gap-3 justify-center flex-wrap border-t border-surface-muted bg-surface-muted/10">
      {known.map((item) => (
        <span
          key={item.label}
          className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
            item.value
              ? 'bg-emerald-900/50 text-emerald-400'
              : 'bg-surface-muted text-text-muted line-through'
          }`}
        >
          {item.icon} {item.textOverride || item.label}
        </span>
      ))}
    </div>
  )
}

const pulseIcon = L.divIcon({
  className: 'relative',
  html: '<div class="w-8 h-8 bg-emerald-500/40 rounded-full animate-ping border border-emerald-400/50"></div><div class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 bg-emerald-500 rounded-full border-2 border-white shadow-lg"></div>',
  iconSize: [32, 32],
  iconAnchor: [16, 16],
})

const pulseStopIcon = L.divIcon({
  className: 'relative',
  html: '<div class="w-8 h-8 bg-sky-500/40 rounded-full animate-ping border border-sky-400/50"></div><div class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 bg-sky-500 rounded-full border-2 border-white shadow-lg"></div>',
  iconSize: [32, 32],
  iconAnchor: [16, 16],
})

export default function MapPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const mapRef = useRef<L.Map | null>(null)
  const { currentUrl, currentAttribution, currentSubdomains, satellite, toggleSatellite, mapClassName, tileClassName } = useMapTiles()
  
  const { prefs, setGpsConsent, completeOnboardingWithConsent } = useUserPrefs()
  const [showLocationConsent, setShowLocationConsent] = useState(false)

  // State

  const [fleetVisible, setFleetVisible] = useState(true)
  const [selectedRoutes, setSelectedRoutes] = useState<string[]>([])
  const [selectedStops, setSelectedStops] = useState<{ dcode: string; name: string }[]>([])

  const [selectedKapino, setSelectedKapino] = useState<string | null>(null)
  const [selectedStopState, setSelectedStopState] = useState<{
    stop: NearbyStop
    source: 'gps' | 'manual'
  } | null>(null)
  const selectedStop = selectedStopState?.stop ?? null
  const [pickerEntities, setPickerEntities] = useState<{
    buses: BusPosition[]
    stops: NearbyStop[]
    hasGpsStops: boolean
  } | null>(null)
  const [nearbyStopsState, setNearbyStopsState] = useState<{
    stops: NearbyStop[]
    source: 'gps' | 'mock' | null
  }>({ stops: [], source: null })
  const nearbyStops = nearbyStopsState.stops
  const nearbyStopsStateRef = useRef(nearbyStopsState)
  nearbyStopsStateRef.current = nearbyStopsState
  const [stopPins, setStopPins] = useState<Record<string, { lat: number; lon: number }>>({})
  const [mapZoom, setMapZoom] = useState(11)
  const [mapCenter, setMapCenter] = useState<L.LatLng | null>(null)
  const [mapInstanceKey, setMapInstanceKey] = useState(0)
  const [mapInitialView, setMapInitialView] = useState<{
    center: [number, number]
    zoom: number
  }>({ center: DEFAULT_MAP_CENTER, zoom: DEFAULT_MAP_ZOOM })
  const [areaSearch, setAreaSearch] = useState<{
    stops: NearbyStop[]
    center: {
      lat: number
      lon: number
      source: 'gps' | 'manual'
      origin?: string
      consentRev?: number
      grantId?: string
      resetGen?: number
      consentGen?: number
    } | null
  }>({ stops: [], center: null })
  const areaStops = areaSearch.stops
  const lastSearchedCenter = areaSearch.center
  const areaSearchRef = useRef(areaSearch)
  areaSearchRef.current = areaSearch
  const [areaStopsLoading, setAreaStopsLoading] = useState(false)
  const areaAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      areaAbortRef.current?.abort()
      areaAbortRef.current = null
    }
  }, [])

  const latestGpsLocationRef = useRef<[number, number] | null>(null)
  const latestGpsConsentRef = useRef(prefs.gpsConsent)
  const latestIsGpsLocationRef = useRef(false)
  const latestLocationOriginRef = useRef<string | null>(null)
  const latestLocationConsentRevRef = useRef<number | null>(null)
  const latestLocationGrantIdRef = useRef<string | null>(null)
  const viewportGpsOriginRef = useRef<{
    lat: number
    lon: number
    resetGen: number
    consentGen: number
    origin?: string
    consentRev?: number
    grantId?: string
  } | null>(null)
  const recentGpsCoordsRef = useRef<Array<[number, number]>>([])
  const userManualPanConfirmedRef = useRef(false)
  const nextGpsFlightIdRef = useRef(0)
  const programmaticGpsFlightRef = useRef<{
    flightId: number
    fromLat: number
    fromLon: number
    toLat: number
    toLon: number
    resetGen: number
    consentGen: number
    origin?: string
    consentRev?: number
    grantId?: string
  } | null>(null)
  const viewportInvalidatingRef = useRef(false)
  const cancelViewportTimerRef = useRef<(() => void) | null>(null)
  const activeAreaSourceRef = useRef<'gps' | 'manual' | null>(null)
  const focusRestoreTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (focusRestoreTimerRef.current !== null) {
        window.clearTimeout(focusRestoreTimerRef.current)
        focusRestoreTimerRef.current = null
      }
    }
  }, [])

  const resetViewportToSafeCenter = useCallback((coords: [number, number] = DEFAULT_MAP_CENTER, zoom: number = DEFAULT_MAP_ZOOM) => {
    cancelViewportTimerRef.current?.()
    viewportGpsOriginRef.current = null
    programmaticGpsFlightRef.current = null
    recentGpsCoordsRef.current = []
    userManualPanConfirmedRef.current = false
    // Block area searches synchronously until the recreated safe MapContainer mounts so
    // Leaflet's internal zoom/flight timers can never restore or dispatch previous GPS coordinates.
    viewportInvalidatingRef.current = true
    const map = mapRef.current
    if (map) {
      if (typeof map.stop === 'function') {
        map.stop()
      }
      if (typeof map.setView === 'function') {
        map.setView(coords, zoom, { animate: false })
      } else if (typeof map.flyTo === 'function') {
        map.flyTo(coords, zoom, { animate: false, duration: 0 })
      }
    }
    setMapInitialView({ center: [coords[0], coords[1]], zoom })
    setMapInstanceKey((k) => k + 1)
    setMapZoom(zoom)
    setMapCenter(null)
  }, [])

  const handleSearchAreaStops = useCallback(async () => {
    const map = mapRef.current
    if (!map || mapZoom < 14 || areaStopsLoading || viewportInvalidatingRef.current) return

    const startedWithStoredKey = hasActivePersistedPrefsKey()

    // Block area searches while a programmatic GPS flight is unresolved so Leaflet's previous
    // or mid-flight center can NEVER be misclassified as manual and leaked to another endpoint.
    const activeFlight = programmaticGpsFlightRef.current
    if (activeFlight !== null) {
      const flightAuthorized =
        activeFlight.resetGen === getResetGeneration() &&
        activeFlight.consentGen === getConsentGeneration() &&
        Boolean(activeFlight.origin) &&
        activeFlight.consentRev !== undefined &&
        Boolean(activeFlight.grantId) &&
        authorizeGpsDispatch(
          startedWithStoredKey,
          activeFlight.origin,
          activeFlight.consentRev,
          activeFlight.grantId,
        )
      if (!flightAuthorized) {
        areaAbortRef.current?.abort()
        areaAbortRef.current = null
        activeAreaSourceRef.current = null
        setAreaSearch({ stops: [], center: null })
        resetViewportToSafeCenter()
      }
      return
    }

    const center = map.getCenter()
    const gpsLoc = latestGpsLocationRef.current
    const origin = viewportGpsOriginRef.current
    const nearAnyGpsAnchor = (lat: number, lon: number): boolean => {
      if (
        origin !== null &&
        Math.abs(lat - origin.lat) < 0.002 &&
        Math.abs(lon - origin.lon) < 0.002
      ) {
        return true
      }
      if (
        gpsLoc !== null &&
        Math.abs(lat - gpsLoc[0]) < 0.002 &&
        Math.abs(lon - gpsLoc[1]) < 0.002
      ) {
        return true
      }
      return recentGpsCoordsRef.current.some(
        ([gLat, gLon]) => Math.abs(lat - gLat) < 0.002 && Math.abs(lon - gLon) < 0.002,
      )
    }

    const matchesGpsAnchor = nearAnyGpsAnchor(center.lat, center.lng)
    if (origin !== null && !matchesGpsAnchor && userManualPanConfirmedRef.current) {
      // Only downgrade to manual after a genuine user drag moved away from all GPS anchors.
      viewportGpsOriginRef.current = null
    }

    const isGpsCentered =
      viewportGpsOriginRef.current !== null ||
      matchesGpsAnchor ||
      (latestIsGpsLocationRef.current &&
        gpsLoc !== null &&
        Math.abs(center.lat - gpsLoc[0]) < 0.002 &&
        Math.abs(center.lng - gpsLoc[1]) < 0.002)

    const effectiveOriginMeta = viewportGpsOriginRef.current ?? origin
    const expectedOrigin = effectiveOriginMeta?.origin ?? latestLocationOriginRef.current ?? undefined
    const expectedConsentRev =
      effectiveOriginMeta?.consentRev ?? latestLocationConsentRevRef.current ?? undefined
    const expectedGrantId =
      effectiveOriginMeta?.grantId ?? latestLocationGrantIdRef.current ?? undefined
    const expectedResetGen = effectiveOriginMeta?.resetGen ?? getResetGeneration()
    const expectedConsentGen = effectiveOriginMeta?.consentGen ?? getConsentGeneration()
    if (isGpsCentered) {
      const originStillAuthorized =
        effectiveOriginMeta === null ||
        (effectiveOriginMeta.resetGen === getResetGeneration() &&
          effectiveOriginMeta.consentGen === getConsentGeneration())
      if (
        (!latestIsGpsLocationRef.current && latestGpsConsentRef.current !== 'granted') ||
        !originStillAuthorized ||
        !expectedOrigin ||
        expectedConsentRev === undefined ||
        !expectedGrantId ||
        !authorizeGpsDispatch(
          startedWithStoredKey,
          expectedOrigin,
          expectedConsentRev,
          expectedGrantId,
        )
      ) {
        areaAbortRef.current?.abort()
        areaAbortRef.current = null
        activeAreaSourceRef.current = null
        setAreaSearch({ stops: [], center: null })
        resetViewportToSafeCenter()
        return
      }
    }

    areaAbortRef.current?.abort()
    const controller = new AbortController()
    areaAbortRef.current = controller
    activeAreaSourceRef.current = isGpsCentered ? 'gps' : 'manual'

    setAreaStopsLoading(true)
    try {
      const bounds = map.getBounds()
      const viewportRadius = Math.round(center.distanceTo(bounds.getNorthEast()))
      const radius = Math.min(2500, Math.max(400, viewportRadius))
      const stops = await api.stops.nearby(center.lat, center.lng, 1000, radius, {
        signal: controller.signal,
        ...(isGpsCentered
          ? {
              expectedOrigin,
              skipOriginFallback: true,
              beforeDispatch: (targetOrigin) =>
                Boolean(expectedOrigin) &&
                expectedOrigin === targetOrigin &&
                authorizeGpsDispatch(
                  startedWithStoredKey,
                  expectedOrigin,
                  expectedConsentRev,
                  expectedGrantId,
                ),
            }
          : {}),
      })
      if (!controller.signal.aborted) {
        if (
          isGpsCentered &&
          (expectedResetGen !== getResetGeneration() ||
            expectedConsentGen !== getConsentGeneration() ||
            !authorizeGpsDispatch(
              startedWithStoredKey,
              expectedOrigin,
              expectedConsentRev,
              expectedGrantId,
            ))
        ) {
          return
        }
        setAreaSearch({
          stops,
          center: {
            lat: center.lat,
            lon: center.lng,
            source: isGpsCentered ? 'gps' : 'manual',
            ...(isGpsCentered
              ? {
                  origin: expectedOrigin,
                  consentRev: expectedConsentRev,
                  grantId: expectedGrantId,
                  resetGen: expectedResetGen,
                  consentGen: expectedConsentGen,
                }
              : {}),
          },
        })
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return
      if (!isDispatchGuardError(err) && err instanceof Error && err.name === 'AbortError') return
      if (!isDispatchGuardError(err)) {
        console.error(
          'Failed to fetch area stops:',
          err instanceof Error ? sanitizeDiagnosticMessage(err.message) : 'Request failed',
        )
      }
    } finally {
      if (areaAbortRef.current === controller) {
        areaAbortRef.current = null
        activeAreaSourceRef.current = null
        setAreaStopsLoading(false)
      }
    }
  }, [mapZoom, areaStopsLoading, resetViewportToSafeCenter])

  const distanceFromLastSearchM = useMemo(() => {
    if (!lastSearchedCenter || !mapCenter) return Infinity
    return mapCenter.distanceTo([lastSearchedCenter.lat, lastSearchedCenter.lon])
  }, [lastSearchedCenter, mapCenter])

  const showAsListMode = lastSearchedCenter !== null && areaStops.length > 0 && distanceFromLastSearchM <= 10

  // Fetch Fleet (Lazy)
  const { data: fleet, error: fleetError } = useFleet({ enabled: fleetVisible })

  // Fetch Route Buses (manual refetch loop for selected routes)
  const [routeBusMap, setRouteBusMap] = useState<Map<string, BusPosition[]>>(new Map())

  useEffect(() => {
    if (selectedRoutes.length === 0) return
    let isMounted = true
    const controller = new AbortController()
    let requestSeq = 0
    const lastAppliedSeq = new Map<string, number>()

    const fetchBuses = () => {
      if (!isMounted || document.visibilityState === 'hidden') return
      const currentSeq = ++requestSeq

      for (const route of selectedRoutes) {
        api.routes.buses(route, { signal: controller.signal })
          .then(bs => {
            if (!isMounted) return
            const applied = lastAppliedSeq.get(route) || 0
            if (currentSeq > applied) {
              lastAppliedSeq.set(route, currentSeq)
              setRouteBusMap(prev => new Map(prev).set(route, bs))
            }
          })
          .catch(() => {})
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchBuses()
      }
    }

    fetchBuses()
    const interval = setInterval(fetchBuses, 15_000)
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      isMounted = false
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      controller.abort()
    }
  }, [selectedRoutes])

  // Clear unselected routes from map
  useEffect(() => {
    setRouteBusMap(prev => {
      const next = new Map(prev)
      for (const key of next.keys()) {
        if (!selectedRoutes.includes(key)) next.delete(key)
      }
      return next
    })
  }, [selectedRoutes])

  const lastAddedStopRef = useRef<string | null>(null)
  const gpsNearbyAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      gpsNearbyAbortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    return subscribeAppReset(() => {
      areaAbortRef.current?.abort()
      areaAbortRef.current = null
      activeAreaSourceRef.current = null
      gpsNearbyAbortRef.current?.abort()
      gpsNearbyAbortRef.current = null
      setAreaStopsLoading(false)
      setShowLocationConsent(false)
      setNearbyStopsState({ stops: [], source: null })
      setAreaSearch({ stops: [], center: null })
      setSelectedStopState(null)
      setSelectedKapino(null)
      setPickerEntities(null)
      if (viewportGpsOriginRef.current !== null || programmaticGpsFlightRef.current !== null) {
        resetViewportToSafeCenter(DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM)
      }
    })
  }, [resetViewportToSafeCenter])

  // Stop pin fetching
  useEffect(() => {
    const controller = new AbortController()
    selectedStops.forEach(s => {
      if (!stopPins[s.dcode]) {
        api.stops.detail(s.dcode, { signal: controller.signal }).then(res => {
          if (controller.signal.aborted) return
          if (res.latitude && res.longitude) {
            setStopPins(prev => ({ ...prev, [s.dcode]: { lat: res.latitude!, lon: res.longitude! } }))
            if (lastAddedStopRef.current === s.dcode) {
              lastAddedStopRef.current = null
              flyToMapPoint(mapRef.current, [res.latitude, res.longitude], 15, 0.5)
            }
          }
        }).catch(() => {})
      }
    })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStops])

  // Location Manager for GPS Button (exposes authoritative GPS vs mock coordinate provenance)
  const {
    location,
    isGpsLocation,
    locationOrigin,
    locationConsentRev,
    locationGrantId,
    locationResetGen,
    locationConsentGen,
    loading: gpsLoading,
    fixRevision,
    requestLocation,
  } = useLocationManager()

  useEffect(() => {
    latestGpsLocationRef.current = isGpsLocation ? location : null
    latestGpsConsentRef.current = prefs.gpsConsent
    latestIsGpsLocationRef.current = isGpsLocation
    latestLocationOriginRef.current = locationOrigin
    latestLocationConsentRevRef.current = locationConsentRev
    latestLocationGrantIdRef.current = locationGrantId
  }, [location, isGpsLocation, locationOrigin, locationConsentRev, locationGrantId, prefs.gpsConsent])

  // Compute Display Buses
  const displayBuses = useMemo(() => {
    const map = new Map<string, BusPosition>()
    if (fleetVisible && fleet) {
      for (const b of fleet) map.set(b.kapino, b)
    }
    for (const buses of routeBusMap.values()) {
      for (const b of buses) {
        const existing = map.get(b.kapino)
        if (!existing || (parseIsoDate(b.last_seen)?.getTime() ?? 0) > (parseIsoDate(existing.last_seen)?.getTime() ?? 0)) {
          map.set(b.kapino, b)
        }
      }
    }
    return Array.from(map.values())
  }, [fleet, fleetVisible, routeBusMap])

  // Unified stops combining nearbyStops, areaStops, and selectedStops
  const unifiedStops = useMemo<NearbyStop[]>(() => {
    const stopMap = new Map<string, NearbyStop>()
    for (const s of nearbyStops) stopMap.set(s.stop_code, s)
    for (const s of areaStops) stopMap.set(s.stop_code, s)
    for (const s of selectedStops) {
      const pin = stopPins[s.dcode]
      if (pin && !stopMap.has(s.dcode)) {
        stopMap.set(s.dcode, {
          stop_code: s.dcode,
          stop_name: s.name,
          latitude: pin.lat,
          longitude: pin.lon,
          direction: null,
          district: null,
          distance_m: 0,
        })
      }
    }
    return Array.from(stopMap.values())
  }, [nearbyStops, areaStops, selectedStops, stopPins])

  const isStopFromGpsOnly = useCallback(
    (stopCode: string): boolean => {
      if (selectedStops.some((s) => s.dcode === stopCode)) {
        return false
      }
      const inGpsNearby =
        nearbyStopsStateRef.current.source === 'gps' &&
        nearbyStopsStateRef.current.stops.some((s) => s.stop_code === stopCode)
      const inGpsArea =
        areaSearchRef.current.center?.source === 'gps' &&
        areaSearchRef.current.stops.some((s) => s.stop_code === stopCode)
      const inManualArea =
        areaSearchRef.current.center?.source === 'manual' &&
        areaSearchRef.current.stops.some((s) => s.stop_code === stopCode)
      const inMockNearby =
        nearbyStopsStateRef.current.source === 'mock' &&
        nearbyStopsStateRef.current.stops.some((s) => s.stop_code === stopCode)
      return (inGpsNearby || inGpsArea) && !inManualArea && !inMockNearby
    },
    [selectedStops],
  )

  // Unified Hit-Test Callback for 24px Radius Touch Conflicts
  const handleEntityHit = useCallback((result: { buses: BusPosition[]; stops: NearbyStop[] }) => {
    const total = result.buses.length + result.stops.length
    if (total === 0) {
      setSelectedKapino(null)
      setSelectedStopState(null)
      setPickerEntities(null)
    } else if (result.stops.length === 1 && result.buses.length === 0) {
      setSelectedKapino(null)
      setPickerEntities(null)
      const stop = result.stops[0]
      setSelectedStopState({
        stop,
        source: isStopFromGpsOnly(stop.stop_code) ? 'gps' : 'manual',
      })
    } else if (result.buses.length === 1 && result.stops.length === 0) {
      setSelectedStopState(null)
      setPickerEntities(null)
      setSelectedKapino(result.buses[0].kapino)
    } else {
      setSelectedKapino(null)
      setSelectedStopState(null)
      setPickerEntities({
        ...result,
        hasGpsStops: result.stops.some((s) => isStopFromGpsOnly(s.stop_code)),
      })
    }
  }, [isStopFromGpsOnly])

  const handleBusClick = useCallback((kapino: string) => {
    setSelectedStopState(null)
    setPickerEntities(null)
    setSelectedKapino(kapino)
  }, [])

  const handleMultiBusClick = useCallback((bs: BusPosition[]) => {
    setSelectedStopState(null)
    setSelectedKapino(null)
    setPickerEntities({ buses: bs, stops: [], hasGpsStops: false })
  }, [])

  const handleUserMapInteract = useCallback(() => {
    userManualPanConfirmedRef.current = true
    programmaticGpsFlightRef.current = null
  }, [])

  const handleGpsFlightSettled = useCallback(
    (flightId: number, coords: [number, number], zoom?: number, center?: L.LatLng) => {
      const flight = programmaticGpsFlightRef.current
      if (
        flight !== null &&
        flight.flightId === flightId &&
        Math.abs(coords[0] - flight.toLat) < 0.002 &&
        Math.abs(coords[1] - flight.toLon) < 0.002
      ) {
        programmaticGpsFlightRef.current = null
        viewportInvalidatingRef.current = false
        if (typeof zoom === 'number') {
          setMapZoom(zoom)
        }
        if (center) {
          setMapCenter((prev) =>
            prev && prev.lat === center.lat && prev.lng === center.lng ? prev : center,
          )
        }
      }
    },
    [],
  )

  const handleFlightMoveEnd = useCallback((zoom: number, center: L.LatLng) => {
    const flight = programmaticGpsFlightRef.current
    if (
      flight !== null &&
      Math.abs(center.lat - flight.toLat) < 0.002 &&
      Math.abs(center.lng - flight.toLon) < 0.002
    ) {
      programmaticGpsFlightRef.current = null
      viewportInvalidatingRef.current = false
      setMapZoom(zoom)
      setMapCenter((prev) =>
        prev && prev.lat === center.lat && prev.lng === center.lng ? prev : center,
      )
    }
  }, [])

  const handleViewportUpdate = useCallback((zoom: number, center: L.LatLng) => {
    // Re-enable area searches once the recreated safe map instance completes its initial mount sync
    viewportInvalidatingRef.current = false
    const flight = programmaticGpsFlightRef.current
    if (flight === null) {
      const origin = viewportGpsOriginRef.current
      const nearOrigin =
        origin !== null &&
        Math.abs(center.lat - origin.lat) < 0.002 &&
        Math.abs(center.lng - origin.lon) < 0.002
      const nearRecent = recentGpsCoordsRef.current.some(
        ([gLat, gLon]) => Math.abs(center.lat - gLat) < 0.002 && Math.abs(center.lng - gLon) < 0.002,
      )
      if (origin !== null && !nearOrigin && !nearRecent) {
        viewportGpsOriginRef.current = null
      }
    }
    setMapZoom(zoom)
    setMapCenter(prev => (prev && prev.lat === center.lat && prev.lng === center.lng ? prev : center))
  }, [])

  const handleMapClick = useCallback((latlng: L.LatLng) => {
    if (!mapRef.current) return
    const clickPt = mapRef.current.latLngToContainerPoint(latlng)
    const nearbyBuses = displayBuses.filter(b => {
      if (!Number.isFinite(b.latitude) || !Number.isFinite(b.longitude)) return false
      const pt = mapRef.current!.latLngToContainerPoint([b.latitude, b.longitude])
      return clickPt.distanceTo(pt) <= 24
    })
    const nearbyS = unifiedStops.filter(st => {
      if (!Number.isFinite(st.latitude) || !Number.isFinite(st.longitude)) return false
      const pt = mapRef.current!.latLngToContainerPoint([st.latitude, st.longitude])
      return clickPt.distanceTo(pt) <= 24
    })
    handleEntityHit({ buses: nearbyBuses, stops: nearbyS })
  }, [displayBuses, unifiedStops, handleEntityHit])

  // Selected Bus Detail Fetch
  const [selectedDetail, setSelectedDetail] = useState<BusDetail | null>(null)
  const [selectedRouteMeta, setSelectedRouteMeta] = useState<RouteMetadata[] | null>(null)
  const [selectedFirstStop, setSelectedFirstStop] = useState<string | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  // Fetch Bus detail when kapino selected
  useEffect(() => {
    setSelectedDetail(null)
    setSelectedRouteMeta(null)
    setSelectedFirstStop(null)
    if (!selectedKapino) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    let alive = true
    setDetailLoading(true)
    api.fleet.detail(selectedKapino, { signal })
      .then(async (res) => {
        if (!alive || signal.aborted) return
        let enriched = { ...res }
        let activeFirstStop: string | null = null
        try {
          const aracData = await api.arac.autoDetail(selectedKapino, { signal })
          if (!alive || signal.aborted) return
          if (aracData && aracData.profile) {
            enriched = { ...enriched, ...aracData.profile }
            if (aracData.missions?.missions?.length > 0) {
              const activeMission =
                aracData.missions.missions.find(m => m.state === 'B') ??
                aracData.missions.missions[0]
              if (!enriched.resolved_route_code && activeMission.line_code) {
                enriched.resolved_route_code = activeMission.line_code
              }
              activeFirstStop = activeMission.first_stop || null
              if (!enriched.direction && activeMission.first_stop) {
                enriched.direction = activeMission.first_stop
              }
            }
          }
        } catch(e) {
          if (signal.aborted || (e instanceof Error && e.name === 'AbortError')) return
          console.error(e)
        }

        let routeMeta: RouteMetadata[] | null = null
        if (enriched.resolved_route_code) {
          try {
            routeMeta = await api.routes.metadata(enriched.resolved_route_code, { signal })
          } catch {
            routeMeta = null
          }
        }
        
        if (alive && !signal.aborted) {
          setSelectedDetail(enriched as unknown as BusDetail)
          setSelectedFirstStop(activeFirstStop)
          setSelectedRouteMeta(routeMeta)
          setDetailLoading(false)
          if (res.latitude && res.longitude) {
            flyToMapPoint(mapRef.current, [res.latitude, res.longitude], 15, 0.5)
          }
        }
      })
      .catch(() => {
        if (alive && !signal.aborted) setDetailLoading(false)
      })
    return () => {
      alive = false
      controller.abort()
    }
  }, [selectedKapino])

  const locLat = location ? location[0] : null
  const locLon = location ? location[1] : null
  const [mockNearbyRetrySeq, setMockNearbyRetrySeq] = useState(0)

  const handleGpsRecenter = useCallback(
    (
      coords: [number, number],
      coordsAreGps: boolean,
      map: L.Map,
    ): { handledSynchronously: boolean; flightId: number | null } => {
      cancelViewportTimerRef.current?.()
      if (!coordsAreGps) {
        // When transitioning from a GPS-derived viewport to mock location (e.g. after consent
        // revocation), recreate the map instance at the safe center so Leaflet's internal
        // zoom/flight timers can never snap back to previous GPS coordinates.
        if (viewportGpsOriginRef.current !== null || programmaticGpsFlightRef.current !== null) {
          viewportInvalidatingRef.current = true
          if (typeof map.stop === 'function') {
            map.stop()
          }
          if (typeof map.setView === 'function') {
            map.setView(coords, 15, { animate: false })
          } else if (typeof map.flyTo === 'function') {
            map.flyTo(coords, 15, { animate: false, duration: 0 })
          }
          viewportGpsOriginRef.current = null
          programmaticGpsFlightRef.current = null
          recentGpsCoordsRef.current = []
          userManualPanConfirmedRef.current = false
          setMapInitialView({ center: [coords[0], coords[1]], zoom: 15 })
          setMapInstanceKey((k) => k + 1)
          setMapZoom(15)
          setMapCenter(null)
          return { handledSynchronously: true, flightId: null }
        }
        return { handledSynchronously: false, flightId: null }
      }
      const prevCenter = typeof map.getCenter === 'function' ? map.getCenter() : null
      const fromLat = prevCenter?.lat ?? viewportGpsOriginRef.current?.lat ?? coords[0]
      const fromLon = prevCenter?.lng ?? viewportGpsOriginRef.current?.lon ?? coords[1]
      userManualPanConfirmedRef.current = false
      const prevAnchors = recentGpsCoordsRef.current
      const nextAnchors: Array<[number, number]> = [
        ...prevAnchors.slice(-4),
        [coords[0], coords[1]],
      ]
      if (viewportGpsOriginRef.current !== null) {
        nextAnchors.push([viewportGpsOriginRef.current.lat, viewportGpsOriginRef.current.lon])
      }
      recentGpsCoordsRef.current = nextAnchors
      viewportGpsOriginRef.current = {
        lat: coords[0],
        lon: coords[1],
        resetGen: locationResetGen,
        consentGen: locationConsentGen,
        origin: locationOrigin ?? undefined,
        consentRev: locationConsentRev ?? undefined,
        grantId: locationGrantId ?? undefined,
      }
      nextGpsFlightIdRef.current += 1
      const flightId = nextGpsFlightIdRef.current
      programmaticGpsFlightRef.current = {
        flightId,
        fromLat,
        fromLon,
        toLat: coords[0],
        toLon: coords[1],
        resetGen: locationResetGen,
        consentGen: locationConsentGen,
        origin: locationOrigin ?? undefined,
        consentRev: locationConsentRev ?? undefined,
        grantId: locationGrantId ?? undefined,
      }
      return { handledSynchronously: false, flightId }
    },
    [locationResetGen, locationConsentGen, locationOrigin, locationConsentRev, locationGrantId],
  )

  const currentGpsAuthSignature = `${locationResetGen}:${locationConsentGen}:${prefs.gpsConsent}:${prefs.gpsConsentRev ?? 0}:${prefs.gpsConsentOrigin ?? ''}:${prefs.gpsConsentGrantId ?? ''}`
  const prevGpsAuthSignatureRef = useRef(currentGpsAuthSignature)

  // Track GPS viewport provenance whenever GPS centers the map AND atomically invalidate ALL
  // GPS-derived requests, area search results, selections, pickers, and viewports whenever
  // authorization changes — including queued deny -> regrant transitions where the final
  // consent value remains 'granted' under a new consentGen / consentRev / origin.
  useEffect(() => {
    const authChanged = prevGpsAuthSignatureRef.current !== currentGpsAuthSignature
    prevGpsAuthSignatureRef.current = currentGpsAuthSignature

    const invalidateStaleGpsState = () => {
      gpsNearbyAbortRef.current?.abort()
      if (activeAreaSourceRef.current === 'gps') {
        areaAbortRef.current?.abort()
        areaAbortRef.current = null
        activeAreaSourceRef.current = null
        setAreaStopsLoading(false)
      }
      if (nearbyStopsStateRef.current.source === 'gps') {
        setNearbyStopsState({ stops: [], source: null })
      }
      if (areaSearchRef.current.center?.source === 'gps') {
        setAreaSearch({ stops: [], center: null })
      }
      setSelectedStopState((sel) => (sel?.source === 'gps' ? null : sel))
      setPickerEntities((ent) => (ent?.hasGpsStops ? null : ent))
    }

    if (authChanged) {
      invalidateStaleGpsState()
    }

    if (isGpsLocation && location !== null) {
      viewportGpsOriginRef.current = {
        lat: location[0],
        lon: location[1],
        resetGen: locationResetGen,
        consentGen: locationConsentGen,
        origin: locationOrigin ?? undefined,
        consentRev: locationConsentRev ?? undefined,
        grantId: locationGrantId ?? undefined,
      }
      return
    }

    if (!isGpsLocation && (prefs.gpsConsent !== 'granted' || authChanged)) {
      invalidateStaleGpsState()
      if (viewportGpsOriginRef.current !== null || programmaticGpsFlightRef.current !== null) {
        const safeCenter =
          prefs.gpsConsent === 'denied'
            ? (prefs.mockLocation ?? DEFAULT_MOCK_LOCATION)
            : DEFAULT_MAP_CENTER
        resetViewportToSafeCenter(
          safeCenter,
          prefs.gpsConsent === 'denied' ? 15 : DEFAULT_MAP_ZOOM,
        )
      }
    }
  }, [
    currentGpsAuthSignature,
    isGpsLocation,
    locationOrigin,
    locationConsentRev,
    locationGrantId,
    locationResetGen,
    locationConsentGen,
    prefs.gpsConsent,
    prefs.mockLocation,
    location,
    fixRevision,
    resetViewportToSafeCenter,
  ])

  const handleGpsClick = () => {
    if (prefs.gpsConsent === 'pending') {
      setShowLocationConsent(true)
      return
    }
    if (prefs.gpsConsent === 'denied') {
      setMockNearbyRetrySeq((n) => n + 1)
    }
    requestLocation?.()
  }

  // Drive nearby stop lookups from the active coordinate pair + fixRevision so relocation,
  // revocation, AND deliberate same-coordinate retries after failure all fetch cleanly.
  useEffect(() => {
    gpsNearbyAbortRef.current?.abort()
    if (locLat == null || locLon == null) {
      setNearbyStopsState({ stops: [], source: null })
      return
    }
    const startedWithStoredKey = hasActivePersistedPrefsKey()
    // Use authoritative provenance from useLocationManager so a divergent page preference read
    // can NEVER strip GPS dispatch guards from a real fix.
    const isGpsDerived = isGpsLocation
    const expectedOrigin = isGpsDerived ? (locationOrigin ?? undefined) : undefined
    const expectedConsentRev = isGpsDerived ? (locationConsentRev ?? undefined) : undefined
    const expectedGrantId = isGpsDerived ? (locationGrantId ?? undefined) : undefined
    const startResetGen = locationResetGen
    const startConsentGen = locationConsentGen
    if (
      isGpsDerived &&
      (!expectedOrigin ||
        expectedConsentRev === undefined ||
        !expectedGrantId ||
        !authorizeGpsDispatch(
          startedWithStoredKey,
          expectedOrigin,
          expectedConsentRev,
          expectedGrantId,
        ))
    ) {
      setNearbyStopsState({ stops: [], source: null })
      return
    }
    setNearbyStopsState({ stops: [], source: null })
    const controller = new AbortController()
    gpsNearbyAbortRef.current = controller
    api.stops.nearby(locLat, locLon, 15, 500, {
      signal: controller.signal,
      ...(isGpsDerived
        ? {
            expectedOrigin,
            skipOriginFallback: true,
            beforeDispatch: (targetOrigin) =>
              Boolean(expectedOrigin) &&
              expectedOrigin === targetOrigin &&
              authorizeGpsDispatch(
                startedWithStoredKey,
                expectedOrigin,
                expectedConsentRev,
                expectedGrantId,
              ),
          }
        : {}),
    })
      .then((stops) => {
        if (controller.signal.aborted) return
        if (
          isGpsDerived &&
          (startResetGen !== getResetGeneration() ||
            startConsentGen !== getConsentGeneration() ||
            !authorizeGpsDispatch(
              startedWithStoredKey,
              expectedOrigin,
              expectedConsentRev,
              expectedGrantId,
            ))
        ) {
          return
        }
        setNearbyStopsState({ stops, source: isGpsDerived ? 'gps' : 'mock' })
      })
      .catch(() => {})
    return () => {
      controller.abort()
    }
  }, [
    locLat,
    locLon,
    fixRevision,
    mockNearbyRetrySeq,
    isGpsLocation,
    locationOrigin,
    locationConsentRev,
    locationGrantId,
    locationResetGen,
    locationConsentGen,
  ])

  const dpadTriggerRef = useRef<HTMLButtonElement | null>(null)
  const selectedBusCloseRef = useRef<HTMLButtonElement | null>(null)
  const selectedStopCloseRef = useRef<HTMLButtonElement | null>(null)
  const selectedBusOpenerRef = useRef<HTMLElement | null>(null)
  const selectedStopOpenerRef = useRef<HTMLElement | null>(null)

  const restoreFocusToOpener = useCallback((opener: HTMLElement | null) => {
    if (focusRestoreTimerRef.current !== null) {
      window.clearTimeout(focusRestoreTimerRef.current)
      focusRestoreTimerRef.current = null
    }
    const target =
      opener && document.contains(opener) && opener !== document.body
        ? opener
        : dpadTriggerRef.current && document.contains(dpadTriggerRef.current)
          ? dpadTriggerRef.current
          : null
    if (!target) return
    target.focus()
    focusRestoreTimerRef.current = window.setTimeout(() => {
      focusRestoreTimerRef.current = null
      if (document.contains(target) && document.activeElement !== target) {
        target.focus()
      }
    }, 0)
  }, [])

  const dismissSelectedBusCard = useCallback(() => {
    const opener = selectedBusOpenerRef.current
    selectedBusOpenerRef.current = null
    setSelectedKapino(null)
    restoreFocusToOpener(opener)
  }, [restoreFocusToOpener])

  const dismissSelectedStopCard = useCallback(() => {
    const opener = selectedStopOpenerRef.current
    selectedStopOpenerRef.current = null
    setSelectedStopState(null)
    restoreFocusToOpener(opener)
  }, [restoreFocusToOpener])

  useEffect(() => {
    if (selectedKapino) {
      if (
        !selectedBusOpenerRef.current &&
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body &&
        !document.activeElement.closest('[data-testid="map-selected-bus-card"]')
      ) {
        selectedBusOpenerRef.current = document.activeElement
      }
      selectedBusCloseRef.current?.focus()
    }
  }, [selectedKapino])

  useEffect(() => {
    if (selectedStop) {
      if (
        !selectedStopOpenerRef.current &&
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body &&
        !document.activeElement.closest('[data-testid="map-stop-card"]')
      ) {
        selectedStopOpenerRef.current = document.activeElement
      }
      selectedStopCloseRef.current?.focus()
    }
  }, [selectedStop])

  // Scoped Back-key listener (bubble phase) so active map D-pad surfaces or modals
  // receive Back/Escape first without prematurely dismissing underlying vehicle/stop cards.
  useEffect(() => {
    if (!selectedKapino && !selectedStop) return
    const onBackKey = (e: KeyboardEvent) => {
      if (!MAP_CARD_BACK_KEYS.has(e.key) || e.defaultPrevented) return
      const activeEl = document.activeElement
      if (
        e.key === 'Backspace' &&
        activeEl instanceof HTMLElement &&
        (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)
      ) {
        return
      }
      if (
        activeEl instanceof Element &&
        activeEl.closest('[data-dpad-escape-trap="true"], [role="dialog"][aria-modal="true"]') &&
        !activeEl.closest('[data-testid="map-selected-bus-card"], [data-testid="map-stop-card"]')
      ) {
        return
      }
      e.preventDefault()
      e.stopPropagation()
      if (selectedKapino) {
        dismissSelectedBusCard()
      }
      if (selectedStop) {
        dismissSelectedStopCard()
      }
    }
    window.addEventListener('keydown', onBackKey, false)
    return () => window.removeEventListener('keydown', onBackKey, false)
  }, [selectedKapino, selectedStop, dismissSelectedBusCard, dismissSelectedStopCard])

  const resolveMapDpadPins = useCallback(
    (bounds: L.LatLngBounds | null): DpadMapPin[] => {
      // Filter strictly to the current viewport FIRST before capping candidates
      const visibleStops = (
        bounds
          ? unifiedStops.filter(
              (s) =>
                Number.isFinite(s.latitude) &&
                Number.isFinite(s.longitude) &&
                bounds.contains([s.latitude, s.longitude]),
            )
          : unifiedStops.filter((s) => Number.isFinite(s.latitude) && Number.isFinite(s.longitude))
      ).slice(0, 40)

      const visibleBuses = (
        bounds
          ? displayBuses.filter(
              (b) =>
                Number.isFinite(b.latitude) &&
                Number.isFinite(b.longitude) &&
                bounds.contains([b.latitude, b.longitude]),
            )
          : displayBuses.filter((b) => Number.isFinite(b.latitude) && Number.isFinite(b.longitude))
      ).slice(0, 60)

      return [
        ...visibleStops.map((s): DpadMapPin => ({
          id: `stop-${s.stop_code}`,
          label: s.stop_name,
          lat: s.latitude,
          lon: s.longitude,
          kind: 'stop',
          onSelect: (triggerEl) => {
            selectedStopOpenerRef.current = triggerEl ?? dpadTriggerRef.current
            setSelectedKapino(null)
            setSelectedStopState({
              stop: s,
              source: isStopFromGpsOnly(s.stop_code) ? 'gps' : 'manual',
            })
          },
        })),
        ...visibleBuses.map((b): DpadMapPin => ({
          id: `bus-${b.kapino}`,
          label: `${b.route_code ?? ''} ${b.kapino}`.trim(),
          lat: b.latitude,
          lon: b.longitude,
          kind: 'bus',
          onSelect: (triggerEl) => {
            selectedBusOpenerRef.current = triggerEl ?? dpadTriggerRef.current
            setSelectedStopState(null)
            setSelectedKapino(b.kapino)
          },
        })),
      ]
    },
    [unifiedStops, displayBuses, isStopFromGpsOnly],
  )

  const mergedDetail = useMemo(() => {
    const position = displayBuses.find(b => b.kapino === selectedKapino)
    if (!selectedDetail) return position ? { ...position, plate: undefined, resolved_route_code: position.route_code, route_is_live: false, route_stops: [] } : null
    return { ...position, ...selectedDetail }
  }, [selectedDetail, selectedKapino, displayBuses])

  return (
    <div className="relative flex flex-col overflow-hidden h-full bg-[#1e1e1e]">
      <div className="absolute top-3 left-3 z-[1000] safe-area-pt">
        <CompactBackButton
          testId="map-back-btn"
          className="!ml-0 bg-surface-card/90 backdrop-blur border border-surface-border shadow-lg"
        />
      </div>

      {/* ── IBB Error Modal ── */}
      {fleetError && fleetVisible && (
        <div className="absolute inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-surface-card border border-red-900/50 rounded-2xl max-w-md w-full p-6 shadow-2xl text-center">
            <h2 className="text-xl font-bold text-red-400 mb-3">{t('map.errorTitle', { defaultValue: 'İBB Tarafından Engellendi 🛑' })}</h2>
            <p className="text-text-secondary text-sm mb-4 leading-relaxed text-left">
              {t('map.ibbNotice', 'İBB Yönetimi, halkın vergileriyle çalışan otobüslerin global konum verilerini halka kapattığı için tüm filoyu şu an çekemiyoruz. Arama çubuğundan belirli bir hat aratarak (ör: 500T) o hattın araçlarını sorunsuzca görmeye devam edebilirsiniz.')}
            </p>
            <button
              onClick={() => setFleetVisible(false)}
              className="bg-red-500/20 hover:bg-red-500/30 text-red-300 px-5 py-2 rounded-lg font-medium transition-colors"
            >
              {t('common.gotIt', 'Anladım')}
            </button>
          </div>
        </div>
      )}

      {/* ── Map ── */}
      <MapContainer
        key={mapInstanceKey}
        ref={mapRef}
        center={mapInitialView.center}
        zoom={mapInitialView.zoom}
        zoomAnimation={false}
        minZoom={MAP_MIN_ZOOM}
        maxZoom={MAP_MAX_ZOOM}
        maxBounds={ISTANBUL_BOUNDS}
        maxBoundsViscosity={1.0}
        style={{ flex: 1, width: '100%', touchAction: 'none' }}
        zoomControl={false}
        className={mapClassName}
      >
        <TileLayer
          key={currentUrl}
          className={tileClassName}
          url={currentUrl}
          attribution={currentAttribution}
          {...(currentSubdomains ? { subdomains: currentSubdomains } : {})}
          keepBuffer={2}
          updateWhenIdle={true}
          updateWhenZooming={false}
        />

        {/* Viewport Tracker & Map Click Handler */}
        <MapViewportTracker
          onUpdate={handleViewportUpdate}
          onUserInteract={handleUserMapInteract}
          onFlightMoveEnd={handleFlightMoveEnd}
          cancelTimerRef={cancelViewportTimerRef}
        />
        <MapClickHandler onClick={handleMapClick} />

        {/* User GPS Location */}
        <GpsMarker
          location={location}
          isGps={isGpsLocation}
          onRecenter={handleGpsRecenter}
          onFlightSettled={handleGpsFlightSettled}
        />

        {/* Unified Stop Markers (24px Unified Hit-Test, No Popups) */}
        {unifiedStops.map(s => {
          const isSelected = selectedStop?.stop_code === s.stop_code
          return (
            <CircleMarker
              key={`stop-${s.stop_code}`}
              center={[s.latitude, s.longitude]}
              radius={isSelected ? 9 : (mapZoom >= 15 ? 7 : 6)}
              pathOptions={{
                color: isSelected ? '#38bdf8' : '#ffffff',
                fillColor: isSelected ? '#0284c7' : '#ef4444',
                fillOpacity: 0.95,
                weight: isSelected ? 3 : 2.5,
              }}
              eventHandlers={{
                click: (e) => {
                  L.DomEvent.stopPropagation(e)
                  handleMapClick(e.latlng)
                }
              }}
            />
          )
        })}

        {/* Selected Stop Pulse Overlay */}
        {selectedStop && Number.isFinite(selectedStop.latitude) && Number.isFinite(selectedStop.longitude) && (
          <Marker position={[selectedStop.latitude, selectedStop.longitude]} icon={pulseStopIcon} zIndexOffset={999} />
        )}

        {/* Buses */}
        {displayBuses.length > 0 && (
          <CanvasFleetLayer
            buses={displayBuses}
            stops={unifiedStops}
            selectedRoutes={selectedRoutes}
            selectedKapino={selectedKapino}
            onBusClick={handleBusClick}
            onMultiBusClick={handleMultiBusClick}
            onEntityHit={handleEntityHit}
          />
        )}

        {/* Selected Bus Pulse Overlay */}
        {selectedKapino && mergedDetail?.latitude && mergedDetail?.longitude && (
          <Marker position={[mergedDetail.latitude, mergedDetail.longitude]} icon={pulseIcon} zIndexOffset={1000} />
        )}
      </MapContainer>

      {/* ── D-pad Map Navigation Controls (top-right, outside .leaflet-container) ── */}
      <div className="absolute top-3 right-3 z-[1000] pointer-events-auto max-w-[calc(100%-5rem)]">
        <MapDpadControls
          mapRef={mapRef}
          compact
          resolvePins={resolveMapDpadPins}
          triggerRef={dpadTriggerRef}
        />
      </div>

      {/* ── 🚕 Bottom Controls Overlay ── */}
      {selectedKapino && (
        <div
          data-dpad-escape-trap="true"
          data-testid="map-selected-bus-card"
          onKeyDown={(e) => {
            if (!MAP_CARD_BACK_KEYS.has(e.key)) return
            const target = e.target
            if (
              e.key === 'Backspace' &&
              target instanceof HTMLElement &&
              (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
            ) {
              return
            }
            e.preventDefault()
            e.stopPropagation()
            dismissSelectedBusCard()
          }}
          className="absolute bottom-[160px] left-0 right-0 z-[1001] pointer-events-none flex justify-center pb-2 px-2"
        >
          <div className="pointer-events-auto w-full max-w-2xl bg-surface-card border border-surface-border rounded-xl shadow-2xl overflow-hidden pb-3">

            {/* Header */}
            <div className="flex items-center gap-3 px-4 py-3">
              <div
                className="text-white font-mono font-bold text-sm rounded-xl px-3 py-1.5 shrink-0"
                style={{ backgroundColor: mergedDetail?.resolved_route_code ? 'var(--color-warning)' : 'var(--color-text-3)' }}
              >
                {mergedDetail?.resolved_route_code || '...'}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <p className="text-sm font-semibold text-text-primary truncate">
                    {formatBusDirectionLabel(
                      {
                        direction: mergedDetail?.direction,
                        direction_letter: mergedDetail?.direction_letter,
                        route_name: mergedDetail?.route_name,
                        first_stop: selectedFirstStop,
                        metadata: selectedRouteMeta,
                        route_stops: mergedDetail?.route_stops,
                      },
                      t('map.noDirectionInfo', 'Yön Bilgisi Yok'),
                    )}
                  </p>
                  {detailLoading && <span className="text-[10px] text-brand-500 animate-pulse">{t('common.loading', 'yükleniyor...')}</span>}
                </div>
                <p className="text-xs text-text-secondary font-mono">
                  {selectedKapino} {mergedDetail?.plate ? ` \u00b7 ${formatPlate(mergedDetail.plate)}` : ''}
                </p>
              </div>
              <button
                ref={selectedBusCloseRef}
                type="button"
                aria-label={t('common.close', 'Kapat')}
                onClick={dismissSelectedBusCard}
                className="p-1.5 text-text-muted hover:text-text-secondary shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-lg"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Info Strip */}
            <div className="px-4 py-3 grid grid-cols-3 gap-2 border-t border-surface-muted mt-2">
              <div className="flex flex-col items-center gap-0.5">
                <p className="text-[10px] text-text-muted uppercase tracking-wider">{t('map.speed', 'Hız')}</p>
                <p className="text-base font-bold text-text-primary">
                  {mergedDetail?.speed ?? '?'} <span className="text-xs font-normal">km/h</span>
                </p>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <p className="text-[10px] text-text-muted uppercase tracking-wider">{t('map.plate', { defaultValue: 'Plaka' })}</p>
                <p className="text-sm font-bold text-text-primary font-mono mt-0.5">{formatPlate(mergedDetail?.plate) ?? '?'}</p>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <p className="text-[10px] text-text-muted uppercase tracking-wider">{t('arac.lastSeen', 'Son Görülme')}</p>
                <p className="text-sm font-bold text-text-primary mt-0.5">
                  {mergedDetail?.last_seen ? formatGpsTimestamp(mergedDetail.last_seen, prefs.timestampMode, t) : '-'}
                </p>
              </div>
            </div>

            {/* Amenity Icons (Air Conditioning, etc.) */}
            <AmenityIcons bus={mergedDetail} />

            {/* CTA Buttons */}
            <div className="px-4 pt-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    if (mergedDetail?.resolved_route_code) {
                      navigate(`/routes/${mergedDetail.resolved_route_code}`)
                    }
                  }}
                  disabled={!mergedDetail?.resolved_route_code}
                  className="w-full bg-brand-600 hover:bg-brand-500 text-white font-semibold py-3 rounded-xl text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {t('map.openRoute', 'Hattı Aç')} &rarr;
                </button>
                <button
                  onClick={() => navigate(`/arac/bus/${encodeURIComponent(selectedKapino)}`)}
                  className="w-full border border-surface-border text-brand-primary font-semibold py-3 rounded-xl text-sm transition-colors hover:border-brand-primary/60"
                >
                  {t('stops.moreDetail', 'Daha Fazla Detay')}
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ── Stop Detail Card (Variation A) ── */}
      {selectedStop && (
        <MapStopCard
          stop={selectedStop}
          closeButtonRef={selectedStopCloseRef}
          onClose={dismissSelectedStopCard}
          onOpenStop={(code) => navigate(`/stops/${code}`)}
        />
      )}

      {/* ── Multi-Entity Picker (Buses & Stops - Variation 2) ── */}
      {pickerEntities && (
        <MapEntityPicker
          buses={pickerEntities.buses}
          stops={pickerEntities.stops}
          onSelectBus={(kapino) => {
            setPickerEntities(null)
            setSelectedStopState(null)
            setSelectedKapino(kapino)
          }}
          onSelectStop={(stop) => {
            setPickerEntities(null)
            setSelectedKapino(null)
            setSelectedStopState({
              stop,
              source: isStopFromGpsOnly(stop.stop_code) ? 'gps' : 'manual',
            })
          }}
          onClose={() => setPickerEntities(null)}
        />
      )}

      {/* ── Bottom Controls Overlay ── */}
      <div className="absolute bottom-4 left-4 right-4 z-[1000] flex flex-col gap-2 pointer-events-none">
        {/* Floating Controls Row (GPS, Center Action Button, & Tile Toggle) */}
        <div className="flex justify-between items-center w-full gap-2">
          <div className="pointer-events-auto shrink-0">
            <GpsButton
              onClick={handleGpsClick}
              loading={prefs.gpsConsent === 'granted' && gpsLoading}
              consent={prefs.gpsConsent}
            />
          </div>

          {/* ── Area Stop Search / List Button in Bottom Center ── */}
          <div className="pointer-events-auto flex items-center justify-center gap-1.5 min-w-0">
            {mapZoom < 14 ? (
              <div
                role="status"
                className="opacity-80 bg-surface-card/95 backdrop-blur text-text-muted border border-surface-border cursor-not-allowed px-3 py-2 rounded-full text-xs font-medium shadow-lg flex items-center gap-1.5 select-none"
              >
                <span>🔍</span>
                <span className="truncate">{t('map.zoomInToSearchStops', 'Durakları görmek için yakınlaşın')}</span>
              </div>
            ) : showAsListMode ? (
              <button
                onClick={() => {
                  if (lastSearchedCenter) {
                    if (lastSearchedCenter.source === 'gps') {
                      const authOk =
                        Boolean(lastSearchedCenter.origin) &&
                        lastSearchedCenter.consentRev !== undefined &&
                        Boolean(lastSearchedCenter.grantId) &&
                        lastSearchedCenter.resetGen === getResetGeneration() &&
                        lastSearchedCenter.consentGen === getConsentGeneration() &&
                        authorizeGpsDispatch(
                          hasActivePersistedPrefsKey(),
                          lastSearchedCenter.origin,
                          lastSearchedCenter.consentRev,
                          lastSearchedCenter.grantId,
                        )
                      if (!authOk) {
                        setAreaSearch({ stops: [], center: null })
                        return
                      }
                      const mapAreaToken = registerEphemeralMapCoords(
                        lastSearchedCenter.lat,
                        lastSearchedCenter.lon,
                        'gps',
                        {
                          origin: lastSearchedCenter.origin!,
                          consentRev: lastSearchedCenter.consentRev!,
                          grantId: lastSearchedCenter.grantId!,
                          resetGen: lastSearchedCenter.resetGen!,
                          consentGen: lastSearchedCenter.consentGen!,
                        },
                      )
                      navigate('/nearby', {
                        state: { mapAreaToken },
                      })
                      return
                    }
                    const mapAreaToken = registerEphemeralMapCoords(
                      lastSearchedCenter.lat,
                      lastSearchedCenter.lon,
                      'manual',
                    )
                    navigate('/nearby', {
                      state: { mapAreaToken },
                    })
                  }
                }}
                className="bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white px-3.5 py-2 rounded-full text-xs font-bold shadow-xl transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <span>📋</span>
                <span className="truncate">{t('map.showAsList', 'Liste Olarak Göster')}</span>
              </button>
            ) : (
              <button
                onClick={handleSearchAreaStops}
                disabled={areaStopsLoading}
                className="bg-brand-600 hover:bg-brand-500 active:scale-95 text-white px-3.5 py-2 rounded-full text-xs font-semibold shadow-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-75"
              >
                {areaStopsLoading ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span className="truncate">{t('map.searchingStops', 'Duraklar aranıyor...')}</span>
                  </>
                ) : (
                  <>
                    <span>📍</span>
                    <span className="truncate">{t('map.searchStopsHere', 'Bu Bölgedeki Durakları Ara')}</span>
                  </>
                )}
              </button>
            )}

            {areaStops.length > 0 && (
              <button
                onClick={() => {
                  setAreaSearch({ stops: [], center: null })
                  setSelectedStopState(null)
                  setPickerEntities(null)
                }}
                title={t('map.clearAreaStops', 'Bölge duraklarını temizle')}
                aria-label={t('map.clearAreaStops', 'Bölge duraklarını temizle')}
                className="bg-surface-card hover:bg-surface-muted active:scale-90 text-text-secondary w-9 h-9 min-w-[36px] min-h-[36px] rounded-full border border-surface-border shadow-lg flex items-center justify-center text-sm font-bold transition-all cursor-pointer shrink-0"
              >
                &times;
              </button>
            )}
          </div>

          <div className="pointer-events-auto shrink-0">
            <MapTileToggle
              satellite={satellite}
              onToggle={toggleSatellite}
            />
          </div>
        </div>

        {/* ── Search Panel (Bottom) ── */}
        <MapSearchPanel
          selectedRoutes={selectedRoutes}
          selectedStops={selectedStops}
          fleetVisible={fleetVisible}
          busCount={displayBuses.length}
          fleet={fleet}
          onAddRoute={(r) => !selectedRoutes.includes(r) && selectedRoutes.length < 5 && setSelectedRoutes([...selectedRoutes, r])}
          onRemoveRoute={(r) => setSelectedRoutes(selectedRoutes.filter(x => x !== r))}
          onAddStop={(d, n) => {
            if (!selectedStops.find(x => x.dcode === d)) {
              lastAddedStopRef.current = d
              setSelectedStops([...selectedStops, { dcode: d, name: n }])
            } else {
              const pin = stopPins[d]
              if (pin) flyToMapPoint(mapRef.current, [pin.lat, pin.lon], 15, 0.5)
            }
          }}
          onRemoveStop={(d) => setSelectedStops(selectedStops.filter(x => x.dcode !== d))}
          onToggleFleet={() => setFleetVisible(!fleetVisible)}
          onBusSearch={(k) => setSelectedKapino(k)}
        />
      </div>

      {showLocationConsent &&
        (!prefs.onboardingCompleted ? (
          <WelcomeOnboardingModal
            onDismiss={() => setShowLocationConsent(false)}
            onGrantGps={(guard) => {
              const ok = completeOnboardingWithConsent('granted', guard)
              if (ok) setShowLocationConsent(false)
              return ok
            }}
            onUseMockLocation={(guard) => {
              completeOnboardingWithConsent('denied', guard)
              setShowLocationConsent(false)
            }}
          />
        ) : (
          <LocationConsentModal
            onConfirm={(guard) => {
              const ok = setGpsConsent('granted', guard)
              if (ok) setShowLocationConsent(false)
              return ok
            }}
            onDismiss={(guard) => {
              setGpsConsent('denied', guard)
              setShowLocationConsent(false)
            }}
          />
        ))}
    </div>
  )
}
