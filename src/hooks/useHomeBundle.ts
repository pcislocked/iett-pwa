import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { recordBundleTime } from '@/utils/timeSync'
import { loadSettings } from '@/utils/settings'
import {
  api,
  ApiHttpError,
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
  enabled?: boolean
}

type TransportMode = 'stream' | 'bundle' | 'legacy'

const STOP_CODE_RE = /^\d{4,10}$/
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

function isRouteHorizonExpired(
  item: HomeRouteBundleItem | undefined,
  hydratedDayKey: string | undefined,
  nowMs: number,
): boolean {
  if (!item || item.error) return true
  const { dayKey, dayType, minutesNow } = getIstanbulDayInfo(nowMs)
  if (hydratedDayKey && hydratedDayKey !== dayKey) return true
  if (!item.schedule || item.schedule.length === 0) return false
  // Refresh early if the slim projected horizon has no remaining departures today (and service isn't over).
  const todayRows = item.schedule.filter((r) => r.day_type === dayType)
  if (todayRows.length === 0) return true
  let maxDep = -1
  for (const row of todayRows) {
    const [h, m] = row.departure_time.split(':').map(Number)
    if (Number.isFinite(h) && Number.isFinite(m)) {
      const mins = h * 60 + m
      if (mins > maxDep) maxDep = mins
    }
  }
  // If we still have >=2 projected rows and the latest one has passed, refresh to pull the next window.
  return todayRows.length >= 2 && maxDep >= 0 && minutesNow > maxDep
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

const EMPTY_STATE: HydratedBundleState = {
  server_time: null,
  stops: {},
  nearby: [],
  nearbyLoaded: false,
  routes: {},
  global_notices: [],
  official_announcements: null,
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
  enabled = true,
}: UseHomeBundleOptions) {
  const canStream = typeof api.home?.bundleStream === 'function'
  const canBundle = typeof api.home?.bundle === 'function'

  const [transport, setTransport] = useState<TransportMode>(() =>
    canStream ? 'stream' : canBundle ? 'bundle' : 'legacy',
  )
  const [state, setState] = useState<HydratedBundleState>(EMPTY_STATE)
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

  const locKey = location ? `${location[0].toFixed(4)},${location[1].toFixed(4)}` : 'none'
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

  const activeControllersRef = useRef<Set<AbortController>>(new Set())
  const stopHydratedAtRef = useRef<Record<string, number>>({})
  const routeHydratedAtRef = useRef<Record<string, number>>({})
  const routeHydratedDayRef = useRef<Record<string, string>>({})
  const inFlightStopsRef = useRef<Set<string>>(new Set())
  const inFlightRoutesRef = useRef<Set<string>>(new Set())
  const initialBootstrapDoneRef = useRef(false)
  const lastFetchedLocKeyRef = useRef<string | null>(null)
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
  const nearbyCodesRef = useRef<string[]>([])

  const abortAllActive = useCallback(() => {
    for (const ctrl of activeControllersRef.current) {
      ctrl.abort()
    }
    activeControllersRef.current.clear()
    inFlightStopsRef.current.clear()
    inFlightRoutesRef.current.clear()
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortAllActive()
    }
  }, [abortAllActive])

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
      opts: { isNearbyBatch?: boolean; targetLocKey?: string | null; gpsGen?: number } = {},
    ): Promise<void> => {
      if (!enabled || transportRef.current === 'legacy') return

      const controller = new AbortController()
      activeControllersRef.current.add(controller)
      for (const c of payload.stop_codes) inFlightStopsRef.current.add(c)
      for (const r of payload.route_codes ?? []) inFlightRoutesRef.current.add(r)

      setInFlightCount((n) => n + 1)
      if (opts.isNearbyBatch) setNearbyInFlight(true)

      const sentMs = Date.now()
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
                nearbyCodesRef.current = (frame.nearby ?? []).map((s) => s.stop_code)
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
              stopHydratedAtRef.current[frame.code] = frame.data?.error
                ? now - refreshIntervalMs + ERROR_RETRY_BACKOFF_MS
                : now
              setState((prev) => ({
                ...prev,
                stops: { ...prev.stops, [frame.code]: frame.data },
              }))
            } else if (frame.type === 'route') {
              receivedItems += 1
              const { dayKey } = getIstanbulDayInfo(now)
              routeHydratedAtRef.current[frame.code] = frame.data?.error
                ? now - ROUTE_REFRESH_TTL_MS + ERROR_RETRY_BACKOFF_MS
                : now
              routeHydratedDayRef.current[frame.code] = dayKey
              setState((prev) => ({
                ...prev,
                routes: { ...prev.routes, [frame.code]: frame.data },
              }))
            } else if (frame.type === 'official') {
              setState((prev) => ({
                ...prev,
                official_announcements: frame.data ?? prev.official_announcements,
              }))
            } else if (frame.type === 'done') {
              sawDone = true
              doneTimedOut = frame.timed_out ?? 0
            }
          }

          await api.home.bundleStream(payload, handleFrame, { signal: controller.signal })
          if (mountedRef.current && !controller.signal.aborted) {
            if (!sawDone) {
              // Truncated stream (EOF before terminal `done` frame): keep received rows,
              // leave missing codes unhydrated for retry, and surface error if nothing succeeded.
              if (receivedItems === 0 && (payload.stop_codes.length > 0 || (payload.route_codes?.length ?? 0) > 0)) {
                setBundleError(new Error('Stream ended unexpectedly before completion'))
              }
            } else if (doneTimedOut > 0 && receivedItems === 0) {
              setBundleError(new Error('Bundle stream timed out'))
            } else {
              setBundleError(null)
            }
          }
          return
        }

        if (canBundle) {
          const result = await api.home.bundle(payload, { signal: controller.signal })
          if (mountedRef.current && !controller.signal.aborted) {
            applyLegacyBundleResponse(result, sentMs, hadLocation, targetLocKey, batchGpsGen)
            setBundleError(null)
          }
        }
      } catch (err) {
        if (!mountedRef.current || controller.signal.aborted || isAbortErr(err)) {
          return
        }
        if (err instanceof ApiHttpError && UNSUPPORTED_STATUSES.has(err.status)) {
          if (currentMode === 'stream' && canBundle) {
            // Automatic Tier-1 fallback: older v0.5.1 backend -> POST /v1/home/bundle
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
                setBundleError(null)
              }
              return
            } catch (bundleErr) {
              if (!mountedRef.current || controller.signal.aborted || isAbortErr(bundleErr)) {
                return
              }
              if (bundleErr instanceof ApiHttpError && UNSUPPORTED_STATUSES.has(bundleErr.status)) {
                // Automatic Tier-2 fallback: pre-v0.5.1 backend -> legacy per-row fetching
                transportRef.current = 'legacy'
                setTransport('legacy')
                setBundleError(null)
                return
              }
              setBundleError(bundleErr)
              return
            }
          }
          // Already on bundle mode and got 404/405/501 -> legacy per-row mode
          transportRef.current = 'legacy'
          setTransport('legacy')
          setBundleError(null)
          return
        }
        // Transient error (429 / 503 / network): do NOT switch to legacy fan-out!
        if (hadLocation && targetLocKey) {
          failedLocKeyRef.current = targetLocKey
        }
        setBundleError(err)
      } finally {
        activeControllersRef.current.delete(controller)
        if (hadLocation && targetLocKey && inFlightLocKeyRef.current === targetLocKey) {
          inFlightLocKeyRef.current = null
        }
        for (const c of payload.stop_codes) inFlightStopsRef.current.delete(c)
        for (const r of payload.route_codes ?? []) inFlightRoutesRef.current.delete(r)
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
    const alreadyHydrated = Object.keys(stopHydratedAtRef.current).slice(0, 25)
    const payload: HomeBundleRequest = {
      stop_codes: [],
      route_codes: [],
      exclude_stop_codes: alreadyHydrated,
      lat: location[0],
      lon: location[1],
      radius_m: 500,
      nearby_limit: 5,
      include_nearby_arrivals: true,
      include_global_notices: false,
      include_official_announcements: false,
    }
    void runBatch(payload, {
      isNearbyBatch: true,
      targetLocKey: locKey,
      gpsGen: curGpsGen,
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
    requestedStopCodes: scopeStops,
    requestedRouteCodes: scopeRoutes,
    refetch,
  }
}
