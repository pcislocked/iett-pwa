import { useState, useRef, useEffect, useMemo, useCallback, useSyncExternalStore } from 'react'
import { MapContainer, TileLayer, CircleMarker, Popup, useMap, Marker, useMapEvents } from 'react-leaflet'
import * as L from 'leaflet'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'


import {
  api,
  ApiHttpError,
  type AracMissionsResponse,
  type BusDetail,
  type BusPosition,
  type FleetMeta,
  type NearbyStop,
  type RouteMetadata,
} from '@/api/client'
import { clearAracSession, loadAracSession } from '@/api/aracSession'
import { useFleet } from '@/hooks/useFleet'
import { useLocationManager } from '@/hooks/useLocationManager'

import CanvasFleetLayer from '@/components/CanvasFleetLayer'
import MapSearchPanel from '@/components/MapSearchPanel'
import MapTileToggle from '@/components/MapTileToggle'
import CompactBackButton from '@/components/CompactBackButton'
import BusAmenityChips from '@/components/BusAmenityChips'
import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'
import MapStopCard from '@/components/MapStopCard'
import MapEntityPicker from '@/components/MapEntityPicker'
import { formatGpsTimestamp, isGpsStale, parseGpsTimestamp } from '@/utils/dateUtils'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { useMapTiles } from '@/hooks/useMapTiles'
import { formatPlate } from '@/utils/plateUtils'
import { buildDeparStopsUrl, extractHHMM, formatRelativeAgeSeconds } from '@/utils/etaFormat'
import { computeValidLastStopAgeSec, isStopPassTelemetryStale } from '@/utils/stopPassTelemetry'
import { clearAracReturnBus, peekAracReturnBus, saveAracReturnBus } from '@/utils/aracReturnBus'
import { readDevDiagnosticsEnabled, subscribeDevDiagnostics } from '@/utils/startupTrace'
import { useRouteRules } from '@/hooks/useRouteRules'
import { getRouteRule, resolveHeaderVariantBadge } from '@/utils/routeRulesEngine'
import { formatBusDirectionLabel } from '@/utils/busDirectionLabel'
import { DpadMapController } from '@/components/DpadMapController'

const MAP_VIEW_STATE_KEY = 'iett:map-view-state'
const LEGACY_MAP_VIEW_STATE_KEY = 'iett-map-view-state'

interface SavedMapViewState {
  lat: number
  lon: number
  zoom: number
  selectedRoutes: string[]
  selectedStops: { dcode: string; name: string }[]
  fleetVisible: boolean
}

