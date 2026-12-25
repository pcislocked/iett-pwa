import { useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { useParams, useNavigate, useLocation, useSearchParams, Link } from 'react-router-dom'
import { MapContainer, TileLayer, Popup, Marker, Polyline, useMap } from 'react-leaflet'
import * as L from 'leaflet'
import { motion, AnimatePresence, useMotionValue, useTransform } from 'framer-motion'
import { useArrivals } from '@/hooks/useArrivals'
import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query'
import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'
import {
  api,
  ApiHttpError,
  type AracMissionsResponse,
  type RouteAnnouncement,
  type StopAnnouncementsEnvelope,
  type StopDetail,
  type BusPosition,
  type Arrival,
  type Amenities,
} from '@/api/client'
import { clearAracSession, loadAracSession } from '@/api/aracSession'
import BusAmenityChips from '@/components/BusAmenityChips'
import { useRouteBuses } from '@/hooks/useFleet'
import { useFavorites } from '@/hooks/useFavorites'
import { useBottomBar } from '@/hooks/useBottomBar'
import { PINNED_STOPS_MAX, useUserPrefs, type ArrivalListDensity } from '@/hooks/useUserPrefs'
import { useTranslation } from 'react-i18next'
import { useGlobalNotices } from '@/hooks/useGlobalNotices'
import { etaChipClass } from '@/utils/etaColor'
import {
  buildDeparStopsUrl,
  extractHHMM,
  extractVariantDirectionLetter,
  formatLocalizedEtaRaw,
  formatRelativeAgeSeconds,
  normalizeKapino,
} from '@/utils/etaFormat'
import {
  computeValidLastStopAgeSec,
  getStopPassStaleThresholds,
  isStopPassTelemetryStale,
} from '@/utils/stopPassTelemetry'
import { clearAracReturnBus, peekAracReturnBus, saveAracReturnBus } from '@/utils/aracReturnBus'
import { readDevDiagnosticsEnabled, subscribeDevDiagnostics } from '@/utils/startupTrace'
import { isGpsStale, parseGpsTimestamp, formatGpsTimestamp } from '@/utils/dateUtils'

import { useMapTiles } from '@/hooks/useMapTiles'
import PullToRefresh from '@/components/PullToRefresh'
import StopInfoModal from '@/components/StopInfoModal'
import TimestampInfoModal from '@/components/TimestampInfoModal'
import MapTileToggle from '@/components/MapTileToggle'
import { StopTimebar } from '@/components/StopTimebar'
import { formatPlate } from '@/utils/plateUtils'
import { useWakeLock } from '@/hooks/useWakeLock'
import { triggerHaptic } from '@/utils/haptics'
import { useBoardNavigation } from '@/hooks/useEmbedConfig'
import { useCompactViewport } from '@/hooks/useCompactViewport'
import { useHorizontalScroll } from '@/hooks/useHorizontalScroll'
import { loadSettings } from '@/utils/settings'
import { DpadMapController } from '@/components/DpadMapController'
import { backfillStopNameInStorage } from '@/utils/stopNameUtils'
import { STATIC_ENTITY_STALE_TIME_MS } from '@/utils/queryCache'
import { useRouteRules } from '@/hooks/useRouteRules'
import {
  formatRuleArrivalDestination,
  getRouteRule,
  resolveHeaderVariantBadge,
  resolveVisibleDeparCode,
  type RouteRulesConfig,
} from '@/utils/routeRulesEngine'
import MetrobusIcon from '@/components/MetrobusIcon'
import CompactBackButton from '@/components/CompactBackButton'
import {
  findMetrobusStationByStopCode,
  getMetrobusPlatformDirectionHint,
  getOppositeMetrobusStopCode,
  isMetrobusStop,
} from '@/utils/metrobusRules'


/** Fixed palette for the first 3 routes at this stop */
const ROUTE_PALETTE = ['var(--color-warning)', 'var(--color-success)', 'var(--color-brand)'] as const

function getRouteColor(routeCode: string, orderedRoutes: string[]): string {
  const idx = orderedRoutes.indexOf(routeCode)
  return idx >= 0 && idx < ROUTE_PALETTE.length ? ROUTE_PALETTE[idx] : '#6b7280'
}

function makeBusIcon(color: string): L.DivIcon {
  return L.divIcon({
    className: '',
    html: `<div style="
      background:${color};border-radius:50%;
      width:14px;height:14px;
      border:2px solid var(--color-bg);
      box-shadow:0 1px 4px rgba(0,0,0,0.6);
      cursor:pointer">
    </div>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  })
}

/** Haversine distance in metres between two lat/lon points. */
function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000
  const rad = Math.PI / 180
  const dLat = (lat2 - lat1) * rad
  const dLon = (lon2 - lon1) * rad
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2
  return R * 2 * Math.asin(Math.sqrt(a))
}

/** Auto-fits map to given bounds on mount. */
function FitBoundsEffect({ bounds }: { bounds: [[number, number], [number, number]] }) {
  const map = useMap()
  useEffect(() => { map.fitBounds(bounds, { padding: [32, 32] }) }, [map, bounds])
  return null
}


/**
 * Fits the map to include the stop marker + up to 3 nearest buses (those
 * already present in `buses`).  Only fires once — the first time buses
 * contains at least one entry.  Falls back to the default center/zoom when
 * no buses have live positions.
 */
function AutoFitBuses({
  stopLat,
  stopLon,
  buses,
  filterKey,
}: {
  stopLat: number
  stopLon: number
  buses: BusPosition[]
  filterKey: string
}) {
  const map = useMap()
  const lastFilterKey = useRef<string | null>(null)
  const hasFitOnce = useRef(false)

  useEffect(() => {
    if (!Number.isFinite(stopLat) || !Number.isFinite(stopLon)) return
    const withPos = buses
      .filter((b) => typeof b.latitude === 'number' && typeof b.longitude === 'number' && Number.isFinite(b.latitude) && Number.isFinite(b.longitude))
      .slice(0, 3)

    const isFilterChange = lastFilterKey.current !== filterKey
    const isInitialData = !hasFitOnce.current && withPos.length > 0

    if (withPos.length > 0) hasFitOnce.current = true

    if (!isFilterChange && !isInitialData) return

    lastFilterKey.current = filterKey

    if (withPos.length === 0) {
      map.flyTo([stopLat, stopLon], 16, { animate: !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, duration: 0.2 })
      return
    }

    const points: L.LatLngExpression[] = [
      [stopLat, stopLon],
      ...withPos.map((b): L.LatLngExpression => [b.latitude, b.longitude]),
    ]
    const bounds = L.latLngBounds(points)
    map.flyToBounds(bounds, { padding: [48, 48], maxZoom: 16, animate: !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, duration: 0.2 })
  }, [filterKey, buses, stopLat, stopLon, map])

  return null
}

const CLUSTER_RADIUS_PX = 22
const STUCK_MISSION_AGE_S = 2700

/** Renders bus markers on the stop map and detects overlapping markers within <= 22px. */
function StopBusMarkers({
  buses,
  routeIconMap,
  kioskLocked,
  arrivalByKapino,
  onSelectSingle,
  onSelectCluster,
}: {
  buses: BusPosition[]
  routeIconMap: Map<string, L.DivIcon>
  kioskLocked: boolean
  arrivalByKapino: Map<string, Arrival>
  onSelectSingle: (arrival: Arrival) => void
  onSelectCluster: (arrivals: Arrival[]) => void
}) {
  const map = useMap()

  const handleMarkerClick = useCallback(
    (clickedBus: BusPosition) => {
      if (kioskLocked) return
      const canProject = typeof map?.latLngToContainerPoint === 'function'
      let nearbyBuses: BusPosition[] = [clickedBus]
      if (canProject) {
        const clickedPt = map.latLngToContainerPoint([clickedBus.latitude, clickedBus.longitude])
        nearbyBuses = buses.filter((candidate) => {
          const pt = map.latLngToContainerPoint([candidate.latitude, candidate.longitude])
          return Math.hypot(pt.x - clickedPt.x, pt.y - clickedPt.y) <= CLUSTER_RADIUS_PX
        })
      }

      const seen = new Set<string>()
      const matched: Arrival[] = []
      for (const bus of nearbyBuses) {
        const arrival = arrivalByKapino.get(bus.kapino)
        if (!arrival) continue
        const key = normalizeKapino(arrival.kapino) || `${arrival.route_code}-${arrival.destination}-${arrival.eta_raw}`
        if (seen.has(key)) continue
        seen.add(key)
        matched.push(arrival)
      }

      if (matched.length === 0) {
        const fallback = arrivalByKapino.get(clickedBus.kapino)
        if (fallback) onSelectSingle(fallback)
        return
      }

      matched.sort((a, b) => (a.eta_minutes ?? 9999) - (b.eta_minutes ?? 9999))
      if (matched.length >= 2) {
        onSelectCluster(matched)
      } else {
        onSelectSingle(matched[0])
      }
    },
    [kioskLocked, map, buses, arrivalByKapino, onSelectSingle, onSelectCluster],
  )

  return (
    <>
      {buses.map((b) => {
        const icon = (b.route_code ? routeIconMap.get(b.route_code) : undefined) ?? makeBusIcon('#6b7280')
        return (
          <Marker
            key={`${b.kapino}-${b.route_code ?? ''}`}
            position={[b.latitude, b.longitude]}
            icon={icon}
            interactive={!kioskLocked}
            keyboard={false}
            eventHandlers={
              kioskLocked
                ? undefined
                : {
                    click: () => handleMarkerClick(b),
                  }
            }
          />
        )
      })}
    </>
  )
}

function checkMathMismatch(arrival: Arrival, busPos: BusPosition | null, stopLat: number, stopLon: number): boolean {
  if (arrival.eta_minutes === null || arrival.eta_minutes <= 0) return false
  const effectiveLat = arrival.lat ?? busPos?.latitude ?? null
  const effectiveLon = arrival.lon ?? busPos?.longitude ?? null
  if (effectiveLat === null || effectiveLon === null) return false
  
  const distM = haversineM(effectiveLat, effectiveLon, stopLat, stopLon)
  if (distM < 200) return false // Too close to care about math mismatches
  
  let adjustedDistM = distM
  if (arrival.last_seen_ts) {
    const gpsDate = parseGpsTimestamp(arrival.last_seen_ts)
    const staleSeconds = gpsDate ? (Date.now() - gpsDate.getTime()) / 1000 : 0
    if (staleSeconds > 0) {
      // Assume bus could have travelled at max 90km/h (25m/s) during the stale period
      adjustedDistM = Math.max(0, distM - (staleSeconds * 25))
    }
  }

  const effectiveMinutes = Math.max(2, arrival.eta_minutes)
  const requiredSpeedKmh = (adjustedDistM / 1000) / (effectiveMinutes / 60)
  // If the required average speed to meet the ETA is > 90 km/h in city transit, the ETA is physically impossible/lying
  return requiredSpeedKmh > 90
}

/** Bottom-sheet showing a multi-bus overlapping marker picker or a single bus relative to the stop. */
function BusDetailSheet({
  arrival,
  pickerArrivals,
  busPos,
  busByKapino,
  orderedForColors,
  stopLat,
  stopLon,
  stopName: _stopName,
  routeRules,
  isStaleArrivals,
  onSelectFromPicker,
  onBackToPicker,
  onClose,
}: {
  arrival: Arrival | null
  pickerArrivals: Arrival[] | null
  busPos: BusPosition | null
  busByKapino: Map<string, BusPosition>
  orderedForColors: string[]
  stopLat: number
  stopLon: number
  stopName: string
  routeRules: RouteRulesConfig
  isStaleArrivals: boolean
  onSelectFromPicker: (arrival: Arrival) => void
  onBackToPicker: () => void
  onClose: () => void
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const { t } = useTranslation()
  const { prefs } = useUserPrefs()
  const devDiagnosticsEnabled = useSyncExternalStore(
    subscribeDevDiagnostics,
    readDevDiagnosticsEnabled,
    () => false,
  )
  const [mapReady, setMapReady] = useState(false)
  const [openedAtMs] = useState(() => Date.now())

  const { config, href } = useBoardNavigation()
  const { currentUrl, currentAttribution, currentSubdomains, tileCrossOrigin, tileReferrerPolicy, tileEventHandlers, satellite, toggleSatellite, mapClassName, tileClassName } = useMapTiles({
    satelliteOverride: config.isHeadless ? config.satellite ?? false : null,
    themeOverride: config.theme,
  })

  const dialogRef = useRef<HTMLDivElement>(null)
  const previouslyFocused = useRef<Element | null>(null)

  useEffect(() => {
    previouslyFocused.current = document.activeElement

    const timer = setTimeout(() => {
      if (dialogRef.current) {
        dialogRef.current.focus({ preventScroll: true })
      }
    }, 50)
    return () => {
      clearTimeout(timer)
      if (previouslyFocused.current instanceof HTMLElement) {
        previouslyFocused.current.focus({ preventScroll: true })
      }
    }
  }, [])

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      if (e.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]

      if (!dialogRef.current.contains(document.activeElement)) {
        e.preventDefault()
        first.focus()
        return
      }

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault()
          last.focus()
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [onClose])

  const isPickerMode = !arrival && Boolean(pickerArrivals && pickerArrivals.length >= 2)
  const prevSheetModeRef = useRef<string | null>(null)

  useEffect(() => {
    const modeKey = isPickerMode ? 'picker' : (arrival?.kapino ?? arrival?.route_code ?? 'detail')
    if (prevSheetModeRef.current !== null && prevSheetModeRef.current !== modeKey) {
      dialogRef.current?.focus()
    }
    prevSheetModeRef.current = modeKey
  }, [isPickerMode, arrival?.kapino, arrival?.route_code])

  // Prefer live position from ntcapi ybs arrival; fall back to fleet-store busPos.
  const effectiveLat = arrival ? (arrival.lat ?? busPos?.latitude ?? null) : null
  const effectiveLon = arrival ? (arrival.lon ?? busPos?.longitude ?? null) : null
  const hasPosition =
    typeof effectiveLat === 'number' &&
    typeof effectiveLon === 'number' &&
    Number.isFinite(effectiveLat) &&
    Number.isFinite(effectiveLon) &&
    Number.isFinite(stopLat) &&
    Number.isFinite(stopLon)

  const isMismatch = arrival ? checkMathMismatch(arrival, busPos, stopLat, stopLon) : false

  // Query route buses (point-passing) ONLY when BusDetailSheet is open for a single selected arrival
  // and needs live stop-passing telemetry or mismatch verification (zero arac calls).
  const shouldFetchRouteBuses = Boolean(
    arrival && arrival.route_code && (arrival.prediction_type !== 'scheduled' || isMismatch),
  )
  const {
    data: liveRouteBuses,
    loading: routeBusesLoading,
    error: routeBusesError,
  } = useRouteBuses(
    shouldFetchRouteBuses && arrival ? arrival.route_code : '',
    30_000,
  )

  const matchedRouteBus = useMemo(() => {
    if (!arrival?.kapino || !liveRouteBuses?.length) return null
    const target = normalizeKapino(arrival.kapino)
    if (!target) return null
    return liveRouteBuses.find((b) => normalizeKapino(b.kapino) === target) ?? null
  }, [arrival, liveRouteBuses])

  // Silently enrich with arac profile/missions ONLY if this user already holds a valid
  // per-vehicle session in sessionStorage (never trigger automatic captcha/autoDetail).
  const [aracDetail, setAracDetail] = useState<{
    profile: BusPosition
    missions: AracMissionsResponse
  } | null>(null)

  useEffect(() => {
    setAracDetail(null)
    const kapino = arrival?.kapino
    if (!kapino || typeof api.arac?.detail !== 'function') return
    const session = loadAracSession(kapino)
    if (!session) return

    const controller = new AbortController()
    let alive = true
    api.arac
      .detail(kapino, session, { signal: controller.signal })
      .then((res) => {
        if (!alive || controller.signal.aborted) return
        if (res?.profile || res?.missions) {
          setAracDetail({ profile: res.profile, missions: res.missions })
        }
      })
      .catch((err) => {
        if (!alive || controller.signal.aborted) return
        if (err instanceof ApiHttpError && (err.status === 401 || err.status === 403)) {
          clearAracSession(kapino)
        }
      })

    return () => {
      alive = false
      controller.abort()
    }
  }, [arrival?.kapino])

  const lastStopAgeSec = useMemo(
    () => computeValidLastStopAgeSec(matchedRouteBus, openedAtMs),
    [matchedRouteBus, openedAtMs],
  )

  const isStopPassStale = useMemo(
    () =>
      isStopPassTelemetryStale({
        bus: matchedRouteBus,
        lastStopAgeSec,
        gpsLastSeenTs: arrival?.last_seen_ts,
        predictionType: arrival?.prediction_type,
      }),
    [arrival?.last_seen_ts, arrival?.prediction_type, lastStopAgeSec, matchedRouteBus],
  )

  const hasValidLiveStopPass = Boolean(
    arrival &&
      arrival.prediction_type === 'live' &&
      matchedRouteBus?.last_stop_passed_at &&
      lastStopAgeSec !== null,
  )

  const lastStopPassedInfo = useMemo(() => {
    if (!arrival || !hasValidLiveStopPass || !matchedRouteBus?.last_stop_passed_at || lastStopAgeSec === null) {
      return { text: '', isEmpty: true }
    }
    const time = extractHHMM(matchedRouteBus.last_stop_passed_at) ?? matchedRouteBus.last_stop_passed_at
    const age = formatRelativeAgeSeconds(lastStopAgeSec, t)
    if (matchedRouteBus.last_stop_name && matchedRouteBus.stop_sequence != null) {
      return {
        text: `${matchedRouteBus.last_stop_name} (#${matchedRouteBus.stop_sequence}) · ${age} (${time})`,
        isEmpty: false,
      }
    }
    if (matchedRouteBus.last_stop_name) {
      return {
        text: `${matchedRouteBus.last_stop_name} · ${age} (${time})`,
        isEmpty: false,
      }
    }
    if (matchedRouteBus.stop_sequence != null) {
      return {
        text: t('stops.lastStopPassedSeqValue', {
          seq: matchedRouteBus.stop_sequence,
          age,
          time,
          defaultValue: `${matchedRouteBus.stop_sequence}. durak · ${age} (${time})`,
        }),
        isEmpty: false,
      }
    }
    return { text: `${age} (${time})`, isEmpty: false }
  }, [arrival, hasValidLiveStopPass, matchedRouteBus, lastStopAgeSec, t])

  const devStopPassReason = useMemo(() => {
    if (!arrival || !devDiagnosticsEnabled || hasValidLiveStopPass) return null
    if (arrival.prediction_type === 'scheduled') {
      return t('stops.devStopPassScheduled', {
        defaultValue: 'Bilgi yok: planlı kalkış (tahmintipi=0, henüz kalkmadı)',
      })
    }
    if (arrival.prediction_type !== 'live') {
      return t('stops.devStopPassUnknownPrediction', {
        defaultValue: 'Bilgi yok: canlı tahmin değil (tahmintipi bilinmiyor)',
      })
    }
    if (!arrival.kapino) {
      return t('stops.devStopPassNoKapino', {
        defaultValue: 'Bilgi alınamadı: varış kaydında kapı no yok',
      })
    }
    if (routeBusesLoading) {
      return t('stops.devStopPassLoading', {
        defaultValue: 'Yükleniyor: hat araçları bekleniyor…',
      })
    }
    if (routeBusesError) {
      return t('stops.devStopPassError', {
        defaultValue: 'Bilgi alınamadı: hat araçları sorgusu hata verdi',
      })
    }
    if (!matchedRouteBus) {
      return t('stops.devStopPassNotInPointPassing', {
        defaultValue: 'Bilgi alınamadı: araç point-passing listesinde yok',
      })
    }
    if (matchedRouteBus.last_stop_name || matchedRouteBus.stop_sequence != null) {
      const raw =
        matchedRouteBus.last_stop_name && matchedRouteBus.stop_sequence != null
          ? `${matchedRouteBus.last_stop_name} (#${matchedRouteBus.stop_sequence})`
          : matchedRouteBus.last_stop_name
            ? matchedRouteBus.last_stop_name
            : `#${matchedRouteBus.stop_sequence}`
      return t('stops.devStopPassNullTimestamp', {
        raw,
        defaultValue: `Bilgi alınamadı: geçiş zamanı boş (GECISZAMANI=null · ham: ${raw})`,
      })
    }
    return t('stops.devStopPassNoFields', {
      defaultValue: 'Bilgi alınamadı: point-passing alanı yok (SOAP/filo kaynağı)',
    })
  }, [
    arrival,
    devDiagnosticsEnabled,
    hasValidLiveStopPass,
    routeBusesLoading,
    routeBusesError,
    matchedRouteBus,
    t,
  ])

  const predictionTypeLabel = useMemo(() => {
    if (!arrival) return '—'
    if (arrival.prediction_type === 'live') {
      return t('stops.predictionLiveShort', { defaultValue: 'Canlı Konum' })
    }
    if (arrival.prediction_type === 'scheduled') {
      return t('stops.predictionScheduledShort', { defaultValue: 'Planlı Kalkış (Kalkmadı)' })
    }
    return t('stops.predictionUnknownShort', { defaultValue: 'Bilinmiyor' })
  }, [arrival, t])

  const dataSourceInfo = useMemo(() => {
    if (!arrival) return { label: '—', isAmber: false }
    if (isStaleArrivals) {
      return {
        label: t('stops.sourceStaleCache', { defaultValue: 'Önbellek' }),
        isAmber: true,
      }
    }
    if (arrival.data_source === 'iett_html') {
      return {
        label: t('stops.sourceIettHtml', { defaultValue: 'iett.istanbul' }),
        isAmber: false,
      }
    }
    if (
      arrival.data_source === 'ntcapi_ybs' ||
      arrival.prediction_type != null ||
      arrival.amenities != null
    ) {
      return {
        label: t('stops.sourceNtcapi', { defaultValue: 'Otobüsüm Nerede' }),
        isAmber: false,
      }
    }
    return {
      label: t('stops.predictionUnknownShort', { defaultValue: 'Bilinmiyor' }),
      isAmber: false,
    }
  }, [arrival, isStaleArrivals, t])

  const mismatchMessage = useMemo(() => {
    if (!arrival || !isMismatch) return null
    const base = t('stops.mathMismatchWarningDesc')
    const isLiveMission = arrival.prediction_type !== 'scheduled'
    const { maxAgeSec } = getStopPassStaleThresholds(matchedRouteBus?.next_stop_segment_m)
    const isStuckForMismatch = Boolean(
      isLiveMission &&
        matchedRouteBus?.last_stop_passed_at &&
        lastStopAgeSec != null &&
        (isStopPassStale || lastStopAgeSec >= Math.max(STUCK_MISSION_AGE_S, maxAgeSec)),
    )
    if (isStuckForMismatch && matchedRouteBus?.last_stop_passed_at && lastStopAgeSec != null) {
      const time = extractHHMM(matchedRouteBus.last_stop_passed_at) ?? '--:--'
      const age = formatRelativeAgeSeconds(lastStopAgeSec, t)
      const paren = t('stops.mismatchParenStuck', {
        time,
        age,
        defaultValue: `Son durak geçişi ${time} · ${age}; araç bilgisayarı veya görev kaydı takılmış olabilir.`,
      })
      return `${base} (${paren})`
    }
    const arrivalDir = extractVariantDirectionLetter(arrival.route_variant)
    const rawBusDir = matchedRouteBus?.direction_letter?.trim().toUpperCase()
    const busDir =
      rawBusDir === 'G' || rawBusDir === 'D'
        ? rawBusDir
        : extractVariantDirectionLetter(matchedRouteBus?.route_variant)
    const hasDirContradiction = Boolean(isLiveMission && arrivalDir && busDir && arrivalDir !== busDir)
    const hasOrderContradiction = Boolean(
      isLiveMission &&
        arrival.stop_order != null &&
        matchedRouteBus?.stop_sequence != null &&
        matchedRouteBus.stop_sequence > arrival.stop_order + 1,
    )
    if (hasDirContradiction || hasOrderContradiction) {
      const paren = t('stops.mismatchParenWrongDirOrOrder', {
        defaultValue: 'Araç farklı yönde veya bu durağı geçmiş görünüyor.',
      })
      return `${base} (${paren})`
    }
    return base
  }, [arrival, isMismatch, isStopPassStale, lastStopAgeSec, matchedRouteBus, t])

  const activeAracMission = useMemo(() => {
    const missions = aracDetail?.missions?.missions
    if (!missions?.length) return null
    return missions.find((m) => m.state !== 'T') ?? missions[0]
  }, [aracDetail])

  const dist =
    hasPosition ? haversineM(effectiveLat!, effectiveLon!, stopLat, stopLon) : null
  const distLabel =
    dist !== null
      ? dist < 1000
        ? `${Math.round(dist)} m`
        : `${(dist / 1000).toFixed(1)} km`
      : null

  const mapCenter: [number, number] = hasPosition
    ? [(effectiveLat! + stopLat) / 2, (effectiveLon! + stopLon) / 2]
    : [stopLat, stopLon]

  const bounds: [[number, number], [number, number]] | null = useMemo(() => hasPosition
    ? [
        [Math.min(effectiveLat!, stopLat), Math.min(effectiveLon!, stopLon)],
        [Math.max(effectiveLat!, stopLat), Math.max(effectiveLon!, stopLon)],
      ]
    : null, [hasPosition, effectiveLat, stopLat, effectiveLon, stopLon])

  const busIcon = L.divIcon({
    className: '',
    html: `<div style="background:var(--color-warning);border-radius:50%;width:14px;height:14px;border:2px solid var(--color-bg);box-shadow:0 1px 4px rgba(0,0,0,0.6)"></div>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  })
  const stopIcon = L.divIcon({
    className: '',
    html: `<div style="background:var(--color-brand);border-radius:50%;width:14px;height:14px;border:2px solid var(--color-bg);box-shadow:0 1px 4px rgba(0,0,0,0.6)"></div>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  })

  const y = useMotionValue(0)
  const backdropOpacity = useTransform(y, [0, 800], [1, 0])
  const headerVariantBadge = arrival
    ? resolveHeaderVariantBadge({
        routeVariant: arrival.route_variant,
        isTrueDepar: arrival.is_true_depar ?? matchedRouteBus?.is_true_depar,
        rule: getRouteRule(arrival.route_code, routeRules),
        devMode: devDiagnosticsEnabled,
      })
    : null
  const showStopPassRow = Boolean(arrival && (hasValidLiveStopPass || devDiagnosticsEnabled))
  const prefersReducedMotion =
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

  useEffect(() => {
    if (prefersReducedMotion) {
      setMapReady(true)
    }
  }, [prefersReducedMotion])

  return (
    <div className="fixed inset-0 z-[2000] flex items-end overflow-hidden pointer-events-none">
      {/* Backdrop */}
      <motion.div
        className="absolute inset-0 bg-black/60 pointer-events-auto"
        initial={prefersReducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: prefersReducedMotion ? 0 : 0.3 }}
        style={{ opacity: backdropOpacity }}
        onClick={onClose}
      />

      <motion.div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bus-detail-title"
        drag={prefersReducedMotion ? false : 'y'}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={0.2}
        onDragEnd={(_, info) => {
          if (info.offset.y > 100 || info.velocity.y > 500) {
            onClose()
          }
        }}
        style={{ y }}
        initial={prefersReducedMotion ? false : { y: 800 }}
        animate={{ y: 0 }}
        exit={prefersReducedMotion ? { opacity: 0 } : { y: 800 }}
        transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', bounce: 0, duration: 0.4 }}
        onAnimationComplete={() => setMapReady(true)}
        className="relative w-full max-w-2xl mx-auto max-h-[94%] flex flex-col bg-surface-card border-t border-surface-border rounded-t-2xl overflow-hidden shadow-2xl pointer-events-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 border-b border-surface-border/60">
          {/* Drag handle */}
          <div className="flex justify-center pt-2.5 pb-1" style={{ cursor: 'grab' }}>
            <div className="w-10 h-1.5 rounded-full bg-slate-600/80 hover:bg-slate-500 transition-colors" />
          </div>

          {isPickerMode && pickerArrivals ? (
            <div className="flex items-center gap-3 px-4 py-2">
              <div className="flex-1 min-w-0">
                <p id="bus-detail-title" className="text-sm font-bold text-text-primary">
                  {t('stops.busesAtMarkerTitle', {
                    count: pickerArrivals.length,
                    defaultValue: `Bu noktada ${pickerArrivals.length} otobüs var`,
                  })}
                </p>
                <p className="text-xs text-text-secondary mt-0.5">
                  {t('stops.busesAtMarkerHint', { defaultValue: 'Detayını görmek istediğiniz aracı seçin' })}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close', { defaultValue: 'Kapat' })}
                className="p-1.5 text-text-muted hover:text-text-secondary shrink-0"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          ) : arrival ? (
            <>
              {pickerArrivals && pickerArrivals.length >= 2 && (
                <div className="px-4 pt-0.5">
                  <button
                    type="button"
                    data-testid="back-to-bus-picker-btn"
                    onClick={onBackToPicker}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-primary hover:underline py-1.5 min-h-[32px]"
                  >
                    {t('stops.backToBusList', {
                      count: pickerArrivals.length,
                      defaultValue: `← Listeye dön (${pickerArrivals.length})`,
                    })}
                  </button>
                </div>
              )}
              {/* Header */}
              <div className="flex items-start gap-3 px-4 py-2">
                <div
                  className="text-white font-mono font-bold text-sm rounded-xl px-3 py-1.5 shrink-0"
                  style={{ backgroundColor: arrival.route_code ? 'var(--color-warning)' : 'var(--color-text-3)' }}
                >
                  {arrival.route_code}
                </div>
                <div className="flex-1 min-w-0 overflow-hidden">
                  <p id="bus-detail-title" className="text-sm font-semibold text-text-primary whitespace-normal break-words leading-snug">
                    {formatRuleArrivalDestination(arrival, routeRules)}
                  </p>
                  {(arrival.plate || arrival.kapino || headerVariantBadge) && (
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                      {(arrival.plate || arrival.kapino) && (
                        <p className="text-xs text-text-secondary font-mono truncate">
                          {[formatPlate(arrival.plate), arrival.kapino].filter(Boolean).join('  ·  ')}
                        </p>
                      )}
                      {headerVariantBadge && (() => {
                        const isMain = headerVariantBadge.kind === 'main'
                        const badgeTestId = isMain ? 'sheet-main-variant-badge' : 'sheet-depar-badge'
                        const badgeLabel = isMain
                          ? t('stops.mainRouteVariantWithCode', {
                              code: headerVariantBadge.code,
                              defaultValue: `Ana Hat · ${headerVariantBadge.code}`,
                            })
                          : t('stops.deparWithCode', {
                              code: headerVariantBadge.code,
                              defaultValue: `Depar · ${headerVariantBadge.code}`,
                            })
                        const toneClasses = isMain
                          ? 'bg-surface-muted/70 hover:bg-surface-muted text-text-secondary border border-surface-border'
                          : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-500 dark:text-amber-400 border border-amber-500/30'
                        return !config.isHeadless || config.interactive ? (
                          <button
                            type="button"
                            data-testid={badgeTestId}
                            onClick={() => {
                              if (!arrival.route_code || !arrival.route_variant) return
                              onClose()
                              navigate(href(buildDeparStopsUrl(arrival.route_code, arrival.route_variant)))
                            }}
                            className={`relative z-10 before:content-[''] before:absolute before:-inset-y-2.5 before:-left-2 before:-right-1 inline-flex items-center text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded cursor-pointer shrink-0 transition-colors ${toneClasses}`}
                          >
                            {badgeLabel}
                          </button>
                        ) : (
                          <span
                            data-testid={badgeTestId}
                            className={`inline-flex items-center text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${toneClasses}`}
                          >
                            {badgeLabel}
                          </span>
                        )
                      })()}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('common.close', { defaultValue: 'Kapat' })}
                  className="p-1.5 text-text-muted hover:text-text-secondary shrink-0"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </>
          ) : null}
        </div>

        <div
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
          onPointerDown={(e) => {
            if (e.currentTarget.scrollTop > 0) e.stopPropagation()
          }}
        >
        {isPickerMode && pickerArrivals ? (
          <div data-testid="bus-picker-list" className="px-4 py-3 pb-6-safe flex flex-col gap-2">
            {pickerArrivals.map((item, idx) => {
              const rowDepar = resolveVisibleDeparCode({
                routeVariant: item.route_variant,
                isTrueDepar: item.is_true_depar,
                rule: getRouteRule(item.route_code, routeRules),
                devMode: false,
                allowDevRaw: false,
              })
              const hasItemVehicle = !!(item.plate || item.kapino)
              const rowMismatch = checkMathMismatch(
                item,
                item.kapino ? (busByKapino.get(item.kapino) ?? null) : null,
                stopLat,
                stopLon,
              )
              const routeColor = getRouteColor(item.route_code, orderedForColors)
              return (
                <div
                  key={`${item.route_code}-${item.kapino ?? idx}`}
                  className="relative w-full card rounded-xl px-3 py-2.5 flex items-center gap-3 text-left hover:bg-surface-muted/60 active:bg-surface-muted transition-colors"
                >
                  <div
                    style={{ backgroundColor: routeColor }}
                    className="pointer-events-none text-white font-mono font-bold text-xs rounded-xl px-2.5 py-1.5 min-w-[50px] text-center shrink-0 leading-tight"
                  >
                    {item.route_code}
                  </div>
                  <div className="flex-1 min-w-0 overflow-hidden flex flex-col">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <button
                        type="button"
                        data-testid="bus-picker-row"
                        onClick={() => onSelectFromPicker(item)}
                        className="flex-1 min-w-0 text-xs font-semibold text-text-primary line-clamp-2 break-words text-left after:content-[''] after:absolute after:inset-0 focus-visible:outline-none"
                      >
                        {formatRuleArrivalDestination(item, routeRules)}
                      </button>
                      {!hasItemVehicle && rowDepar && item.route_code && item.route_variant && (
                        <button
                          type="button"
                          data-testid="picker-depar-badge"
                          title={t('stops.deparWithCode', { code: rowDepar, defaultValue: `Depar · ${rowDepar}` })}
                          onClick={() => {
                            onClose()
                            navigate(href(buildDeparStopsUrl(item.route_code, item.route_variant)))
                          }}
                          className="relative z-10 before:content-[''] before:absolute before:-inset-y-2.5 before:-left-2 before:right-0 shrink-0 inline-flex items-center text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 cursor-pointer text-amber-500 dark:text-amber-400 border border-amber-500/30 transition-colors"
                        >
                          {t('stops.deparBadge', { defaultValue: 'DEPAR' })}
                        </button>
                      )}
                    </div>
                    {hasItemVehicle && (
                      <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                        <p className="pointer-events-none text-[11px] text-text-secondary font-mono truncate">
                          {[formatPlate(item.plate), item.kapino].filter(Boolean).join(' · ')}
                        </p>
                        {rowDepar && item.route_code && item.route_variant && (
                          <button
                            type="button"
                            data-testid="picker-depar-badge"
                            title={t('stops.deparWithCode', { code: rowDepar, defaultValue: `Depar · ${rowDepar}` })}
                            onClick={() => {
                              onClose()
                              navigate(href(buildDeparStopsUrl(item.route_code, item.route_variant)))
                            }}
                            className="relative z-10 before:content-[''] before:absolute before:-inset-y-2.5 before:-left-2 before:right-0 shrink-0 inline-flex items-center text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 cursor-pointer text-amber-500 dark:text-amber-400 border border-amber-500/30 transition-colors"
                          >
                            {t('stops.deparBadge', { defaultValue: 'DEPAR' })}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 pointer-events-none">
                    <EtaChip
                      minutes={item.eta_minutes}
                      raw={item.eta_raw}
                      isMismatch={rowMismatch}
                      showChevron
                    />
                  </div>
                </div>
              )
            })}
          </div>
        ) : arrival ? (
          <>
            {/* Map — bus ↔ stop */}
            {hasPosition ? (
              <div
                style={{ height: 'clamp(96px, 21dvh, 168px)' }}
                className="relative bg-surface-muted/20"
                onPointerDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
              >
                {!mapReady && (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
                  </div>
                )}
                {mapReady && (
                  <MapContainer center={mapCenter} zoom={15} minZoom={MAP_MIN_ZOOM} maxZoom={MAP_MAX_ZOOM} maxBounds={ISTANBUL_BOUNDS} style={{ height: '100%', width: '100%' }} zoomControl={false} className={mapClassName}>
                    <TileLayer key={currentUrl} className={tileClassName} attribution={currentAttribution} url={currentUrl} {...(currentSubdomains ? { subdomains: currentSubdomains } : {})} crossOrigin={tileCrossOrigin} referrerPolicy={tileReferrerPolicy} eventHandlers={tileEventHandlers} keepBuffer={1} updateWhenIdle={true} updateWhenZooming={false} />
                    {bounds && <FitBoundsEffect bounds={bounds} />}
                    <Polyline
                      positions={[[effectiveLat!, effectiveLon!], [stopLat, stopLon]]}
                      pathOptions={{ color: 'var(--color-warning)', weight: 2, dashArray: '6 4', opacity: 0.7 }}
                    />
                    <Marker position={[effectiveLat!, effectiveLon!]} icon={busIcon} />
                    <Marker position={[stopLat, stopLon]} icon={stopIcon} />
                    {!config.isHeadless && <div className="absolute bottom-2 left-2 z-[1000] pointer-events-auto scale-75 origin-bottom-left">
                      <MapTileToggle satellite={satellite} onToggle={toggleSatellite} />
                    </div>}
                  </MapContainer>
                )}
              </div>
            ) : (
              <div className="h-12 flex items-center justify-center">
                <p className="text-xs text-text-muted">{t('stops.noPosition')}</p>
              </div>
            )}

            {/* Row 1 — 4 cols: ETA · Mesafe · Hız · Plaka */}
            <div className="px-3 sm:px-4 py-2.5 grid grid-cols-4 gap-1.5 border-t border-surface-muted">
              <div className="flex flex-col items-center gap-0.5 min-w-0">
                <p className="text-[10px] text-text-muted uppercase tracking-wider">{t('stops.eta')}</p>
                <p className="text-sm sm:text-base font-bold text-text-primary flex items-center justify-center gap-1 whitespace-nowrap">
                  {arrival.eta_minutes !== null
                    ? `${arrival.eta_minutes} ${t('common.min', { defaultValue: 'dk' })}`
                    : formatLocalizedEtaRaw(arrival.eta_raw, t)}
                  {isMismatch && (
                    <span
                      role="img"
                      aria-label={t('stops.mathMismatchWarning')}
                      title={t('stops.mathMismatchWarning')}
                      className="text-sm cursor-help text-warning"
                    >
                      ⚠️
                    </span>
                  )}
                </p>
              </div>
              <div className="flex flex-col items-center gap-0.5 min-w-0">
                <p className="text-[10px] text-text-muted uppercase tracking-wider">{t('stops.distance')}</p>
                <p className="text-sm sm:text-base font-bold text-text-primary whitespace-nowrap">{distLabel ?? '—'}</p>
              </div>
              <div className="flex flex-col items-center gap-0.5 min-w-0">
                <p className="text-[10px] text-text-muted uppercase tracking-wider">{t('stops.speed')}</p>
                <p className="text-sm sm:text-base font-bold text-text-primary whitespace-nowrap">
                  {arrival.speed_kmh !== null ? `${arrival.speed_kmh} km/h` : '—'}
                </p>
              </div>
              <div className="flex flex-col items-center gap-0.5 min-w-0">
                <p className="text-[10px] text-text-muted uppercase tracking-wider">{t('stops.plate')}</p>
                <p className="text-xs sm:text-sm font-bold text-text-primary font-mono whitespace-nowrap">{formatPlate(arrival.plate) ?? '—'}</p>
              </div>
            </div>

            {/* Row 2 — 2 cols (GPS ZAMANI · TAHMİN TÜRÜ), or 3 cols (+ VERİ KAYNAĞI) in Developer Mode */}
            <div
              data-testid="bus-telemetry-block"
              className={`px-3 sm:px-4 py-2.5 grid ${
                devDiagnosticsEnabled ? 'grid-cols-3' : 'grid-cols-2'
              } gap-2 border-t border-surface-muted ${
                showStopPassRow ? '' : 'border-b border-surface-border'
              } break-words`}
            >
              <div className="flex flex-col items-center text-center gap-0.5 min-w-0">
                <p className="text-[10px] text-text-muted uppercase tracking-wider">
                  {t('stops.gpsTimeLabel', { defaultValue: 'GPS Zamanı' })}
                </p>
                <p
                  className={`text-xs font-bold font-mono leading-snug break-words ${
                    arrival.last_seen_ts && isGpsStale(arrival.last_seen_ts)
                      ? 'text-amber-400'
                      : 'text-text-primary'
                  }`}
                >
                  {arrival.last_seen_ts && isGpsStale(arrival.last_seen_ts) && (
                    <span
                      title={t('arac.staleDataWarning')}
                      aria-label={t('arac.staleDataWarning')}
                      className="mr-1 cursor-help"
                    >
                      ⚠️
                    </span>
                  )}
                  {arrival.last_seen_ts ? formatGpsTimestamp(arrival.last_seen_ts, prefs.timestampMode, t) : '—'}
                </p>
              </div>
              <div className="flex flex-col items-center text-center gap-0.5 min-w-0">
                <p className="text-[10px] text-text-muted uppercase tracking-wider">
                  {t('stops.predictionTypeLabel', { defaultValue: 'Tahmin Türü' })}
                </p>
                <p
                  data-testid="bus-telemetry-prediction"
                  className="text-xs font-bold text-text-primary leading-snug break-words"
                >
                  {predictionTypeLabel}
                </p>
              </div>
              {devDiagnosticsEnabled && (
                <div className="flex flex-col items-center text-center gap-0.5 min-w-0">
                  <p className="text-[10px] text-text-muted uppercase tracking-wider">
                    {t('stops.dataSourceLabel', { defaultValue: 'Veri Kaynağı' })}
                  </p>
                  <p
                    data-testid="bus-telemetry-source"
                    className={`text-[11px] font-medium leading-snug break-words ${
                      dataSourceInfo.isAmber ? 'text-amber-400' : 'text-text-secondary'
                    }`}
                  >
                    {dataSourceInfo.label}
                  </p>
                </div>
              )}
            </div>

            {/* Row 3 — Full-width SON GEÇİLEN DURAK cell (Normal Mode: only valid live stop-pass; Dev Mode: always with diagnostic reason) */}
            {showStopPassRow && (
              <div
                data-testid="bus-telemetry-line2"
                className="px-3 sm:px-4 py-2 border-t border-surface-muted border-b border-surface-border flex flex-col items-center text-center gap-0.5 break-words"
              >
                <p className="text-[10px] text-text-muted uppercase tracking-wider">
                  {t('stops.lastStopPassedLabel', { defaultValue: 'Son Geçilen Durak' })}
                </p>
                {hasValidLiveStopPass ? (
                  <p className="text-xs font-bold text-text-primary leading-snug break-words">
                    {lastStopPassedInfo.text}
                  </p>
                ) : (
                  <p
                    data-testid="dev-stop-pass-reason"
                    className="text-[11px] font-normal text-text-secondary leading-snug break-words"
                  >
                    {devStopPassReason}
                  </p>
                )}
                {isStopPassStale && (
                  <p
                    data-testid="stop-pass-stale-note"
                    className="text-[11px] text-amber-500 dark:text-amber-400 font-medium leading-snug break-words"
                  >
                    {t('stops.onboardComputerStuckNote', { defaultValue: 'Araç bilgisayarı takılmış olabilir' })}
                  </p>
                )}
              </div>
            )}

            {/* Optional session-backed arac Operator & Trip Summary (only if user already has a session) */}
            {aracDetail && (aracDetail.profile?.operator_name || aracDetail.profile?.operator || aracDetail.missions?.summary) && (
              <div
                data-testid="bus-arac-summary"
                className="px-3 sm:px-4 py-2 border-b border-surface-border flex flex-col items-center text-center gap-0.5 break-words bg-surface-muted/15"
              >
                <p className="text-[10px] text-text-muted uppercase tracking-wider">
                  {t('stops.aracOperatorMissionLabel', { defaultValue: 'İşletmeci / Sefer Özeti' })}
                </p>
                <p className="text-xs font-semibold text-text-primary leading-snug break-words">
                  {[
                    aracDetail.profile?.operator_name || aracDetail.profile?.operator,
                    aracDetail.profile?.full_capacity
                      ? t('amenities.capacityCount', {
                          count: aracDetail.profile.full_capacity,
                          defaultValue: `${aracDetail.profile.full_capacity} Kişi`,
                        })
                      : null,
                    aracDetail.missions?.summary
                      ? t('arac.missionsSummary', {
                          count: aracDetail.missions.summary.mission_count,
                          completed: aracDetail.missions.summary.completed_count,
                          defaultValue: `${aracDetail.missions.summary.mission_count} sefer, ${aracDetail.missions.summary.completed_count} tamamlandı`,
                        })
                      : null,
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

            {/* Explanatory Warnings Block */}
            {(isMismatch || (arrival.last_seen_ts && isGpsStale(arrival.last_seen_ts))) && (
              <div className="px-4 py-2 border-b border-surface-border flex flex-col gap-2">
                {isMismatch && mismatchMessage && (
                  <div
                    data-testid="bus-mismatch-warning"
                    className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/20 text-amber-500 rounded-lg p-2.5"
                  >
                    <span className="text-sm shrink-0">⚠️</span>
                    <p className="text-[11px] leading-snug break-words mt-0.5">
                      {mismatchMessage}
                    </p>
                  </div>
                )}
                {arrival.last_seen_ts && isGpsStale(arrival.last_seen_ts) && (
                  <div className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/20 text-amber-500 rounded-lg p-2.5">
                    <span className="text-sm shrink-0">⚠️</span>
                    <p className="text-[11px] leading-snug break-words mt-0.5">
                      {t('stops.staleWarningDesc')}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Amenity icons */}
            <BusAmenityChips amenities={arrival.amenities} />

            {/* CTA */}
            <div className="px-4 pt-2 pb-6-safe">
              <div className="grid grid-cols-2 gap-2">
                {!config.isHeadless && <Link
                  to={href(`/routes/${encodeURIComponent(arrival.route_code)}`)}
                  className={`${config.isHeadless ? 'col-span-2' : ''} block w-full text-center bg-brand-600 hover:bg-brand-500 text-white font-semibold py-2.5 rounded-xl text-xs sm:text-sm transition-colors`}
                  onClick={onClose}
                >
                  {t('stops.openRoute')}
                </Link>}

                {!config.isHeadless && <button
                  onClick={() => {
                    if (!arrival.kapino) return
                    saveAracReturnBus(location.pathname, arrival.kapino)
                    navigate(`/arac/bus/${encodeURIComponent(arrival.kapino)}`)
                  }}
                  disabled={!arrival.kapino}
                  className="w-full text-center border border-surface-border text-brand-primary font-semibold
                             py-2.5 rounded-xl text-xs sm:text-sm transition-colors disabled:text-text-muted
                             disabled:border-surface-muted disabled:cursor-not-allowed hover:border-brand-primary/60"
                >
                  {t('stops.moreDetail')}
                </button>}
              </div>

              {!config.isHeadless && !arrival.kapino && (
                <p className="text-[11px] text-text-muted mt-2">
                  {t('stops.noKapinoWarning')}
                </p>
              )}
            </div>
          </>
        ) : null}
        </div>
      </motion.div>
    </div>
  )
}

function EtaChip({
  minutes,
  raw,
  isMismatch,
  compact = false,
  showChevron = false,
}: {
  minutes: number | null
  raw: string
  isMismatch?: boolean
  compact?: boolean
  showChevron?: boolean
}) {
  const { t } = useTranslation()
  const chipCls = etaChipClass(minutes)
  if (minutes === null)
    return (
      <span
        className={`inline-flex items-center justify-center bg-surface-muted text-text-secondary font-semibold rounded-full ${
          compact ? 'text-[11px] px-2 py-0.5 min-w-[44px]' : 'text-xs px-2.5 py-1 min-w-[52px]'
        }`}
      >
        <span>{formatLocalizedEtaRaw(raw, t)}</span>
        {showChevron && (
          <span aria-hidden="true" className="ml-0.5 opacity-60 text-[10px] leading-none">
            ›
          </span>
        )}
      </span>
    )
  return (
    <span
      className={`inline-flex items-center justify-center font-bold rounded-full whitespace-nowrap ${
        compact ? 'text-[11px] px-2 py-0.5 min-w-[44px]' : 'text-xs px-2.5 py-1 min-w-[52px]'
      } ${chipCls} ${isMismatch ? 'ring-2 ring-warning' : ''}`}
    >
      <span>{minutes} {t('common.min', { defaultValue: 'dk' })}</span>
      {isMismatch && (
        <span
          role="img"
          aria-label={t('stops.mathMismatchWarning')}
          title={t('stops.mathMismatchWarning')}
          className={`${compact ? 'ml-0.5 text-[10px]' : 'ml-1'} text-warning cursor-help`}
        >
          ⚠️
        </span>
      )}
      {showChevron && (
        <span aria-hidden="true" className="ml-0.5 opacity-60 text-[10px] leading-none">
          ›
        </span>
      )}
    </span>
  )
}

type SplitPaneMode = 'split' | 'list-only' | 'map-only'

const SPLIT_MIN_MAP_PX = 140
const SPLIT_MIN_LIST_PX = 180
const SPLIT_HANDLE_PX = 28
const SPLIT_COLLAPSE_MAP_PX = 96
const SPLIT_COLLAPSE_LIST_PX = 120
const SPLIT_DPAD_STEP_PX = 40

const globalRouteIconCache = new Map<string, L.DivIcon>()

const STOP_DENSITY_STYLES: Record<
  ArrivalListDensity,
  {
    outer: string
    cardGap: string
    rowPad: string
    badge: string
    etaPad: string
  }
> = {
  cozy: {
    outer: 'px-4 pt-2.5 pb-4',
    cardGap: 'mb-2.5',
    rowPad: 'gap-3 px-3.5 py-2.5',
    badge: 'px-2.5 py-1.5 min-w-[54px] text-xs rounded-xl',
    etaPad: 'px-3.5 py-2.5',
  },
  comfortable: {
    outer: 'px-2.5 pt-2 pb-4',
    cardGap: 'mb-1.5',
    rowPad: 'gap-3 px-3 py-2',
    badge: 'px-2.5 py-1.5 min-w-[50px] text-xs rounded-xl',
    etaPad: 'px-3 py-2',
  },
  compact: {
    outer: 'px-1.5 pt-1.5 pb-3',
    cardGap: 'mb-1',
    rowPad: 'gap-2 px-2 py-1.5',
    badge: 'px-2 py-1 min-w-[44px] text-[11px] rounded-lg',
    etaPad: 'px-2 py-1.5',
  },
}

export default function StopPage() {
  const { t } = useTranslation()
  const { rules: routeRules } = useRouteRules()
  const { config: embedConfig, locked: kioskLocked, href } = useBoardNavigation()
  const isKiosk = embedConfig.isHeadless
  const isCompactViewport = useCompactViewport()
  const routeRibbonRef = useHorizontalScroll<HTMLDivElement>()
  const { prefs, isPinned, pinStop, unpinStop } = useUserPrefs()
  const effectiveWakeLock =
    embedConfig.wakelock !== null ? embedConfig.wakelock : prefs.keepScreenAwake || isKiosk
  useWakeLock({ enabled: effectiveWakeLock })

  const { currentUrl, currentAttribution, currentSubdomains, tileCrossOrigin, tileReferrerPolicy, tileEventHandlers, satellite, toggleSatellite, mapClassName, tileClassName } = useMapTiles({
    satelliteOverride: isKiosk ? embedConfig.satellite ?? false : embedConfig.satellite,
    themeOverride: embedConfig.theme,
  })
  const { dcode } = useParams<{ dcode: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const busQueryParam = searchParams.get('bus')
  const prevBusQueryRef = useRef<string | null>(busQueryParam)
  const [initialReturnBus] = useState<string | null>(() =>
    isKiosk ? null : peekAracReturnBus(location.pathname),
  )
  const pendingRestoreBusRef = useRef<string | null>(
    busQueryParam?.trim() || initialReturnBus || null,
  )
  const lastRestoreDcodeRef = useRef<string | undefined>(dcode)
  const [activeRoutes, setActiveRoutes] = useState<Set<string>>(
    () => new Set(embedConfig.routes ?? []),
  )
  const [showAnnouncements, setShowAnnouncements] = useState(false)
  const [announcementIndex, setAnnouncementIndex] = useState(0)
  const [selectedArrival, setSelectedArrival] = useState<Arrival | null>(null)
  const [pickerArrivals, setPickerArrivals] = useState<Arrival[] | null>(null)
  const [activeTab, setActiveTab] = useState<'gelis' | 'hatlar' | 'bilgi'>('gelis')
  const [showInfo, setShowInfo] = useState(false)
  const [stopInfoModalOpen, setStopInfoModalOpen] = useState(false)
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false)
  const actionsMenuRef = useRef<HTMLDivElement | null>(null)
  const actionsMenuBtnRef = useRef<HTMLButtonElement | null>(null)
  const [windowWidth, setWindowWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024,
  )

  useEffect(() => {
    const onWinResize = () => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', onWinResize)
    return () => window.removeEventListener('resize', onWinResize)
  }, [])

  const useHamburgerHeader = !isKiosk && (isCompactViewport || windowWidth < 420)
  const listDensity: ArrivalListDensity = kioskLocked
    ? 'compact'
    : embedConfig.density !== null
      ? embedConfig.density
      : isKiosk
        ? 'comfortable'
        : prefs.arrivalListDensity
  const isCompactList = listDensity === 'compact'
  const densityStyles = STOP_DENSITY_STYLES[listDensity]
  const showHeader = embedConfig.header !== null ? embedConfig.header : true
  const showAnnouncementsCard = embedConfig.announcements !== null ? embedConfig.announcements : true
  const showTimebarStrip =
    embedConfig.timebar !== null ? embedConfig.timebar : isKiosk || prefs.showTimebar

  useEffect(() => {
    if (!actionsMenuOpen) return
    const rafId = requestAnimationFrame(() => {
      const firstItem = actionsMenuRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not([disabled])',
      )
      firstItem?.focus()
    })
    const onDocDown = (e: MouseEvent | TouchEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(e.target as Node)) {
        setActionsMenuOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setActionsMenuOpen(false)
        actionsMenuBtnRef.current?.focus()
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const items = Array.from(
          actionsMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [],
        )
        if (items.length === 0) return
        e.preventDefault()
        e.stopPropagation()
        const idx = items.indexOf(document.activeElement as HTMLButtonElement)
        if (e.key === 'Home') {
          items[0].focus()
        } else if (e.key === 'End') {
          items[items.length - 1].focus()
        } else if (e.key === 'ArrowDown') {
          items[idx === -1 ? 0 : (idx + 1) % items.length].focus()
        } else {
          items[idx === -1 ? items.length - 1 : (idx - 1 + items.length) % items.length].focus()
        }
      }
    }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('touchstart', onDocDown, { passive: true })
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      cancelAnimationFrame(rafId)
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('touchstart', onDocDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [actionsMenuOpen])

  const handleCloseBusSheet = useCallback(() => {
    pendingRestoreBusRef.current = null
    setSelectedArrival(null)
    setPickerArrivals(null)
  }, [])
  const handleSelectSingleArrival = useCallback(
    (a: Arrival) => {
      pendingRestoreBusRef.current = null
      setPickerArrivals(null)
      setSelectedArrival(a)
    },
    [],
  )
  const handleSelectClusterArrivals = useCallback(
    (cluster: Arrival[]) => {
      pendingRestoreBusRef.current = null
      setSelectedArrival(null)
      setPickerArrivals(cluster)
    },
    [],
  )

  // Android-style pixel split-screen state (minimum usable pane sizes + collapse thresholds)
  const [splitContainerHeight, setSplitContainerHeight] = useState(0)
  const [userPaneOverride, setUserPaneOverride] = useState<SplitPaneMode | null>(null)
  const [dragSnapHint, setDragSnapHint] = useState<'collapse-map' | 'collapse-list' | null>(null)
  const mapHeightPxRef = useRef<number | null>(null)
  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const splitContainerRef = useRef<HTMLDivElement | null>(null)
  const dragHandleRef = useRef<HTMLDivElement | null>(null)
  const stopMarker = useRef<L.Marker>(null)
  const applyMapHeight = useCallback((px: number, containerH: number) => {
    if (!mapContainerRef.current || containerH <= 0) return
    mapHeightPxRef.current = px
    mapContainerRef.current.style.height = `${Math.round(px)}px`
    dragHandleRef.current?.setAttribute('aria-valuenow', String(Math.round(px / containerH * 100)))
  }, [])
  const paneToggleBtnRef = useRef<HTMLButtonElement | null>(null)
  const dragState = useRef<{ startY: number; startPx: number; containerH: number } | null>(null)
  const dragRafId = useRef<number | null>(null)
  const pendingSnapRef = useRef<'collapse-map' | 'collapse-list' | null>(null)

  useEffect(() => {
    setUserPaneOverride(null)
    mapHeightPxRef.current = null
  }, [dcode, prefs.stopMapSplitMode])

  useEffect(() => {
    const el = splitContainerRef.current
    if (!el || activeTab !== 'gelis') return
    const updateH = () => {
      if (el.offsetHeight > 0) setSplitContainerHeight(el.offsetHeight)
    }
    updateH()
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateH)
      ro.observe(el)
      return () => ro.disconnect()
    }
    window.addEventListener('resize', updateH)
    return () => window.removeEventListener('resize', updateH)
  }, [activeTab])

  const canFitBoth =
    splitContainerHeight === 0 ||
    splitContainerHeight >= SPLIT_MIN_MAP_PX + SPLIT_MIN_LIST_PX + SPLIT_HANDLE_PX

  const effectivePaneMode: SplitPaneMode = useMemo(() => {
    if (embedConfig.map === 'hidden') return 'list-only'
    if (embedConfig.map === 'only') return 'map-only'
    if (embedConfig.map === 'split') return 'split'
    if (isKiosk) return 'split'
    if (userPaneOverride) return userPaneOverride
    if (prefs.stopMapSplitMode === 'list-first') return 'list-only'
    if (prefs.stopMapSplitMode === 'always-split') return 'split'
    return canFitBoth ? 'split' : 'list-only'
  }, [embedConfig.map, isKiosk, userPaneOverride, prefs.stopMapSplitMode, canFitBoth])

  const getDefaultMapPx = useCallback((containerH: number): number => {
    const maxMap = Math.max(SPLIT_MIN_MAP_PX, containerH - SPLIT_MIN_LIST_PX - SPLIT_HANDLE_PX)
    return Math.min(maxMap, Math.max(SPLIT_MIN_MAP_PX, Math.round(containerH * 0.4)))
  }, [])

  useLayoutEffect(() => {
    const el = mapContainerRef.current
    if (!el || activeTab !== 'gelis') return
    if (isKiosk) return
    if (effectivePaneMode !== 'split') {
      el.style.height = ''
      return
    }
    const containerH = splitContainerRef.current?.offsetHeight || splitContainerHeight
    if (containerH <= 0) {
      el.style.height = '40%'
      return
    }
    const maxValid = Math.max(
      SPLIT_MIN_MAP_PX,
      containerH - SPLIT_MIN_LIST_PX - SPLIT_HANDLE_PX,
    )
    const raw = mapHeightPxRef.current ?? getDefaultMapPx(containerH)
    const clamped = Math.max(SPLIT_MIN_MAP_PX, Math.min(maxValid, Math.round(raw)))
    applyMapHeight(clamped, containerH)
  }, [activeTab, effectivePaneMode, splitContainerHeight, isKiosk, getDefaultMapPx, applyMapHeight])

  useEffect(() => {
    if (activeTab !== 'gelis') return
    const id = requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'))
    })
    return () => cancelAnimationFrame(id)
  }, [activeTab, effectivePaneMode, splitContainerHeight])

  useEffect(() => {
    return () => {
      if (dragRafId.current) cancelAnimationFrame(dragRafId.current)
    }
  }, [])

  const applyPaneModePreservingFocus = useCallback((nextMode: SplitPaneMode, restoreFocusToHandle = false) => {
    setUserPaneOverride(nextMode)
    if (nextMode === 'split' && splitContainerRef.current && splitContainerRef.current.offsetHeight > 0) {
      mapHeightPxRef.current = getDefaultMapPx(splitContainerRef.current.offsetHeight)
    }
    if (restoreFocusToHandle) {
      requestAnimationFrame(() => {
        if (nextMode === 'split') dragHandleRef.current?.focus()
        else paneToggleBtnRef.current?.focus()
      })
    }
  }, [getDefaultMapPx])

  const toggleMapFromBarOrMenu = useCallback((restoreFocus = false) => {
    if (effectivePaneMode === 'list-only') {
      applyPaneModePreservingFocus(canFitBoth ? 'split' : 'map-only', restoreFocus)
    } else if (effectivePaneMode === 'map-only') {
      applyPaneModePreservingFocus(canFitBoth ? 'split' : 'list-only', restoreFocus)
    } else {
      applyPaneModePreservingFocus('list-only', restoreFocus)
    }
  }, [effectivePaneMode, canFitBoth, applyPaneModePreservingFocus])

  const onHandlePointerDown = useCallback((e: React.PointerEvent) => {
    if (!splitContainerRef.current || !mapContainerRef.current) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const containerH = splitContainerRef.current.offsetHeight || splitContainerHeight
    if (containerH <= 0) return
    const currentPx = mapContainerRef.current.offsetHeight || getDefaultMapPx(containerH)
    dragState.current = { startY: e.clientY, startPx: currentPx, containerH }
    pendingSnapRef.current = null
    setDragSnapHint(null)
  }, [getDefaultMapPx, splitContainerHeight])

  const onHandlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragState.current || !mapContainerRef.current) return
    const { startY, startPx, containerH } = dragState.current
    const rawPx = startPx + (e.clientY - startY)
    const maxMapPx = containerH - SPLIT_HANDLE_PX
    // Never crush the arrivals list below the collapse boundary while dragging
    const minPreviewMap = Math.max(40, SPLIT_COLLAPSE_MAP_PX - 12)
    const maxPreviewMap = Math.max(minPreviewMap, maxMapPx - SPLIT_COLLAPSE_LIST_PX)
    const clampedPreview = Math.max(minPreviewMap, Math.min(maxPreviewMap, rawPx))
    const remainingList = maxMapPx - rawPx

    let nextSnap: 'collapse-map' | 'collapse-list' | null = null
    if (rawPx < SPLIT_COLLAPSE_MAP_PX) nextSnap = 'collapse-map'
    else if (remainingList < SPLIT_COLLAPSE_LIST_PX) nextSnap = 'collapse-list'

    if (pendingSnapRef.current !== nextSnap) {
      pendingSnapRef.current = nextSnap
      setDragSnapHint(nextSnap)
    }

    if (dragRafId.current) cancelAnimationFrame(dragRafId.current)
    dragRafId.current = requestAnimationFrame(() => {
      if (!mapContainerRef.current) return
      applyMapHeight(clampedPreview, containerH)
      window.dispatchEvent(new Event('resize'))
    })
  }, [applyMapHeight])

  const onHandlePointerUp = useCallback(() => {
    const snap = pendingSnapRef.current
    const dragInfo = dragState.current
    dragState.current = null
    pendingSnapRef.current = null
    setDragSnapHint(null)
    if (dragRafId.current) {
      cancelAnimationFrame(dragRafId.current)
      dragRafId.current = null
    }
    if (snap === 'collapse-map') {
      applyPaneModePreservingFocus('list-only', false)
      return
    }
    if (snap === 'collapse-list') {
      applyPaneModePreservingFocus('map-only', false)
      return
    }
    if (dragInfo && mapContainerRef.current) {
      const maxValid = Math.max(
        SPLIT_MIN_MAP_PX,
        dragInfo.containerH - SPLIT_MIN_LIST_PX - SPLIT_HANDLE_PX,
      )
      const current = mapHeightPxRef.current ?? dragInfo.startPx
      const settled = Math.max(SPLIT_MIN_MAP_PX, Math.min(maxValid, Math.round(current)))
      applyMapHeight(settled, dragInfo.containerH)
      window.dispatchEvent(new Event('resize'))
    }
  }, [applyPaneModePreservingFocus, applyMapHeight])

  // Note: NEVER intercept ArrowUp/ArrowDown here so D-pad navigation moves freely above/below the separator.
  // Use ArrowLeft / ArrowRight to resize (collapsing at minimum threshold) or Enter/Space to toggle view.
  const onHandleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      toggleMapFromBarOrMenu(true)
      return
    }
    if (!splitContainerRef.current || !mapContainerRef.current) return
    const containerH = splitContainerRef.current.offsetHeight || splitContainerHeight
    if (containerH <= 0) return
    const currentPx = mapHeightPxRef.current ?? (mapContainerRef.current.offsetHeight || getDefaultMapPx(containerH))

    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      const nextPx = currentPx - SPLIT_DPAD_STEP_PX
      if (nextPx < SPLIT_MIN_MAP_PX) {
        applyPaneModePreservingFocus('list-only', true)
        return
      }
      applyMapHeight(nextPx, containerH)
      window.dispatchEvent(new Event('resize'))
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      const nextPx = currentPx + SPLIT_DPAD_STEP_PX
      const maxMapPx = containerH - SPLIT_MIN_LIST_PX - SPLIT_HANDLE_PX
      if (nextPx > maxMapPx) {
        applyPaneModePreservingFocus('map-only', true)
        return
      }
      applyMapHeight(nextPx, containerH)
      window.dispatchEvent(new Event('resize'))
    }
  }, [toggleMapFromBarOrMenu, splitContainerHeight, getDefaultMapPx, applyPaneModePreservingFocus, applyMapHeight])

  // Reset to default tab whenever the stop changes (React Router may reuse this component)
  useEffect(() => { setActiveTab('gelis') }, [dcode])

  // Memoised so useBottomBar’s effect only fires when tab active-state actually changes
  const bottomBarTabs = useMemo(() => [
    {
      label: t('stops.arrivals'),
      icon: (
        <svg viewBox="0 0 24 24" fill={activeTab === 'gelis' ? 'currentColor' : 'none'}
             stroke="currentColor" strokeWidth={2} className="w-5 h-5">
          <path strokeLinecap="round" strokeLinejoin="round"
                d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12" />
        </svg>
      ),
      onPress: () => {
        triggerHaptic('selection', prefs.hapticFeedback)
        setActiveTab('gelis')
      },
      active: activeTab === 'gelis',
    },
    ...(!isKiosk ? [{
      label: t('stops.routes'),
      icon: (
        <svg viewBox="0 0 24 24" fill={activeTab === 'hatlar' ? 'currentColor' : 'none'}
             stroke="currentColor" strokeWidth={2} className="w-5 h-5">
          <path strokeLinecap="round" strokeLinejoin="round"
                d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
        </svg>
      ),
      onPress: () => {
        triggerHaptic('selection', prefs.hapticFeedback)
        setActiveTab('hatlar')
      },
      active: activeTab === 'hatlar',
    }] : []),
    ...(!isKiosk ? [{
      label: t('stops.info'),
      icon: (
        <svg viewBox="0 0 24 24" fill={activeTab === 'bilgi' ? 'currentColor' : 'none'}
             stroke="currentColor" strokeWidth={2} className="w-5 h-5">
          <path strokeLinecap="round" strokeLinejoin="round"
                d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
        </svg>
      ),
      onPress: () => {
        triggerHaptic('selection', prefs.hapticFeedback)
        setActiveTab('bilgi')
      },
      active: activeTab === 'bilgi',
    }] : []),
  ], [activeTab, isKiosk, t, prefs.hapticFeedback])

  useBottomBar(bottomBarTabs)

  const defaultRefreshMs = useMemo(() => loadSettings().refreshInterval * 1000, [])
  const { data: arrivals, loading, error, stale, refresh: refreshArrivals, forceRefresh: forceRefreshArrivals, lastUpdated, iettUpdatedAt } = useArrivals(
    dcode ?? '',
    undefined,
    embedConfig.refreshSec ? embedConfig.refreshSec * 1000 : defaultRefreshMs,
  )

  // Restore/sync open BusDetailSheet on mount (one-shot return token from Daha Fazla Detay), stop change, or same-path ?bus= query updates
  useEffect(() => {
    if (lastRestoreDcodeRef.current !== dcode) {
      lastRestoreDcodeRef.current = dcode
      prevBusQueryRef.current = busQueryParam
      pendingRestoreBusRef.current =
        busQueryParam?.trim() || (isKiosk ? null : peekAracReturnBus(location.pathname))
    } else if (busQueryParam !== prevBusQueryRef.current) {
      prevBusQueryRef.current = busQueryParam
      const nextBus = busQueryParam?.trim() || null
      if (nextBus) {
        pendingRestoreBusRef.current = nextBus
        setPickerArrivals(null)
        if (!isKiosk && arrivals?.length) {
          const target = normalizeKapino(nextBus)
          if (target) {
            const matched = arrivals.find((a) => normalizeKapino(a.kapino) === target)
            if (matched) {
              pendingRestoreBusRef.current = null
              setSelectedArrival(matched)
              return
            }
          }
        }
      } else {
        pendingRestoreBusRef.current = null
        setSelectedArrival(null)
        setPickerArrivals(null)
        return
      }
    }

    const busToRestore = pendingRestoreBusRef.current
    if (isKiosk || !busToRestore || !arrivals?.length) return
    const target = normalizeKapino(busToRestore)
    if (!target) {
      pendingRestoreBusRef.current = null
      return
    }
    if (selectedArrival && normalizeKapino(selectedArrival.kapino) === target) {
      pendingRestoreBusRef.current = null
      return
    }
    const matched = arrivals.find((a) => normalizeKapino(a.kapino) === target)
    if (matched) {
      pendingRestoreBusRef.current = null
      setSelectedArrival(matched)
    }
  }, [dcode, location.pathname, busQueryParam, isKiosk, selectedArrival, arrivals])

  // Clear one-shot return token in a committed mount/pathname effect (StrictMode-safe and purges mismatched tokens)
  useEffect(() => {
    clearAracReturnBus()
  }, [location.pathname])

  const maxGpsTime = useMemo(() => {
    if (!arrivals || arrivals.length === 0 || !lastUpdated) return null
    const nowMs = lastUpdated.getTime()
    let newestMs = 0
    let newestStr = ''

    for (const a of arrivals) {
      if (!a.last_seen_ts) continue
      const ts = a.last_seen_ts.trim()
      const dateObj = parseGpsTimestamp(ts, nowMs)

      if (dateObj) {
        const tMs = dateObj.getTime()
        if (tMs <= nowMs + 60_000 && tMs > newestMs) {
          newestMs = tMs
          newestStr = ts.length > 8 && ts.includes('T')
            ? dateObj.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
            : ts
        }
      } else if (ts && !newestStr) {
        newestStr = ts
      }
    }
    return newestStr || null
  }, [arrivals, lastUpdated])

  const { data: routes } = useQuery<string[]>({
    queryKey: ['routesAtStop', dcode],
    queryFn: ({ signal }) => api.stops.routes(dcode ?? '', { signal }),
    staleTime: STATIC_ENTITY_STALE_TIME_MS,
    refetchInterval: 300_000,
    enabled: !!dcode,
  })

  const queryClient = useQueryClient()
  const placeholderStopDetail = useMemo<StopDetail | undefined>(() => {
    if (!dcode) return undefined
    const cachedHome = queryClient.getQueryData<{
      stops?: Record<string, { detail?: StopDetail | null }>
      nearby?: Array<{
        stop_code: string
        stop_name: string
        latitude: number
        longitude: number
        direction?: string | null
      }>
    }>(['home-bundle-v2-state'])
    const fromStop = cachedHome?.stops?.[dcode]?.detail
    if (fromStop?.name) return fromStop
    const fromNearby = cachedHome?.nearby?.find((s) => s.stop_code === dcode)
    if (fromNearby?.stop_name) {
      return {
        dcode: fromNearby.stop_code,
        name: fromNearby.stop_name,
        latitude: fromNearby.latitude,
        longitude: fromNearby.longitude,
        direction: fromNearby.direction ?? null,
      }
    }
    return undefined
  }, [dcode, queryClient])

  const { data: stopDetail, isPending: detailPending, error: detailErrorObj } = useQuery<StopDetail>({
    queryKey: ['stopDetail', dcode],
    queryFn: ({ signal }) => api.stops.detail(dcode ?? '', { signal }),
    placeholderData: placeholderStopDetail,
    staleTime: STATIC_ENTITY_STALE_TIME_MS,
    refetchInterval: 3_600_000,
    enabled: !!dcode,
  })

  // Backfill placeholder "Durak #<dcode>" names in localStorage once canonical stop detail arrives
  useEffect(() => {
    if (!isKiosk && dcode && stopDetail?.name) {
      backfillStopNameInStorage(dcode, stopDetail.name)
    }
  }, [dcode, stopDetail?.name, isKiosk])

  const metrobusStop = isMetrobusStop(dcode)
  const metrobusStation = useMemo(() => findMetrobusStationByStopCode(dcode), [dcode])
  const oppositeMetrobusCode = useMemo(() => getOppositeMetrobusStopCode(dcode), [dcode])
  const metrobusDirHint = useMemo(() => getMetrobusPlatformDirectionHint(dcode), [dcode])

  const isNotFound = (!detailPending && !stopDetail && !detailErrorObj) || ((detailErrorObj as unknown as { status?: number })?.status === 404)

  // Ordered unique routes from live arrivals (used for colour assignment)
  const arrivalRouteOrder = useMemo(() => {
    const seen = new Set<string>()
    const result: string[] = []
    for (const a of (arrivals ?? [])) {
      if (!seen.has(a.route_code)) { seen.add(a.route_code); result.push(a.route_code) }
    }
    return result
  }, [arrivals])

  const orderedForColors = useMemo(() => {
    if (activeRoutes.size === 0) return arrivalRouteOrder
    return Array.from(activeRoutes)
  }, [activeRoutes, arrivalRouteOrder])

  // Full fleet polled every 30 s via the shared cache — no per-route calls needed.
  // Derive bus positions from arrivals (which already carry lat/lon from YBS response).
  const routeBuses = useMemo<BusPosition[]>(
    () =>
      (arrivals ?? [])
        .filter((a): a is Arrival & { lat: number; lon: number } =>
          typeof a.lat === 'number' &&
          typeof a.lon === 'number' &&
          Number.isFinite(a.lat) &&
          Number.isFinite(a.lon) &&
          a.kapino != null,
        )
        .map((a) => ({
          kapino: a.kapino!,
          plate: a.plate ?? null,
          latitude: a.lat,
          longitude: a.lon,
          speed: null,
          operator: null,
          last_seen: '',
          route_code: a.route_code,
          route_name: null,
          direction: null,
          direction_letter: null,
          nearest_stop: null,
          stop_sequence: null,
          trail: [],
        })),
    [arrivals],
  )

  const filteredRouteBuses = useMemo(() => {
    if (activeRoutes.size === 0) return routeBuses
    return routeBuses.filter(b => activeRoutes.has(b.route_code ?? ''))
  }, [routeBuses, activeRoutes])

  // One cached Leaflet DivIcon per route_code — avoids creating a new DOM object every render.
  const routeIconMap = useMemo(() => {
    const m = new Map<string, L.DivIcon>()
    const allRouteSet = new Set([...arrivalRouteOrder, ...(routes ?? [])])
    allRouteSet.forEach((r) => {
      const color = getRouteColor(r, orderedForColors)
      const cacheKey = `${r}-${color}`
      if (!globalRouteIconCache.has(cacheKey)) {
        globalRouteIconCache.set(cacheKey, makeBusIcon(color))
      }
      const icon = globalRouteIconCache.get(cacheKey)!
      m.set(r, icon)
    })
    return m
  }, [arrivalRouteOrder, routes, orderedForColors])

  // Official IETT bus stop marker icon (white 'D' on blue circle with white border and shadow)
  const stopSignIcon = useMemo(() => L.divIcon({
    className: '',
    html: '<div style="display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:#0284c7;color:#ffffff;font-size:12px;font-weight:800;font-family:system-ui,-apple-system,sans-serif;border:2px solid #ffffff;box-shadow:0 2px 5px rgba(0,0,0,0.45);line-height:1;user-select:none;">D</div>',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  }), [])

  const {
    data: announcementsEnvelope,
    isError: isAnnsError,
    isLoading: isAnnsLoading,
    isFetching: isAnnsFetching,
    refetch: refetchAnnouncements,
  } = useQuery<StopAnnouncementsEnvelope>({
    queryKey: ['stopAnnouncements', dcode],
    queryFn: async ({ signal }) => {
      if (!dcode) return { items: [], degraded: false, failed_sources: [] }
      return await api.stops.announcementsEnvelope(dcode, { signal })
    },
    staleTime: STATIC_ENTITY_STALE_TIME_MS,
    refetchInterval: 300_000,
    enabled: !!dcode && showAnnouncementsCard && effectivePaneMode !== 'map-only',
    placeholderData: (prev) => prev,
  })

  const polledAnnouncements = announcementsEnvelope?.items
  const isAnnouncementsDegraded = Boolean(announcementsEnvelope?.degraded)
  const showAnnouncementsUnavailable =
    isAnnsError || (isAnnouncementsDegraded && (polledAnnouncements?.length ?? 0) === 0)
  const showAnnouncementsPartialDegraded =
    !isAnnsError && isAnnouncementsDegraded && (polledAnnouncements?.length ?? 0) > 0

  const { data: globalNotices } = useGlobalNotices(showAnnouncementsCard && effectivePaneMode !== 'map-only')

  const stopAnnouncements: RouteAnnouncement[] = useMemo(() => {
    const raw = polledAnnouncements ?? []

    return [
      ...(globalNotices ?? []).map(gn => ({
        type: t('stops.systemAnnouncementType', 'Sistem Genel Duyuru'),
        updated_at: new Date(gn.notice_starttime).toLocaleDateString('tr-TR'),
        message: `${gn.notice_title}\n\n${gn.notice_body}`,
        route_code: 'GENEL',
        route_name: t('stops.systemAnnouncements', 'Sistem Uyarıları')
      })),
      ...raw
    ]
  }, [globalNotices, polledAnnouncements, t])

  const filteredAnnouncements = useMemo(() => {
    if (activeRoutes.size === 0) return stopAnnouncements
    return stopAnnouncements.filter(
      (ann) => ann.route_code === 'GENEL' || activeRoutes.has(ann.route_code)
    )
  }, [stopAnnouncements, activeRoutes])

  const hiddenAnnouncementsCount = stopAnnouncements.length - filteredAnnouncements.length

  // Auto-advance sliding announcement card every 15s
  useEffect(() => {
    if (filteredAnnouncements.length <= 1) return
    const timer = setInterval(() => {
      setAnnouncementIndex((prev) => (prev + 1) % filteredAnnouncements.length)
    }, 15000)
    return () => clearInterval(timer)
  }, [filteredAnnouncements.length])

  // Reset index if filtered list shrinks below current index
  useEffect(() => {
    if (announcementIndex >= filteredAnnouncements.length && filteredAnnouncements.length > 0) {
      setAnnouncementIndex(0)
    }
  }, [filteredAnnouncements.length, announcementIndex])

  const { isFavorite, toggle } = useFavorites()
  const stopName = stopDetail?.name ?? `${t('stops.title')} ${dcode}`
  const favItem = { kind: 'stop' as const, dcode: dcode ?? '', name: stopName }
  const favorited = isFavorite(favItem)
  const pinned = isPinned(dcode ?? '')
  const pinAtLimit = !pinned && (prefs?.pinnedStops.length ?? 0) >= PINNED_STOPS_MAX

  const toggleRoute = useCallback((r: string) => {
    setActiveRoutes((prev) => {
      const next = new Set(prev)
      if (next.has(r)) next.delete(r)
      else next.add(r)
      return next
    })
  }, [])

  // Arrivals filtered by selected routes, sorted ascending by ETA
  const filteredArrivals = useMemo(
    () => {
      const base = activeRoutes.size > 0
        ? (arrivals ?? []).filter((a) => activeRoutes.has(a.route_code.toUpperCase()) || activeRoutes.has(a.route_code))
        : (arrivals ?? [])
      const sorted = [...base].sort((a, b) => (a.eta_minutes ?? 9999) - (b.eta_minutes ?? 9999))
      return embedConfig.max ? sorted.slice(0, embedConfig.max) : sorted
    },
    [arrivals, activeRoutes, embedConfig.max],
  )

  // Fetch live bus positions for ALL routes present in arrivals (up to MAX_LIVE_ROUTES).
  // Index routeBuses by kapino for O(1) lookup in each arrival row.
  const busByKapino = useMemo(() => {
    const m = new Map<string, BusPosition>()
    routeBuses.forEach((b) => m.set(b.kapino, b))
    return m
  }, [routeBuses])

  // O(1) arrival lookup by kapino — used by bus map markers to open BusDetailSheet
  const arrivalByKapino = useMemo(() => {
    const m = new Map<string, Arrival>()
    ;(arrivals ?? []).forEach((a) => { if (a.kapino) m.set(a.kapino, a) })
    return m
  }, [arrivals])

  if (isNotFound && isKiosk) return <p role="alert">{t('stops.notFound')}</p>
  if (isNotFound) {
    return (
      <div className="flex flex-col min-h-screen bg-surface-bg">
        <div className="sticky top-0 z-[10000] bg-surface-card border-b border-surface-muted safe-area-pt">
          <div className="page-container px-4 py-3 flex items-center">
            <CompactBackButton alwaysShow testId="stop-back-btn" />
          </div>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-4">
          <span className="text-6xl mb-2 grayscale opacity-80">🔍</span>
          <h2 className="text-xl font-bold text-text-primary">{t('stops.notFound', { defaultValue: 'Durak Bulunamadı' })}</h2>
          <p className="text-sm text-text-secondary">{t('stops.notFoundDesc', { defaultValue: 'Aradığınız durak mevcut değil veya sistemde bulunamıyor.' })}</p>
          <button onClick={() => navigate('/')} className="mt-4 px-6 py-2 bg-brand-600 hover:bg-brand-500 text-white font-semibold rounded-xl transition-colors">
            {t('common.goHome', { defaultValue: 'Ana Sayfaya Dön' })}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={el => { el?.toggleAttribute('inert', kioskLocked) }}
      data-kiosk-locked={kioskLocked ? 'true' : undefined}
      className={`h-full flex flex-col ${kioskLocked ? 'pointer-events-none select-none' : ''}`}
    >
      {/* Header — z-[1100] stays above Leaflet map panes (z-400) & controls (z-1000) */}
      {showHeader && (
      <div className="bg-surface-card border-b border-surface-muted shrink-0 sticky top-0 z-[1100] ios-top-safe">
        <div className="page-container px-4 py-3 flex items-center gap-2">
          {!isKiosk && <CompactBackButton alwaysShow testId="stop-back-btn" />}

          <div className={`flex-1 min-w-0 ${isKiosk ? 'flex flex-col items-center justify-center text-center w-full py-1' : ''}`}>
            <h1 className={`${isKiosk ? 'text-lg sm:text-xl font-extrabold tracking-tight' : 'text-base font-bold'} text-text-primary truncate`}>{stopName}</h1>
            <div className={`flex items-center gap-2 mt-0.5 ${isKiosk ? 'justify-center' : ''}`}>
              <span className="text-[10px] bg-surface-muted text-text-secondary px-1.5 py-0.5 rounded font-mono shrink-0">
                #{dcode}
              </span>
              {stopDetail && stopDetail.direction && (
                <span className="text-[11px] text-text-secondary truncate leading-tight uppercase tracking-wider">{t('stops.directionLabel', { direction: stopDetail.direction })}</span>
              )}
            </div>
            {stale && <p className="text-[11px] text-amber-400">{t('stops.staleWarning')}</p>}
          </div>

          {!isKiosk && (
            <div className="flex items-center gap-1 shrink-0">
              {!useHamburgerHeader && (
                <>
                  <button
                    type="button"
                    aria-label={
                      favorited
                        ? t('stops.removeFavorite', { defaultValue: 'Favorilerden Çıkar' })
                        : t('stops.addFavorite', { defaultValue: 'Favorilere Ekle' })
                    }
                    aria-pressed={favorited}
                    onClick={() => {
                      triggerHaptic('medium', prefs.hapticFeedback)
                      toggle(favItem)
                    }}
                    className={`p-1.5 rounded-xl transition-colors ${
                      favorited ? 'text-rose-400' : 'text-text-muted hover:text-text-secondary'
                    }`}
                  >
                    <svg className="w-5 h-5" fill={favorited ? 'currentColor' : 'none'} viewBox="0 0 24 24"
                         stroke="currentColor" strokeWidth={2} aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round"
                            d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (!dcode) return
                      if (pinAtLimit) return
                      triggerHaptic('medium', prefs.hapticFeedback)
                      if (pinned) unpinStop(dcode)
                      else pinStop(dcode, stopName)
                    }}
                    disabled={!dcode || pinAtLimit}
                    aria-label={
                      pinAtLimit
                        ? t('stops.pinAtLimit', { max: PINNED_STOPS_MAX })
                        : pinned ? t('stops.unpinStop') : t('stops.pinStop')
                    }
                    aria-pressed={pinned}
                    title={
                      pinAtLimit
                        ? t('stops.pinLimit', { max: PINNED_STOPS_MAX })
                        : pinned ? t('stops.unpinStop') : t('stops.pinStop')
                    }
                    className={`p-1.5 rounded-xl transition-colors shrink-0 disabled:opacity-40 ${
                      pinned ? 'text-amber-400' : 'text-text-muted hover:text-text-secondary'
                    }`}
                  >
                    <span className="text-base leading-none">{pinned ? '📌' : '📍'}</span>
                  </button>
                </>
              )}

              <div ref={actionsMenuRef} className="relative shrink-0">
                <button
                  ref={actionsMenuBtnRef}
                  type="button"
                  data-testid="stop-actions-menu-btn"
                  aria-haspopup="menu"
                  aria-expanded={actionsMenuOpen}
                  aria-label={t('stops.moreActions', { defaultValue: 'Seçenekler' })}
                  onClick={() => {
                    triggerHaptic('selection', prefs.hapticFeedback)
                    setActionsMenuOpen((open) => !open)
                  }}
                  className="p-2 rounded-full text-text-secondary hover:text-text-primary hover:bg-surface-muted transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
                  </svg>
                </button>

                {actionsMenuOpen && (
                  <div
                    role="menu"
                    data-dpad-escape-trap="true"
                    className="absolute right-0 mt-1.5 w-56 max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain rounded-xl bg-surface-card border border-surface-border shadow-xl py-1.5 z-[1200]"
                  >
                    {activeTab === 'gelis' && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setActionsMenuOpen(false)
                          toggleMapFromBarOrMenu(false)
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-text-primary hover:bg-surface-muted text-left transition-colors"
                      >
                        <span aria-hidden="true">🗺️</span>
                        <span className="flex-1 truncate">
                          {effectivePaneMode === 'list-only'
                            ? t('stops.showMap', { defaultValue: 'Haritayı Göster' })
                            : effectivePaneMode === 'map-only'
                            ? t('stops.showList', { defaultValue: 'Listeyi Göster' })
                            : t('stops.hideMap', { defaultValue: 'Haritayı Gizle' })}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      disabled={!stopDetail?.latitude || !stopDetail?.longitude}
                      onClick={() => {
                        setActionsMenuOpen(false)
                        if (stopDetail?.latitude && stopDetail?.longitude) {
                          window.open(
                            `https://www.google.com/maps/dir/?api=1&destination=${stopDetail.latitude},${stopDetail.longitude}&travelmode=transit`,
                            '_blank',
                            'noopener,noreferrer',
                          )
                        }
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-text-primary hover:bg-surface-muted disabled:opacity-40 text-left transition-colors"
                    >
                      <span aria-hidden="true">🧭</span>
                      <span className="flex-1 truncate">{t('stops.directions', { defaultValue: 'Yol Tarifi Al' })}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionsMenuOpen(false)
                        actionsMenuBtnRef.current?.focus()
                        setStopInfoModalOpen(true)
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-text-primary hover:bg-surface-muted text-left transition-colors"
                    >
                      <span aria-hidden="true">ℹ️</span>
                      <span className="flex-1 truncate">{t('stops.info', { defaultValue: 'Durak Bilgisi' })}</span>
                    </button>

                    {useHamburgerHeader && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setActionsMenuOpen(false)
                            triggerHaptic('medium', prefs.hapticFeedback)
                            toggle(favItem)
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-text-primary hover:bg-surface-muted text-left transition-colors"
                        >
                          <span aria-hidden="true">{favorited ? '❤️' : '🤍'}</span>
                          <span className="flex-1 truncate">
                            {favorited
                              ? t('stops.removeFavorite', { defaultValue: 'Favorilerden Çıkar' })
                              : t('stops.addFavorite', { defaultValue: 'Favorilere Ekle' })}
                          </span>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          disabled={!dcode || pinAtLimit}
                          onClick={() => {
                            setActionsMenuOpen(false)
                            if (!dcode || pinAtLimit) return
                            triggerHaptic('medium', prefs.hapticFeedback)
                            if (pinned) unpinStop(dcode)
                            else pinStop(dcode, stopName)
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-text-primary hover:bg-surface-muted disabled:opacity-40 text-left transition-colors"
                        >
                          <span aria-hidden="true">{pinned ? '📌' : '📍'}</span>
                          <span className="flex-1 truncate">
                            {pinAtLimit
                              ? t('stops.pinAtLimit', { max: PINNED_STOPS_MAX })
                              : pinned
                              ? t('stops.unpinStop')
                              : t('stops.pinStop')}
                          </span>
                        </button>
                      </>
                    )}

                    <div className="my-1 border-t border-surface-border" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionsMenuOpen(false)
                        void refreshArrivals()
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-text-primary hover:bg-surface-muted text-left transition-colors"
                    >
                      <span aria-hidden="true">🔄</span>
                      <span className="flex-1 truncate">{t('common.refresh', { defaultValue: 'Yenile' })}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionsMenuOpen(false)
                        actionsMenuBtnRef.current?.focus()
                        setShowInfo(true)
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-text-primary hover:bg-surface-muted text-left transition-colors"
                    >
                      <span aria-hidden="true">🕒</span>
                      <span className="flex-1 truncate">{t('stops.timestamps', { defaultValue: 'Zaman Damgaları' })}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      )}

      {/* 900xxx Metrobüs compact shortcut strip */}
      {showHeader && metrobusStop && !isKiosk && (
        <div className="bg-surface-card border-b border-surface-border px-4 py-2 shrink-0">
          <div className="max-w-2xl mx-auto flex items-center justify-between gap-2 text-xs">
            <Link
              to={metrobusStation ? `/metrobus?station=${metrobusStation.index}` : '/metrobus'}
              className="inline-flex items-center gap-1.5 font-semibold text-amber-400 hover:underline min-w-0 truncate"
            >
              <MetrobusIcon />
              <span className="truncate">{t('metrobus.openCorridor', { defaultValue: 'Metrobüs Hat Haritası' })}</span>
            </Link>
            {oppositeMetrobusCode && (
              <Link
                to={`/stops/${oppositeMetrobusCode}`}
                className="px-2 py-0.5 bg-surface-muted border border-surface-border text-text-secondary hover:text-text-primary shrink-0"
              >
                {t('metrobus.oppositePlatform', { defaultValue: 'Karşı Peron' })}
                {metrobusDirHint === 'EU' ? ' (Söğütlüçeşme)' : metrobusDirHint === 'AS' ? ' (Beylikdüzü)' : ''}
              </Link>
            )}
          </div>
        </div>
      )}

      {/* ── Hatlar tab ────────────────────────────────────────────────────── */}
      {!isKiosk && activeTab === 'hatlar' && (
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {routes === null || routes === undefined ? (
            <p className="text-center text-text-muted mt-10 text-sm">{t('common.loading')}</p>
          ) : routes.length === 0 ? (
            <p className="text-center text-text-muted mt-10 text-sm">{t('common.noData')}</p>
          ) : (
            <div className="rounded-2xl overflow-hidden border border-surface-border divide-y divide-surface-border bg-surface-card">
              {(routes ?? []).map((r) => (
                <button
                  key={r}
                  onClick={() => navigate(href(`/routes/${r}`))}
                  className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-surface-muted
                             active:bg-surface-muted transition-colors text-left"
                >
                  <span
                    className="text-[11px] font-bold px-2 py-0.5 rounded font-mono text-white"
                    style={{ backgroundColor: getRouteColor(r, orderedForColors) }}
                  >
                    {r}
                  </span>
                  <span className="flex-1 text-sm text-text-secondary">{t('routes.info')}</span>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
                       className="w-4 h-4 text-text-muted shrink-0">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Bilgi tab ────────────────────────────────────────────────────── */}
      {!isKiosk && activeTab === 'bilgi' && (
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          <div className="rounded-2xl border border-surface-border bg-surface-card divide-y divide-surface-border overflow-hidden">
            <div className="px-4 py-3 flex items-center justify-between">
              <span className="text-xs text-text-muted">{t('stops.stopCode', { defaultValue: 'Durak Kodu' })}</span>
              <span className="font-mono text-sm text-text-primary">{dcode}</span>
            </div>
            {stopDetail?.name && (
              <div className="px-4 py-3 flex items-center justify-between">
                <span className="text-xs text-text-muted">{t('stops.stopName', { defaultValue: 'Ad' })}</span>
                <span className="text-sm text-text-primary text-right max-w-[60%]">{stopDetail.name}</span>
              </div>
            )}
            {stopDetail?.direction && (
              <div className="px-4 py-3 flex items-center justify-between">
                <span className="text-xs text-text-muted">{t('stops.stopDirection', { defaultValue: 'Yön' })}</span>
                <span className="text-sm text-text-primary text-right max-w-[60%]">{stopDetail.direction}</span>
              </div>
            )}
            {stopDetail?.latitude != null && stopDetail?.longitude != null && (
              <div className="px-4 py-3 flex items-center justify-between">
                <span className="text-xs text-text-muted">{t('stops.stopLocation', { defaultValue: 'Konum' })}</span>
                <span className="font-mono text-xs text-text-secondary">
                  {stopDetail.latitude.toFixed(5)}, {stopDetail.longitude.toFixed(5)}
                </span>
              </div>
            )}
          </div>
          {stopDetail && <BusAmenityChips amenities={(stopDetail as StopDetail & { amenities?: Amenities }).amenities ?? null} />}
        </div>
      )}

      {/* Split-screen body — shown on Geliş tab */}
      {activeTab === 'gelis' && (
      <div className={`flex-1 flex flex-col overflow-hidden w-full mx-auto min-h-0 ${isKiosk ? '' : 'max-w-2xl'}`}>
      <div ref={splitContainerRef} className="flex-1 flex flex-col overflow-hidden w-full min-h-0">

        {/* Map — visible in split and map-only; unmounted in list-only to save memory & space */}
        {effectivePaneMode !== 'list-only' && (
        <div
          ref={mapContainerRef}
          data-testid="stop-map-pane"
          className={`${effectivePaneMode === 'map-only' ? 'flex-1 min-h-0' : 'shrink-0'} border-b border-surface-muted relative ${kioskLocked ? 'kiosk-map-locked pointer-events-none select-none' : ''}`}
          style={effectivePaneMode === 'split' ? { height: `${embedConfig.mapHeight ?? 40}%` } : undefined}
        >
          {stopDetail && stopDetail.latitude != null && stopDetail.longitude != null ? (
            <MapContainer
              center={[stopDetail.latitude, stopDetail.longitude]}
              zoom={16}
              minZoom={kioskLocked ? 12 : MAP_MIN_ZOOM}
              maxZoom={kioskLocked ? 16 : MAP_MAX_ZOOM}
              maxBounds={ISTANBUL_BOUNDS}
              maxBoundsViscosity={1.0}
              style={{ height: '100%', width: '100%' }}
              key={dcode}
              className={mapClassName}
              zoomControl={!kioskLocked}
              dragging={!kioskLocked}
              touchZoom={!kioskLocked}
              doubleClickZoom={!kioskLocked}
              scrollWheelZoom={!kioskLocked}
              boxZoom={!kioskLocked}
              keyboard={false}
            >
              {!kioskLocked && <DpadMapController
                stops={[{ stop_code: dcode ?? '', stop_name: stopName, latitude: stopDetail.latitude, longitude: stopDetail.longitude }]}
                onStop={() => stopMarker.current?.openPopup()}
                buses={filteredRouteBuses}
                onBus={id => {
                  const matched = arrivalByKapino.get(id) ?? null
                  if (matched) handleSelectSingleArrival(matched)
                }}
              />}
              {/* MapResizer removed, relying on resize events */}
              <TileLayer
                key={currentUrl}
                className={tileClassName}
                attribution={isKiosk ? currentAttribution.replace(/<a\b[^>]*>(.*?)<\/a>/gi, '$1') : currentAttribution}
                url={currentUrl}
                {...(currentSubdomains ? { subdomains: currentSubdomains } : {})}
                crossOrigin={tileCrossOrigin}
                referrerPolicy={tileReferrerPolicy}
                eventHandlers={tileEventHandlers}
                keepBuffer={1}
                updateWhenIdle={true}
                updateWhenZooming={false}
              />
              <AutoFitBuses
                stopLat={stopDetail.latitude}
                stopLon={stopDetail.longitude}
                buses={filteredRouteBuses}
                filterKey={Array.from(activeRoutes).join(',')}
              />
              <Marker
                ref={stopMarker}
                position={[stopDetail.latitude, stopDetail.longitude]}
                icon={stopSignIcon}
                interactive={!kioskLocked}
                keyboard={false}
                zIndexOffset={500}
              >
                {!kioskLocked && (
                  <Popup minWidth={160}>
                    <div className="popup-card">
                      <p className="popup-stop-name">{stopName}</p>
                      {stopDetail.direction && (
                        <span className="popup-direction-badge">&#8594; {stopDetail.direction}</span>
                      )}
                      <p className="popup-label">#{dcode}</p>
                    </div>
                  </Popup>
                )}
              </Marker>
              {/* Live bus markers — overlapping markers (<=22px) open picker mode, single opens BusDetailSheet */}
              <StopBusMarkers
                buses={filteredRouteBuses}
                routeIconMap={routeIconMap}
                kioskLocked={kioskLocked}
                arrivalByKapino={arrivalByKapino}
                onSelectSingle={handleSelectSingleArrival}
                onSelectCluster={handleSelectClusterArrivals}
              />
              {!isKiosk && (
                <div className="absolute bottom-4 left-4 z-[1000] pointer-events-auto">
                  <MapTileToggle satellite={satellite} onToggle={toggleSatellite} />
                </div>
              )}
            </MapContainer>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-text-muted">
              {!stopDetail ? (
                <>
                  <div className="w-6 h-6 border-2 border-brand-500 border-t-transparent rounded-full animate-spin mb-2" />
                  <p className="text-xs">{t('common.loading')}</p>
                </>
              ) : (
                <p className="text-xs">{t('common.noData')}</p>
              )}
            </div>
          )}
        </div>
        )}

        {/* ── Drag handle OR collapsed Show Map / Show List bar ─────────── */}
        {!isKiosk && (
          effectivePaneMode === 'split' ? (
            <div
              ref={dragHandleRef}
              role="separator"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-orientation="horizontal"
              aria-label={t('stops.heightAdjust', 'Harita yüksekliğini ayarla')}
              tabIndex={0}
              className={`group shrink-0 flex items-center justify-center gap-2 h-7 cursor-row-resize select-none touch-none border-b border-surface-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                dragSnapHint ? 'bg-brand-600/20 text-brand-400' : 'bg-surface-card active:bg-surface-muted text-text-muted'
              }`}
              onPointerDown={onHandlePointerDown}
              onPointerMove={onHandlePointerMove}
              onPointerUp={onHandlePointerUp}
              onPointerCancel={onHandlePointerUp}
              onKeyDown={onHandleKeyDown}
            >
              {dragSnapHint === 'collapse-map' ? (
                <span className="text-[11px] font-semibold">▲ {t('stops.releaseToHideMap', { defaultValue: 'Haritayı gizlemek için bırak' })}</span>
              ) : dragSnapHint === 'collapse-list' ? (
                <span className="text-[11px] font-semibold">▼ {t('stops.releaseToExpandMap', { defaultValue: 'Tam ekran harita için bırak' })}</span>
              ) : (
                <>
                  <span className="hidden group-focus-visible:inline text-[10px] font-mono opacity-80">←/→</span>
                  <div className="w-10 h-1 rounded-full bg-slate-600" />
                  <span className="hidden group-focus-visible:inline text-[10px] font-mono opacity-80">Enter</span>
                </>
              )}
            </div>
          ) : (
            <button
              ref={paneToggleBtnRef}
              type="button"
              data-testid={effectivePaneMode === 'list-only' ? 'show-map-bar-btn' : 'show-list-bar-btn'}
              onClick={() => toggleMapFromBarOrMenu(true)}
              className={`shrink-0 w-full h-8 px-4 flex items-center justify-center gap-1.5 text-xs font-semibold bg-surface-card text-text-secondary hover:text-text-primary hover:bg-surface-muted transition-colors ${
                effectivePaneMode === 'list-only' ? 'border-b border-surface-muted' : 'border-t border-surface-muted'
              }`}
            >
              {effectivePaneMode === 'list-only' ? (
                <>
                  <span aria-hidden="true">🗺️</span>
                  <span>{t('stops.showMap', { defaultValue: 'Haritayı Göster' })}</span>
                  <span aria-hidden="true" className="text-[10px] opacity-70">▾</span>
                </>
              ) : (
                <>
                  <span aria-hidden="true">☰</span>
                  <span>{t('stops.showList', { defaultValue: 'Listeyi Göster' })}</span>
                  <span aria-hidden="true" className="text-[10px] opacity-70">▴</span>
                </>
              )}
            </button>
          )
        )}

        {/* Arrivals — visible in split and list-only modes */}
        {effectivePaneMode !== 'map-only' && (() => {
          const arrivalsContent = (
            <div data-testid="stop-arrivals-list" data-density={listDensity} className={densityStyles.outer}>
          {/* Announcements Section */}
          {showAnnouncementsCard && (
          <div className="mb-2 space-y-2">
            {showAnnouncementsUnavailable && (
              <div
                role="alert"
                data-testid="stop-announcements-error"
                className="w-full card flex items-center justify-between gap-2 text-sm text-amber-800 dark:text-amber-400/90 font-medium border-amber-500/40 dark:border-amber-900/40 bg-amber-500/10 dark:bg-amber-950/10"
              >
                <span className="flex items-center gap-1.5">
                  <span aria-hidden="true">⚠️</span>
                  <span>
                    {t(
                      'stops.announcementsUnavailable',
                      'Duyurular şu an kontrol edilemiyor (İETT servis hatası).',
                    )}
                  </span>
                </span>
                {!isKiosk && (
                  <button
                    type="button"
                    onClick={() => void refetchAnnouncements()}
                    disabled={isAnnsFetching}
                    className="shrink-0 px-2.5 py-1 text-xs font-semibold rounded-lg border border-amber-600/40 dark:border-amber-500/40 bg-amber-500/20 hover:bg-amber-500/30 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 text-amber-900 dark:text-amber-200 disabled:opacity-50 transition-colors"
                  >
                    {t('common.retry', { defaultValue: 'Tekrar Dene' })}
                  </button>
                )}
              </div>
            )}
            {isAnnsLoading && polledAnnouncements === undefined ? (
              <div className="w-full card flex items-center justify-between text-sm text-text-muted font-medium cursor-default select-none">
                <span className="flex items-center gap-1.5">
                  <span className="animate-spin text-xs">⌛</span> {t('stops.loadingAnnouncements', 'Duyurular yükleniyor...')}
                </span>
              </div>
            ) : stopAnnouncements.length === 0 ? (
              !showAnnouncementsUnavailable ? (
                <div className="w-full card flex items-center justify-between text-sm text-text-muted font-medium cursor-default select-none opacity-80">
                  <span>ℹ️ {t('stops.noAnnouncements', 'Aktif duyuru yok')}</span>
                </div>
              ) : null
            ) : isKiosk ? (
              filteredAnnouncements.length > 0 ? (
                <div className="w-full card border-amber-800/50 bg-amber-950/25 p-3 flex flex-col gap-1.5 select-none pointer-events-none">
                  <div className="flex items-center justify-between gap-2 border-b border-amber-800/30 pb-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                      <span>⚠️</span>
                      <span>
                        {t('stops.kioskAnnouncementCount', {
                          current: announcementIndex + 1,
                          total: filteredAnnouncements.length,
                          defaultValue: `Duyuru (${announcementIndex + 1}/${filteredAnnouncements.length})`,
                        })}
                      </span>
                      {filteredAnnouncements[announcementIndex]?.route_code && filteredAnnouncements[announcementIndex].route_code !== 'GENEL' && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-200 border border-amber-500/40">
                          {filteredAnnouncements[announcementIndex].route_code}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-amber-400/80 font-medium">
                      {filteredAnnouncements[announcementIndex]?.type}
                    </span>
                  </div>

                  <AnimatePresence mode="wait">
                    <motion.div
                      key={`kiosk-ann-${announcementIndex}-${filteredAnnouncements[announcementIndex]?.route_code ?? ''}`}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.25 }}
                      className="text-left"
                    >
                      <p className="text-xs text-text-secondary leading-relaxed whitespace-pre-line line-clamp-3">
                        {filteredAnnouncements[announcementIndex]?.message}
                      </p>
                    </motion.div>
                  </AnimatePresence>
                  {showAnnouncementsPartialDegraded && (
                    <p
                      data-testid="stop-announcements-partial-note"
                      className="text-[10px] text-amber-400/80 pt-1 border-t border-amber-800/30"
                    >
                      {t('stops.announcementsPartialUnavailable', 'Bazı duyuru kaynaklarına şu an ulaşılamıyor.')}
                    </p>
                  )}
                </div>
              ) : null
            ) : (
              <>
                <button
                  type="button"
                  id="announcements-btn"
                  aria-expanded={showAnnouncements}
                  aria-controls="announcements-list"
                  onClick={() => setShowAnnouncements(!showAnnouncements)}
                  className="w-full card flex items-center justify-between text-sm text-amber-400 font-semibold hover:bg-surface-muted/50 transition-colors"
                >
                  <span>
                    ⚠️ {t('stops.announcements', 'Duyurular')}{' '}
                    {activeRoutes.size > 0
                      ? `(${filteredAnnouncements.length}/${stopAnnouncements.length})`
                      : `(${stopAnnouncements.length})`}
                  </span>
                  <svg className={`w-4 h-4 transition-transform ${showAnnouncements ? 'rotate-180' : ''}`}
                       fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5"/>
                  </svg>
                </button>
                {showAnnouncementsPartialDegraded && !showAnnouncements && (
                  <p
                    data-testid="stop-announcements-partial-note"
                    className="text-[11px] text-amber-500/90 dark:text-amber-400/80 px-1"
                  >
                    {t('stops.announcementsPartialUnavailable', 'Bazı duyuru kaynaklarına şu an ulaşılamıyor.')}
                  </p>
                )}
                {showAnnouncements && (
                  <div id="announcements-list" role="region" aria-labelledby="announcements-btn" className="mt-2 flex flex-col gap-2">
                    {filteredAnnouncements.length === 0 ? (
                      <div className="card border-amber-800/30 bg-amber-950/10 text-center py-3">
                        <p className="text-xs text-amber-300 font-medium">
                          {t('stops.noAnnouncementsForFilter', 'Seçilen hat için aktif duyuru bulunmuyor.')}
                        </p>
                      </div>
                    ) : (
                      filteredAnnouncements.map((ann) => (
                        <div key={`${ann.route_code}-${ann.type}-${ann.message}-${ann.updated_at}`} className="card border-amber-800/50 bg-amber-950/20">
                          <p className="text-xs font-semibold text-amber-400 mb-1">
                            {ann.route_code && <span className="text-amber-200 mr-1">[{ann.route_code}]</span>}
                            {ann.type}
                          </p>
                          <p className="text-sm text-text-secondary">{ann.message}</p>
                        </div>
                      ))
                    )}

                    {showAnnouncementsPartialDegraded && (
                      <p
                        data-testid="stop-announcements-partial-note"
                        className="text-[11px] text-amber-500/90 dark:text-amber-400/80 px-1"
                      >
                        {t('stops.announcementsPartialUnavailable', 'Bazı duyuru kaynaklarına şu an ulaşılamıyor.')}
                      </p>
                    )}

                    {hiddenAnnouncementsCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveRoutes(new Set())}
                        className="w-full p-2.5 rounded-xl border border-amber-800/40 bg-amber-950/30 hover:bg-amber-900/40 flex items-center justify-between gap-2 text-xs text-amber-300 transition-colors text-left"
                      >
                        <span>💡 {t('stops.announcementsFiltered', { count: hiddenAnnouncementsCount, defaultValue: `Diğer hatlardan ${hiddenAnnouncementsCount} duyuru filtreleniyor.` })}</span>
                        <span className="underline hover:text-white shrink-0 font-semibold px-2.5 py-1 bg-amber-900/50 rounded-lg">
                          {t('stops.resetRibbonFilter', 'Filtreyi Kaldır')}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          )}

          {error && !stale && (
            <div className="bg-red-900/30 border border-red-700 rounded-xl px-4 py-3 text-red-300 text-sm">
              {error}
            </div>
          )}

          {loading && !arrivals && (
            <div className="flex flex-col gap-2">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="card h-12 animate-pulse bg-surface-muted border-0" />
              ))}
            </div>
          )}

          {arrivals && filteredArrivals.length === 0 && (
            <div className="flex flex-col items-center justify-center py-10 text-text-muted">
              <svg className="w-10 h-10 mb-2 opacity-40" fill="none" viewBox="0 0 24 24"
                   stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round"
                      d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12" />
              </svg>
              <p className="text-sm font-medium">{t('stops.noArrivals')}</p>
              {activeRoutes.size > 0 && (
                <p className="text-xs mt-1">{t('stops.noDataForRoute', { defaultValue: '{{route}} hattı için veri yok', route: Array.from(activeRoutes).join(', ') })}</p>
              )}
            </div>
          )}

          <AnimatePresence mode="popLayout">
            {filteredArrivals.map((a, i) => {
              const routeColor = getRouteColor(a.route_code, orderedForColors)
              const hasVehicle = !!(a.kapino || a.plate)
              const deparCode = resolveVisibleDeparCode({
                routeVariant: a.route_variant,
                isTrueDepar: a.is_true_depar,
                rule: getRouteRule(a.route_code, routeRules),
                devMode: false,
                allowDevRaw: false,
              })
              const rowMismatch =
                stopDetail?.latitude != null && stopDetail?.longitude != null
                  ? checkMathMismatch(a, busByKapino.get(a.kapino || '') || null, stopDetail.latitude, stopDetail.longitude)
                  : false
              return (
                <motion.div
                  layout
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.2 }}
                  key={`${a.route_code}-${a.destination}-${a.kapino || a.eta_raw || i}`}
                  className={`${densityStyles.cardGap} shrink-0 card flex items-stretch gap-0 p-0 overflow-hidden hover:border-slate-500 transition-colors`}
                >
                  {/* LEFT half — navigate to route page */}
                  {isKiosk ? (
                    <div
                      className={`flex items-center flex-1 min-w-0 ${densityStyles.rowPad}`}
                    >
                      <div
                        style={{ backgroundColor: routeColor }}
                        className={`text-white font-mono font-bold text-center shrink-0 leading-tight ${densityStyles.badge}`}
                      >
                        {a.route_code}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start gap-1.5">
                          <p className={`text-text-primary line-clamp-2 break-words ${isCompactList ? 'text-[12px] font-medium leading-tight' : 'text-xs leading-snug'}`}>
                            {formatRuleArrivalDestination(a, routeRules)}
                          </p>
                          {!hasVehicle && deparCode && (
                            <span
                              data-testid="depar-badge"
                              title={t('stops.deparWithCode', { code: deparCode, defaultValue: `Depar · ${deparCode}` })}
                              className="shrink-0 inline-flex items-center font-bold uppercase tracking-wider rounded bg-amber-500/15 text-amber-500 dark:text-amber-400 border border-amber-500/30 text-[9px] leading-tight px-1 py-0"
                            >
                              {t('stops.deparBadge', { defaultValue: 'DEPAR' })}
                            </span>
                          )}
                          {isGpsStale(a.last_seen_ts) && (
                            <span
                              title={t('arac.staleDataWarning')}
                              aria-label={t('arac.staleDataWarning')}
                              className={`${isCompactList ? 'text-[10px]' : 'text-xs'} shrink-0 cursor-help`}
                            >
                              ⚠️
                            </span>
                          )}
                        </div>
                        {hasVehicle && (
                          <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                            <p
                              className={`text-text-secondary font-mono truncate ${
                                isCompactList
                                  ? 'text-[10.5px] leading-tight'
                                  : 'text-xs tracking-wide'
                              }`}
                            >
                              {[formatPlate(a.plate), a.kapino].filter(Boolean).join(' · ')}
                            </p>
                            {deparCode && (
                              <span
                                data-testid="depar-badge"
                                title={t('stops.deparWithCode', { code: deparCode, defaultValue: `Depar · ${deparCode}` })}
                                className="shrink-0 inline-flex items-center font-bold uppercase tracking-wider rounded bg-amber-500/15 text-amber-500 dark:text-amber-400 border border-amber-500/30 text-[9px] leading-tight px-1 py-0"
                              >
                                {t('stops.deparBadge', { defaultValue: 'DEPAR' })}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className={`relative overflow-hidden flex items-center flex-1 min-w-0 ${densityStyles.rowPad}`}>
                      <div
                        style={{ backgroundColor: routeColor }}
                        className={`pointer-events-none text-white font-mono font-bold text-center shrink-0 leading-tight ${densityStyles.badge}`}
                      >
                        {a.route_code}
                      </div>
                      <div className="flex-1 min-w-0 flex flex-col">
                        <div className="flex items-start gap-1 min-w-0">
                          <Link
                            to={href(`/routes/${encodeURIComponent(a.route_code)}`)}
                            className={`flex-1 min-w-0 text-text-primary line-clamp-2 break-words after:content-[''] after:absolute after:inset-0 ${
                              isCompactList ? 'text-[12px] font-medium leading-tight' : 'text-xs leading-snug'
                            }`}
                          >
                            {formatRuleArrivalDestination(a, routeRules)}
                          </Link>
                          {!hasVehicle && deparCode && a.route_code && a.route_variant && (
                            <button
                              type="button"
                              data-testid="depar-badge"
                              title={t('stops.deparWithCode', { code: deparCode, defaultValue: `Depar · ${deparCode}` })}
                              onClick={() => {
                                navigate(href(buildDeparStopsUrl(a.route_code, a.route_variant)))
                              }}
                              className="relative z-10 before:content-[''] before:absolute before:-inset-y-2.5 before:-left-2 before:right-0 shrink-0 inline-flex items-center font-bold uppercase tracking-wider rounded bg-amber-500/15 hover:bg-amber-500/25 cursor-pointer text-amber-500 dark:text-amber-400 border border-amber-500/30 text-[9px] leading-tight px-1 py-0 transition-colors"
                            >
                              {t('stops.deparBadge', { defaultValue: 'DEPAR' })}
                            </button>
                          )}
                          {isGpsStale(a.last_seen_ts) && (
                            <span
                              title={t('arac.staleDataWarning')}
                              aria-label={t('arac.staleDataWarning')}
                              className={`relative z-10 ${isCompactList ? 'text-[10px]' : 'text-xs'} shrink-0 cursor-help`}
                            >
                              ⚠️
                            </span>
                          )}
                        </div>
                        {hasVehicle && (
                          <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                            <p
                              className={`pointer-events-none text-text-secondary font-mono truncate ${
                                isCompactList
                                  ? 'text-[10.5px] leading-tight'
                                  : 'text-xs tracking-wide'
                              }`}
                            >
                              {[formatPlate(a.plate), a.kapino].filter(Boolean).join(isCompactList ? ' · ' : '  ·  ')}
                            </p>
                            {deparCode && a.route_code && a.route_variant && (
                              <button
                                type="button"
                                data-testid="depar-badge"
                                title={t('stops.deparWithCode', { code: deparCode, defaultValue: `Depar · ${deparCode}` })}
                                onClick={() => {
                                  navigate(href(buildDeparStopsUrl(a.route_code, a.route_variant)))
                                }}
                                className="relative z-10 before:content-[''] before:absolute before:-inset-y-2.5 before:-left-2 before:right-0 shrink-0 inline-flex items-center font-bold uppercase tracking-wider rounded bg-amber-500/15 hover:bg-amber-500/25 cursor-pointer text-amber-500 dark:text-amber-400 border border-amber-500/30 text-[9px] leading-tight px-1 py-0 transition-colors"
                              >
                                {t('stops.deparBadge', { defaultValue: 'DEPAR' })}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Divider */}
                  <div className={`w-px bg-surface-muted shrink-0 ${isCompactList ? 'my-1.5' : 'my-2'}`} />

                  {/* RIGHT half — open single-bus sheet */}
                  {kioskLocked ? (
                    <div
                      data-testid="kiosk-eta-cell"
                      className={`shrink-0 flex items-center justify-center ${densityStyles.etaPad}`}
                    >
                      <EtaChip
                        compact={isCompactList}
                        minutes={a.eta_minutes}
                        raw={a.eta_raw}
                        isMismatch={rowMismatch}
                      />
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        triggerHaptic('light', prefs.hapticFeedback)
                        handleSelectSingleArrival(a)
                      }}
                      className={`shrink-0 flex items-center justify-center hover:bg-surface-muted/50 transition-colors ${densityStyles.etaPad}`}
                    >
                      <EtaChip
                        compact={isCompactList}
                        minutes={a.eta_minutes}
                        raw={a.eta_raw}
                        isMismatch={rowMismatch}
                        showChevron={!isKiosk}
                      />
                    </button>
                  )}
                </motion.div>
              )
            })}
          </AnimatePresence>

          {!isKiosk && filteredArrivals.length > 0 && (
            <p
              data-testid="split-tap-footnote"
              className="mt-3 mb-1 px-2 text-center text-[11px] leading-snug text-text-muted/80"
            >
              {t('stops.splitTapFootnote')}
            </p>
          )}

          </div>
          )

          return isKiosk ? (
            <div className={`flex-1 min-h-0 select-none ${kioskLocked ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain'}`}>
              {arrivalsContent}
            </div>
          ) : (
            <PullToRefresh
              onRefresh={async () => {
                if (!onlineManager.isOnline()) return
                await refreshArrivals()
              }}
            >
              {arrivalsContent}
            </PullToRefresh>
          )
        })()}
      </div>

        {/* ── Bottom strip: last updated + refresh + route filter chips (outside splitContainerRef so drag never crushes it) ────── */}
        {(showTimebarStrip || (!isKiosk && prefs.showRouteRibbon && (routes ?? []).length > 0)) && (
        <div className={`shrink-0 border-t border-surface-muted bg-surface-card ${isCompactList ? 'pb-1.5' : 'pb-2'}`}>
          {/* Last updated row (shown in kiosk or when prefs.showTimebar is enabled) */}
          {showTimebarStrip && (
          <div className={`${isCompactList ? 'px-2.5' : 'px-4'} pt-2 pb-1 flex items-center justify-between gap-2`}>
            <StopTimebar
              lastUpdated={lastUpdated}
              iettUpdatedAt={iettUpdatedAt}
              maxGpsTime={maxGpsTime}
              timestampMode={prefs.timestampMode}
              timebarFormat={prefs.timebarFormat}
              showCurrentTime={prefs.showCurrentTime}
              isKiosk={isKiosk}
              onShowInfo={(iettUpdatedAt || (arrivals && arrivals.length > 0)) ? () => setShowInfo(true) : undefined}
            />
            {!isKiosk && (
              <button
                onClick={() => { void refreshArrivals() }}
                className="shrink-0 flex items-center gap-1 text-[11px] text-text-secondary hover:text-text-primary transition-colors active:scale-95"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
                </svg>
                {t('common.refresh')}
              </button>
            )}
          </div>
          )}

          {!isKiosk && prefs.showRouteRibbon && (routes ?? []).length > 0 && (
            <div ref={routeRibbonRef} className="px-4 py-2 flex gap-2 overflow-x-auto no-scrollbar cursor-grab">
              <button
                onClick={() => setActiveRoutes(new Set())}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${
                  activeRoutes.size === 0
                    ? 'bg-brand-600 text-white'
                    : 'bg-surface-muted text-text-secondary hover:bg-slate-600'
                }`}
              >
                {t('common.all', 'Tümü')}
              </button>
              {(routes ?? []).map((r) => {
                const color = getRouteColor(r, orderedForColors)
                const isActive = activeRoutes.has(r)
                const isTop3 =
                  arrivalRouteOrder.includes(r) &&
                  arrivalRouteOrder.indexOf(r) < ROUTE_PALETTE.length
                return (
                  <button
                    key={r}
                    onClick={() => toggleRoute(r)}
                    style={
                      isActive
                        ? { backgroundColor: color, borderColor: color }
                        : isTop3
                        ? { borderColor: color, color, backgroundColor: /^#[0-9a-f]{6}$/i.test(color) ? `${color}26` : `color-mix(in srgb, ${color} 15%, transparent)` }
                        : {}
                    }
                    className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                      isActive
                        ? 'text-white border-transparent'
                        : isTop3
                        ? 'border'
                        : 'bg-surface-muted text-text-secondary border-transparent hover:bg-slate-600'
                    }`}
                  >
                    {r}
                  </button>
                )
              })}
            </div>
          )}
        </div>
        )}
      </div>
      )}

      {/* Bus detail sheet — rendered outside the scroll container so it overlays everything */}
      <AnimatePresence>
        {(selectedArrival || (pickerArrivals && pickerArrivals.length >= 2)) &&
          stopDetail?.latitude != null &&
          stopDetail.longitude != null && (
            <BusDetailSheet
              key="bus-detail-sheet"
              arrival={selectedArrival}
              pickerArrivals={pickerArrivals}
              busPos={selectedArrival?.kapino ? (busByKapino.get(selectedArrival.kapino) ?? null) : null}
              busByKapino={busByKapino}
              orderedForColors={orderedForColors}
              stopLat={stopDetail.latitude}
              stopLon={stopDetail.longitude}
              stopName={stopName}
              routeRules={routeRules}
              isStaleArrivals={stale}
              onSelectFromPicker={(a) => {
                pendingRestoreBusRef.current = null
                setSelectedArrival(a)
              }}
              onBackToPicker={() => {
                pendingRestoreBusRef.current = null
                setSelectedArrival(null)
              }}
              onClose={handleCloseBusSheet}
            />
          )}
      </AnimatePresence>

      {/* Info Modal */}
      <AnimatePresence>
        {showInfo && (
          <TimestampInfoModal
            key="info-modal"
            onClose={() => setShowInfo(false)}
            onForceRefresh={() => { void forceRefreshArrivals() }}
            lastUpdated={lastUpdated}
            iettUpdatedAt={iettUpdatedAt}
            maxGpsTime={maxGpsTime}
            timestampMode={prefs.timestampMode}
          />
        )}
      </AnimatePresence>

      <StopInfoModal
        dcode={dcode!}
        isOpen={stopInfoModalOpen}
        onClose={() => setStopInfoModalOpen(false)}
      />
    </div>
  )
}
