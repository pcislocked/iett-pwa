import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { recordBundleTime } from '@/utils/timeSync'
import { loadSettings } from '@/utils/settings'
import {
  cancelStartupColdBatch,
  completeStartupColdBatch,
  dismissStartupColdBoot,
  isStartupAwaitingLateNearby,
  isStartupColdBootActive,
  notifyStartupDegraded,
  notifyStartupGovSlow,
  notifyStartupItem,
  notifyStartupLateNearbyReady,
  notifyStartupMeta,
  registerStartupColdBatches,
  type StartupTerminalDegradedReason,
} from '@/utils/startupTrace'
import {
  api,
  ApiHttpError,
  getConfiguredApiBase,
  type Amenities,
  type Arrival,
  type GlobalNotice,
  type HomeBundleRequest,
  type HomeBundleResponse,
  type HomeBundleStreamFrame,
  type HomeRouteBundleItem,
  type HomeStopBundleItem,
  type NearbyStop,
  type OfficialAnnouncementsResponse,
  type ServerTimeResponse,
} from '@/api/client'
import { consumeEarlyHomeBundle, discardEarlyHomeBundle } from '@/utils/earlyHomeBundle'

export interface UseHomeBundleOptions {
  /** Currently visible (viewport) stop codes to prioritize in stream batches. */
  stopCodes: string[]
  /** Currently visible (viewport) route codes to prioritize in stream batches. */
  routeCodes: string[]
  /** All stop codes rendered on Home (uncapped ownership to prevent off-screen legacy fan-out). */
  allStopCodes?: string[]
  /** All route codes rendered on Home (uncapped ownership to prevent off-screen legacy fan-out). */
  allRouteCodes?: string[]
  location: [number, number] | null
  /** True while geolocation is actively resolving after consent (GPS never blocks cold-start ready). */
  gpsLocating?: boolean
  enabled?: boolean
}

type TransportMode = 'stream' | 'bundle' | 'legacy'

const STOP_CODE_RE = /^\d{4,10}$/
const HOME_BUNDLE_STATE_KEY = ['home-bundle-v2-state'] as const
const MAX_STOPS_PER_BATCH = 20
const MAX_ROUTES_PER_BATCH = 10
const ROUTE_REFRESH_TTL_MS = 300_000
const ERROR_RETRY_BACKOFF_MS = 15_000
const UNSUPPORTED_STATUSES = new Set([404, 405, 501])
const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000

function isAbortErr(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === 'AbortError'
  )
}

function normalizeStops(codes: string[], maxCount: number = Infinity): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const c of codes) {
    if (typeof c !== 'string') continue
    const clean = c.trim()
    if (STOP_CODE_RE.test(clean) && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
    if (out.length >= maxCount) break
  }
  return out
}

function normalizeRoutes(codes: string[], maxCount: number = Infinity): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const r of codes) {
    if (typeof r !== 'string') continue
    const clean = r.trim().toUpperCase()
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
    if (out.length >= maxCount) break
  }
  return out
}

function getIstanbulDayInfo(nowMs: number): { dayKey: string; dayType: 'H' | 'C' | 'P'; minutesNow: number } {
  const tr = new Date(nowMs + ISTANBUL_OFFSET_MS)
  const day = tr.getUTCDay()
  const dayType: 'H' | 'C' | 'P' = day === 0 ? 'P' : day === 6 ? 'C' : 'H'
  const dayKey = `${tr.getUTCFullYear()}-${tr.getUTCMonth() + 1}-${tr.getUTCDate()}`
  const minutesNow = tr.getUTCHours() * 60 + tr.getUTCMinutes()
  return { dayKey, dayType, minutesNow }
}

const ROUTE_LITE_PER_DIRECTION = 6

function isRouteHorizonExpired(
  item: HomeRouteBundleItem | undefined,
  hydratedDayKey: string | undefined,
  nowMs: number,
): boolean {
  if (!item || item.error) return true
  const { dayKey, dayType, minutesNow } = getIstanbulDayInfo(nowMs)
  if (hydratedDayKey && hydratedDayKey !== dayKey) return true
  if (!item.schedule || item.schedule.length === 0) return false

  // Group per direction so 1-row evening fallback markers (D+G = 2 rows total) never trigger
  // 30s re-poll loops, while a saturated single direction (>=6 projected rows) still refreshes.
  const byDir = new Map<string, number[]>()
  for (const row of item.schedule) {
    if (row.day_type !== dayType) continue
    const [h, m] = row.departure_time.split(':').map(Number)
    if (!Number.isFinite(h) || !Number.isFinite(m)) continue
    const list = byDir.get(row.direction) ?? []
    list.push(h * 60 + m)
    byDir.set(row.direction, list)
  }
  if (byDir.size === 0) return true
  for (const minsList of byDir.values()) {
    if (minsList.length >= ROUTE_LITE_PER_DIRECTION) {
      const maxDep = Math.max(...minsList)
      if (minutesNow > maxDep) return true
    }
  }
  return false
}

function partitionBatches(stops: string[], routes: string[]): Array<{ stops: string[]; routes: string[] }> {
  const batches: Array<{ stops: string[]; routes: string[] }> = []
  let sIdx = 0
  let rIdx = 0
  while (sIdx < stops.length || rIdx < routes.length) {
    batches.push({
      stops: stops.slice(sIdx, sIdx + MAX_STOPS_PER_BATCH),
      routes: routes.slice(rIdx, rIdx + MAX_ROUTES_PER_BATCH),
    })
    sIdx += MAX_STOPS_PER_BATCH
    rIdx += MAX_ROUTES_PER_BATCH
  }
  return batches
}

