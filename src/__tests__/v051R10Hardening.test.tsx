import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'

// Stateful Leaflet shim that fires real moveend/zoomend callbacks to MapViewportTracker
const mapState = {
  center: { lat: 41.015, lng: 28.98 },
  zoom: 11,
  handlers: {} as { moveend?: () => void; zoomend?: () => void },
}

const mockLeafletMap = {
  getCenter: () => ({
    lat: mapState.center.lat,
    lng: mapState.center.lng,
    distanceTo: (other: [number, number] | { lat: number; lng: number }) => {
      const lat = Array.isArray(other) ? other[0] : other.lat
      const lng = Array.isArray(other) ? other[1] : other.lng
      return Math.hypot(mapState.center.lat - lat, mapState.center.lng - lng) * 111_000
    },
  }),
  getBounds: () => ({
    contains: () => true,
    getNorthEast: () => ({ lat: mapState.center.lat + 0.01, lng: mapState.center.lng + 0.01 }),
  }),
  getZoom: () => mapState.zoom,
  setView: vi.fn((coords: [number, number], zoom?: number) => {
    mapState.center = { lat: coords[0], lng: coords[1] }
    if (typeof zoom === 'number') mapState.zoom = zoom
    mapState.handlers.moveend?.()
    mapState.handlers.zoomend?.()
  }),
  flyTo: vi.fn((coords: [number, number], zoom?: number) => {
    mapState.center = { lat: coords[0], lng: coords[1] }
    if (typeof zoom === 'number') mapState.zoom = zoom
    mapState.handlers.moveend?.()
    mapState.handlers.zoomend?.()
  }),
  flyToBounds: vi.fn(),
  panTo: vi.fn(),
  panBy: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  invalidateSize: vi.fn(),
  latLngToContainerPoint: () => ({ distanceTo: () => 0 }),
  on: vi.fn(),
  off: vi.fn(),
}

vi.mock('react-leaflet', () => ({
  MapContainer: React.forwardRef(function MockMapContainer(
    { children }: { children?: React.ReactNode },
    ref: React.ForwardedRef<unknown>,
  ) {
    React.useImperativeHandle(ref, () => mockLeafletMap)
    return <div data-testid="mock-map">{children}</div>
  }),
  TileLayer: () => null,
  CircleMarker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  useMap: () => mockLeafletMap,
  useMapEvents: (handlers: { moveend?: () => void; zoomend?: () => void }) => {
    Object.assign(mapState.handlers, handlers)
    return mockLeafletMap
  },
}))

vi.mock('@/hooks/useMapTiles', () => ({
  useMapTiles: () => ({
    currentUrl: 'https://example.com/{z}/{x}/{y}.png',
    currentAttribution: 'test',
    currentSubdomains: undefined,
    satellite: false,
    toggleSatellite: vi.fn(),
    mapClassName: '',
    tileClassName: '',
  }),
}))

vi.mock('@/hooks/useFleet', () => ({
  useFleet: () => ({ data: [], error: null, isLoading: false }),
  useRouteBuses: () => ({ data: [], isLoading: false }),
}))

vi.mock('@/hooks/useArrivals', () => ({
  useArrivals: () => ({ data: [], loading: false, error: null }),
}))

vi.mock('@/components/CanvasFleetLayer', () => ({
  default: () => null,
}))

import MapPage from '@/pages/MapPage'
import NearbyPage from '@/pages/NearbyPage'
import RoutePage from '@/pages/RoutePage'
import { getIstanbulServiceDayType } from '@/utils/serviceDay'
import LocationConsentModal from '@/components/LocationConsentModal'
import { api } from '@/api/client'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { DEFAULT_MOCK_LOCATION, useLocationManager } from '@/hooks/useLocationManager'
import { APP_RESET_EVENT, nukeAllAppData } from '@/utils/nukeAppData'
import { triggerAppResetSync } from '@/utils/appResetBus'
import {
  SETTINGS_KEY,
  resolveEffectiveApiBase,
  resolveEffectiveApiOrigin,
} from '@/utils/settings'

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

const originalFetch = globalThis.fetch

