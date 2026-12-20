/**
 * Typed API client for iett-middle REST endpoints.
 * Base URL is resolved from user settings first, then VITE_API_BASE_URL,
 * then same origin as a final fallback.
 */

import {
  getPageOrigin,
  resolveEffectiveApiBase,
  resolveEffectiveApiOrigin,
  resolveStrictApiDestination,
} from '@/utils/settings'

export const PWA_CLIENT_HEADER = 'X-IETT-Client'
export const PWA_CLIENT_HEADER_VALUE = 'iett-pwa'
const REQUEST_TIMEOUT_MS = 30_000
const NETWORK_ERROR_TEXT = 'Sunucuya baglanilamadi. Ayarlar > iett-middle Sunucu Adresi bolumunu kontrol edin.'
const LOCATION_QUERY_PARAM_RE = /([?&](?:lat|lon|latitude|longitude)=)[^&]*/gi
const COORD_NUMBER_PAIR_RE = /-?\d{1,3}\.\d{3,}/g

function sanitizeDiagnosticPath(path: string): string {
  return path.replace(LOCATION_QUERY_PARAM_RE, '$1[redacted]')
}

export function sanitizeDiagnosticMessage(message: string): string {
  return sanitizeDiagnosticPath(message).replace(COORD_NUMBER_PAIR_RE, '[redacted]')
}

function isLocationBearingPath(path: string): boolean {
  LOCATION_QUERY_PARAM_RE.lastIndex = 0
  return LOCATION_QUERY_PARAM_RE.test(path)
}

export function createDispatchGuardError(message = 'Dispatch cancelled by guard'): Error {
  const guardErr =
    typeof DOMException !== 'undefined'
      ? new DOMException(message, 'AbortError')
      : Object.assign(new Error(message), { name: 'AbortError' })
  Object.defineProperty(guardErr, 'dispatchGuardRejected', {
    value: true,
    enumerable: false,
  })
  return guardErr
}

export function isDispatchGuardError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      (error as { dispatchGuardRejected?: boolean }).dispatchGuardRejected === true,
  )
}

