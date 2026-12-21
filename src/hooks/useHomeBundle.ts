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
  /** All stop codes rendered on Home (used to suppress legacy fan-out on off-screen rows). */
  allStopCodes?: string[]
  /** All route codes rendered on Home (used to suppress legacy fan-out on off-screen rows). */
  allRouteCodes?: string[]
  location: [number, number] | null
  enabled?: boolean
}

type TransportMode = 'stream' | 'bundle' | 'legacy'

const STOP_CODE_RE = /^\d{4,10}$/
const ROUTE_REFRESH_TTL_MS = 300_000
const UNSUPPORTED_STATUSES = new Set([404, 405, 501])

function isAbortErr(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === 'AbortError'
  )
}

function normalizeStops(codes: string[], maxCount: number = 20): string[] {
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

function normalizeRoutes(codes: string[], maxCount: number = 10): string[] {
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
 * - Transient 429/503/network errors never trigger per-row fan-out and preserve already-rendered rows.
 * - GPS resolution merges nearby stops without wiping already-hydrated rows.
 * - Periodic refresh uses `loadSettings().refreshInterval` (default 30s) and refreshes visible rows only.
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

  const visibleStops = useMemo(() => normalizeStops(stopCodes, 20), [stopCodes])
  const visibleRoutes = useMemo(() => normalizeRoutes(routeCodes, 10), [routeCodes])
  const scopeStops = useMemo(
    () => normalizeStops(allStopCodes ?? stopCodes, 25),
    [allStopCodes, stopCodes],
  )
  const scopeRoutes = useMemo(
    () => normalizeRoutes(allRouteCodes ?? routeCodes, 10),
    [allRouteCodes, routeCodes],
  )

  const locKey = location ? `${location[0].toFixed(4)},${location[1].toFixed(4)}` : 'none'
  const active = enabled && transport !== 'legacy'
  const unsupported = transport === 'legacy'

  const refreshIntervalMs = useMemo(() => {
    const sec = loadSettings().refreshInterval
    return Math.max(5, sec) * 1000
  }, [])

  // Mutable refs for incremental delta coordination without stale closures
  const mountedRef = useRef(true)
  const transportRef = useRef<TransportMode>(transport)
  transportRef.current = transport

  const activeControllersRef = useRef<Set<AbortController>>(new Set())
  const stopHydratedAtRef = useRef<Record<string, number>>({})
  const routeHydratedAtRef = useRef<Record<string, number>>({})
  const inFlightStopsRef = useRef<Set<string>>(new Set())
  const inFlightRoutesRef = useRef<Set<string>>(new Set())
  const initialBootstrapDoneRef = useRef(false)
  const lastFetchedLocKeyRef = useRef<string | null>(null)
  const visibleStopsRef = useRef<string[]>(visibleStops)
  visibleStopsRef.current = visibleStops
  const visibleRoutesRef = useRef<string[]>(visibleRoutes)
  visibleRoutesRef.current = visibleRoutes
  const locationRef = useRef<[number, number] | null>(location)
  locationRef.current = location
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
    (result: HomeBundleResponse, sentMs: number, hadLocation: boolean) => {
      const now = Date.now()
      recordBundleTime(result.server_time?.timestamp_ms, sentMs, now)
      for (const code of Object.keys(result.stops ?? {})) {
        stopHydratedAtRef.current[code] = now
      }
      for (const code of Object.keys(result.routes ?? {})) {
        routeHydratedAtRef.current[code] = now
      }
      if (hadLocation || (result.nearby && result.nearby.length > 0)) {
        nearbyCodesRef.current = (result.nearby ?? []).map((s) => s.stop_code)
      }
      setState((prev) => ({
        server_time: result.server_time ?? prev.server_time,
        stops: { ...prev.stops, ...(result.stops ?? {}) },
        nearby: hadLocation || (result.nearby && result.nearby.length > 0)
          ? (result.nearby ?? [])
          : prev.nearby,
        nearbyLoaded: prev.nearbyLoaded || hadLocation || (result.nearby?.length ?? 0) > 0,
        routes: { ...prev.routes, ...(result.routes ?? {}) },
        global_notices: result.global_notices?.length ? result.global_notices : prev.global_notices,
        official_announcements:
          result.official_announcements !== undefined && result.official_announcements !== null
            ? result.official_announcements
            : prev.official_announcements,
      }))
    },
    [],
  )

  const runBatch = useCallback(
    async (
      payload: HomeBundleRequest,
      opts: { isNearbyBatch?: boolean } = {},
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
      const currentMode = transportRef.current

      try {
        if (currentMode === 'stream' && canStream) {
          const handleFrame = (frame: HomeBundleStreamFrame) => {
            if (!mountedRef.current || controller.signal.aborted) return
            const now = Date.now()
            if (frame.type === 'meta') {
              recordBundleTime(frame.server_time?.timestamp_ms, sentMs, now)
              if (hadLocation || (frame.nearby && frame.nearby.length > 0)) {
                nearbyCodesRef.current = (frame.nearby ?? []).map((s) => s.stop_code)
              }
              setState((prev) => ({
                ...prev,
                server_time: frame.server_time ?? prev.server_time,
                nearby: hadLocation || (frame.nearby && frame.nearby.length > 0)
                  ? (frame.nearby ?? [])
                  : prev.nearby,
                nearbyLoaded: prev.nearbyLoaded || hadLocation || (frame.nearby?.length ?? 0) > 0,
                global_notices:
                  payload.include_global_notices && frame.global_notices
                    ? frame.global_notices
                    : prev.global_notices,
              }))
            } else if (frame.type === 'stop') {
              stopHydratedAtRef.current[frame.code] = now
              setState((prev) => ({
                ...prev,
                stops: { ...prev.stops, [frame.code]: frame.data },
              }))
            } else if (frame.type === 'route') {
              routeHydratedAtRef.current[frame.code] = now
              setState((prev) => ({
                ...prev,
                routes: { ...prev.routes, [frame.code]: frame.data },
              }))
            } else if (frame.type === 'official') {
              setState((prev) => ({
                ...prev,
                official_announcements: frame.data ?? prev.official_announcements,
              }))
            }
          }

          await api.home.bundleStream(payload, handleFrame, { signal: controller.signal })
          if (mountedRef.current && !controller.signal.aborted) {
            setBundleError(null)
          }
          return
        }

        if (canBundle) {
          const result = await api.home.bundle(payload, { signal: controller.signal })
          if (mountedRef.current && !controller.signal.aborted) {
            applyLegacyBundleResponse(result, sentMs, hadLocation)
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
                applyLegacyBundleResponse(fallbackRes, Date.now(), hadLocation)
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
        setBundleError(err)
      } finally {
        activeControllersRef.current.delete(controller)
        for (const c of payload.stop_codes) inFlightStopsRef.current.delete(c)
        for (const r of payload.route_codes ?? []) inFlightRoutesRef.current.delete(r)
        if (mountedRef.current) {
          setInFlightCount((n) => Math.max(0, n - 1))
          if (opts.isNearbyBatch) setNearbyInFlight(false)
        }
      }
    },
    [enabled, canStream, canBundle, applyLegacyBundleResponse],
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
      return ts === undefined || now - ts >= ROUTE_REFRESH_TTL_MS
    })

    const isInitial = !initialBootstrapDoneRef.current
    if (!isInitial && missingStops.length === 0 && missingRoutes.length === 0) {
      return
    }

    if (isInitial) {
      initialBootstrapDoneRef.current = true
      lastFetchedLocKeyRef.current = locKey
    }

    const loc = locationRef.current
    const payload: HomeBundleRequest = {
      stop_codes: missingStops,
      route_codes: missingRoutes,
      lat: isInitial && loc ? loc[0] : null,
      lon: isInitial && loc ? loc[1] : null,
      radius_m: 500,
      nearby_limit: 5,
      include_nearby_arrivals: isInitial && loc !== null,
      include_global_notices: isInitial,
      include_official_announcements: isInitial,
    }
    void runBatch(payload, { isNearbyBatch: isInitial && loc !== null })
  }, [active, visibleStops, visibleRoutes, locKey, refreshIntervalMs, runBatch])

  // ── Effect 2: Non-destructive GPS location delta (preserves existing rows) ─
  useEffect(() => {
    if (!active || !initialBootstrapDoneRef.current) return
    if (!location || locKey === lastFetchedLocKeyRef.current) return
    lastFetchedLocKeyRef.current = locKey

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
    void runBatch(payload, { isNearbyBatch: true })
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
        20,
      ).filter((c) => !inFlightStopsRef.current.has(c))
      const staleRoutes = visibleRoutesRef.current.filter((r) => {
        if (inFlightRoutesRef.current.has(r)) return false
        const ts = routeHydratedAtRef.current[r]
        return ts === undefined || now - ts >= ROUTE_REFRESH_TTL_MS
      })
      if (currentStops.length === 0 && staleRoutes.length === 0) return

      const payload: HomeBundleRequest = {
        stop_codes: currentStops,
        route_codes: staleRoutes,
        lat: null,
        lon: null,
        include_nearby_arrivals: false,
        include_global_notices: true,
        include_official_announcements: false,
      }
      void runBatch(payload)
    }, refreshIntervalMs)
    return () => clearInterval(timer)
  }, [active, refreshIntervalMs, runBatch])

  const refetch = useCallback(async () => {
    if (!active) return
    const loc = locationRef.current
    const stopsToFetch = normalizeStops(
      [...visibleStopsRef.current, ...nearbyCodesRef.current.slice(0, 5)],
      20,
    )
    const payload: HomeBundleRequest = {
      stop_codes: stopsToFetch,
      route_codes: visibleRoutesRef.current,
      lat: loc ? loc[0] : null,
      lon: loc ? loc[1] : null,
      radius_m: 500,
      nearby_limit: 5,
      include_nearby_arrivals: loc !== null,
      include_global_notices: true,
      include_official_announcements: true,
    }
    await runBatch(payload, { isNearbyBatch: loc !== null })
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