function loadSavedMapViewState(): SavedMapViewState | null {
  try {
    const raw = sessionStorage.getItem(MAP_VIEW_STATE_KEY) ?? sessionStorage.getItem(LEGACY_MAP_VIEW_STATE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SavedMapViewState>
    if (!parsed || typeof parsed !== 'object') return null
    const lat = typeof parsed.lat === 'number' && Number.isFinite(parsed.lat) ? parsed.lat : 41.015
    const lon = typeof parsed.lon === 'number' && Number.isFinite(parsed.lon) ? parsed.lon : 28.98
    const zoom = typeof parsed.zoom === 'number' && Number.isFinite(parsed.zoom) ? parsed.zoom : 11
    const selectedRoutes = Array.isArray(parsed.selectedRoutes)
      ? parsed.selectedRoutes.filter((r): r is string => typeof r === 'string')
      : []
    const selectedStops = Array.isArray(parsed.selectedStops)
      ? parsed.selectedStops.filter(
          (s): s is { dcode: string; name: string } =>
            s != null && typeof s === 'object' && typeof s.dcode === 'string' && typeof s.name === 'string',
        )
      : []
    const fleetVisible = typeof parsed.fleetVisible === 'boolean' ? parsed.fleetVisible : true
    return { lat, lon, zoom, selectedRoutes, selectedStops, fleetVisible }
  } catch {
    return null
  }
}

function saveMapViewState(state: SavedMapViewState): void {
  try {
    sessionStorage.setItem(MAP_VIEW_STATE_KEY, JSON.stringify(state))
  } catch {
    // ignore sessionStorage errors
  }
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

function GpsMarker({ location }: { location: [number, number] | null }) {
  const map = useMap()
  const { t } = useTranslation()
  useEffect(() => {
    if (location) map.flyTo(location, 15, { duration: 1.5 })
  }, [location, map])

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

function MapViewportTracker({ onUpdate }: { onUpdate: (zoom: number, center: L.LatLng) => void }) {
  const timerRef = useRef<number | null>(null)
  const onUpdateRef = useRef(onUpdate)
  useEffect(() => { onUpdateRef.current = onUpdate }, [onUpdate])
  const map = useMapEvents({
    zoomend: () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => onUpdateRef.current(map.getZoom(), map.getCenter()), 100)
    },
    moveend: () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => onUpdateRef.current(map.getZoom(), map.getCenter()), 100)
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
  const routeLocation = useLocation()
  const [searchParams] = useSearchParams()
  const mapRef = useRef<L.Map | null>(null)
  const { currentUrl, currentAttribution, currentSubdomains, tileCrossOrigin, tileReferrerPolicy, tileEventHandlers, satellite, toggleSatellite, mapClassName, tileClassName } = useMapTiles()
  
  const { prefs } = useUserPrefs()
  const { rules: routeRules } = useRouteRules()
  const devDiagnosticsEnabled = useSyncExternalStore(
    subscribeDevDiagnostics,
    readDevDiagnosticsEnabled,
    () => false,
  )

  // Restore persisted map view & filters across /arac/bus/:kapino back-navigation
  const initialSavedViewRef = useRef<SavedMapViewState | null | undefined>(undefined)
  if (initialSavedViewRef.current === undefined) {
    initialSavedViewRef.current = loadSavedMapViewState()
  }
  const initialSavedView = initialSavedViewRef.current
  const initialCenter = useMemo<[number, number]>(
    () => [initialSavedView?.lat ?? 41.015, initialSavedView?.lon ?? 28.98],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const initialZoom = initialSavedView?.zoom ?? 11
  const busQueryParam = searchParams.get('bus')
  const prevBusQueryRef = useRef<string | null>(busQueryParam)
  const [initialReturnBus] = useState<string | null>(() =>
    busQueryParam?.trim() ? null : peekAracReturnBus(routeLocation.pathname),
  )
  const initialBus = busQueryParam?.trim() || initialReturnBus || null
  const restoredBusOnMountRef = useRef<string | null>(initialBus)

  // State

  const [fleetVisible, setFleetVisible] = useState(() => initialSavedView?.fleetVisible ?? true)
  const [showStalePositions, setShowStalePositions] = useState(false)
  const [selectedRoutes, setSelectedRoutes] = useState<string[]>(() => initialSavedView?.selectedRoutes ?? [])
  const [selectedStops, setSelectedStops] = useState<{ dcode: string; name: string }[]>(
    () => initialSavedView?.selectedStops ?? [],
  )

  const [selectedKapino, setSelectedKapino] = useState<string | null>(() => initialBus)
  const [busCardMinimized, setBusCardMinimized] = useState(false)
  const [selectedStop, setSelectedStop] = useState<NearbyStop | null>(null)
  const [pickerEntities, setPickerEntities] = useState<{ buses: BusPosition[]; stops: NearbyStop[] } | null>(null)
  const [nearbyStops, setNearbyStops] = useState<NearbyStop[]>([])
  const [stopPins, setStopPins] = useState<Record<string, { lat: number; lon: number }>>({})
  const [mapZoom, setMapZoom] = useState(initialZoom)
  const [mapCenter, setMapCenter] = useState<L.LatLng | null>(null)
  const [lastSearchedCenter, setLastSearchedCenter] = useState<{ lat: number; lon: number } | null>(null)
  const [areaStops, setAreaStops] = useState<NearbyStop[]>([])
  const [areaStopsLoading, setAreaStopsLoading] = useState(false)
  const areaAbortRef = useRef<AbortController | null>(null)

  // Clear one-shot return token in a committed mount/pathname effect (StrictMode-safe and purges mismatched tokens)
  useEffect(() => {
    clearAracReturnBus()
  }, [routeLocation.pathname])

  // Sync selectedKapino when same-path URL ?bus= changes (e.g. /map?bus=A -> /map?bus=B -> /map)
  useEffect(() => {
    if (busQueryParam === prevBusQueryRef.current) return
    prevBusQueryRef.current = busQueryParam
    const nextBus = busQueryParam?.trim() ? busQueryParam.trim() : null
    setSelectedStop(null)
    setPickerEntities(null)
    setSelectedKapino(nextBus)
  }, [busQueryParam])

  // Expand card whenever a new bus is selected
  useEffect(() => {
    setBusCardMinimized(false)
  }, [selectedKapino])

  // Persist viewport + active filters in sessionStorage (selectedKapino is never sticky — only one-shot on Daha Fazla Detay)
  useEffect(() => {
    saveMapViewState({
      lat: mapCenter?.lat ?? initialCenter[0],
      lon: mapCenter?.lng ?? initialCenter[1],
      zoom: mapZoom,
      selectedRoutes,
      selectedStops,
      fleetVisible,
    })
  }, [mapCenter, mapZoom, selectedRoutes, selectedStops, fleetVisible, initialCenter])

  useEffect(() => {
    return () => {
      areaAbortRef.current?.abort()
    }
  }, [])

  const handleSearchAreaStops = useCallback(async () => {
    const map = mapRef.current
    if (!map || mapZoom < 14 || areaStopsLoading) return
    areaAbortRef.current?.abort()
    const controller = new AbortController()
    areaAbortRef.current = controller

    setAreaStopsLoading(true)
    try {
      const center = map.getCenter()
      const bounds = map.getBounds()
      const viewportRadius = Math.round(center.distanceTo(bounds.getNorthEast()))
      const radius = Math.min(2500, Math.max(400, viewportRadius))
      const stops = await api.stops.nearby(center.lat, center.lng, 1000, radius, { signal: controller.signal })
      if (!controller.signal.aborted) {
        setAreaStops(stops)
        setLastSearchedCenter({ lat: center.lat, lon: center.lng })
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return
      console.error('Failed to fetch area stops', err)
    } finally {
      if (!controller.signal.aborted) {
        setAreaStopsLoading(false)
      }
    }
  }, [mapZoom, areaStopsLoading])

  const distanceFromLastSearchM = useMemo(() => {
    if (!lastSearchedCenter || !mapCenter) return Infinity
    return mapCenter.distanceTo([lastSearchedCenter.lat, lastSearchedCenter.lon])
  }, [lastSearchedCenter, mapCenter])

  const showAsListMode = lastSearchedCenter !== null && areaStops.length > 0 && distanceFromLastSearchM <= 10

  // Fetch Fleet (Lazy)
  const { data: fleet, error: fleetError } = useFleet({ enabled: fleetVisible })
  const { data: fleetMeta } = useQuery<FleetMeta>({
    queryKey: ['fleet-meta'],
    queryFn: ({ signal }) => api.fleet.meta({ signal }),
    staleTime: 15_000,
    refetchInterval: 45_000,
    enabled: fleetVisible,
  })
  const isFleetStale = fleetVisible && fleetMeta?.stale === true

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
              mapRef.current?.flyTo([res.latitude, res.longitude], 15, { duration: 0.5 })
            }
          }
        }).catch(() => {})
      }
    })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStops])

  // Location Manager for GPS Button
  const { location, loading: gpsLoading, requestLocation } = useLocationManager()

  // Compute Display Buses
  const displayBuses = useMemo(() => {
    const map = new Map<string, BusPosition>()
    const filterGhosts = isFleetStale && !showStalePositions
    const nowMs = Date.now()
    const STALE_FLEET_GHOST_THRESHOLD_MS = 900_000 // 15 minutes

    const parseSeenMs = (lastSeen: string | null | undefined): number | null => {
      if (!lastSeen) return null
      const parsed = parseGpsTimestamp(lastSeen, nowMs) ?? parseIsoDate(lastSeen)
      return parsed ? parsed.getTime() : null
    }

    if (fleetVisible && fleet) {
      for (const b of fleet) {
        const seenMs = parseSeenMs(b.last_seen)
        if (filterGhosts && (seenMs === null || nowMs - seenMs > STALE_FLEET_GHOST_THRESHOLD_MS)) {
          continue
        }
        map.set(b.kapino, b)
      }
    }
    for (const buses of routeBusMap.values()) {
      for (const b of buses) {
        const seenMs = parseSeenMs(b.last_seen)
        if (filterGhosts && (seenMs === null || nowMs - seenMs > STALE_FLEET_GHOST_THRESHOLD_MS)) {
          continue
        }
        const existing = map.get(b.kapino)
        const existingMs = existing ? (parseSeenMs(existing.last_seen) ?? 0) : -1
        if (!existing || (seenMs ?? 0) > existingMs) {
          map.set(b.kapino, b)
        }
      }
    }
    return Array.from(map.values())
  }, [fleet, fleetVisible, isFleetStale, showStalePositions, routeBusMap])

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

  // Unified Hit-Test Callback for 24px Radius Touch Conflicts
  const handleEntityHit = useCallback((result: { buses: BusPosition[]; stops: NearbyStop[] }) => {
    const total = result.buses.length + result.stops.length
    if (total === 0) {
      setSelectedKapino(null)
      setSelectedStop(null)
      setPickerEntities(null)
    } else if (result.stops.length === 1 && result.buses.length === 0) {
      setSelectedKapino(null)
      setPickerEntities(null)
      setSelectedStop(result.stops[0])
    } else if (result.buses.length === 1 && result.stops.length === 0) {
      setSelectedStop(null)
      setPickerEntities(null)
      setSelectedKapino(result.buses[0].kapino)
    } else {
      setSelectedKapino(null)
      setSelectedStop(null)
      setPickerEntities(result)
    }
  }, [])

  const handleBusClick = useCallback((kapino: string) => {
    setSelectedStop(null)
    setPickerEntities(null)
    setSelectedKapino(kapino)
  }, [])

  const handleMultiBusClick = useCallback((bs: BusPosition[]) => {
    setSelectedStop(null)
    setSelectedKapino(null)
    setPickerEntities({ buses: bs, stops: [] })
  }, [])

  const handleViewportUpdate = useCallback((zoom: number, center: L.LatLng) => {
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
  const [selectedAracMissions, setSelectedAracMissions] = useState<AracMissionsResponse | null>(null)
  const [selectedRouteMeta, setSelectedRouteMeta] = useState<RouteMetadata[] | null>(null)
  const [selectedFirstStop, setSelectedFirstStop] = useState<string | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState(false)

  // Fetch Bus detail when kapino selected (prefer user's sessionStorage token before autoDetail)
  useEffect(() => {
    setSelectedDetail(null)
    setSelectedAracMissions(null)
    setSelectedRouteMeta(null)
    setSelectedFirstStop(null)
    setDetailError(false)
    if (!selectedKapino) {
      return
    }
    const skipInitialFly =
      restoredBusOnMountRef.current === selectedKapino && initialSavedViewRef.current !== null
    restoredBusOnMountRef.current = null

    const controller = new AbortController()
    const { signal } = controller
    let alive = true
    setDetailLoading(true)
    api.fleet.detail(selectedKapino, { signal })
      .then(async (res) => {
        if (!alive || signal.aborted) return
        let enriched = { ...res }
        let activeFirstStop: string | null = null
        let aracMissions: AracMissionsResponse | null = null

        const fetchAracWithSessionFirst = async () => {
          const existingSession = loadAracSession(selectedKapino)
          if (existingSession && typeof api.arac?.detail === 'function') {
            try {
              return await api.arac.detail(selectedKapino, existingSession, { signal })
            } catch (err) {
              if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) throw err
              if (err instanceof ApiHttpError && (err.status === 401 || err.status === 403)) {
                clearAracSession(selectedKapino)
              }
            }
          }
          if (typeof api.arac?.autoDetail === 'function') {
            return await api.arac.autoDetail(selectedKapino, { signal })
          }
          return null
        }

        try {
          const aracData = await fetchAracWithSessionFirst()
          if (!alive || signal.aborted) return
          if (aracData) {
            if (aracData.profile) {
              enriched = { ...enriched, ...aracData.profile }
            }
            if (aracData.missions) {
              aracMissions = aracData.missions
              if (aracData.missions.missions?.length > 0) {
                const activeMission =
                  aracData.missions.missions.find((m) => m.state !== 'T') ??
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
          }
        } catch (e) {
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
          setSelectedAracMissions(aracMissions)
          setSelectedFirstStop(activeFirstStop)
          setSelectedRouteMeta(routeMeta)
          setDetailLoading(false)
          if (!skipInitialFly && res && res.latitude && res.longitude) {
            mapRef.current?.flyTo?.([res.latitude, res.longitude], 15, { duration: 0.5 })
          }
        }
      })
      .catch(() => {
        if (alive && !signal.aborted) {
          setDetailLoading(false)
          setDetailError(true)
        }
      })
    return () => {
      alive = false
      controller.abort()
    }
  }, [selectedKapino])

  const handleGpsClick = () => {
    requestLocation?.()
    if (location) {
      gpsNearbyAbortRef.current?.abort()
      const controller = new AbortController()
      gpsNearbyAbortRef.current = controller
      api.stops.nearby(location[0], location[1], 15, 500, { signal: controller.signal })
        .then((stops) => {
          if (!controller.signal.aborted) setNearbyStops(stops)
        })
        .catch(() => {})
    }
  }

  // Effect to handle GPS nearby fetch once location is acquired
  useEffect(() => {
    if (!location || nearbyStops.length > 0) return
    const controller = new AbortController()
    api.stops.nearby(location[0], location[1], 15, 500, { signal: controller.signal })
      .then((stops) => {
        if (!controller.signal.aborted) setNearbyStops(stops)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [location, nearbyStops.length])

  const mergedDetail = useMemo(() => {
    const position = displayBuses.find(b => b.kapino === selectedKapino)
    if (!selectedDetail) return position ? { ...position, resolved_route_code: position.route_code, route_is_live: false, route_stops: [] } : null
    return { ...position, ...selectedDetail }
  }, [selectedDetail, selectedKapino, displayBuses])

  const mapHeaderVariantBadge = useMemo(
    () =>
      resolveHeaderVariantBadge({
        routeVariant: mergedDetail?.route_variant,
        isTrueDepar: mergedDetail?.is_true_depar,
        rule: getRouteRule(mergedDetail?.resolved_route_code || mergedDetail?.route_code, routeRules),
        devMode: devDiagnosticsEnabled,
      }),
    [
      mergedDetail?.route_variant,
      mergedDetail?.is_true_depar,
      mergedDetail?.resolved_route_code,
      mergedDetail?.route_code,
      routeRules,
      devDiagnosticsEnabled,
    ],
  )

  const mapCardTitle = useMemo(
    () =>
      formatBusDirectionLabel(
        {
          direction: mergedDetail?.direction,
          direction_letter: mergedDetail?.direction_letter,
          route_name: mergedDetail?.route_name,
          first_stop: selectedFirstStop,
          metadata: selectedRouteMeta,
          route_stops: mergedDetail?.route_stops,
        },
        t('map.noDirectionInfo', 'Yön Bilgisi Yok'),
      ).replace(/\s+→\s+/g, ' > '),
    [mergedDetail, selectedFirstStop, selectedRouteMeta, t],
  )

  const activeAracMission = useMemo(() => {
    const missions = selectedAracMissions?.missions
    if (!missions?.length) return null
    return missions.find((m) => m.state !== 'T') ?? missions[0]
  }, [selectedAracMissions])

  const mapLastStopAgeSec = useMemo(
    () => computeValidLastStopAgeSec(mergedDetail),
    [mergedDetail],
  )

  const mapIsStopPassStale = useMemo(
    () =>
      isStopPassTelemetryStale({
        bus: mergedDetail,
        lastStopAgeSec: mapLastStopAgeSec,
        gpsLastSeenTs: mergedDetail?.last_seen,
        routeIsLive: mergedDetail?.route_is_live === true,
      }),
    [mergedDetail, mapLastStopAgeSec],
  )

  const mapHasValidStopPass = Boolean(
    mergedDetail?.route_is_live === true &&
      mergedDetail?.last_stop_passed_at &&
      mapLastStopAgeSec !== null,
  )
  const mapShowStopPassRow = mapHasValidStopPass || devDiagnosticsEnabled

  const mapDevStopPassReason = useMemo(() => {
    if (!devDiagnosticsEnabled || mapHasValidStopPass) return null
    if (!selectedKapino) {
      return t('stops.devStopPassNoKapino', {
        defaultValue: 'Bilgi alınamadı: varış kaydında kapı no yok',
      })
    }
    if (detailLoading) {
      return t('stops.devStopPassLoading', {
        defaultValue: 'Yükleniyor: hat araçları bekleniyor…',
      })
    }
    if (detailError) {
      return t('stops.devStopPassError', {
        defaultValue: 'Bilgi alınamadı: hat araçları sorgusu hata verdi',
      })
    }
    if (!mergedDetail) {
      return t('stops.devStopPassNotInPointPassing', {
        defaultValue: 'Bilgi alınamadı: araç point-passing listesinde yok',
      })
    }
    if (mergedDetail.route_is_live !== true) {
      return t('stops.devStopPassNotLiveRoute', {
        defaultValue: 'Bilgi yok: araç aktif seferde değil (route_is_live=false)',
      })
    }
    if (mergedDetail.last_stop_name || mergedDetail.stop_sequence != null) {
      const raw =
        mergedDetail.last_stop_name && mergedDetail.stop_sequence != null
          ? `${mergedDetail.last_stop_name} (#${mergedDetail.stop_sequence})`
          : mergedDetail.last_stop_name
            ? mergedDetail.last_stop_name
            : `#${mergedDetail.stop_sequence}`
      return t('stops.devStopPassNullTimestamp', {
        raw,
        defaultValue: `Bilgi alınamadı: geçiş zamanı boş (GECISZAMANI=null · ham: ${raw})`,
      })
    }
    return t('stops.devStopPassNoFields', {
      defaultValue: 'Bilgi alınamadı: point-passing alanı yok (SOAP/filo kaynağı)',
    })
  }, [devDiagnosticsEnabled, mapHasValidStopPass, selectedKapino, detailLoading, detailError, mergedDetail, t])

  const mapLastStopInfo = useMemo(() => {
    if (!mergedDetail?.last_stop_passed_at || mapLastStopAgeSec === null) {
      return {
        text: t('stops.noStopPassData', { defaultValue: 'Durak geçiş bilgisi yok' }),
        isEmpty: true,
      }
    }
    const time = extractHHMM(mergedDetail.last_stop_passed_at) ?? mergedDetail.last_stop_passed_at
    const age = formatRelativeAgeSeconds(mapLastStopAgeSec, t)
    if (mergedDetail.last_stop_name && mergedDetail.stop_sequence != null) {
      return {
        text: `${mergedDetail.last_stop_name} (#${mergedDetail.stop_sequence}) · ${age} (${time})`,
        isEmpty: false,
      }
    }
    if (mergedDetail.last_stop_name) {
      return {
        text: `${mergedDetail.last_stop_name} · ${age} (${time})`,
        isEmpty: false,
      }
    }
    if (mergedDetail.stop_sequence != null) {
      return {
        text: t('stops.lastStopPassedSeqValue', {
          seq: mergedDetail.stop_sequence,
          age,
          time,
          defaultValue: `${mergedDetail.stop_sequence}. durak · ${age} (${time})`,
        }),
        isEmpty: false,
      }
    }
    return { text: `${age} (${time})`, isEmpty: false }
  }, [mergedDetail, mapLastStopAgeSec, t])

  return (
    <div className="relative flex flex-col overflow-hidden h-full bg-[#1e1e1e]">
      {isFleetStale && (
        <div
          role="status"
          data-testid="stale-fleet-banner"
          className="shrink-0 z-[1050] safe-area-pt bg-amber-950/95 border-b border-amber-500/40 px-3 py-2 text-amber-200"
        >
          <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <p className="flex-1 min-w-[200px] leading-snug">
              ⚠️ {t('map.staleFleetBanner', {
                defaultValue:
                  'İBB genel filo servisi şu an yanıt vermiyor; yalnızca son 15 dakikada durak/hat sorgularından yakalanan canlı araçlar gösteriliyor.',
              })}
            </p>
            <button
              type="button"
              aria-pressed={showStalePositions}
              onClick={() => setShowStalePositions((prev) => !prev)}
              className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 font-semibold transition-colors"
            >
              {showStalePositions
                ? t('map.hideStalePositions', { defaultValue: 'Eski konumları gizle' })
                : t('map.showStalePositions', { defaultValue: 'Eski konumları da göster' })}
            </button>
          </div>
        </div>
      )}

      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className={`absolute top-3 left-3 z-[1000] ${isFleetStale ? '' : 'safe-area-pt'}`}>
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
        ref={mapRef}
        keyboard={false}
        center={initialCenter}
        zoom={initialZoom}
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
          crossOrigin={tileCrossOrigin}
          referrerPolicy={tileReferrerPolicy}
          eventHandlers={tileEventHandlers}
          keepBuffer={2}
          updateWhenIdle={true}
          updateWhenZooming={false}
        />

        {/* Viewport Tracker & Map Click Handler */}
        <DpadMapController
          stops={unifiedStops}
          buses={displayBuses}
          onBus={handleBusClick}
          onStop={code => {
            const stop = unifiedStops.find(s => s.stop_code === code)
            if (stop) handleEntityHit({ buses: [], stops: [stop] })
          }}
        />
        <MapViewportTracker onUpdate={handleViewportUpdate} />
        <MapClickHandler onClick={handleMapClick} />

        {/* User GPS Location */}
        <GpsMarker location={location} />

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

      {/* ── Selected Bus Card (Full / Minimized) ── */}
      {selectedKapino && (
        <div className="absolute bottom-[160px] left-0 right-0 z-[1001] pointer-events-none flex justify-center pb-2 px-2">
          <div
            data-testid="map-bus-card"
            className={`pointer-events-auto w-full max-w-2xl bg-surface-card border border-surface-border rounded-xl shadow-2xl overflow-hidden ${
              busCardMinimized ? '' : 'pb-3'
            }`}
          >
            {busCardMinimized ? (
              <div
                data-testid="map-bus-card-minimized"
                className="flex items-center gap-2 px-3 py-2"
              >
                <button
                  type="button"
                  onClick={() => setBusCardMinimized(false)}
                  className="flex items-center gap-2 flex-1 min-w-0 text-left"
                >
                  <span
                    className="text-white font-mono font-bold text-xs rounded-lg px-2 py-1 shrink-0"
                    style={{ backgroundColor: mergedDetail?.resolved_route_code ? 'var(--color-warning)' : 'var(--color-text-3)' }}
                  >
                    {mergedDetail?.resolved_route_code || '...'}
                  </span>
                  <span className="text-xs font-semibold font-mono text-text-primary truncate">
                    {[
                      formatPlate(mergedDetail?.plate),
                      selectedKapino,
                      mergedDetail?.speed != null ? `${mergedDetail.speed} km/h` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="map-bus-minimize-btn"
                  aria-expanded="false"
                  aria-label={t('map.expandCard', { defaultValue: 'Kartı genişlet' })}
                  onClick={() => setBusCardMinimized(false)}
                  className="p-1.5 text-text-muted hover:text-text-primary shrink-0 text-sm leading-none"
                >
                  ▴
                </button>
                <button
                  type="button"
                  aria-label={t('map.closeDetails', { defaultValue: 'Detayları kapat' })}
                  onClick={() => setSelectedKapino(null)}
                  className="p-1.5 text-text-muted hover:text-text-secondary shrink-0"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            ) : (
              <>
                {/* Header — parity with StopPage BusDetailSheet */}
                <div className="flex items-start gap-3 px-4 py-3">
                  <div
                    className="text-white font-mono font-bold text-sm rounded-xl px-3 py-1.5 shrink-0"
                    style={{ backgroundColor: mergedDetail?.resolved_route_code ? 'var(--color-warning)' : 'var(--color-text-3)' }}
                  >
                    {mergedDetail?.resolved_route_code || '...'}
                  </div>
                  <div className="flex-1 min-w-0 overflow-hidden">
                    <div className="flex items-start gap-2 mb-0.5">
                      <p data-testid="map-bus-title" className="text-sm font-semibold text-text-primary whitespace-normal break-words leading-snug">
                        {mapCardTitle}
                      </p>
                      {detailLoading && <span className="text-[10px] text-brand-500 animate-pulse shrink-0">{t('common.loading', 'yükleniyor...')}</span>}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-xs text-text-secondary font-mono truncate">
                        {[formatPlate(mergedDetail?.plate), selectedKapino].filter(Boolean).join('  ·  ')}
                      </p>
                      {mapHeaderVariantBadge && (() => {
                        const isMain = mapHeaderVariantBadge.kind === 'main'
                        const badgeTestId = isMain ? 'map-main-variant-badge' : 'map-depar-badge'
                        const badgeLabel = isMain
                          ? t('stops.mainRouteVariantWithCode', {
                              code: mapHeaderVariantBadge.code,
                              defaultValue: `Ana Hat · ${mapHeaderVariantBadge.code}`,
                            })
                          : t('stops.deparWithCode', {
                              code: mapHeaderVariantBadge.code,
                              defaultValue: `Depar · ${mapHeaderVariantBadge.code}`,
                            })
                        const toneClasses = isMain
                          ? 'bg-surface-muted/70 hover:bg-surface-muted text-text-secondary border border-surface-border'
                          : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-500 dark:text-amber-400 border border-amber-500/30'
                        return (
                          <button
                            type="button"
                            data-testid={badgeTestId}
                            disabled={!(mergedDetail?.resolved_route_code || mergedDetail?.route_code)}
                            onClick={() => {
                              const rc = mergedDetail?.resolved_route_code || mergedDetail?.route_code
                              if (!rc || !mergedDetail?.route_variant) return
                              navigate(buildDeparStopsUrl(rc, mergedDetail.route_variant, mergedDetail.direction_letter))
                            }}
                            className={`relative z-10 before:content-[''] before:absolute before:-inset-y-2.5 before:-left-2 before:-right-1 inline-flex items-center text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded cursor-pointer disabled:cursor-default shrink-0 transition-colors ${toneClasses}`}
                          >
                            {badgeLabel}
                          </button>
                        )
                      })()}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      data-testid="map-bus-minimize-btn"
                      aria-expanded="true"
                      aria-label={t('map.minimizeCard', { defaultValue: 'Kartı daralt' })}
                      onClick={() => setBusCardMinimized(true)}
                      className="p-1.5 text-text-muted hover:text-text-primary shrink-0 text-sm leading-none"
                    >
                      ▾
                    </button>
                    <button
                      type="button"
                      aria-label={t('map.closeDetails', { defaultValue: 'Detayları kapat' })}
                      onClick={() => setSelectedKapino(null)}
                      className="p-1.5 text-text-muted hover:text-text-secondary shrink-0"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                </div>

                {/* Standardized Telemetry Grid: HIZ · GPS ZAMANI (· KAPASİTE, or · VERİ KAYNAĞI only in Developer Mode) */}
                <div
                  data-testid="map-bus-telemetry-grid"
                  className={`px-3 sm:px-4 py-2.5 grid ${
                    mergedDetail?.full_capacity != null || devDiagnosticsEnabled ? 'grid-cols-3' : 'grid-cols-2'
                  } gap-2 border-t border-surface-muted break-words`}
                >
                  <div className="flex flex-col items-center text-center gap-0.5 min-w-0">
                    <p className="text-[10px] text-text-muted uppercase tracking-wider">{t('map.speed', 'Hız')}</p>
                    <p className="text-sm sm:text-base font-bold text-text-primary whitespace-nowrap">
                      {mergedDetail?.speed != null ? `${mergedDetail.speed} km/h` : '—'}
                    </p>
                  </div>
                  <div className="flex flex-col items-center text-center gap-0.5 min-w-0">
                    <p className="text-[10px] text-text-muted uppercase tracking-wider">
                      {t('stops.gpsTimeLabel', { defaultValue: 'GPS Zamanı' })}
                    </p>
                    <p
                      className={`text-xs font-bold font-mono leading-snug break-words ${
                        mergedDetail?.last_seen && isGpsStale(mergedDetail.last_seen)
                          ? 'text-amber-400'
                          : 'text-text-primary'
                      }`}
                    >
                      {mergedDetail?.last_seen && isGpsStale(mergedDetail.last_seen) && (
                        <span
                          title={t('arac.staleDataWarning')}
                          aria-label={t('arac.staleDataWarning')}
                          className="mr-1 cursor-help"
                        >
                          ⚠️
                        </span>
                      )}
                      {mergedDetail?.last_seen ? formatGpsTimestamp(mergedDetail.last_seen, prefs.timestampMode, t) : '—'}
                    </p>
                  </div>
                  {(mergedDetail?.full_capacity != null || devDiagnosticsEnabled) && (
                    <div className="flex flex-col items-center text-center gap-0.5 min-w-0">
                      {mergedDetail?.full_capacity != null ? (
                        <>
                          <p className="text-[10px] text-text-muted uppercase tracking-wider">
                            {t('amenities.capacity', { defaultValue: 'Kapasite' })}
                          </p>
                          <p className="text-xs font-bold text-text-primary leading-snug">
                            {t('amenities.capacityCount', {
                              count: mergedDetail.full_capacity,
                              defaultValue: `${mergedDetail.full_capacity} Kişi`,
                            })}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="text-[10px] text-text-muted uppercase tracking-wider">
                            {t('stops.dataSourceLabel', { defaultValue: 'Veri Kaynağı' })}
                          </p>
                          <p
                            data-testid="map-bus-source"
                            className={`text-[11px] font-medium leading-snug break-words ${isFleetStale ? 'text-amber-400' : 'text-text-secondary'}`}
                          >
                            {isFleetStale
                              ? t('stops.sourceStaleCache', { defaultValue: 'Önbellek' })
                              : t('map.sourceFleetLive', { defaultValue: 'Canlı Filo' })}
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Full-width SON GEÇİLEN DURAK cell (Normal Mode: valid live stop-pass only; Dev Mode: always with diagnostic reason) */}
                {mapShowStopPassRow && (
                  <div
                    data-testid="map-bus-last-stop"
                    className="px-3 sm:px-4 py-2 border-t border-surface-muted flex flex-col items-center text-center gap-0.5 break-words"
                  >
                    <p className="text-[10px] text-text-muted uppercase tracking-wider">
                      {t('stops.lastStopPassedLabel', { defaultValue: 'Son Geçilen Durak' })}
                    </p>
                    {mapHasValidStopPass ? (
                      <p className="text-xs font-bold text-text-primary leading-snug break-words">
                        {mapLastStopInfo.text}
                      </p>
                    ) : (
                      <p
                        data-testid="map-dev-stop-pass-reason"
                        className="text-[11px] font-normal text-text-secondary leading-snug break-words"
                      >
                        {mapDevStopPassReason}
                      </p>
                    )}
                    {mapIsStopPassStale && (
                      <p
                        data-testid="map-stop-pass-stale-note"
                        className="text-[11px] text-amber-500 dark:text-amber-400 font-medium leading-snug break-words"
                      >
                        {t('stops.onboardComputerStuckNote', { defaultValue: 'Araç bilgisayarı takılmış olabilir' })}
                      </p>
                    )}
                  </div>
                )}

                {/* Operator / Vehicle Model & Mission Summary */}
                {(mergedDetail?.operator_name ||
                  mergedDetail?.operator ||
                  mergedDetail?.vehicle_brand ||
                  selectedAracMissions?.summary) && (
                  <div
                    data-testid="map-bus-profile-missions"
                    className="px-3 sm:px-4 py-2 border-t border-surface-muted flex flex-col items-center text-center gap-1 break-words bg-surface-muted/10"
                  >
                    {(mergedDetail?.operator_name || mergedDetail?.operator || mergedDetail?.vehicle_brand) && (
                      <p className="text-[11px] font-medium text-text-secondary break-words">
                        {[
                          mergedDetail.operator_name || mergedDetail.operator,
                          [mergedDetail.vehicle_brand, mergedDetail.model_year].filter(Boolean).join(' '),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {selectedAracMissions?.summary && (
                      <div className="flex flex-col items-center gap-0.5">
                        <p className="text-[10px] text-text-muted uppercase tracking-wider">
                          {t('map.lastStopAndMission', { defaultValue: 'Son Durak / Görev Özeti' })}
                        </p>
                        <p className="text-xs font-semibold text-text-primary leading-snug break-words">
                          {[
                            t('arac.missionsSummary', {
                              count: selectedAracMissions.summary.mission_count,
                              completed: selectedAracMissions.summary.completed_count,
                              defaultValue: `${selectedAracMissions.summary.mission_count} sefer, ${selectedAracMissions.summary.completed_count} tamamlandı`,
                            }),
                            activeAracMission?.departure_time
                              ? t('map.activeMissionDeparture', {
                                  time: activeAracMission.departure_time,
                                  defaultValue: `Aktif kalkış: ${activeAracMission.departure_time}`,
                                })
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Shared 5-chip Amenity Row */}
                <BusAmenityChips
                  bus={mergedDetail}
                  className="px-4 py-2.5 flex gap-2 justify-center flex-wrap border-t border-surface-muted bg-surface-muted/10"
                />

                {/* CTA Buttons */}
                <div className="px-4 pt-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      onClick={() => {
                        if (mergedDetail?.resolved_route_code) {
                          navigate(`/routes/${mergedDetail.resolved_route_code}`)
                        }
                      }}
                      disabled={!mergedDetail?.resolved_route_code}
                      className="w-full bg-brand-600 hover:bg-brand-500 text-white font-semibold py-2.5 rounded-xl text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {t('map.openRoute', 'Hattı Aç')} &rarr;
                    </button>
                    <button
                      onClick={() => {
                        saveAracReturnBus(routeLocation.pathname, selectedKapino)
                        navigate(`/arac/bus/${encodeURIComponent(selectedKapino)}`)
                      }}
                      className="w-full border border-surface-border text-brand-primary font-semibold py-2.5 rounded-xl text-sm transition-colors hover:border-brand-primary/60"
                    >
                      {t('stops.moreDetail', 'Daha Fazla Detay')}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Stop Detail Card (Variation A) ── */}
      {selectedStop && (
        <MapStopCard
          stop={selectedStop}
          onClose={() => setSelectedStop(null)}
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
            setSelectedStop(null)
            setSelectedKapino(kapino)
          }}
          onSelectStop={(stop) => {
            setPickerEntities(null)
            setSelectedKapino(null)
            setSelectedStop(stop)
          }}
          onClose={() => setPickerEntities(null)}
        />
      )}

      {/* ── Bottom Controls Overlay ── */}
      <div className="absolute bottom-4 left-4 right-4 z-[1000] flex flex-col gap-2 pointer-events-none">
        {/* Floating Controls Row (GPS, Center Action Button, & Tile Toggle) */}
        <div className="flex justify-between items-center w-full gap-2">
          <div className="pointer-events-auto shrink-0">
            <GpsButton onClick={handleGpsClick} loading={gpsLoading} consent={prefs.gpsConsent} />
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
                    navigate(`/nearby?lat=${lastSearchedCenter.lat}&lon=${lastSearchedCenter.lon}`)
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
                  setAreaStops([])
                  setLastSearchedCenter(null)
                  setSelectedStop(null)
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
              if (pin) mapRef.current?.flyTo([pin.lat, pin.lon], 15, { duration: 0.5 })
            }
          }}
          onRemoveStop={(d) => setSelectedStops(selectedStops.filter(x => x.dcode !== d))}
          onToggleFleet={() => setFleetVisible(!fleetVisible)}
          onBusSearch={(k) => setSelectedKapino(k)}
        />
      </div>

      </div>
    </div>
  )
}