interface HydratedBundleState {
  server_time: ServerTimeResponse | null
  stops: Record<string, HomeStopBundleItem>
  nearby: NearbyStop[]
  nearbyLoaded: boolean
  routes: Record<string, HomeRouteBundleItem>
  global_notices: GlobalNotice[]
  official_announcements: OfficialAnnouncementsResponse | null
}

interface CachedBundleSnapshot extends HydratedBundleState {
  _meta?: {
    stopHydratedAt: Record<string, number>
    routeHydratedAt: Record<string, number>
    routeHydratedDay: Record<string, string>
    lastFetchedLocKey: string | null
    nearbyCodes: string[]
  }
}

const EMPTY_STATE: HydratedBundleState = {
  server_time: null,
  stops: {},
  nearby: [],
  nearbyLoaded: false,
  routes: {},
  global_notices: [],
  official_announcements: null,
}

function normalizeHydratedAmenities(raw: unknown): Amenities | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const a = raw as Record<string, unknown>
  const knownKeys = ['usb', 'wifi', 'ac', 'accessible', 'bicycle'] as const
  const hasAnyValidField = knownKeys.some((k) => typeof a[k] === 'boolean')
  if (!hasAnyValidField) return null
  return {
    usb: typeof a.usb === 'boolean' ? a.usb : (a.usb === null ? null : undefined),
    wifi: typeof a.wifi === 'boolean' ? a.wifi : (a.wifi === null ? null : undefined),
    ac: typeof a.ac === 'boolean' ? a.ac : (a.ac === null ? null : undefined),
    accessible:
      typeof a.accessible === 'boolean'
        ? a.accessible
        : (a.accessible === null ? null : undefined),
    bicycle:
      typeof a.bicycle === 'boolean' ? a.bicycle : (a.bicycle === null ? null : undefined),
  }
}

function normalizeHydratedArrival(raw: unknown): Arrival | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  if (typeof item.route_code !== 'string') return null
  const pred = item.prediction_type
  return {
    route_code: item.route_code,
    destination: typeof item.destination === 'string' ? item.destination : '',
    eta_minutes: typeof item.eta_minutes === 'number' && Number.isFinite(item.eta_minutes) ? item.eta_minutes : null,
    eta_raw: typeof item.eta_raw === 'string' ? item.eta_raw : '',
    plate: typeof item.plate === 'string' ? item.plate : null,
    kapino: typeof item.kapino === 'string' ? item.kapino : null,
    lat: typeof item.lat === 'number' && Number.isFinite(item.lat) ? item.lat : null,
    lon: typeof item.lon === 'number' && Number.isFinite(item.lon) ? item.lon : null,
    speed_kmh: typeof item.speed_kmh === 'number' && Number.isFinite(item.speed_kmh) ? item.speed_kmh : null,
    last_seen_ts: typeof item.last_seen_ts === 'string' ? item.last_seen_ts : null,
    route_variant: typeof item.route_variant === 'string' ? item.route_variant : (item.route_variant === null ? null : undefined),
    prediction_type: pred === 'live' || pred === 'scheduled' ? pred : (pred === null ? null : undefined),
    stop_order: typeof item.stop_order === 'number' && Number.isFinite(item.stop_order) ? item.stop_order : (item.stop_order === null ? null : undefined),
    data_source:
      item.data_source === 'ntcapi_ybs' || item.data_source === 'iett_html'
        ? item.data_source
        : (item.data_source === null ? null : undefined),
    destination_is_directional:
      typeof item.destination_is_directional === 'boolean'
        ? item.destination_is_directional
        : (item.destination_is_directional === null ? null : undefined),
    amenities: normalizeHydratedAmenities(item.amenities),
  }
}

/**
 * Safely hydrate cached Home Bundle snapshots across schema versions (e.g. v0.5.2.3 snapshots
 * missing v0.5.3 Arrival fields and v0.5.3 snapshots containing route_variant, prediction_type,
 * stop_order, and amenities.bicycle).
 */
export function hydrateCachedHomeBundleSnapshot(
  raw: unknown,
  snapshotLocMatches: boolean,
): HydratedBundleState {
  if (!raw || typeof raw !== 'object') return EMPTY_STATE
  const snap = raw as Partial<CachedBundleSnapshot>

  const normalizedStops: Record<string, HomeStopBundleItem> = {}
  if (snap.stops && typeof snap.stops === 'object') {
    for (const [code, entry] of Object.entries(snap.stops)) {
      if (!entry || typeof entry !== 'object') continue
      const rawArrivals = Array.isArray(entry.arrivals) ? entry.arrivals : []
      const arrivals: Arrival[] = []
      for (const a of rawArrivals) {
        const norm = normalizeHydratedArrival(a)
        if (norm) arrivals.push(norm)
      }
      normalizedStops[code] = {
        detail: entry.detail ?? null,
        arrivals,
        arrivals_updated_at: entry.arrivals_updated_at ?? null,
        total_arrivals: typeof entry.total_arrivals === 'number' ? entry.total_arrivals : arrivals.length,
        error: entry.error ?? null,
      }
    }
  }

  const normalizedRoutes: Record<string, HomeRouteBundleItem> = {}
  if (snap.routes && typeof snap.routes === 'object') {
    for (const [code, entry] of Object.entries(snap.routes)) {
      if (!entry || typeof entry !== 'object') continue
      normalizedRoutes[code] = {
        metadata: Array.isArray(entry.metadata) ? entry.metadata : [],
        schedule: Array.isArray(entry.schedule) ? entry.schedule : [],
        error: entry.error ?? null,
      }
    }
  }

  return {
    server_time: snap.server_time ?? null,
    stops: normalizedStops,
    nearby: snapshotLocMatches && Array.isArray(snap.nearby) ? snap.nearby : [],
    nearbyLoaded: snapshotLocMatches ? Boolean(snap.nearbyLoaded) : false,
    routes: normalizedRoutes,
    global_notices: Array.isArray(snap.global_notices) ? snap.global_notices : [],
    official_announcements: snap.official_announcements ?? null,
  }
}

