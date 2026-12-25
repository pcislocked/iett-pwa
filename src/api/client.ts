/**
 * Typed API client for iett-middle REST endpoints.
 * Base URL is resolved from user settings first, then VITE_API_BASE_URL,
 * then same origin as a final fallback.
 */

import { consumeNdjsonStream } from '@/utils/ndjsonStream'
import { loadSettings, sanitizeApiBase } from '@/utils/settings'

export const PWA_CLIENT_HEADER = 'X-IETT-Client'
export const PWA_CLIENT_HEADER_VALUE = 'iett-pwa'

const STATIC_BASE = sanitizeApiBase(import.meta.env.VITE_API_BASE_URL ?? '')
const REQUEST_TIMEOUT_MS = 30_000
const NETWORK_ERROR_TEXT = 'Sunucuya baglanilamadi. Ayarlar > iett-middle Sunucu Adresi bolumunu kontrol edin.'

function normalizeBase(base: string | null | undefined): string {
  const trimmed = (base ?? '').trim()
  if (!trimmed) return ''
  return trimmed.replace(/\/+$/, '')
}

function readRuntimeBase(): string {
  try {
    return normalizeBase(loadSettings().apiBase)
  } catch {
    return ''
  }
}

export function getConfiguredApiBase(): string {
  return readRuntimeBase() || STATIC_BASE
}

