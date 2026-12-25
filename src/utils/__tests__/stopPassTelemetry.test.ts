import { describe, it, expect } from 'vitest'
import {
  computeValidLastStopAgeSec,
  getStopPassStaleThresholds,
  isStopPassTelemetryStale,
} from '@/utils/stopPassTelemetry'

describe('stopPassTelemetry (Madde 18)', () => {
  it('computes segment-aware dynamic distance and age thresholds', () => {
    // Default fallback when next_stop_segment_m is null/undefined
    expect(getStopPassStaleThresholds(null)).toEqual({
      maxDistM: 2220,
      maxAgeSec: 900,
    })

    // Short urban hop (450m) floors at 2000m / 900s
    expect(getStopPassStaleThresholds(450)).toEqual({
      maxDistM: 2000,
      maxAgeSec: 900,
    })

    // FSM Bridge (~5800m) scales thresholds up
    expect(getStopPassStaleThresholds(5800)).toEqual({
      maxDistM: 8430,
      maxAgeSec: 2688,
    })

    // 500T TEM expressway segment (~13500m) scales thresholds up
    expect(getStopPassStaleThresholds(13500)).toEqual({
      maxDistM: 18825,
      maxAgeSec: 5460,
    })
  })

  it('returns null age and false stale when last_stop_passed_at is null/empty/unparseable', () => {
    const freshGps = new Date(Date.now() - 15_000).toISOString()
    expect(
      computeValidLastStopAgeSec({ last_stop_passed_at: null, last_stop_passed_age_s: 3600 }),
    ).toBeNull()
    expect(
      computeValidLastStopAgeSec({ last_stop_passed_at: '   ', last_stop_passed_age_s: 3600 }),
    ).toBeNull()
    expect(
      isStopPassTelemetryStale({
        bus: {
          last_stop_passed_at: null,
          last_stop_passed_age_s: 3600,
          last_stop_distance_m: 9000,
          next_stop_segment_m: 450,
        },
        lastStopAgeSec: 3600,
        gpsLastSeenTs: freshGps,
        predictionType: 'live',
      }),
    ).toBe(false)
  })

  it('suppresses false-positive stuck alerts on FSM Bridge & 500T TEM while flagging stuck urban buses', () => {
    const freshGps = new Date(Date.now() - 20_000).toISOString()

    // FSM Bridge (5800m): 5500m & 20m (1200s) -> NOT stuck
    expect(
      isStopPassTelemetryStale({
        bus: {
          last_stop_passed_at: '13:00:00',
          last_stop_passed_age_s: 1200,
          last_stop_distance_m: 5500,
          next_stop_segment_m: 5800,
        },
        lastStopAgeSec: 1200,
        gpsLastSeenTs: freshGps,
        predictionType: 'live',
      }),
    ).toBe(false)

    // 500T TEM (13500m): 12500m & 45m (2700s) -> NOT stuck
    expect(
      isStopPassTelemetryStale({
        bus: {
          last_stop_passed_at: '13:00:00',
          last_stop_passed_age_s: 2700,
          last_stop_distance_m: 12500,
          next_stop_segment_m: 13500,
        },
        lastStopAgeSec: 2700,
        gpsLastSeenTs: freshGps,
        predictionType: 'live',
      }),
    ).toBe(false)

    // Urban hop (450m): 6000m & 29m (1740s) -> STUCK
    expect(
      isStopPassTelemetryStale({
        bus: {
          last_stop_passed_at: '13:00:00',
          last_stop_passed_age_s: 1740,
          last_stop_distance_m: 6000,
          next_stop_segment_m: 450,
        },
        lastStopAgeSec: 1740,
        gpsLastSeenTs: freshGps,
        predictionType: 'live',
      }),
    ).toBe(true)

    // Unknown prediction_type (null) or non-live route (routeIsLive: false) -> NOT stuck
    expect(
      isStopPassTelemetryStale({
        bus: {
          last_stop_passed_at: '13:00:00',
          last_stop_passed_age_s: 1740,
          last_stop_distance_m: 6000,
          next_stop_segment_m: 450,
        },
        lastStopAgeSec: 1740,
        gpsLastSeenTs: freshGps,
        predictionType: null,
      }),
    ).toBe(false)
    expect(
      isStopPassTelemetryStale({
        bus: {
          last_stop_passed_at: '13:00:00',
          last_stop_passed_age_s: 1740,
          last_stop_distance_m: 6000,
          next_stop_segment_m: 450,
        },
        lastStopAgeSec: 1740,
        gpsLastSeenTs: freshGps,
        routeIsLive: false,
      }),
    ).toBe(false)
  })
})