export function isAbortError(error: unknown): boolean {
  if (isDispatchGuardError(error)) return false
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

function isNetworkError(error: unknown): boolean {
  if (isDispatchGuardError(error) || isAbortError(error)) return false
  if (error instanceof TypeError) return true
  if (error instanceof DOMException && error.name === 'TimeoutError') return true
  if (error instanceof Error && error.name === 'TimeoutError') return true
  return false
}

export class ApiHttpError extends Error {
  status: number
  path: string
  responseText: string

  constructor(path: string, status: number, responseText: string) {
    const safePath = sanitizeDiagnosticPath(path)
    const locationBearing = isLocationBearingPath(path)
    let cleanText = locationBearing ? '' : responseText
    if (!locationBearing) {
      try {
        const parsed = JSON.parse(responseText) as { detail?: string }
        if (parsed && typeof parsed.detail === 'string') {
          cleanText = parsed.detail
        }
      } catch {
        // not JSON
      }
    }
    super(cleanText ? `API ${safePath} -> HTTP ${status}: ${cleanText}` : `API ${safePath} -> HTTP ${status}`)
    this.name = 'ApiHttpError'
    this.status = status
    this.path = safePath
    this.responseText = cleanText
  }
}

type CombinedSignal = {
  signal?: AbortSignal
  didTimeout: () => boolean
  clear: () => void
}

function combineSignals(
  userSignal: AbortSignal | undefined,
  timeoutMs: number,
): CombinedSignal {
  if (
    userSignal &&
    typeof AbortSignal !== 'undefined' &&
    typeof AbortSignal.any === 'function' &&
    typeof AbortSignal.timeout === 'function'
  ) {
    return {
      signal: AbortSignal.any([userSignal, AbortSignal.timeout(timeoutMs)]),
      didTimeout: () => false,
      clear: () => {},
    }
  }

  if (!userSignal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return { signal: AbortSignal.timeout(timeoutMs), didTimeout: () => false, clear: () => {} }
  }

  if (typeof AbortController === 'undefined') {
    return { signal: userSignal, didTimeout: () => false, clear: () => {} }
  }

  let timedOut = false
  const controller = new AbortController()
  const onUserAbort = () => controller.abort(userSignal?.reason)
  if (userSignal) {
    if (userSignal.aborted) {
      controller.abort(userSignal.reason)
    } else {
      userSignal.addEventListener('abort', onUserAbort, { once: true })
    }
  }

  const timerId = globalThis.setTimeout(() => {
    timedOut = true
    const reason =
      typeof DOMException !== 'undefined'
        ? new DOMException('Request timed out', 'TimeoutError')
        : new Error('TimeoutError')
    controller.abort(reason)
  }, timeoutMs)

  return {
    signal: controller.signal,
    didTimeout: () => timedOut && !userSignal?.aborted,
    clear: () => {
      globalThis.clearTimeout(timerId)
      userSignal?.removeEventListener('abort', onUserAbort)
    },
  }
}

export interface ApiRequestInit extends RequestInit {
  /**
   * Optional synchronous pre-dispatch guard checked immediately before every network
   * attempt with the resolved destination origin. Returning false aborts with AbortError.
   */
  beforeDispatch?: (destinationOrigin: string) => boolean
  /**
   * Prohibit fallback retries to the page origin when the configured destination fails.
   * Always enforced for GPS-guarded and credential-bearing requests across origins.
   */
  skipOriginFallback?: boolean
  /**
   * Require the resolved destination origin to match this expected origin prior to dispatch.
   */
  expectedOrigin?: string
}

async function requestFull<T>(path: string, init?: ApiRequestInit): Promise<{ data: T; headers: Headers }> {
  const dest = resolveStrictApiDestination()
  const hasCredentialHeader = Boolean(
    init?.headers && new Headers(init.headers).has('X-Arac-Session-Key'),
  )
  const requiresStrictOrigin = Boolean(
    init?.beforeDispatch || init?.skipOriginFallback || init?.expectedOrigin || hasCredentialHeader,
  )
  // Fail closed for GPS-guarded and credential-bearing requests when runtime endpoint
  // configuration is unreadable or contains an invalid explicit apiBase.
  if (!dest.ok && requiresStrictOrigin) {
    throw createDispatchGuardError('Dispatch blocked: invalid or unreadable endpoint configuration')
  }
  const configuredBase = dest.ok ? dest.base : resolveEffectiveApiBase('')
  const configuredOrigin = dest.ok ? dest.origin : resolveEffectiveApiOrigin('')
  const pageOrigin = getPageOrigin()

  if (init?.expectedOrigin && configuredOrigin !== init.expectedOrigin) {
    throw createDispatchGuardError('Dispatch blocked: destination origin mismatch')
  }

  const execute = async (url: string, targetOrigin: string): Promise<{ data: T; headers: Headers }> => {
    if (init?.expectedOrigin && targetOrigin !== init.expectedOrigin) {
      throw createDispatchGuardError('Dispatch blocked: destination origin mismatch')
    }
    if (init?.beforeDispatch && !init.beforeDispatch(targetOrigin)) {
      throw createDispatchGuardError()
    }
    const {
      beforeDispatch: _ignoredGuard,
      skipOriginFallback: _ignoredFallback,
      expectedOrigin: _ignoredExpectedOrigin,
      ...fetchInit
    } = init ?? {}
    const userSignal = fetchInit.signal ?? undefined
    const { signal: finalSignal, didTimeout, clear } = combineSignals(userSignal, REQUEST_TIMEOUT_MS)
    try {
      const mergedHeaders: Record<string, string> = {}
      if (fetchInit.headers instanceof Headers) {
        fetchInit.headers.forEach((value, key) => {
          mergedHeaders[key] = value
        })
      } else if (Array.isArray(fetchInit.headers)) {
        for (const [key, value] of fetchInit.headers) {
          mergedHeaders[key] = value
        }
      } else if (fetchInit.headers) {
        Object.assign(mergedHeaders, fetchInit.headers)
      }
      const hasClientHeader = Object.keys(mergedHeaders).some(
        (k) => k.toLowerCase() === PWA_CLIENT_HEADER.toLowerCase(),
      )
      if (!hasClientHeader) {
        mergedHeaders[PWA_CLIENT_HEADER] = PWA_CLIENT_HEADER_VALUE
      }
      // Force redirect: 'error' AFTER merging caller options for all strict-origin requests
      // so HTTP 3xx redirects cannot forward GPS coordinates, vehicle session headers, or POST bodies
      // to an unauthorized destination or bypass beforeDispatch.
      const requestInit: RequestInit = {
        ...fetchInit,
        headers: mergedHeaders,
        ...(finalSignal ? { signal: finalSignal } : {}),
        ...(requiresStrictOrigin ? { redirect: 'error' as const } : {}),
      }
      const res = await fetch(url, requestInit)
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        if (res.status === 429) {
          const safePath = sanitizeDiagnosticPath(path.split('?')[0])
          if (isLocationBearingPath(path)) {
            console.warn('[RateLimit] HTTP 429 Too Many Requests on ' + safePath)
          } else {
            console.warn('[RateLimit] HTTP 429 Too Many Requests on ' + safePath + ':', text)
          }
        }
        throw new ApiHttpError(path, res.status, text)
      }
      try {
        return { data: await res.json() as T, headers: res.headers }
      } catch (parseErr) {
        if (isLocationBearingPath(path)) {
          throw new Error(`Invalid JSON response from ${sanitizeDiagnosticPath(path)}`)
        }
        throw parseErr
      }
    } catch (error) {
      if (isAbortError(error) && didTimeout()) {
        throw typeof DOMException !== 'undefined'
          ? new DOMException('Request timed out', 'TimeoutError')
          : new Error('TimeoutError')
      }
      throw error
    } finally {
      clear()
    }
  }

  try {
    try {
      return await execute(`${configuredBase}${path}`, configuredOrigin)
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }
      if (configuredBase && isNetworkError(error)) {
        // Re-check live dispatch guard first so in-flight consent revocation surfaces AbortError cleanly.
        if (init?.beforeDispatch && !init.beforeDispatch(pageOrigin)) {
          throw createDispatchGuardError()
        }
        // Never redirect GPS-guarded or credential-bearing requests to a different page origin
        // (or bypass explicit skipOriginFallback) when the configured destination fails.
        if (init?.skipOriginFallback || (requiresStrictOrigin && configuredOrigin !== pageOrigin)) {
          throw error
        }
        return await execute(path, pageOrigin)
      }
      throw error
    }
  } catch (error) {
    if (isAbortError(error)) {
      throw error
    }
    if (isNetworkError(error)) {
      throw new Error(NETWORK_ERROR_TEXT, { cause: error })
    }
    throw error
  }
}

