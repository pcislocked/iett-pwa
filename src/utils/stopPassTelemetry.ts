import type { BusPosition } from '@/api/client'
import { isGpsStale, parseGpsTimestamp } from '@/utils/dateUtils'

export interface StopPassStaleThresholds {
  maxDistM: number
  maxAgeSec: number
}

/**
 * Computes segment-aware distance and age thresholds for detecting a stuck
 * onboard stop-pass counter. Long bridge/expressway segments (e.g. FSM Bridge
 * or 500T TEM hops) scale the thresholds up so normal travel is not flagged.
 */
export function getStopPassStaleThresholds(
  nextStopSegmentM?: number | null,
): StopPassStaleThresholds {
  const distSeg = nextStopSegmentM != null && nextStopSegmentM > 0 ? nextStopSegmentM : 1200
  const ageSeg = nextStopSegmentM != null && nextStopSegmentM > 0 ? nextStopSegmentM : 800
  return {
    maxDistM: Math.max(2000, Math.round(distSeg * 1.35) + 600),
    maxAgeSec: Math.max(900, Math.round((ageSeg / 1000) * 360) + 600),
  }
}

/**
 * Returns a valid non-negative stop-pass age in seconds ONLY when
 * `last_stop_passed_at` is present and parseable. Returns `null` otherwise.
 */
export function computeValidLastStopAgeSec(
  bus: Pick<BusPosition, 'last_stop_passed_at' | 'last_stop_passed_age_s'> | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!bus?.last_stop_passed_at) return null
  const trimmed = bus.last_stop_passed_at.trim()
  if (!trimmed) return null
  const parsedTs = parseGpsTimestamp(trimmed, nowMs)
  if (!parsedTs) return null
  if (bus.last_stop_passed_age_s != null && Number.isFinite(bus.last_stop_passed_age_s)) {
    return Math.max(0, bus.last_stop_passed_age_s)
  }
  return Math.max(0, Math.floor((nowMs - parsedTs.getTime()) / 1000))
}

/**
 * Determines whether a vehicle's stop-pass counter looks stuck despite fresh GPS.
 * Strictly returns `false` for scheduled trips, stale GPS, or null `last_stop_passed_at`.
 */
export function isStopPassTelemetryStale(params: {
  bus:
    | Pick<
        BusPosition,
        'last_stop_passed_at' | 'last_stop_passed_age_s' | 'last_stop_distance_m' | 'next_stop_segment_m'
      >
    | null
    | undefined
  lastStopAgeSec: number | null
  gpsLastSeenTs?: string | null
  predictionType?: 'live' | 'scheduled' | null
  routeIsLive?: boolean | null
}): boolean {
  const { bus, lastStopAgeSec, gpsLastSeenTs, predictionType, routeIsLive } = params
  if (routeIsLive === false) return false
  if (predictionType !== undefined && predictionType !== 'live') return false
  if (isGpsStale(gpsLastSeenTs)) return false
  if (!bus?.last_stop_passed_at || lastStopAgeSec == null) return false

  const { maxDistM, maxAgeSec } = getStopPassStaleThresholds(bus.next_stop_segment_m)
  return (
    (bus.last_stop_distance_m != null && bus.last_stop_distance_m >= maxDistM) ||
    lastStopAgeSec >= maxAgeSec
  )
}