/**
 * Progressive viewport-bounded Home Bundle hook.
 *
 * - Primary transport: `POST /v1/home/bundle/stream` (NDJSON, line-by-line hydration).
 * - Automatic 2-tier fallback on older servers returning 404/405/501:
 *   `bundleStream` -> `POST /v1/home/bundle` -> legacy per-row fetching.
 * - Uncapped ownership (`requestedStopCodes`/`requestedRouteCodes`) guarantees off-screen rows
 *   never trigger legacy per-row fan-out; outgoing batches partition cleanly at 20 stops / 10 routes.
 * - GPS discovery commits only on successful metadata receipt, guards stale responses with a
 *   generation ID, and retries on periodic refresh after transient failures.
 * - Truncated streams (EOF without `done`) or timed-out rows preserve already-hydrated rows
 *   and leave missing/failed items eligible for bounded retry.
 */
export function useHomeBundle({
  stopCodes,
  routeCodes,
  allStopCodes,
  allRouteCodes,
  location,
  gpsLocating = false,
  enabled = true,
}: UseHomeBundleOptions) {
  const queryClient = useQueryClient()
  const canStream = typeof api.home?.bundleStream === 'function'
  const canBundle = typeof api.home?.bundle === 'function'

  const locKey = location ? `${location[0].toFixed(4)},${location[1].toFixed(4)}` : 'none'

  const initialSnapshot = useMemo(
    () => queryClient.getQueryData<CachedBundleSnapshot>(HOME_BUNDLE_STATE_KEY),
    [queryClient],
  )
  const snapshotLocMatches = Boolean(
    initialSnapshot?._meta?.lastFetchedLocKey &&
      initialSnapshot._meta.lastFetchedLocKey === locKey,
  )
  const [transport, setTransport] = useState<TransportMode>(() =>
    canStream ? 'stream' : canBundle ? 'bundle' : 'legacy',
  )
  const [state, setState] = useState<HydratedBundleState>(() =>
    hydrateCachedHomeBundleSnapshot(initialSnapshot, snapshotLocMatches),
  )
  const [inFlightCount, setInFlightCount] = useState(0)
  const [nearbyInFlight, setNearbyInFlight] = useState(false)
  const [bundleError, setBundleError] = useState<unknown>(null)

  const visibleStops = useMemo(() => normalizeStops(stopCodes), [stopCodes])
  const visibleRoutes = useMemo(() => normalizeRoutes(routeCodes), [routeCodes])
  // Uncapped ownership so 20+ favorites + pinned + recents never fall through to legacy fan-out.
  const scopeStops = useMemo(
    () => normalizeStops(allStopCodes ?? stopCodes),
    [allStopCodes, stopCodes],
  )
  const scopeRoutes = useMemo(
    () => normalizeRoutes(allRouteCodes ?? routeCodes),
    [allRouteCodes, routeCodes],
  )

  const active = enabled && transport !== 'legacy'
  const unsupported = transport === 'legacy'

  const refreshIntervalMs = useMemo(() => {
    const sec = loadSettings().refreshInterval
    return Math.max(5, sec) * 1000
  }, [])

  const mountedRef = useRef(true)
  const transportRef = useRef<TransportMode>(transport)
  transportRef.current = transport

  const stateRef = useRef<HydratedBundleState>(state)
  stateRef.current = state

  const gpsLocatingRef = useRef(gpsLocating)
  gpsLocatingRef.current = gpsLocating

  const separateNearbyInFlightRef = useRef(false)
  const hasAnyDataRef = useRef(false)

  const activeControllersRef = useRef<Set<AbortController>>(new Set())
  const stopHydratedAtRef = useRef<Record<string, number>>({
    ...(initialSnapshot?._meta?.stopHydratedAt ?? {}),
  })
  const routeHydratedAtRef = useRef<Record<string, number>>({
    ...(initialSnapshot?._meta?.routeHydratedAt ?? {}),
  })
  const routeHydratedDayRef = useRef<Record<string, string>>({
    ...(initialSnapshot?._meta?.routeHydratedDay ?? {}),
  })
  const inFlightStopsRef = useRef<Set<string>>(new Set())
  const inFlightRoutesRef = useRef<Set<string>>(new Set())
  const initialBootstrapDoneRef = useRef(Boolean(initialSnapshot?._meta))
  const lastFetchedLocKeyRef = useRef<string | null>(
    snapshotLocMatches ? (initialSnapshot?._meta?.lastFetchedLocKey ?? null) : null,
  )
  const inFlightLocKeyRef = useRef<string | null>(null)
  const failedLocKeyRef = useRef<string | null>(null)
  const gpsGenRef = useRef(0)
  const lastSeenLocKeyRef = useRef<string>(locKey)
  if (lastSeenLocKeyRef.current !== locKey) {
    lastSeenLocKeyRef.current = locKey
    failedLocKeyRef.current = null
    gpsGenRef.current += 1
  }
  const visibleStopsRef = useRef<string[]>(visibleStops)
  visibleStopsRef.current = visibleStops
  const visibleRoutesRef = useRef<string[]>(visibleRoutes)
  visibleRoutesRef.current = visibleRoutes
  const locationRef = useRef<[number, number] | null>(location)
  locationRef.current = location
  const locKeyRef = useRef<string>(locKey)
  locKeyRef.current = locKey
  const nearbyCodesRef = useRef<string[]>(
    snapshotLocMatches ? [...(initialSnapshot?._meta?.nearbyCodes ?? [])] : [],
  )

  // Invalidate stale nearby stops whenever the user moves to a different location
  // (preserves pinned/favorite stops and routes without skeleton flashes).
  useEffect(() => {
    if (lastFetchedLocKeyRef.current && lastFetchedLocKeyRef.current !== locKey) {
      nearbyCodesRef.current = []
      setState((prev) =>
        prev.nearby.length > 0 || prev.nearbyLoaded
          ? { ...prev, nearby: [], nearbyLoaded: false }
          : prev,
      )
    }
  }, [locKey])

  const abortAllActive = useCallback((): boolean => {
    const hadActive = activeControllersRef.current.size > 0
    for (const ctrl of activeControllersRef.current) {
      ctrl.abort()
    }
    activeControllersRef.current.clear()
    inFlightStopsRef.current.clear()
    inFlightRoutesRef.current.clear()
    return hadActive
  }, [])

  useEffect(() => {
    mountedRef.current = true
    if (!enabled) {
      discardEarlyHomeBundle()
    }
    if (initialSnapshot?._meta && isStartupColdBootActive()) {
      // Returning to Home with cached bundle data: dismiss any leftover cold-start state.
      discardEarlyHomeBundle()
      dismissStartupColdBoot()
    }
    return () => {
      mountedRef.current = false
      const hadActive = abortAllActive()
      if (typeof window !== 'undefined' && window.location?.pathname !== '/') {
        // Genuine SPA navigation away from Home mid-boot: close cold-start cleanly.
        discardEarlyHomeBundle()
        dismissStartupColdBoot()
      } else if (hadActive && !hasAnyDataRef.current) {
        // React StrictMode dev remount on '/': allow Remount 2 to run initial cold bootstrap.
        initialBootstrapDoneRef.current = false
      }
    }
  }, [abortAllActive, enabled, initialSnapshot])

  const applyLegacyBundleResponse = useCallback(
    (
      result: HomeBundleResponse,
      sentMs: number,
      hadLocation: boolean,
      targetLocKey: string | null,
      batchGpsGen: number,
    ) => {
      const now = Date.now()
      const { dayKey } = getIstanbulDayInfo(now)
      recordBundleTime(result.server_time?.timestamp_ms, sentMs, now)

      for (const [code, item] of Object.entries(result.stops ?? {})) {
        stopHydratedAtRef.current[code] = item.error
          ? now - refreshIntervalMs + ERROR_RETRY_BACKOFF_MS
          : now
      }
      for (const [code, item] of Object.entries(result.routes ?? {})) {
        routeHydratedAtRef.current[code] = item.error
          ? now - ROUTE_REFRESH_TTL_MS + ERROR_RETRY_BACKOFF_MS
          : now
        routeHydratedDayRef.current[code] = dayKey
      }

      const gpsStillCurrent = !hadLocation || batchGpsGen === gpsGenRef.current
      if (hadLocation && gpsStillCurrent && targetLocKey) {
        lastFetchedLocKeyRef.current = targetLocKey
      }
      const applyNearby = gpsStillCurrent && (hadLocation || (result.nearby && result.nearby.length > 0))
      if (applyNearby) {
        nearbyCodesRef.current = (result.nearby ?? []).map((s) => s.stop_code)
      }
      setState((prev) => ({
        server_time: result.server_time ?? prev.server_time,
        stops: { ...prev.stops, ...(result.stops ?? {}) },
        nearby: applyNearby ? (result.nearby ?? []) : prev.nearby,
        nearbyLoaded: prev.nearbyLoaded || applyNearby,
        routes: { ...prev.routes, ...(result.routes ?? {}) },
        global_notices: result.global_notices?.length ? result.global_notices : prev.global_notices,
        official_announcements:
          result.official_announcements !== undefined && result.official_announcements !== null
            ? result.official_announcements
            : prev.official_announcements,
      }))
    },
    [refreshIntervalMs],
  )

  const runBatch = useCallback(
    async (
      payload: HomeBundleRequest,
      opts: {
        isNearbyBatch?: boolean
        targetLocKey?: string | null
        gpsGen?: number
        isColdBatch?: boolean
      } = {},
    ): Promise<void> => {
      if (!enabled || transportRef.current === 'legacy') {
        if (opts.isColdBatch) cancelStartupColdBatch()
        return
      }

      const isColdBatch = Boolean(opts.isColdBatch)
      const isSeparateNearby = Boolean(opts.isNearbyBatch && !isColdBatch)
      let coldSettled = false
      const settleCold = (
        ok: boolean,
        extra?: {
          timedOut?: number
          fallbackToLegacy?: boolean
          degradedReason?: StartupTerminalDegradedReason
        },
      ) => {
        if (!isColdBatch || coldSettled) return
        coldSettled = true
        completeStartupColdBatch({
          ok,
          timedOut: extra?.timedOut,
          fallbackToLegacy: extra?.fallbackToLegacy,
          degradedReason: extra?.degradedReason,
          gpsStillLocating: gpsLocatingRef.current || separateNearbyInFlightRef.current,
        })
      }

      const controller = new AbortController()
      activeControllersRef.current.add(controller)
      for (const c of payload.stop_codes) inFlightStopsRef.current.add(c)
      for (const r of payload.route_codes ?? []) inFlightRoutesRef.current.add(r)

      setInFlightCount((n) => n + 1)
      if (isSeparateNearby) separateNearbyInFlightRef.current = true
      if (opts.isNearbyBatch) {
        setNearbyInFlight(true)
      }

      const adoptedEarly =
        isColdBatch && transportRef.current === 'stream' && canStream
          ? consumeEarlyHomeBundle(
              payload,
              typeof getConfiguredApiBase === 'function' ? getConfiguredApiBase() : '',
            )
          : null
      const sentMs = adoptedEarly ? adoptedEarly.sentWallMs : Date.now()
      const hadLocation = payload.lat != null && payload.lon != null
      const batchGpsGen = opts.gpsGen ?? gpsGenRef.current
      const targetLocKey = opts.targetLocKey ?? (hadLocation ? locKeyRef.current : null)
      if (hadLocation && targetLocKey) {
        inFlightLocKeyRef.current = targetLocKey
      }
      const currentMode = transportRef.current

      try {
        if (currentMode === 'stream' && canStream) {
          let sawDone = false
          let doneTimedOut = 0
          let receivedItems = 0
          let nearbyCountFromMeta = 0
          const receivedStops = new Set<string>()
          const receivedRoutes = new Set<string>()

          let pendingStopsPatch: Record<string, HomeStopBundleItem> | null = null
          let pendingRoutesPatch: Record<string, HomeRouteBundleItem> | null = null
          let hasPendingOfficial = false
          let pendingOfficialPatch: OfficialAnnouncementsResponse | null = null
          let flushHandle: number | null = null
          let flushIsRaf = false

          const cancelScheduledFlush = () => {
            if (flushHandle === null) return
            if (flushIsRaf && typeof cancelAnimationFrame === 'function') {
              cancelAnimationFrame(flushHandle)
            } else {
              clearTimeout(flushHandle)
            }
            flushHandle = null
            flushIsRaf = false
          }

          const flushPendingFrames = () => {
            cancelScheduledFlush()
            if (!pendingStopsPatch && !pendingRoutesPatch && !hasPendingOfficial) return
            if (!mountedRef.current || controller.signal.aborted) {
              pendingStopsPatch = null
              pendingRoutesPatch = null
              hasPendingOfficial = false
              pendingOfficialPatch = null
              return
            }
            const stopsPatch = pendingStopsPatch
            const routesPatch = pendingRoutesPatch
            const applyOfficial = hasPendingOfficial
            const officialPatch = pendingOfficialPatch
            pendingStopsPatch = null
            pendingRoutesPatch = null
            hasPendingOfficial = false
            pendingOfficialPatch = null
            setState((prev) => ({
              ...prev,
              stops: stopsPatch ? { ...prev.stops, ...stopsPatch } : prev.stops,
              routes: routesPatch ? { ...prev.routes, ...routesPatch } : prev.routes,
              official_announcements:
                applyOfficial && officialPatch != null ? officialPatch : prev.official_announcements,
            }))
          }

          const scheduleFrameFlush = () => {
            if (flushHandle !== null) return
            const useRaf =
              typeof requestAnimationFrame === 'function' &&
              (typeof document === 'undefined' || document.visibilityState !== 'hidden')
            if (useRaf) {
              flushIsRaf = true
              flushHandle = requestAnimationFrame(() => {
                flushHandle = null
                flushIsRaf = false
                flushPendingFrames()
              })
            } else {
              flushIsRaf = false
              flushHandle = window.setTimeout(() => {
                flushHandle = null
                flushPendingFrames()
              }, 16)
            }
          }

          const handleFrame = (frame: HomeBundleStreamFrame) => {
            if (!mountedRef.current || controller.signal.aborted) return
            const now = Date.now()
            if (frame.type === 'meta') {
              recordBundleTime(frame.server_time?.timestamp_ms, sentMs, now)
              const gpsStillCurrent = !hadLocation || batchGpsGen === gpsGenRef.current
              if (hadLocation && gpsStillCurrent && targetLocKey) {
                lastFetchedLocKeyRef.current = targetLocKey
                failedLocKeyRef.current = null
              }
              const applyNearby =
                gpsStillCurrent && (hadLocation || (frame.nearby && frame.nearby.length > 0))
              if (applyNearby) {
                const codes = (frame.nearby ?? []).map((s) => s.stop_code)
                nearbyCodesRef.current = codes
                nearbyCountFromMeta = codes.length
              }
              if (isColdBatch) {
                notifyStartupMeta(applyNearby ? nearbyCodesRef.current : [])
              }
              setState((prev) => ({
                ...prev,
                server_time: frame.server_time ?? prev.server_time,
                nearby: applyNearby ? (frame.nearby ?? []) : prev.nearby,
                nearbyLoaded: prev.nearbyLoaded || applyNearby,
                global_notices:
                  payload.include_global_notices && frame.global_notices
                    ? frame.global_notices
                    : prev.global_notices,
              }))
            } else if (frame.type === 'stop') {
              receivedItems += 1
              receivedStops.add(frame.code)
              if (isColdBatch) {
                notifyStartupItem('stop', frame.code, Boolean(frame.data?.error))
              }
              stopHydratedAtRef.current[frame.code] = frame.data?.error
                ? now - refreshIntervalMs + ERROR_RETRY_BACKOFF_MS
                : now
              if (!pendingStopsPatch) pendingStopsPatch = {}
              pendingStopsPatch[frame.code] = frame.data
              scheduleFrameFlush()
            } else if (frame.type === 'route') {
              receivedItems += 1
              receivedRoutes.add(frame.code)
              if (isColdBatch) {
                notifyStartupItem('route', frame.code, Boolean(frame.data?.error))
              }
              const { dayKey } = getIstanbulDayInfo(now)
              routeHydratedAtRef.current[frame.code] = frame.data?.error
                ? now - ROUTE_REFRESH_TTL_MS + ERROR_RETRY_BACKOFF_MS
                : now
              routeHydratedDayRef.current[frame.code] = dayKey
              if (!pendingRoutesPatch) pendingRoutesPatch = {}
              pendingRoutesPatch[frame.code] = frame.data
              scheduleFrameFlush()
            } else if (frame.type === 'official') {
              hasPendingOfficial = true
              pendingOfficialPatch = frame.data ?? null
              scheduleFrameFlush()
            } else if (frame.type === 'done') {
              sawDone = true
              doneTimedOut = frame.timed_out ?? 0
              flushPendingFrames()
            }
          }

          try {
            if (adoptedEarly) {
              await api.home.bundleStream(
                payload,
                handleFrame,
                { signal: controller.signal },
                isColdBatch
                  ? (headers) => {
                      if (headers.get('X-IETT-Gov-State') === 'cooldown') {
                        notifyStartupGovSlow()
                      }
                    }
                  : undefined,
                adoptedEarly,
              )
            } else {
              await api.home.bundleStream(
                payload,
                handleFrame,
                { signal: controller.signal },
                isColdBatch
                  ? (headers) => {
                      if (headers.get('X-IETT-Gov-State') === 'cooldown') {
                        notifyStartupGovSlow()
                      }
                    }
                  : undefined,
              )
            }
          } finally {
            flushPendingFrames()
          }
          if (mountedRef.current && !controller.signal.aborted) {
            if (!sawDone || doneTimedOut > 0) {
              // Apply bounded retry backoff to omitted/timed-out codes so scroll ticks don't
              // hammer the backend every 60ms, while manual refetch() stays instant.
              const now = Date.now()
              for (const c of payload.stop_codes) {
                if (!receivedStops.has(c)) {
                  stopHydratedAtRef.current[c] = now - refreshIntervalMs + ERROR_RETRY_BACKOFF_MS
                }
              }
              for (const r of payload.route_codes ?? []) {
                if (!receivedRoutes.has(r)) {
                  routeHydratedAtRef.current[r] = now - ROUTE_REFRESH_TTL_MS + ERROR_RETRY_BACKOFF_MS
                }
              }
            }
            if (!sawDone) {
              if (isColdBatch) notifyStartupDegraded('truncated')
              const expected = payload.stop_codes.length + (payload.route_codes?.length ?? 0)
              const missing = Math.max(0, expected - receivedItems)
              if (receivedItems === 0 && expected > 0) {
                setBundleError(new Error('Stream ended unexpectedly before completion'))
                settleCold(false, { degradedReason: 'truncated' })
              } else {
                settleCold(true, { timedOut: missing || 1, degradedReason: 'truncated' })
              }
              if (
                opts.isNearbyBatch &&
                !isColdBatch &&
                nearbyCountFromMeta > 0 &&
                isStartupAwaitingLateNearby()
              ) {
                notifyStartupLateNearbyReady(nearbyCountFromMeta)
              }
            } else if (doneTimedOut > 0 && receivedItems === 0) {
              setBundleError(new Error('Bundle stream timed out'))
              settleCold(true, { timedOut: doneTimedOut })
            } else {
              setBundleError(null)
              settleCold(true, { timedOut: doneTimedOut })
              if (opts.isNearbyBatch && !isColdBatch && isStartupAwaitingLateNearby()) {
                notifyStartupLateNearbyReady(nearbyCountFromMeta)
              }
            }
          }
          return
        }

        if (canBundle) {
          const result = await api.home.bundle(payload, { signal: controller.signal })
          if (mountedRef.current && !controller.signal.aborted) {
            applyLegacyBundleResponse(result, sentMs, hadLocation, targetLocKey, batchGpsGen)
            if (isColdBatch) {
              for (const [code, item] of Object.entries(result.stops ?? {})) {
                notifyStartupItem('stop', code, Boolean(item.error))
              }
              for (const [code, item] of Object.entries(result.routes ?? {})) {
                notifyStartupItem('route', code, Boolean(item.error))
              }
            }
            setBundleError(null)
            settleCold(true)
            if (opts.isNearbyBatch && !isColdBatch && isStartupAwaitingLateNearby()) {
              notifyStartupLateNearbyReady((result.nearby ?? []).length)
            }
          }
        }
      } catch (err) {
        if (!mountedRef.current || controller.signal.aborted || isAbortErr(err)) {
          return
        }
        if (err instanceof ApiHttpError && UNSUPPORTED_STATUSES.has(err.status)) {
          if (currentMode === 'stream' && canBundle) {
            // Automatic Tier-1 fallback: older v0.5.1 backend -> POST /v1/home/bundle
            if (isColdBatch) notifyStartupDegraded('fallback-bundle')
            transportRef.current = 'bundle'
            setTransport('bundle')
            try {
              const fallbackRes = await api.home.bundle(payload, { signal: controller.signal })
              if (mountedRef.current && !controller.signal.aborted) {
                applyLegacyBundleResponse(
                  fallbackRes,
                  Date.now(),
                  hadLocation,
                  targetLocKey,
                  batchGpsGen,
                )
                if (isColdBatch) {
                  for (const [code, item] of Object.entries(fallbackRes.stops ?? {})) {
                    notifyStartupItem('stop', code, Boolean(item.error))
                  }
                  for (const [code, item] of Object.entries(fallbackRes.routes ?? {})) {
                    notifyStartupItem('route', code, Boolean(item.error))
                  }
                }
                setBundleError(null)
                settleCold(true)
                if (opts.isNearbyBatch && !isColdBatch && isStartupAwaitingLateNearby()) {
                  notifyStartupLateNearbyReady((fallbackRes.nearby ?? []).length)
                }
              }
              return
            } catch (bundleErr) {
              if (!mountedRef.current || controller.signal.aborted || isAbortErr(bundleErr)) {
                return
              }
              if (bundleErr instanceof ApiHttpError && UNSUPPORTED_STATUSES.has(bundleErr.status)) {
                // Automatic Tier-2 fallback: pre-v0.5.1 backend -> legacy per-row fetching
                if (isColdBatch) notifyStartupDegraded('fallback-legacy')
                transportRef.current = 'legacy'
                setTransport('legacy')
                setBundleError(null)
                settleCold(true, { fallbackToLegacy: true, degradedReason: 'fallback-legacy' })
                return
              }
              setBundleError(bundleErr)
              settleCold(false)
              return
            }
          }
          // Already on bundle mode and got 404/405/501 -> legacy per-row mode
          if (isColdBatch) notifyStartupDegraded('fallback-legacy')
          transportRef.current = 'legacy'
          setTransport('legacy')
          setBundleError(null)
          settleCold(true, { fallbackToLegacy: true, degradedReason: 'fallback-legacy' })
          return
        }
        // Transient error (429 / 503 / network): do NOT switch to legacy fan-out, and stamp
        // bounded retry backoff so scroll events don't immediately re-fire failed codes.
        let degradedReason: StartupTerminalDegradedReason | undefined
        if (isColdBatch && err instanceof ApiHttpError) {
          if (err.status === 429) {
            degradedReason = 'rate-limited'
            notifyStartupDegraded('rate-limited')
          } else if (err.status === 503 || err.headers?.get('X-IETT-Stream-Busy') === '1') {
            degradedReason = 'busy'
            notifyStartupDegraded('busy')
          }
        }
        const errNow = Date.now()
        for (const c of payload.stop_codes) {
          stopHydratedAtRef.current[c] = errNow - refreshIntervalMs + ERROR_RETRY_BACKOFF_MS
        }
        for (const r of payload.route_codes ?? []) {
          routeHydratedAtRef.current[r] = errNow - ROUTE_REFRESH_TTL_MS + ERROR_RETRY_BACKOFF_MS
        }
        if (hadLocation && targetLocKey) {
          failedLocKeyRef.current = targetLocKey
        }
        setBundleError(err)
        settleCold(false, { degradedReason })
      } finally {
        if (isColdBatch && !coldSettled) {
          cancelStartupColdBatch()
        }
        activeControllersRef.current.delete(controller)
        if (hadLocation && targetLocKey && inFlightLocKeyRef.current === targetLocKey) {
          inFlightLocKeyRef.current = null
        }
        for (const c of payload.stop_codes) inFlightStopsRef.current.delete(c)
        for (const r of payload.route_codes ?? []) inFlightRoutesRef.current.delete(r)
        if (isSeparateNearby) {
          separateNearbyInFlightRef.current = false
        }
        if (mountedRef.current) {
          setInFlightCount((n) => Math.max(0, n - 1))
          if (opts.isNearbyBatch) setNearbyInFlight(false)
        }
      }
    },
    [enabled, canStream, canBundle, refreshIntervalMs, applyLegacyBundleResponse],
  )

  // ── Effect 1: Initial viewport load + incremental scroll delta batches ────
  useEffect(() => {
    if (!active) return
    const now = Date.now()

    const missingStops = visibleStops.filter((code) => {
      if (inFlightStopsRef.current.has(code)) return false
      const ts = stopHydratedAtRef.current[code]
      return ts === undefined || now - ts >= refreshIntervalMs
    })
    const missingRoutes = visibleRoutes.filter((code) => {
      if (inFlightRoutesRef.current.has(code)) return false
      const ts = routeHydratedAtRef.current[code]
      if (ts === undefined || now - ts >= ROUTE_REFRESH_TTL_MS) return true
      return isRouteHorizonExpired(stateRef.current.routes[code], routeHydratedDayRef.current[code], now)
    })

    const isInitial = !initialBootstrapDoneRef.current
    if (!isInitial && missingStops.length === 0 && missingRoutes.length === 0) {
      return
    }

    if (isInitial) {
      initialBootstrapDoneRef.current = true
    }

    const loc = locationRef.current
    const curLocKey = locKeyRef.current
    const curGpsGen = gpsGenRef.current
    const batches = partitionBatches(missingStops, missingRoutes)
    if (batches.length === 0 && isInitial) {
      batches.push({ stops: [], routes: [] })
    }

    const trackedCold =
      isInitial && isStartupColdBootActive()
        ? registerStartupColdBatches({
            stopCodes: missingStops,
            routeCodes: missingRoutes,
            batchCount: batches.length,
          })
        : false

    batches.forEach((batch, idx) => {
      const first = isInitial && idx === 0
      const payload: HomeBundleRequest = {
        stop_codes: batch.stops,
        route_codes: batch.routes,
        lat: first && loc ? loc[0] : null,
        lon: first && loc ? loc[1] : null,
        radius_m: 500,
        nearby_limit: 5,
        include_nearby_arrivals: first && loc !== null,
        include_global_notices: first,
        include_official_announcements: first,
      }
      void runBatch(payload, {
        isNearbyBatch: first && loc !== null,
        targetLocKey: first && loc ? curLocKey : null,
        gpsGen: curGpsGen,
        isColdBatch: trackedCold,
      })
    })
  }, [active, visibleStops, visibleRoutes, locKey, refreshIntervalMs, runBatch])

  // ── Effect 2: Non-destructive GPS location delta (preserves existing rows) ─
  useEffect(() => {
    if (!active || !initialBootstrapDoneRef.current) return
    if (
      !location ||
      locKey === lastFetchedLocKeyRef.current ||
      locKey === inFlightLocKeyRef.current ||
      locKey === failedLocKeyRef.current
    ) {
      return
    }

    const curGpsGen = gpsGenRef.current
    const alreadyKnown = Array.from(
      new Set([...inFlightStopsRef.current, ...Object.keys(stopHydratedAtRef.current)]),
    ).slice(0, 25)
    const payload: HomeBundleRequest = {
      stop_codes: [],
      route_codes: [],
      exclude_stop_codes: alreadyKnown,
      lat: location[0],
      lon: location[1],
      radius_m: 500,
      nearby_limit: 5,
      include_nearby_arrivals: true,
      include_global_notices: false,
      include_official_announcements: false,
    }
    // GPS nearby delta NEVER joins activeColdBatches so it cannot block ready / inflate readyMs.
    // If initial cold-start finished with gpsDelayed=true, completion triggers one late-nearby notice.
    void runBatch(payload, {
      isNearbyBatch: true,
      targetLocKey: locKey,
      gpsGen: curGpsGen,
      isColdBatch: false,
    })
  }, [active, location, locKey, runBatch])

  // ── Effect 3: Periodic cache-first refresh of currently visible rows only ──
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return
      }
      const now = Date.now()
      const currentStops = normalizeStops(
        [...visibleStopsRef.current, ...nearbyCodesRef.current.slice(0, 5)],
      ).filter((c) => !inFlightStopsRef.current.has(c))
      const staleRoutes = visibleRoutesRef.current.filter((r) => {
        if (inFlightRoutesRef.current.has(r)) return false
        const ts = routeHydratedAtRef.current[r]
        if (ts === undefined || now - ts >= ROUTE_REFRESH_TTL_MS) return true
        return isRouteHorizonExpired(stateRef.current.routes[r], routeHydratedDayRef.current[r], now)
      })
      const loc = locationRef.current
      const curLocKey = locKeyRef.current
      const needsGpsRetry = loc !== null && lastFetchedLocKeyRef.current !== curLocKey

      if (currentStops.length === 0 && staleRoutes.length === 0 && !needsGpsRetry) return

      const batches = partitionBatches(currentStops, staleRoutes)
      if (batches.length === 0 && needsGpsRetry) {
        batches.push({ stops: [], routes: [] })
      }
      const curGpsGen = gpsGenRef.current
      batches.forEach((batch, idx) => {
        const first = idx === 0
        const payload: HomeBundleRequest = {
          stop_codes: batch.stops,
          route_codes: batch.routes,
          lat: first && needsGpsRetry && loc ? loc[0] : null,
          lon: first && needsGpsRetry && loc ? loc[1] : null,
          radius_m: 500,
          nearby_limit: 5,
          include_nearby_arrivals: first && needsGpsRetry,
          include_global_notices: first,
          include_official_announcements: false,
        }
        void runBatch(payload, {
          isNearbyBatch: first && needsGpsRetry,
          targetLocKey: first && needsGpsRetry ? curLocKey : null,
          gpsGen: curGpsGen,
        })
      })
    }, refreshIntervalMs)
    return () => clearInterval(timer)
  }, [active, refreshIntervalMs, runBatch])

  const refetch = useCallback(async () => {
    if (!active) return
    const loc = locationRef.current
    const curLocKey = locKeyRef.current
    const curGpsGen = gpsGenRef.current
    const stopsToFetch = normalizeStops(
      [...visibleStopsRef.current, ...nearbyCodesRef.current.slice(0, 5)],
    )
    const batches = partitionBatches(stopsToFetch, visibleRoutesRef.current)
    if (batches.length === 0) {
      batches.push({ stops: [], routes: [] })
    }
    await Promise.all(
      batches.map((batch, idx) => {
        const first = idx === 0
        const payload: HomeBundleRequest = {
          stop_codes: batch.stops,
          route_codes: batch.routes,
          lat: first && loc ? loc[0] : null,
          lon: first && loc ? loc[1] : null,
          radius_m: 500,
          nearby_limit: 5,
          include_nearby_arrivals: first && loc !== null,
          include_global_notices: first,
          include_official_announcements: first,
        }
        return runBatch(payload, {
          isNearbyBatch: first && loc !== null,
          targetLocKey: first && loc ? curLocKey : null,
          gpsGen: curGpsGen,
        })
      }),
    )
  }, [active, runBatch])

  const hasAnyData =
    state.server_time !== null ||
    Object.keys(state.stops).length > 0 ||
    Object.keys(state.routes).length > 0 ||
    state.nearbyLoaded
  hasAnyDataRef.current = hasAnyData

  useEffect(() => {
    if (hasAnyData && !unsupported) {
      const snapshot: CachedBundleSnapshot = {
        ...state,
        _meta: {
          stopHydratedAt: { ...stopHydratedAtRef.current },
          routeHydratedAt: { ...routeHydratedAtRef.current },
          routeHydratedDay: { ...routeHydratedDayRef.current },
          lastFetchedLocKey: lastFetchedLocKeyRef.current,
          nearbyCodes: [...nearbyCodesRef.current],
        },
      }
      queryClient.setQueryData(HOME_BUNDLE_STATE_KEY, snapshot)
    }
  }, [hasAnyData, unsupported, state, queryClient])

  const allManagedStopCodes = useMemo(
    () => normalizeStops([...scopeStops, ...state.nearby.map((s) => s.stop_code)]),
    [scopeStops, state.nearby],
  )

  const bundle: HomeBundleResponse | null = useMemo(() => {
    if (unsupported || !hasAnyData) return null
    return {
      server_time: state.server_time ?? {
        status: 'ok',
        iso: '',
        time: '',
        timestamp: Date.now() / 1000,
        timezone: 'Europe/Istanbul',
      },
      stops: state.stops,
      nearby: state.nearby,
      routes: state.routes,
      global_notices: state.global_notices,
      official_announcements: state.official_announcements,
    }
  }, [unsupported, hasAnyData, state])

  return {
    bundle,
    bundleActive: active,
    bundleLoading: active && inFlightCount > 0 && !hasAnyData,
    bundleStreaming: active && inFlightCount > 0,
    nearbyStreaming: active && nearbyInFlight && !state.nearbyLoaded,
    bundleError,
    unsupported,
    transport,
    requestedStopCodes: allManagedStopCodes,
    requestedRouteCodes: scopeRoutes,
    refetch,
  }
}