async function request<T>(path: string, init?: ApiRequestInit): Promise<T> {
  const { data } = await requestFull<T>(path, init)
  return data
}

async function get<T>(path: string, init?: ApiRequestInit): Promise<T> {
  return request<T>(path, init)
}

async function post<T>(path: string, body?: unknown, init?: ApiRequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  return request<T>(path, {
    ...init,
    method: 'POST',
    headers,
    body: body === undefined ? init?.body : JSON.stringify(body),
  })
}


export interface GlobalNotice {
  notice_body: string
  notice_endtime: number
  notice_imageid: string | null
  notice_noticeid: string
  notice_starttime: number
  notice_title: string
  page_name: string
  page_pageid: string
}

export interface OfficialAnnouncementItem {
  id: string
  title: string
  date: string
  url: string
}

export interface OfficialAnnouncementsResponse {
  page: number
  total_items: number
  items: OfficialAnnouncementItem[]
}

// ─── API Response Wrappers ──────────────────────────────────────────────────────────────

export interface TrailPoint {
  lat: number
  lon: number
  ts: string
}

export interface BusPosition {
  kapino: string
  plate: string | null
  latitude: number
  longitude: number
  speed: number | null
  operator: string | null
  last_seen: string
  route_code: string | null
  route_name: string | null
  direction: string | null        // terminal name, e.g. "YENİ CAMİİ"
  direction_letter: string | null // "G" or "D"
  nearest_stop: string | null
  stop_sequence: number | null    // current stop index along the route
  operator_id?: number | null
  operator_name?: string | null
  vehicle_brand?: string | null
  model_year?: number | null
  vehicle_type?: string | null
  seating_capacity?: number | null
  full_capacity?: number | null
  accessible?: boolean | null
  has_usb?: boolean | null
  has_wifi?: boolean | null
  has_bicycle_rack?: boolean | null
  is_air_conditioned?: boolean | null
  garage_code?: string | null
  garage_name?: string | null
  vehicle_software_version?: number | null
  trail?: TrailPoint[]
}

export interface BusDetail extends BusPosition {
  /** Best-guess route code: live route_code → last known since server start. */
  resolved_route_code: string | null
  /** True = bus currently serving this route. False = last known, bus currently inactive/parked. */
  route_is_live: boolean
  /** Ordered stop list for all directions — filter by direction to draw polyline. */
  route_stops: RouteStop[]
}

export interface Amenities {
  usb?: boolean | null
  wifi?: boolean | null
  ac?: boolean | null
  accessible?: boolean | null
}

export interface Arrival {
  route_code: string
  destination: string
  eta_minutes: number | null
  eta_raw: string
  plate: string | null
  kapino: string | null
  /** Live position from ntcapi ybs — null when sourced from IETT HTML fallback */
  lat: number | null
  lon: number | null
  /** Speed in km/h from ntcapi ybs — null when sourced from IETT HTML fallback */
  speed_kmh: number | null
  last_seen_ts: string | null
  /** Amenity flags — null when source does not provide them */
  amenities: Amenities | null
}

