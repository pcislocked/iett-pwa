import type { HomeBundleRequest } from '@/api/client'
import { markStartupSpan } from '@/utils/startupTrace'

const EARLY_BUNDLE_MAX_AGE_MS = 8_000

export interface AdoptedEarlyHomeBundle {
  promise: Promise<Response>
  controller: AbortController
  sentWallMs: number
  sentPerfMs: number
}

/**
 * Canonical JSON signature matching the exact field order constructed by the
 * inline `<head>` early-fetch script in `index.html`.
 */
export function buildCanonicalHomeBundleKey(payload: HomeBundleRequest): string {
  const canonical: Record<string, unknown> = {
    stop_codes: payload.stop_codes,
    route_codes: payload.route_codes ?? [],
    lat: payload.lat ?? null,
    lon: payload.lon ?? null,
    radius_m: payload.radius_m ?? 500,
    nearby_limit: payload.nearby_limit ?? 5,
    include_nearby_arrivals: Boolean(payload.include_nearby_arrivals),
    include_global_notices: Boolean(payload.include_global_notices),
    include_official_announcements: Boolean(payload.include_official_announcements),
  }
  if (payload.exclude_stop_codes && payload.exclude_stop_codes.length > 0) {
    canonical.exclude_stop_codes = payload.exclude_stop_codes
  }
  return JSON.stringify(canonical)
}

/**
 * Consume and adopt an in-flight `<head>` early-fetch for `POST /v1/home/bundle/stream`
 * when URL, canonical payload, and freshness all match. Any mismatched or stale handle
 * is immediately aborted so no orphaned stream stays open.
 */
export function consumeEarlyHomeBundle(
  payload: HomeBundleRequest,
  configuredBase: string,
): AdoptedEarlyHomeBundle | null {
  if (typeof window === 'undefined') return null
  const handle = window.__IETT_EARLY_BUNDLE__
  if (!handle) return null
  delete window.__IETT_EARLY_BUNDLE__

  const expectedUrl = `${configuredBase}/v1/home/bundle/stream`
  const expectedKey = buildCanonicalHomeBundleKey(payload)
  const ageMs = Date.now() - handle.sentWallMs

  if (
    handle.controller.signal.aborted ||
    ageMs < 0 ||
    ageMs > EARLY_BUNDLE_MAX_AGE_MS ||
    handle.url !== expectedUrl ||
    handle.key !== expectedKey
  ) {
    try {
      handle.controller.abort()
    } catch {
      // ignore abort errors
    }
    return null
  }

  const nowPerf =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : handle.sentPerfMs
  const headStartMs = Math.max(0, Math.round((nowPerf - handle.sentPerfMs) * 10) / 10)
  markStartupSpan('boot:bundle-early-adopted', {
    sentMs: Math.round(handle.sentPerfMs * 10) / 10,
    headStartMs,
  })
  return {
    promise: handle.promise,
    controller: handle.controller,
    sentWallMs: handle.sentWallMs,
    sentPerfMs: handle.sentPerfMs,
  }
}

/** Abort and clear any unclaimed early-fetch (e.g. kiosk mode or navigation away from `/`). */
export function discardEarlyHomeBundle(): void {
  if (typeof window === 'undefined') return
  const handle = window.__IETT_EARLY_BUNDLE__
  if (!handle) return
  delete window.__IETT_EARLY_BUNDLE__
  try {
    handle.controller.abort()
  } catch {
    // ignore abort errors
  }
}
