import { describe, expect, it } from 'vitest'
import { getDirectionLabel, getDirectionLabelMap, resolveDirectionTabLabels } from '@/utils/routeDirectionLabels'
import { computeTrailHeadingDeg, computeVariantBusCounts } from '@/utils/routeMapHelpers'
import type { BusPosition, RouteMetadata, RouteStop } from '@/api/client'

describe('routeDirectionLabels', () => {
  it('extracts D/G labels from metadata when both directions exist', () => {
    const metadata: RouteMetadata[] = [
      {
        hat_kodu: '14M',
        direction_name: 'Kadikoy - Besiktas',
        full_name: 'Kadikoy - Besiktas',
        variant_code: '14M_G_G0',
        direction: 0,
        depar_no: 1,
      },
      {
        hat_kodu: '14M',
        direction_name: 'Besiktas - Kadikoy',
        full_name: 'Besiktas - Kadikoy',
        variant_code: '14M_D_D0',
        direction: 1,
        depar_no: 2,
      },
    ]

    const map = getDirectionLabelMap(metadata)
    expect(map.G).toBe('Kadikoy')
    expect(map.D).toBe('Besiktas')
  })

  it('derives missing opposite direction label from a single direction_name', () => {
    const metadata: RouteMetadata[] = [
      {
        hat_kodu: '500T',
        direction_name: 'Tuzla - Cevizlibag',
        full_name: 'Tuzla - Cevizlibag',
        variant_code: '500T_D_D0',
        direction: 1,
        depar_no: 1,
      },
    ]

    const map = getDirectionLabelMap(metadata)
    expect(map.D).toBe('Tuzla')
    expect(map.G).toBe('Cevizlibag')
  })

  it('uses Turkish fallback labels when metadata is absent', () => {
    expect(getDirectionLabel('G', null)).toBe('Gidiş')
    expect(getDirectionLabel('D', null)).toBe('Dönüş')
    expect(getDirectionLabel('X', null)).toBe('X')
  })

  it('resolves 85C direction tabs from canonical origins without terminal collision', () => {
    const stops: RouteStop[] = [
      { route_code: '85C_G_G0', direction: 'G', sequence: 1, stop_code: '101', stop_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', latitude: 41.0, longitude: 28.9, district: null },
      { route_code: '85C_G_G0', direction: 'G', sequence: 20, stop_code: '102', stop_name: 'KAZLIÇEŞME MARMARAY', latitude: 40.99, longitude: 28.91, district: null },
      { route_code: '85C_D_D0', direction: 'D', sequence: 1, stop_code: '102', stop_name: 'KAZLIÇEŞME MARMARAY', latitude: 40.99, longitude: 28.91, district: null },
      { route_code: '85C_D_D0', direction: 'D', sequence: 20, stop_code: '101', stop_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', latitude: 41.0, longitude: 28.9, district: null },
      { route_code: '85C_D_D1', direction: 'D', sequence: 1, stop_code: '103', stop_name: 'CEVİZLİBAĞ', latitude: 41.01, longitude: 28.92, district: null },
      { route_code: '85C_D_D1', direction: 'D', sequence: 10, stop_code: '101', stop_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', latitude: 41.0, longitude: 28.9, district: null },
    ]

    const labels = resolveDirectionTabLabels(['D', 'G'], null, stops)
    expect(labels.G).toEqual({ stopName: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', tagKind: 'departure' })
    expect(labels.D).toEqual({ stopName: 'KAZLIÇEŞME MARMARAY', tagKind: 'departure' })
  })

  it('enforces disjoint terminal names even when D lacks canonical _D0 stops and would fall back to lastStops', () => {
    const stops: RouteStop[] = [
      { route_code: '85C_G_G0', direction: 'G', sequence: 1, stop_code: '101', stop_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', latitude: 41.0, longitude: 28.9, district: null },
      { route_code: '85C_G_G0', direction: 'G', sequence: 20, stop_code: '102', stop_name: 'KAZLIÇEŞME MARMARAY', latitude: 40.99, longitude: 28.91, district: null },
      { route_code: '85C_D_D1', direction: 'D', sequence: 1, stop_code: '103', stop_name: 'CEVİZLİBAĞ', latitude: 41.01, longitude: 28.92, district: null },
      { route_code: '85C_D_D1', direction: 'D', sequence: 10, stop_code: '101', stop_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', latitude: 41.0, longitude: 28.9, district: null },
      { route_code: '85C_D_D2', direction: 'D', sequence: 1, stop_code: '104', stop_name: 'TOPKAPI', latitude: 41.02, longitude: 28.93, district: null },
      { route_code: '85C_D_D2', direction: 'D', sequence: 10, stop_code: '101', stop_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', latitude: 41.0, longitude: 28.9, district: null },
    ]

    const labels = resolveDirectionTabLabels(['D', 'G'], null, stops)
    expect(labels.G.stopName).toBe('FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU')
    expect(labels.D.stopName).not.toBe(labels.G.stopName)
    expect(labels.D.tagKind).toBe('departure')
  })

  it('repairs terminal collisions even when one direction falls back to a null-tag metadata label', () => {
    const metadata: RouteMetadata[] = [
      {
        hat_kodu: '99X',
        variant_code: '99X_G_G0',
        direction: 0,
        direction_name: 'KADIKÖY - ÜSKÜDAR',
        full_name: 'KADIKÖY - ÜSKÜDAR',
        depar_no: 0,
      },
      {
        hat_kodu: '99X',
        variant_code: '99X_D_D0',
        direction: 1,
        direction_name: 'KADIKÖY',
        full_name: 'KADIKÖY',
        depar_no: 0,
      },
    ]
    const stops: RouteStop[] = [
      { route_code: '99X_G_G0', direction: 'G', sequence: 1, stop_code: '1', stop_name: 'KADIKÖY', latitude: 41, longitude: 29, district: null },
      { route_code: '99X_G_G0', direction: 'G', sequence: 10, stop_code: '2', stop_name: 'ÜSKÜDAR', latitude: 41.02, longitude: 29.01, district: null },
    ]
    const labels = resolveDirectionTabLabels(['G', 'D'], metadata, stops)
    expect(labels.G.stopName).not.toBe(labels.D.stopName)
  })
})

describe('routeMapHelpers', () => {
  it('computes variant bus counts from explicit route_variant and falls back via direction_letter', () => {
    const metadata: RouteMetadata[] = [
      { hat_kodu: '500T', variant_code: '500T_G_G0', direction: 0, direction_name: 'A - B', full_name: 'A - B', depar_no: 0 },
      { hat_kodu: '500T', variant_code: '500T_G_G1', direction: 0, direction_name: 'A - C', full_name: 'A - C', depar_no: 1 },
      { hat_kodu: '500T', variant_code: '500T_D_D0', direction: 1, direction_name: 'B - A', full_name: 'B - A', depar_no: 0 },
    ]
    const base: BusPosition = {
      kapino: 'A-1', plate: null, latitude: 41, longitude: 29, speed: 20, operator: null,
      last_seen: '12:00:00', route_code: '500T', route_name: null, direction: null,
      direction_letter: 'G', nearest_stop: null, stop_sequence: 1,
    }
    const counts = computeVariantBusCounts(
      [
        { ...base, kapino: 'A-1', route_variant: '500T_G_G1', direction_letter: 'G' },
        { ...base, kapino: 'A-2', route_variant: null, direction_letter: 'G' },
        { ...base, kapino: 'A-3', route_variant: undefined, direction_letter: 'D' },
        { ...base, kapino: 'A-4', route_variant: '500T_D_D0', direction_letter: 'D' },
      ],
      metadata,
      ['G', 'D'],
    )
    expect(counts).toEqual({ '500T_G_G1': 1, '500T_G_G0': 1, '500T_D_D0': 2 })
  })

  it('computes trail heading only when consecutive displacement is >= 15m', () => {
    // ~111m North
    expect(
      computeTrailHeadingDeg({
        latitude: 41.001,
        longitude: 29.0,
        trail: [{ lat: 41.0, lon: 29.0, ts: '12:00:00' }],
      }),
    ).toBe(0)

    // ~84m East
    expect(
      computeTrailHeadingDeg({
        latitude: 41.0,
        longitude: 29.001,
        trail: [{ lat: 41.0, lon: 29.0, ts: '12:00:00' }],
      }),
    ).toBe(90)

    // ~1.1m displacement (< 15m) -> null
    expect(
      computeTrailHeadingDeg({
        latitude: 41.00001,
        longitude: 29.0,
        trail: [{ lat: 41.0, lon: 29.0, ts: '12:00:00' }],
      }),
    ).toBeNull()

    // No trail -> null
    expect(computeTrailHeadingDeg({ latitude: 41.0, longitude: 29.0 })).toBeNull()
  })
})