export interface StopSearchResult {
  dcode: string
  name: string
  path: string | null
  direction?: string | null
  district?: string | null
}

export interface StopDetail {
  dcode: string
  name: string
  latitude: number | null
  longitude: number | null
  direction?: string | null
}

export interface NearbyStop {
  stop_code: string
  stop_name: string
  latitude: number
  longitude: number
  district: string | null
  direction?: string | null
  distance_m: number
}

export interface RouteSearchResult {
  hat_kodu: string
  name: string
}

export interface RouteMetadata {
  hat_kodu: string
  direction_name: string
  full_name: string
  variant_code: string
  direction: number
  depar_no: number
  hat_id?: number | null          // ntcapi internal numeric ID (for ybs point-passing)
}

export interface RouteStop {
  route_code: string
  direction: string
  sequence: number
  stop_code: string
  stop_name: string
  latitude: number | null
  longitude: number | null
  district: string | null
}

export interface ScheduledDeparture {
  route_code: string
  route_name: string
  route_variant: string
  direction: string
  day_type: string
  service_type: string
  departure_time: string
  official_note_id?: string | null
}

export interface Announcement {
  route_code: string
  route_name: string
  type: string
  updated_at: string
  message: string
}

export interface RouteAnnouncement extends Announcement {
  route_code: string
}

export interface Garage {
  code: string | null
  name: string
  latitude: number
  longitude: number
}

export interface TrafficIndex {
  index: number
  description: string
  fetched_at: string
}

export interface TrafficSegment {
  segment_id: string
  speed_kmh: number
  congestion: number
  timestamp: string
}

export interface ServerTimeResponse {
  status: string
  iso: string
  time: string
  date?: string
  timestamp: number
  timestamp_ms?: number
  timezone: string
  source?: string
}

export type FleetRefreshResponse =
  | { status: 'queued' }
  | { status: 'cooldown'; retry_after_seconds: number }

export interface AracSessionCredentials {
  sessionId: string
  sessionKey: string
  apiOrigin?: string
}

export interface AracCaptchaResponse {
  captchaId: string
  captchaImageBase64: string
  suggestedAnswer: string | null
}

export interface AracSessionCreateRequest {
  captchaId: string
  captchaAnswer: string
  kapino: string
}

export interface AracSessionCreateResponse {
  sessionId: string
  sessionKey: string
}

export interface AracMissionItem {
  line_code: string | null
  first_stop: string | null
  departure_time: string | null
  state: string | null
}

export interface AracMissionSummary {
  mission_count: number
  completed_count: number
  pending_count: number
  distinct_line_codes: string[]
}

export interface AracMissionsResponse {
  kapino: string
  summary: AracMissionSummary
  missions: AracMissionItem[]
}

// ─── API calls ────────────────────────────────────────────────────────────────

