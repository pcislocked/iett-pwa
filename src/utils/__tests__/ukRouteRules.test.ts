import { describe, it, expect, afterEach, vi } from 'vitest'
import type { RouteStop, ScheduledDeparture } from '@/api/client'
import {
  UK_FULL_RING_VARIANT,
  UK_GHOST_VARIANTS,
  UK_TURNAROUND_STOP_CODES,
  classifyUkSchedule,
  classifyUkVariant,
  formatUkArrivalDestination,
  getUkRingLeg,
  getUkShortBadge,
  getUkTripLabel,
  isUkRingBus,
  isUkRoute,
  selectUkLoopStops,
} from '@/utils/ukRouteRules'

describe('ukRouteRules compatibility helpers', () => {
  afterEach(() => {
    vi.doUnmock('@/utils/routeRulesEngine')
    vi.resetModules()
  })

  it('exposes bundled UK rule constants and handles null/whitespace route codes', () => {
    expect(UK_FULL_RING_VARIANT).toBe('UK_G_D0')
    expect(UK_GHOST_VARIANTS.has('UK_G_D7178')).toBe(true)
    expect(UK_TURNAROUND_STOP_CODES.has('292212')).toBe(true)
    expect(UK_TURNAROUND_STOP_CODES.has('266891')).toBe(true)

    expect(isUkRoute('  uk  ')).toBe(true)
    expect(isUkRoute(null)).toBe(false)
    expect(isUkRoute(undefined)).toBe(false)
    expect(isUkRoute('')).toBe(false)
  })

  it('returns trip labels and short badges for all non-ghost UK trip kinds', () => {
    expect(getUkTripLabel('full_ring')).toBe('Kadıköy > Uzunçayır > Kadıköy')
    expect(getUkTripLabel('uzuncayir_to_kadikoy')).toBe('Uzunçayır → Kadıköy')
    expect(getUkTripLabel('kadikoy_to_uzuncayir')).toBe('Kadıköy → Uzunçayır')

    expect(getUkShortBadge('full_ring')).toBe('Ring')
    expect(getUkShortBadge('uzuncayir_to_kadikoy')).toBe('U→K')
    expect(getUkShortBadge('kadikoy_to_uzuncayir')).toBe('K→U')
  })

  it('resolves ring legs along the UK loop and classifies unknown variants to full_ring', () => {
    const loop: RouteStop[] = [
      { route_code: 'UK_G_D0', direction: 'G', sequence: 1, stop_code: '414031', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
      { route_code: 'UK_G_D0', direction: 'G', sequence: 2, stop_code: '292212', stop_name: 'UZUNÇAYIR', latitude: 41.0, longitude: 29.05, district: null },
      { route_code: 'UK_G_D0', direction: 'G', sequence: 3, stop_code: '266891', stop_name: 'UZUNÇAYIR DÖNÜŞ', latitude: 41.0, longitude: 29.05, district: null },
      { route_code: 'UK_G_D0', direction: 'G', sequence: 4, stop_code: '414031', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
    ]

    expect(getUkRingLeg(1, loop)).toBe('to')
    expect(getUkRingLeg(2, loop)).toBe('to')
    expect(getUkRingLeg(3, loop)).toBe('from')
    expect(getUkRingLeg(null, loop)).toBeNull()

    expect(classifyUkVariant(null, null)).toBe('full_ring')
    expect(classifyUkVariant('UK_UNKNOWN', 'G')).toBe('full_ring')
    expect(isUkRingBus({ route_code: 'UK', route_variant: 'UK_G_D0', direction_letter: 'G' })).toBe(true)
  })

  it('classifies schedule with default filter, kadikoy_to_uzuncayir filter, and preserves official_note_id', () => {
    const schedule: ScheduledDeparture[] = [
      {
        route_code: 'UK',
        route_name: 'UK',
        route_variant: 'UK_G_D0',
        direction: 'G',
        day_type: 'P',
        service_type: 'Normal',
        departure_time: '06:00',
        official_note_id: 'note-1',
      },
      {
        route_code: 'UK',
        route_name: 'UK',
        route_variant: 'UK_G_D7104',
        direction: 'G',
        day_type: 'P',
        service_type: 'Normal',
        departure_time: '07:15',
      },
    ]

    const defaultFiltered = classifyUkSchedule(schedule, 'P')
    expect(defaultFiltered).toHaveLength(2)
    expect(defaultFiltered[0]?.official_note_id).toBe('note-1')
    expect(defaultFiltered[0]?.ukKind).toBe('full_ring')
    expect('official_note_id' in (defaultFiltered[1] ?? {})).toBe(false)

    const shortOutbound = classifyUkSchedule(schedule, 'P', 'kadikoy_to_uzuncayir')
    expect(shortOutbound).toHaveLength(1)
    expect(shortOutbound[0]?.ukKind).toBe('kadikoy_to_uzuncayir')
  })

  it('delegates selectUkLoopStops and formatUkArrivalDestination with explicit variants', () => {
    const stops: RouteStop[] = [
      { route_code: 'UK_G_D0', direction: 'G', sequence: 1, stop_code: '414031', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
    ]
    expect(selectUkLoopStops(stops)).toEqual(stops)

    expect(
      formatUkArrivalDestination({
        route_code: 'UK',
        route_variant: 'UK_G_D7104',
        destination: 'UZUNÇAYIR',
      }),
    ).toBe('Kadıköy → Uzunçayır')
    expect(
      formatUkArrivalDestination({
        route_code: '500T',
        route_variant: '500T_G_D0',
        destination: 'CEVİZLİBAĞ',
      }),
    ).toBe('CEVİZLİBAĞ')
  })

  it('falls back cleanly to hardcoded labels, badges, constants, and full_ring when UK rule omits optional fields', async () => {
    vi.resetModules()
    vi.doMock('@/utils/routeRulesEngine', async () => {
      const actual = await vi.importActual<typeof import('@/utils/routeRulesEngine')>(
        '@/utils/routeRulesEngine',
      )
      return {
        ...actual,
        getRouteRule: () => ({ mode: 'unified_ring' as const }),
        classifyRouteVariant: () => ({ id: 'other_kind', label: 'Other', shortBadge: 'O' }),
      }
    })

    const freshUk = await import('@/utils/ukRouteRules')
    expect(freshUk.UK_FULL_RING_VARIANT).toBe('UK_G_D0')
    expect(freshUk.UK_GHOST_VARIANTS.has('UK_G_D7178')).toBe(true)
    expect(freshUk.UK_TURNAROUND_STOP_CODES.has('292212')).toBe(true)

    expect(freshUk.classifyUkVariant('UK_CUSTOM', 'G')).toBe('full_ring')
    expect(freshUk.getUkTripLabel('full_ring')).toBe('Kadıköy > Uzunçayır > Kadıköy')
    expect(freshUk.getUkTripLabel('uzuncayir_to_kadikoy')).toBe('Uzunçayır → Kadıköy')
    expect(freshUk.getUkTripLabel('kadikoy_to_uzuncayir')).toBe('Kadıköy → Uzunçayır')

    expect(freshUk.getUkShortBadge('full_ring')).toBe('Ring')
    expect(freshUk.getUkShortBadge('uzuncayir_to_kadikoy')).toBe('U→K')
    expect(freshUk.getUkShortBadge('kadikoy_to_uzuncayir')).toBe('K→U')
  })
})