describe('v0.5.1 Round 10 hardening regressions', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    triggerAppResetSync()
    mapState.center = { lat: 41.015, lng: 28.98 }
    mapState.zoom = 11
    mapState.handlers = {}
    vi.clearAllMocks()
    globalThis.fetch = originalFetch
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn(),
      },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('same_coordinate_gps_recenter_then_reset_blocks_area_dispatch', async () => {
    // H1: Identical-coordinate GPS recenter after manual pan restores GPS provenance so reset returns to zoom 11.
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )

    const getCurrentPosition = vi.fn((success: PositionCallback) => {
      success({
        coords: {
          latitude: 41.0555,
          longitude: 29.0555,
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      } as GeolocationPosition)
    })
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition },
    })

    const nearbySpy = vi.spyOn(api.stops, 'nearby').mockResolvedValue([])

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // 1. Wait for initial GPS fix to fly map to (41.0555, 29.0555) zoom 15
    await waitFor(() => {
      expect(mapState.center.lat).toBeCloseTo(41.0555, 4)
      expect(mapState.zoom).toBe(15)
    })
    // Wait past MapViewportTracker's 100ms debounce so mapZoom updates to 15
    await new Promise((r) => setTimeout(r, 140))

    // 2. Manually pan far away from GPS fix (clears viewportGpsOriginRef)
    act(() => {
      mapState.center = { lat: 41.01, lng: 29.01 }
      mapState.handlers.moveend?.()
    })
    await new Promise((r) => setTimeout(r, 140))
    expect(mapState.center.lat).toBeCloseTo(41.01, 4)

    // 3. Request location again with IDENTICAL GPS coordinates (41.0555, 29.0555)
    const gpsBtn = screen.getByTitle(/Konumumu Bul|Find Me/i)
    fireEvent.click(gpsBtn)
    await waitFor(() => {
      expect(mapState.center.lat).toBeCloseTo(41.0555, 4)
      expect(mapState.zoom).toBe(15)
    })
    await new Promise((r) => setTimeout(r, 140))
    nearbySpy.mockClear()

    // 4. Trigger cross-tab reset
    act(() => {
      localStorage.clear()
      window.dispatchEvent(new CustomEvent(APP_RESET_EVENT, { detail: { id: 'r10-h1-reset' } }))
    })

    // Viewport MUST return to safe zoom 11 and Search Area button must not dispatch old GPS coords
    await waitFor(() => {
      expect(mapState.zoom).toBe(11)
      expect(mapState.center.lat).toBeCloseTo(41.015, 3)
    })
    expect(screen.queryByRole('button', { name: /Bu Bölgedeki Durakları Ara|Search Stops Here/i })).not.toBeInTheDocument()
    expect(nearbySpy).not.toHaveBeenCalled()
  })

  it('failed_factory_reset_preserves_unsaved_gps_denial', async () => {
    // H2: Failed removal of iett-prefs during factory reset preserves unsaved in-memory GPS denial.
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )

    const getCurrentPosition = vi.fn()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition },
    })

    const { result, unmount } = renderHook(() => useUserPrefs())
    expect(result.current.prefs.gpsConsent).toBe('granted')

    // Fail persisting gpsConsent='denied' -> activates in-memory revocation floor
    const origSetItem = Storage.prototype.setItem
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      val: string,
    ) {
      if (this === localStorage && key === 'iett-prefs') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError')
      }
      return origSetItem.call(this, key, val)
    })

    let persistedOk = true
    act(() => {
      persistedOk = result.current.setGpsConsent('denied')
    })
    expect(persistedOk).toBe(false)
    expect(result.current.prefs.gpsConsent).toBe('denied')
    setItemSpy.mockRestore()
    unmount()

    // Fail removing iett-prefs during factory reset
    const origRemoveItem = Storage.prototype.removeItem
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (this === localStorage && key === 'iett-prefs') {
        throw new DOMException('SecurityError', 'SecurityError')
      }
      return origRemoveItem.call(this, key)
    })

    const failedNuke = await nukeAllAppData()
    expect(failedNuke.ok).toBe(false)
    expect(failedNuke.remainingKeys).toContain('iett-prefs')
    removeSpy.mockRestore()

    // Newly mounted location manager MUST remain denied and NEVER invoke native GPS
    const { result: locResult, unmount: unmountLoc } = renderHook(() => {
      const prefsHook = useUserPrefs()
      const locHook = useLocationManager()
      return { prefsHook, locHook }
    })
    expect(locResult.current.prefsHook.prefs.gpsConsent).toBe('denied')
    expect(getCurrentPosition).not.toHaveBeenCalled()
    unmountLoc()

    // Once factory reset actually succeeds in erasing iett-prefs, revocation floor clears cleanly
    const okNuke = await nukeAllAppData()
    expect(okNuke.ok).toBe(true)
    const { result: freshResult } = renderHook(() => useUserPrefs())
    expect(freshResult.current.prefs.gpsConsent).toBe('pending')
  })

  it('backup_origin_comparison_resolves_build_time_api_base', async () => {
    // H3: Effective origin comparison resolves VITE_API_BASE_URL identically to api/client.ts in both directions.
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.prod.example/base')

    expect(resolveEffectiveApiBase('')).toBe('https://api.prod.example/base')
    expect(resolveEffectiveApiBase('/api')).toBe('/api')
    expect(resolveEffectiveApiOrigin('')).toBe('https://api.prod.example')
    expect(resolveEffectiveApiOrigin('/api')).toBe(window.location.origin)
    expect(resolveEffectiveApiOrigin('https://api.prod.example/v2')).toBe('https://api.prod.example')
    expect(resolveEffectiveApiOrigin('https://other.example/api')).toBe('https://other.example')

    // Direction 1: runtime '/api' (same-origin) + granted GPS -> importing empty apiBase '' switches to build-time origin -> downgrades consent to 'denied'
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: '/api', refreshInterval: 20, autoLocate: false }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )

    const { result: h1 } = renderHook(() => useUserPrefs())
    let res1: { success: boolean } = { success: false }
    await act(async () => {
      res1 = await h1.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { onboardingCompleted: true, gpsConsent: 'granted' },
          settings: { apiBase: '' },
        }),
      )
    })
    expect(res1.success).toBe(true)
    expect(h1.current.prefs.gpsConsent).toBe('denied')

    // Direction 2: runtime '' (build-time origin) + granted GPS -> importing '/api' switches back to same-origin -> downgrades consent to 'denied'
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: '', refreshInterval: 20, autoLocate: false }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: 'https://api.prod.example', gpsConsentGrantId: 'test-grant-1' }),
    )
    triggerAppResetSync()

    const { result: h2 } = renderHook(() => useUserPrefs())
    let res2: { success: boolean } = { success: false }
    await act(async () => {
      res2 = await h2.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { onboardingCompleted: true, gpsConsent: 'granted' },
          settings: { apiBase: '/api' },
        }),
      )
    })
    expect(res2.success).toBe(true)
    expect(h2.current.prefs.gpsConsent).toBe('denied')

    // Same effective origin: '' (https://api.prod.example/base) -> 'https://api.prod.example/v2' preserves 'granted'
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: '', refreshInterval: 20, autoLocate: false }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: 'https://api.prod.example', gpsConsentGrantId: 'test-grant-1' }),
    )
    triggerAppResetSync()

    const { result: h3 } = renderHook(() => useUserPrefs())
    let res3: { success: boolean } = { success: false }
    await act(async () => {
      res3 = await h3.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { onboardingCompleted: true, gpsConsent: 'granted' },
          settings: { apiBase: 'https://api.prod.example/v2' },
        }),
      )
    })
    expect(res3.success).toBe(true)
    expect(h3.current.prefs.gpsConsent).toBe('granted')
  })

  it('revocation_clears_completed_gps_area_results_only', async () => {
    // M1: Completed GPS area results clear atomically on revocation while manual area results survive.
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success({
            coords: {
              latitude: 41.0555,
              longitude: 29.0555,
              accuracy: 10,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null,
              toJSON: () => ({}),
            },
            timestamp: Date.now(),
            toJSON: () => ({}),
          } as GeolocationPosition)
        }),
      },
    })

    vi.spyOn(api.stops, 'nearby').mockResolvedValue([
      {
        stop_code: '9001',
        stop_name: 'GPS AREA STOP',
        latitude: 41.0556,
        longitude: 29.0556,
        direction: null,
        district: null,
        distance_m: 15,
      },
    ])

    const qc = createTestClient()
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(mapState.zoom).toBe(15))
    await new Promise((r) => setTimeout(r, 140))

    // Run GPS-centered area search
    const searchBtn = await screen.findByRole('button', {
      name: /Bu Bölgedeki Durakları Ara|Search Stops Here/i,
    })
    fireEvent.click(searchBtn)
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Bölge duraklarını temizle|Clear area stops/i }),
      ).toBeInTheDocument()
    })

    // Revoke consent from another tab -> GPS area results & clear button MUST disappear immediately
    act(() => {
      const nextRaw = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' })
      localStorage.setItem('iett-prefs', nextRaw)
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'iett-prefs', newValue: nextRaw }),
      )
    })

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: /Bölge duraklarını temizle|Clear area stops/i }),
      ).not.toBeInTheDocument()
    })
    unmount()

    // Part B: Intentionally manual area search MUST survive consent revocation
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    triggerAppResetSync()
    const qc2 = createTestClient()
    render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(mapState.zoom).toBe(15))
    await new Promise((r) => setTimeout(r, 140))

    // Manually pan away before searching
    act(() => {
      mapState.center = { lat: 41.01, lng: 29.01 }
      mapState.handlers.moveend?.()
    })
    await new Promise((r) => setTimeout(r, 140))

    const manualSearchBtn = await screen.findByRole('button', {
      name: /Bu Bölgedeki Durakları Ara|Search Stops Here/i,
    })
    fireEvent.click(manualSearchBtn)
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Bölge duraklarını temizle|Clear area stops/i }),
      ).toBeInTheDocument()
    })

    // Revoke consent -> manual area results MUST remain intact
    act(() => {
      const nextRaw = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' })
      localStorage.setItem('iett-prefs', nextRaw)
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'iett-prefs', newValue: nextRaw }),
      )
    })
    await new Promise((r) => setTimeout(r, 60))
    expect(
      screen.getByRole('button', { name: /Bölge duraklarını temizle|Clear area stops/i }),
    ).toBeInTheDocument()
  })

  it('transient_reconciliation_and_retry_guard_failures_settle_loading', async () => {
    // Part A (M2): Transient storage read failure during post-permission reconciliation settles loading to mock fallback.
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'pending' }),
    )

    let resolvePermission!: (val: PermissionStatus) => void
    const permPromise = new Promise<PermissionStatus>((resolve) => {
      resolvePermission = resolve
    })
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: {
        query: vi.fn(() => permPromise),
      },
    })

    const { result, unmount } = renderHook(() => useLocationManager())
    expect(result.current.loading).toBe(true)

    const origGetItem = Storage.prototype.getItem
    let failNextPrefsRead = true
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (this === localStorage && key === 'iett-prefs' && failNextPrefsRead) {
        failNextPrefsRead = false
        throw new DOMException('TransientStorageError', 'SecurityError')
      }
      return origGetItem.call(this, key)
    })

    await act(async () => {
      resolvePermission({ state: 'granted' } as PermissionStatus)
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(result.current.loading).toBe(false)
      expect(result.current.location).toEqual(DEFAULT_MOCK_LOCATION)
    })
    getSpy.mockRestore()
    unmount()

    // Part B (M3): NearbyPage settles into recoverable error state when beforeDispatch blocks fallback retry on transient read failure.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://primary.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: 'https://primary.example', gpsConsentGrantId: 'test-grant-1' }),
    )
    triggerAppResetSync()

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success({
            coords: {
              latitude: 41.0555,
              longitude: 29.0555,
              accuracy: 10,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              speed: null,
              toJSON: () => ({}),
            },
            timestamp: Date.now(),
            toJSON: () => ({}),
          } as GeolocationPosition)
        }),
      },
    })

    let injectRetryReadFailure = false
    const retryGetSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (this === localStorage && key === 'iett-prefs' && injectRetryReadFailure) {
        injectRetryReadFailure = false
        throw new DOMException('TransientReadError', 'SecurityError')
      }
      return origGetItem.call(this, key)
    })

    const fetchMock = vi.fn().mockImplementation(async () => {
      // Trigger transient read error right before client.ts runs same-origin fallback beforeDispatch()
      injectRetryReadFailure = true
      throw new TypeError('Failed to fetch')
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/nearby']}>
          <NearbyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Fallback retry must be blocked (only 1 fetch attempt) AND Nearby MUST settle out of loading into error state
    await waitFor(() => {
      expect(screen.getByText(/Duraklar yüklenemedi|Could not load stops/i)).toBeInTheDocument()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    retryGetSpy.mockRestore()
  })

  it('locked_route_embed_uses_istanbul_service_day_and_rollover', async () => {
    // M4: Pure service-day helper handles Istanbul weekday/weekend + 00:00–04:59 overnight service boundaries
    expect(getIstanbulServiceDayType(new Date('2026-12-20T09:00:00Z'))).toBe('P') // Sun 12:00 TRT
    expect(getIstanbulServiceDayType(new Date('2026-12-20T00:30:00Z'))).toBe('C') // Sun 03:30 TRT -> Sat overnight
    expect(getIstanbulServiceDayType(new Date('2026-12-21T01:59:00Z'))).toBe('P') // Mon 04:59 TRT -> Sun overnight
    expect(getIstanbulServiceDayType(new Date('2026-12-21T02:00:00Z'))).toBe('H') // Mon 05:00 TRT -> Mon weekday
    expect(getIstanbulServiceDayType(new Date('2026-12-19T01:30:00Z'))).toBe('H') // Sat 04:30 TRT -> Fri overnight
    expect(getIstanbulServiceDayType(new Date('2026-12-19T02:00:00Z'))).toBe('C') // Sat 05:00 TRT -> Sat

    // Integration: locked embed starts on Sunday overnight (Mon 04:59:30 TRT -> 'P') and rolls over to weekday ('H') at 05:00 TRT
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-21T01:59:30Z'))

    vi.spyOn(api.routes, 'metadata').mockResolvedValue([
      {
        hat_kodu: '500T',
        variant_code: '500T_G_D0',
        direction: 0,
        direction_name: 'TUZLA - CEVİZLİBAĞ',
        full_name: 'TUZLA - CEVİZLİBAĞ',
        depar_no: 1,
      },
    ])
    vi.spyOn(api.routes, 'stops').mockResolvedValue([
      {
        route_code: '500T_G_D0',
        direction: 'G',
        sequence: 1,
        stop_code: '225652',
        stop_name: 'KOZYATAĞI METRO',
        latitude: 40.97,
        longitude: 29.1,
        district: null,
      },
    ])
    vi.spyOn(api.routes, 'schedule').mockResolvedValue([
      {
        route_code: '500T',
        route_variant: '500T_G_D0',
        route_name: 'TUZLA',
        direction: 'G',
        day_type: 'P',
        service_type: 'N',
        departure_time: '10:17',
      },
      {
        route_code: '500T',
        route_variant: '500T_G_D0',
        route_name: 'TUZLA',
        direction: 'G',
        day_type: 'H',
        service_type: 'N',
        departure_time: '08:43',
      },
    ])
    vi.spyOn(api.routes, 'announcements').mockResolvedValue([])
    vi.spyOn(api.routes, 'buses').mockResolvedValue([])

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/embed/routes/500T?interactive=0']}>
          <Routes>
            <Route path="/embed/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Initially Mon 04:59:30 TRT -> service day 'P' -> Pazar tab selected & displays 10:17 (hour 10, min 17)
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Pazar|Sunday/i })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByText('17')).toBeInTheDocument()
    })
    expect(screen.queryByText('43')).not.toBeInTheDocument()

    // Advance clock 60s across 05:00 TRT -> locked display rolls over automatically to weekday 'H' (08:43)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Hafta İçi|Weekday/i })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      expect(screen.getByText('43')).toBeInTheDocument()
    })
    expect(screen.queryByText('17')).not.toBeInTheDocument()
  })

  it('consent_modal_denial_focuses_acknowledgment_button', async () => {
    // Section 4: Transitioning to denial acknowledgment focuses the gotIt button instead of dropping focus to BODY.
    render(<LocationConsentModal onConfirm={vi.fn()} onDismiss={vi.fn()} />)

    const denyBtn = screen.getByRole('button', { name: /İzin Verme|Deny|Konum Kullanma/i })
    fireEvent.click(denyBtn)

    const ackBtn = await screen.findByRole('button', { name: /Anladım|Got it/i })
    await waitFor(() => {
      expect(document.activeElement).toBe(ackBtn)
    })
  })
})