function getConfiguredBase(): string {
  return getConfiguredApiBase()
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

function isNetworkError(error: unknown): boolean {
  if (isAbortError(error)) return false
  if (error instanceof TypeError) return true
  if (error instanceof DOMException && error.name === 'TimeoutError') return true
  if (error instanceof Error && error.name === 'TimeoutError') return true
  return false
}

export class ApiHttpError extends Error {
  status: number
  path: string
  responseText: string
  rawResponseText: string
  responseBody?: unknown
  headers?: Headers
  retryAfterSeconds?: number

  constructor(path: string, status: number, responseText: string, headers?: Headers) {
    let cleanText = responseText
    let responseBody: unknown = undefined
    let retryAfterSeconds: number | undefined = undefined
    try {
      const parsed = JSON.parse(responseText) as Record<string, unknown>
      responseBody = parsed
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.detail === 'string') {
          cleanText = parsed.detail
        }
        if (typeof parsed.retry_after_seconds === 'number' && Number.isFinite(parsed.retry_after_seconds)) {
          retryAfterSeconds = Math.max(0, Math.ceil(parsed.retry_after_seconds))
        }
      }
    } catch {
      // not JSON
    }
    if (retryAfterSeconds === undefined && headers) {
      const headerVal = headers.get('Retry-After')
      if (headerVal) {
        const parsedSec = Number(headerVal)
        if (Number.isFinite(parsedSec) && parsedSec >= 0) {
          retryAfterSeconds = Math.ceil(parsedSec)
        }
      }
    }
    super(`API ${path} -> HTTP ${status}: ${cleanText}`)
    this.name = 'ApiHttpError'
    this.status = status
    this.path = path
    this.responseText = cleanText
    this.rawResponseText = responseText
    this.responseBody = responseBody
    this.headers = headers
    this.retryAfterSeconds = retryAfterSeconds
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

async function requestFull<T>(path: string, init?: RequestInit): Promise<{ data: T; headers: Headers }> {
  const configuredBase = getConfiguredBase()

  const execute = async (url: string): Promise<{ data: T; headers: Headers }> => {
    const userSignal = init?.signal ?? undefined
    const { signal: finalSignal, didTimeout, clear } = combineSignals(userSignal, REQUEST_TIMEOUT_MS)
    try {
      const mergedHeaders: Record<string, string> = {}
      if (init?.headers instanceof Headers) {
        init.headers.forEach((value, key) => {
          mergedHeaders[key] = value
        })
      } else if (Array.isArray(init?.headers)) {
        for (const [key, value] of init.headers) {
          mergedHeaders[key] = value
        }
      } else if (init?.headers) {
        Object.assign(mergedHeaders, init.headers)
      }
      const hasClientHeader = Object.keys(mergedHeaders).some(
        (k) => k.toLowerCase() === PWA_CLIENT_HEADER.toLowerCase(),
      )
      if (!hasClientHeader) {
        mergedHeaders[PWA_CLIENT_HEADER] = PWA_CLIENT_HEADER_VALUE
      }
      const requestInit: RequestInit = {
        ...init,
        headers: mergedHeaders,
        ...(finalSignal ? { signal: finalSignal } : {}),
      }
      const res = await fetch(url, requestInit)
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        if (res.status === 429) {
          console.warn('[RateLimit] HTTP 429 Too Many Requests on %s:', path, text)
        }
        throw new ApiHttpError(path, res.status, text, res.headers)
      }
      return { data: await res.json() as T, headers: res.headers }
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
      return await execute(`${configuredBase}${path}`)
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }
      if (configuredBase && isNetworkError(error)) {
        return await execute(path)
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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const { data } = await requestFull<T>(path, init)
  return data
}

async function get<T>(path: string, init?: RequestInit): Promise<T> {
  return request<T>(path, init)
}

async function post<T>(path: string, body?: unknown, init?: RequestInit): Promise<T> {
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
  route_variant?: string | null
  is_true_depar?: boolean | null
  route_name: string | null
  direction: string | null        // terminal name, e.g. "YENİ CAMİİ"
  direction_letter: string | null // "G" or "D"
  nearest_stop: string | null
  stop_sequence: number | null    // current stop index along the route
  last_stop_passed_at?: string | null
  last_stop_passed_age_s?: number | null
  last_stop_code?: string | null
  last_stop_name?: string | null
  last_stop_distance_m?: number | null
  last_stop_durak_id?: number | null
  next_stop_segment_m?: number | null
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
  bicycle?: boolean | null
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
  route_variant?: string | null
  is_true_depar?: boolean | null
  prediction_type?: 'live' | 'scheduled' | null
  stop_order?: number | null
  data_source?: 'ntcapi_ybs' | 'iett_html' | null
  destination_is_directional?: boolean | null
  /** Amenity flags — null when source does not provide them */
  amenities: Amenities | null
}

export interface CacheInfo {
  cached_at: string | null
  age_seconds: number | null
  source: 'disk' | 'memory' | 'live'
  refresh_cooldown_remaining_s: number
}

export interface CacheRefreshResponse {
  status: 'refreshed'
  cache_info: CacheInfo
}

export interface FleetMeta {
  bus_count: number
  updated_at: string | null
  is_full_snapshot?: boolean
  age_seconds?: number | null
  stale?: boolean
}

export interface StopAnnouncementsEnvelope {
  items: RouteAnnouncement[]
  degraded: boolean
  failed_sources: Array<'global' | 'stop'>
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
  latitude: number
  longitude: number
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

export interface MetrobusFrequencyBand {
  kind: 'interval' | 'exact'
  start_time: string
  end_time: string
  min_interval_min: number | null
  max_interval_min: number | null
  median_interval_min: number | null
  trip_count: number
  times?: string[]
}

export interface MetrobusRegimeLineFrequency {
  route_code: string
  min_interval_min: number | null
  max_interval_min: number | null
  trip_count: number
}

export interface MetrobusRegimeItem {
  id: string
  label: string
  start_time: string
  end_time: string
  active_lines: string[]
  line_frequencies?: MetrobusRegimeLineFrequency[]
  min_interval_min: number | null
  max_interval_min: number | null
  is_night: boolean
  is_active_now: boolean
}

export interface MetrobusLineSummary {
  route_code: string
  first_departure: string | null
  last_departure: string | null
  total_departures: number
  active_now: boolean
  next_departure: string | null
  is_night_service: boolean
  bands: MetrobusFrequencyBand[]
}

export interface MetrobusSummaryResponse {
  day_type: 'H' | 'C' | 'P'
  generated_at: string
  server_time: string
  regimes: MetrobusRegimeItem[]
  lines: MetrobusLineSummary[]
  announcements: Announcement[]
  announcements_degraded?: boolean
  failed_lines?: string[]
}

export interface HomeBundleRequest {
  stop_codes: string[]
  route_codes?: string[]
  exclude_stop_codes?: string[]
  lat?: number | null
  lon?: number | null
  radius_m?: number
  nearby_limit?: number
  include_nearby_arrivals?: boolean
  include_global_notices?: boolean
  include_official_announcements?: boolean
}

export interface HomeStopBundleItem {
  detail: StopDetail | null
  arrivals: Arrival[]
  arrivals_updated_at?: string | null
  total_arrivals?: number
  error?: string | null
}

export interface HomeRouteBundleItem {
  metadata: RouteMetadata[]
  schedule: ScheduledDeparture[]
  error?: string | null
}

export interface HomeBundleResponse {
  server_time: ServerTimeResponse
  stops: Record<string, HomeStopBundleItem>
  nearby: NearbyStop[]
  routes: Record<string, HomeRouteBundleItem>
  global_notices: GlobalNotice[]
  official_announcements?: OfficialAnnouncementsResponse | null
}

export type HomeBundleStreamFrame =
  | {
      type: 'meta'
      req_id: string
      server_time: ServerTimeResponse
      nearby: NearbyStop[]
      global_notices: GlobalNotice[]
    }
  | {
      type: 'stop'
      code: string
      cached?: boolean
      data: HomeStopBundleItem
    }
  | {
      type: 'route'
      code: string
      cached?: boolean
      data: HomeRouteBundleItem
    }
  | {
      type: 'official'
      cached?: boolean
      data: OfficialAnnouncementsResponse | null
    }
  | {
      type: 'done'
      req_id: string
      ok: number
      errors: number
      cached: number
      timed_out: number
      elapsed_ms: number
    }

// ─── API calls ────────────────────────────────────────────────────────────────

export const api = {
  fleet: {
    all: (init?: RequestInit) => get<BusPosition[]>('/v1/fleet', init),
    byPlate: (kapino: string, init?: RequestInit) => get<BusPosition>(`/v1/fleet/${encodeURIComponent(kapino)}`, init),
    detail: (kapino: string, init?: RequestInit) => get<BusDetail>(`/v1/fleet/${encodeURIComponent(kapino)}/detail`, init),
    meta: (init?: RequestInit) => get<FleetMeta>('/v1/fleet/meta', init),
    refresh: (init?: RequestInit) => post<FleetRefreshResponse>('/v1/fleet/refresh', undefined, init),
  },
  stops: {
    search: async (q: string, init?: RequestInit) => get<StopSearchResult[]>(`/v1/stops/search?q=${encodeURIComponent(q)}`, init),
    nearby: async (lat: number, lon: number, limit: number = 15, radius: number = 500, init?: RequestInit) =>
      get<NearbyStop[]>(`/v1/stops/nearby?lat=${lat}&lon=${lon}&radius=${radius}&limit=${limit}`, init),
    detail: async (dcode: string, init?: RequestInit) => get<StopDetail>(`/v1/stops/${encodeURIComponent(dcode)}`, init),
    arrivals: async (dcode: string, via?: string, init?: RequestInit, options?: { force?: boolean }) => {
      const q = new URLSearchParams()
      if (via) q.set('via', via)
      if (options?.force) q.set('force', 'true')
      const qs = q.toString()
      return requestFull<Arrival[]>(`/v1/stops/${encodeURIComponent(dcode)}/arrivals${qs ? `?${qs}` : ''}`, init)
    },
    routes: async (dcode: string, init?: RequestInit) => get<string[]>(`/v1/stops/${encodeURIComponent(dcode)}/routes`, init),
    announcements: (dcode: string, init?: RequestInit) => get<RouteAnnouncement[]>(`/v1/stops/${encodeURIComponent(dcode)}/announcements`, init),
    announcementsEnvelope: async (dcode: string, init?: RequestInit): Promise<StopAnnouncementsEnvelope> => {
      const res = await get<StopAnnouncementsEnvelope | RouteAnnouncement[]>(
        `/v1/stops/${encodeURIComponent(dcode)}/announcements?envelope=true`,
        init,
      )
      if (Array.isArray(res)) {
        return { items: res, degraded: false, failed_sources: [] }
      }
      return {
        items: Array.isArray(res?.items) ? res.items : [],
        degraded: Boolean(res?.degraded),
        failed_sources: Array.isArray(res?.failed_sources) ? res.failed_sources : [],
      }
    },
    info: (dcode: string, init?: RequestInit) =>
      get<{ dcode: string; ilce: string | null; fiziki_durum: string | null; akilli_durak: boolean | null; cache_info?: CacheInfo | null }>(`/v1/stops/${encodeURIComponent(dcode)}/info`, init),
    refreshCache: (dcode: string, init?: RequestInit) =>
      post<CacheRefreshResponse>(`/v1/stops/${encodeURIComponent(dcode)}/cache/refresh`, undefined, init),
  },
  routes: {
    search: (q: string, init?: RequestInit) => get<RouteSearchResult[]>(`/v1/routes/search?q=${encodeURIComponent(q)}`, init),
    metadata: (hatKodu: string, init?: RequestInit) => get<RouteMetadata[]>(`/v1/routes/${encodeURIComponent(hatKodu)}`, init),
    buses: (hatKodu: string, init?: RequestInit) => get<BusPosition[]>(`/v1/routes/${encodeURIComponent(hatKodu)}/buses`, init),
    stops: (hatKodu: string, init?: RequestInit) => get<RouteStop[]>(`/v1/routes/${encodeURIComponent(hatKodu)}/stops`, init),
    schedule: (hatKodu: string, init?: RequestInit) => get<ScheduledDeparture[]>(`/v1/routes/${encodeURIComponent(hatKodu)}/schedule`, init),
    scheduleLite: (hatKodu: string, init?: RequestInit) => get<ScheduledDeparture[]>(`/v1/routes/${encodeURIComponent(hatKodu)}/schedule?lite=1`, init),
    info: (hatKodu: string, init?: RequestInit) =>
      get<{ hat_kodu: string; trip_duration_min: number | null; hat_tipi: string | null; tarife: string | null; details?: string[]; cache_info?: CacheInfo | null }>(`/v1/routes/${encodeURIComponent(hatKodu)}/info`, init),
    refreshCache: (hatKodu: string, init?: RequestInit) =>
      post<CacheRefreshResponse>(`/v1/routes/${encodeURIComponent(hatKodu)}/cache/refresh`, undefined, init),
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
    captcha: (init?: RequestInit) => post<AracCaptchaResponse>('/v1/arac/session/captcha', undefined, init),
    createSession: (payload: AracSessionCreateRequest, init?: RequestInit) =>
      post<AracSessionCreateResponse>('/v1/arac/session/create', payload, init),
    detail: (kapino: string, session: AracSessionCredentials, init?: RequestInit) =>
      get<{ profile: BusPosition; missions: AracMissionsResponse; server_time?: string; cached?: boolean }>(`/v1/arac/fleet/${encodeURIComponent(kapino)}/detail`, {
        ...init, headers: { ...init?.headers, 'X-Arac-Session-Key': session.sessionKey },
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
  home: {
    bundle: (payload: HomeBundleRequest, init?: RequestInit) =>
      post<HomeBundleResponse>('/v1/home/bundle', payload, init),
    bundleStream: async (
      payload: HomeBundleRequest,
      onFrame: (frame: HomeBundleStreamFrame) => void,
      init?: RequestInit,
      onResponseHeaders?: (headers: Headers) => void,
      adoptedEarly?: { promise: Promise<Response>; controller: AbortController } | null,
    ): Promise<void> => {
      const path = '/v1/home/bundle/stream'
      const configuredBase = getConfiguredBase()
      const execute = async (
        url: string,
        early?: { promise: Promise<Response>; controller: AbortController } | null,
      ): Promise<void> => {
        const userSignal = init?.signal ?? undefined
        // Stream timeout (22s) stays above backend 16s hard deadline and below Nginx 25s read timeout.
        const { signal: finalSignal, didTimeout, clear } = combineSignals(userSignal, 22_000)
        const onFinalAbort = early ? () => early.controller.abort(finalSignal?.reason) : null
        if (early && finalSignal && onFinalAbort) {
          if (finalSignal.aborted) {
            early.controller.abort(finalSignal.reason)
          } else {
            finalSignal.addEventListener('abort', onFinalAbort, { once: true })
          }
        }
        try {
          let res: Response
          if (early) {
            res = await early.promise
          } else {
            const mergedHeaders: Record<string, string> = {
              'Content-Type': 'application/json',
              Accept: 'application/x-ndjson',
              [PWA_CLIENT_HEADER]: PWA_CLIENT_HEADER_VALUE,
            }
            if (init?.headers instanceof Headers) {
              init.headers.forEach((value, key) => {
                mergedHeaders[key] = value
              })
            } else if (Array.isArray(init?.headers)) {
              for (const [key, value] of init.headers) {
                mergedHeaders[key] = value
              }
            } else if (init?.headers) {
              Object.assign(mergedHeaders, init.headers)
            }
            res = await fetch(url, {
              ...init,
              method: 'POST',
              headers: mergedHeaders,
              body: JSON.stringify(payload),
              ...(finalSignal ? { signal: finalSignal } : {}),
            })
          }
          if (!res.ok) {
            const text = await res.text().catch(() => '')
            if (res.status === 429) {
              console.warn('[RateLimit] HTTP 429 Too Many Requests on %s:', path, text)
            }
            throw new ApiHttpError(path, res.status, text, res.headers)
          }
          onResponseHeaders?.(res.headers)
          await consumeNdjsonStream<HomeBundleStreamFrame>(res, onFrame, finalSignal)
        } catch (error) {
          if (isAbortError(error) && didTimeout()) {
            throw typeof DOMException !== 'undefined'
              ? new DOMException('Request timed out', 'TimeoutError')
              : new Error('TimeoutError')
          }
          throw error
        } finally {
          if (finalSignal && onFinalAbort) {
            finalSignal.removeEventListener('abort', onFinalAbort)
          }
          clear()
        }
      }

      try {
        try {
          await execute(`${configuredBase}${path}`, adoptedEarly)
        } catch (error) {
          if (isAbortError(error)) throw error
          if (configuredBase && isNetworkError(error)) {
            await execute(path, null)
            return
          }
          throw error
        }
      } catch (error) {
        if (isAbortError(error)) throw error
        if (isNetworkError(error)) {
          throw new Error(NETWORK_ERROR_TEXT, { cause: error })
        }
        throw error
      }
    },
  },
  metrobus: {
    summary: (dayType?: 'H' | 'C' | 'P', init?: RequestInit) => {
      const qs = dayType ? `?day_type=${encodeURIComponent(dayType)}` : ''
      return get<MetrobusSummaryResponse>(`/v1/metrobus/summary${qs}`, init)
    },
  },
}