export const api = {
  fleet: {
    all: (init?: RequestInit) => get<BusPosition[]>('/v1/fleet', init),
    byPlate: (kapino: string, init?: RequestInit) => get<BusPosition>(`/v1/fleet/${encodeURIComponent(kapino)}`, init),
    detail: (kapino: string, init?: RequestInit) => get<BusDetail>(`/v1/fleet/${encodeURIComponent(kapino)}/detail`, init),
    meta: (init?: RequestInit) => get<{ bus_count: number; updated_at: string | null }>('/v1/fleet/meta', init),
    refresh: (init?: RequestInit) => post<FleetRefreshResponse>('/v1/fleet/refresh', undefined, init),
  },
  stops: {
    search: async (q: string, init?: RequestInit) => get<StopSearchResult[]>(`/v1/stops/search?q=${encodeURIComponent(q)}`, init),
    nearby: async (lat: number, lon: number, limit: number = 15, radius: number = 500, init?: ApiRequestInit) =>
      get<NearbyStop[]>(`/v1/stops/nearby?lat=${lat}&lon=${lon}&radius=${radius}&limit=${limit}`, init),
    detail: async (dcode: string, init?: ApiRequestInit) => get<StopDetail>(`/v1/stops/${encodeURIComponent(dcode)}`, init),
    arrivals: async (dcode: string, via?: string, init?: ApiRequestInit, options?: { force?: boolean }) => {
      const q = new URLSearchParams()
      if (via) q.set('via', via)
      if (options?.force) q.set('force', 'true')
      const qs = q.toString()
      return requestFull<Arrival[]>(`/v1/stops/${encodeURIComponent(dcode)}/arrivals${qs ? `?${qs}` : ''}`, init)
    },
    routes: async (dcode: string, init?: ApiRequestInit) => get<string[]>(`/v1/stops/${encodeURIComponent(dcode)}/routes`, init),
    announcements: (dcode: string, init?: RequestInit) => get<RouteAnnouncement[]>(`/v1/stops/${encodeURIComponent(dcode)}/announcements`, init),
    info: (dcode: string, init?: RequestInit) => get<{ dcode: string; ilce: string | null; fiziki_durum: string | null; akilli_durak: boolean | null }>(`/v1/stops/${encodeURIComponent(dcode)}/info`, init),
  },
  routes: {
    search: (q: string, init?: RequestInit) => get<RouteSearchResult[]>(`/v1/routes/search?q=${encodeURIComponent(q)}`, init),
    metadata: (hatKodu: string, init?: RequestInit) => get<RouteMetadata[]>(`/v1/routes/${encodeURIComponent(hatKodu)}`, init),
    buses: (hatKodu: string, init?: RequestInit) => get<BusPosition[]>(`/v1/routes/${encodeURIComponent(hatKodu)}/buses`, init),
    stops: (hatKodu: string, init?: RequestInit) => get<RouteStop[]>(`/v1/routes/${encodeURIComponent(hatKodu)}/stops`, init),
    schedule: (hatKodu: string, init?: RequestInit) => get<ScheduledDeparture[]>(`/v1/routes/${encodeURIComponent(hatKodu)}/schedule`, init),
    scheduleLite: (hatKodu: string, init?: RequestInit) => get<ScheduledDeparture[]>(`/v1/routes/${encodeURIComponent(hatKodu)}/schedule?lite=1`, init),
    info: (hatKodu: string, init?: RequestInit) => get<{ hat_kodu: string; trip_duration_min: number | null; hat_tipi: string | null; tarife: string | null; details?: string[] }>(`/v1/routes/${encodeURIComponent(hatKodu)}/info`, init),
    announcements: (hatKodu: string, init?: RequestInit) => get<Announcement[]>(`/v1/routes/${encodeURIComponent(hatKodu)}/announcements`, init),
    batchAnnouncements: (routes: string[], init?: RequestInit) => get<RouteAnnouncement[]>(`/v1/routes/announcements/batch?routes=${encodeURIComponent(routes.join(','))}`, init),
  },
  garages: {
    list: (init?: RequestInit) => get<Garage[]>('/v1/garages', init),
  },
  traffic: {
    index: (init?: RequestInit) => get<TrafficIndex>('/v1/traffic/index', init),
    segments: (init?: RequestInit) => get<TrafficSegment[]>('/v1/traffic/segments', init),
  },
  arac: {
    suggest: (q: string, init?: RequestInit) => get<Array<{ doorNumber: string; plate: string; source?: 'arac' | 'cache' }>>(`/v1/arac/suggest?q=${encodeURIComponent(q)}`, init),
    captcha: (init?: ApiRequestInit) =>
      post<AracCaptchaResponse>('/v1/arac/session/captcha', undefined, {
        ...init,
        skipOriginFallback: true,
      }),
    createSession: (payload: AracSessionCreateRequest, init?: ApiRequestInit) =>
      post<AracSessionCreateResponse>('/v1/arac/session/create', payload, {
        ...init,
        skipOriginFallback: true,
      }),
    detail: (kapino: string, session: AracSessionCredentials, init?: ApiRequestInit) =>
      get<{ profile: BusPosition; missions: AracMissionsResponse; server_time?: string; cached?: boolean }>(`/v1/arac/fleet/${encodeURIComponent(kapino)}/detail`, {
        ...init,
        skipOriginFallback: true,
        ...(session.apiOrigin ? { expectedOrigin: session.apiOrigin } : {}),
        headers: { ...init?.headers, 'X-Arac-Session-Key': session.sessionKey },
      }),
    autoDetail: (kapino: string, init?: RequestInit) =>
      get<{ profile: BusPosition; missions: AracMissionsResponse; server_time?: string; cached?: boolean }>(`/v1/arac/fleet/${encodeURIComponent(kapino)}/auto-detail`, init),
  },
  notices: {
    global: (init?: RequestInit) => get<GlobalNotice[]>('/v1/announcements/global', init),
    official: (page: number = 0, init?: RequestInit) =>
      get<OfficialAnnouncementsResponse>(`/v1/announcements/official?page=${page}`, init),
  },
  system: {
    time: (init?: RequestInit) => get<ServerTimeResponse>('/v1/time', init),
  },
}
