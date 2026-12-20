import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api, type BusPosition, type NearbyStop } from '@/api/client'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { useFavorites } from '@/hooks/useFavorites'
import { DEFAULT_MOCK_LOCATION } from '@/hooks/useLocationManager'
import { triggerAppResetSync } from '@/utils/appResetBus'
import {
  clearEphemeralMapCoords,
  registerEphemeralMapCoords,
} from '@/utils/ephemeralMapCoords'
import NearbyPage from '@/pages/NearbyPage'
import SettingsPage from '@/pages/SettingsPage'
import MapPage from '@/pages/MapPage'

const mockMapViewportCallbacks: Array<() => void> = []
const mockMapState = {
  zoom: 15,
  center: { lat: 41.02, lng: 29.01 },
}

const mockLeafletMapInstance = {
  getZoom: () => mockMapState.zoom,
  getCenter: () => ({
    lat: mockMapState.center.lat,
    lng: mockMapState.center.lng,
    distanceTo: () => 500,
  }),
  getBounds: () => ({
    getNorthEast: () => ({ lat: 41.03, lng: 29.02 }),
    contains: () => true,
  }),
  panBy: vi.fn(),
  panTo: vi.fn(),
  flyTo: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
}

vi.mock('react-leaflet', () => ({
  MapContainer: React.forwardRef(function MockMapContainer(
    { children }: { children?: React.ReactNode },
    ref: React.ForwardedRef<unknown>,
  ) {
    React.useImperativeHandle(ref, () => mockLeafletMapInstance)
    return <div data-testid="mock-map">{children}</div>
  }),
  TileLayer: () => null,
  CircleMarker: () => null,
  Marker: () => null,
  Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  useMap: () => mockLeafletMapInstance,
  useMapEvents: (handlers: { zoomend?: () => void; moveend?: () => void }) => {
    React.useEffect(() => {
      const fire = () => {
        handlers.zoomend?.()
        handlers.moveend?.()
      }
      mockMapViewportCallbacks.push(fire)
      fire()
      return () => {
        const idx = mockMapViewportCallbacks.indexOf(fire)
        if (idx >= 0) mockMapViewportCallbacks.splice(idx, 1)
      }
    }, [handlers])
    return mockLeafletMapInstance
  },
}))

vi.mock('@/components/CanvasFleetLayer', () => ({
  default: () => <div data-testid="mock-canvas-fleet" />,
}))

vi.mock('@/components/MockLocationPicker', () => ({
  default: () => <div data-testid="mock-location-picker" />,
}))

function createTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  })
}

function createDeferred<T>() {
  let resolve!: (val: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const SAMPLE_BUS: BusPosition = {
  kapino: 'C-466',
  plate: '34 HO 1000',
  route_code: '500T',
  route_name: 'TUZLA - CEVİZLİBAĞ',
  direction: 'CEVİZLİBAĞ',
  direction_letter: 'G',
  latitude: 41.02,
  longitude: 29.01,
  speed: 35,
  last_seen: '10:00:00',
  nearest_stop: '225652',
  stop_sequence: 1,
  operator: 'ÖHO',
}

describe('v0.5.1 Round 6 Astra Hardening Fixes', () => {
  beforeEach(() => {
    vi.stubGlobal('__APP_VERSION__', '0.5.1')
    localStorage.clear()
    sessionStorage.clear()
    clearEphemeralMapCoords()
    mockMapState.zoom = 15
    mockMapState.center = { lat: 41.02, lng: 29.01 }
    vi.restoreAllMocks()
  })

  afterEach(() => {
    clearEphemeralMapCoords()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  // H1 — Unnotified GPS revocation cannot be overridden by late GPS success
  it('late_gps_success_cannot_override_unnotified_remote_denial', async () => {
    vi.spyOn(api.fleet, 'meta').mockResolvedValue({ bus_count: 7000, updated_at: null })
    const nearbyCalls: Array<[number, number]> = []
    vi.spyOn(api.stops, 'nearby').mockImplementation(async (lat, lon) => {
      nearbyCalls.push([lat, lon])
      return []
    })

    // Part A: Onboarding GPS acquisition vs unnotified remote denial (NO StorageEvent yet)
    let onboardingSuccess: ((pos: GeolocationPosition) => void) | null = null
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => {
          onboardingSuccess = ok
        }),
      },
    })

    const { unmount: unmountA } = render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/nearby']}>
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByTestId('onboarding-continue-btn'))
    fireEvent.click(screen.getByTestId('onboarding-gps-btn'))
    expect(onboardingSuccess).not.toBeNull()

    // Another tab writes gpsConsent: 'denied' WITHOUT firing StorageEvent yet
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )

    // Deliver late GPS success from the in-flight onboarding request
    await act(async () => {
      onboardingSuccess!({
        coords: { latitude: 41.0555, longitude: 29.0555 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })

    // Persisted consent MUST remain 'denied' and real GPS coordinates must NEVER be sent
    const storedAfterA = JSON.parse(localStorage.getItem('iett-prefs') || '{}')
    expect(storedAfterA.gpsConsent).toBe('denied')
    expect(nearbyCalls.some(([lat, lon]) => lat === 41.0555 && lon === 29.0555)).toBe(false)
    unmountA()

    // Part B: Normal GPS acquisition under existing grant vs unnotified remote denial
    nearbyCalls.length = 0
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    let normalSuccess: ((pos: GeolocationPosition) => void) | null = null
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => {
          normalSuccess = ok
        }),
      },
    })

    const { unmount: unmountB } = render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/nearby']}>
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(normalSuccess).not.toBeNull())

    // Another tab revokes consent to 'denied' BEFORE delivering StorageEvent
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )

    // Late GPS success fires: real coordinates MUST be dropped and app reconciles to mock
    await act(async () => {
      normalSuccess!({
        coords: { latitude: 41.0666, longitude: 29.0666 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })

    await waitFor(() => {
      expect(
        nearbyCalls.some(
          ([lat, lon]) =>
            Math.abs(lat - DEFAULT_MOCK_LOCATION[0]) < 1e-5 &&
            Math.abs(lon - DEFAULT_MOCK_LOCATION[1]) < 1e-5,
        ),
      ).toBe(true)
    })
    expect(nearbyCalls.some(([lat, lon]) => lat === 41.0666 && lon === 29.0666)).toBe(false)
    unmountB()
  })

  // H2 — Sibling hooks & favorites cannot resurrect deleted preferences after remote reset
  it('sibling_hook_cannot_resurrect_preferences_after_remote_reset', () => {
    // Mount two sibling useUserPrefs hooks with empty localStorage
    const { result: hookA } = renderHook(() => useUserPrefs())
    const { result: hookB } = renderHook(() => useUserPrefs())
    const { result: favHook } = renderHook(() => useFavorites())

    act(() => {
      hookA.current.setGpsConsent('granted')
      hookA.current.pinStop('301341', 'Kadıköy')
      favHook.current.toggle({ kind: 'stop', dcode: '301341', name: 'Kadıköy' })
    })

    expect(hookB.current.prefs.gpsConsent).toBe('granted')
    expect(hookB.current.prefs.pinnedStops).toHaveLength(1)
    expect(favHook.current.favorites).toHaveLength(1)

    // Simulate another tab removing storage (factory reset) BEFORE StorageEvent arrives
    localStorage.removeItem('iett-prefs')
    localStorage.removeItem('iett_favorites')

    // Sibling Hook B toggles an unrelated preference -> MUST NOT resurrect grant/pin!
    act(() => {
      hookB.current.setHomeCompactMode(true)
    })
    expect(localStorage.getItem('iett-prefs')).toBeNull()
    expect(hookA.current.prefs.gpsConsent).toBe('pending')
    expect(hookB.current.prefs.gpsConsent).toBe('pending')
    expect(hookB.current.prefs.pinnedStops).toEqual([])
    expect(favHook.current.favorites).toEqual([])

    // Delayed deletion StorageEvent after a newer valid write must NOT create split-brain
    act(() => {
      hookA.current.setHomeCompactMode(true)
    })
    const liveBeforeDelayedEvent = localStorage.getItem('iett-prefs')
    expect(liveBeforeDelayedEvent).not.toBeNull()

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'iett-prefs', newValue: null, oldValue: '{}' }),
      )
    })
    expect(localStorage.getItem('iett-prefs')).toBe(liveBeforeDelayedEvent)
    expect(hookA.current.prefs.homeCompactMode).toBe(true)
    expect(hookB.current.prefs.homeCompactMode).toBe(true)

    // Favorites reconciliation: remote deletion of iett_favorites before StorageEvent
    act(() => {
      favHook.current.toggle({ kind: 'stop', dcode: '225652', name: 'KADIKÖY' })
    })
    expect(favHook.current.favorites).toHaveLength(1)

    localStorage.removeItem('iett_favorites')
    // Clicking toggle on the already-deleted stop must reconcile to [] without resurrecting it
    act(() => {
      favHook.current.toggle({ kind: 'stop', dcode: '225652', name: 'KADIKÖY' })
    })
    expect(localStorage.getItem('iett_favorites')).toBeNull()
    expect(favHook.current.favorites).toEqual([])
  })

  // H3 — Map history coordinates expire after factory reset AND across document reload
  it('map_history_coordinates_expire_after_reset_and_document_reload', async () => {
    vi.spyOn(api.fleet, 'meta').mockResolvedValue({ bus_count: 7000, updated_at: null })
    const nearbyCalls: Array<[number, number]> = []
    vi.spyOn(api.stops, 'nearby').mockImplementation(async (lat, lon) => {
      nearbyCalls.push([lat, lon])
      return []
    })

    const mapAreaToken = registerEphemeralMapCoords(41.0555, 29.0555)
    // Opaque token placed in browser history MUST NOT embed raw coordinates
    expect(mapAreaToken).not.toContain('41.0555')
    expect(mapAreaToken).not.toContain('29.0555')

    // Valid navigation within the same document & reset generation works
    const { unmount: unmountValid } = render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter
          initialEntries={[{ pathname: '/nearby', state: { mapAreaToken } }]}
        >
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await waitFor(() =>
      expect(nearbyCalls.some(([lat, lon]) => lat === 41.0555 && lon === 29.0555)).toBe(true),
    )
    unmountValid()

    // Part A: Factory reset invalidates the token
    nearbyCalls.length = 0
    act(() => {
      triggerAppResetSync()
    })

    const { unmount: unmountAfterReset } = render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter
          initialEntries={[{ pathname: '/nearby', state: { mapAreaToken } }]}
        >
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(nearbyCalls).toEqual([])
    unmountAfterReset()

    // Part B: Simulate full document reload (fresh JS heap registry, retained history state)
    const tokenBeforeReload = registerEphemeralMapCoords(41.0777, 29.0777)
    clearEphemeralMapCoords()

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter
          initialEntries={[{ pathname: '/nearby', state: { mapAreaToken: tokenBeforeReload } }]}
        >
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(nearbyCalls).toEqual([])
  })

  // H4 — Partial legacy & v2 backups preserve unsupplied favorite categories and honor explicit []
  it('partial_legacy_favorites_preserve_unsupplied_categories', async () => {
    const { result: favHook } = renderHook(() => useFavorites())
    const { result: prefsHook } = renderHook(() => useUserPrefs())

    // Save an existing stop favorite via useFavorites (stored in iett_favorites, not prefs.favStops)
    act(() => {
      favHook.current.toggle({
        kind: 'stop',
        dcode: '225652',
        name: 'KADIKÖY İSKELE',
      })
    })
    expect(favHook.current.favorites).toEqual([
      { kind: 'stop', dcode: '225652', name: 'KADIKÖY İSKELE' },
    ])

    // Partial legacy v1 import specifying ONLY favRoutes must preserve the existing stop favorite
    const addRouteRes = await act(async () =>
      prefsHook.current.importAllData(JSON.stringify({ favRoutes: ['15F'] })),
    )
    expect(addRouteRes.success).toBe(true)
    const afterAdd = JSON.parse(localStorage.getItem('iett_favorites') || '[]')
    expect(afterAdd).toEqual([
      { kind: 'stop', dcode: '225652', name: 'KADIKÖY İSKELE' },
      { kind: 'route', hat_kodu: '15F', name: '15F' },
    ])
    expect(favHook.current.favorites).toEqual(afterAdd)

    // Subsequent partial import with explicit empty favRoutes: [] MUST clear routes while preserving stops
    const clearRouteRes = await act(async () =>
      prefsHook.current.importAllData(JSON.stringify({ favRoutes: [] })),
    )
    expect(clearRouteRes.success).toBe(true)
    const afterClear = JSON.parse(localStorage.getItem('iett_favorites') || '[]')
    expect(afterClear).toEqual([
      { kind: 'stop', dcode: '225652', name: 'KADIKÖY İSKELE' },
    ])
    expect(favHook.current.favorites).toEqual(afterClear)

    // Partial v2 import (without top-level favorites array) supplying only preferences.favRoutes
    const v2PartialRes = await act(async () =>
      prefsHook.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { favRoutes: ['500T'] },
        }),
      ),
    )
    expect(v2PartialRes.success).toBe(true)
    const afterV2 = JSON.parse(localStorage.getItem('iett_favorites') || '[]')
    expect(afterV2).toEqual([
      { kind: 'stop', dcode: '225652', name: 'KADIKÖY İSKELE' },
      { kind: 'route', hat_kodu: '500T', name: '500T' },
    ])
  })

  // H5 — Failed revocation through Appearance onboarding replay displays alert & retry control
  it('onboarding_replay_warns_when_revocation_cannot_persist', async () => {
    vi.spyOn(api.fleet, 'meta').mockResolvedValue({ bus_count: 7000, updated_at: null })
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/settings?section=appearance']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByTestId('replay-welcome-btn'))
    expect(screen.getByTestId('welcome-onboarding-modal')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('onboarding-continue-btn'))

    // Simulate localStorage quota failure on revocation write
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })

    fireEvent.click(screen.getByTestId('onboarding-mock-btn'))

    // Modal closes, alert banner is visible in Appearance submenu with a Retry button
    expect(screen.queryByTestId('welcome-onboarding-modal')).not.toBeInTheDocument()
    expect(screen.getByTestId('gps-persist-warning')).toBeInTheDocument()
    expect(screen.getByTestId('gps-persist-warning')).toHaveAttribute('role', 'alert')

    // Restore storage and click Retry -> revocation persists cleanly and clears warning
    setItemSpy.mockRestore()
    fireEvent.click(screen.getByTestId('gps-persist-retry-btn'))

    expect(screen.queryByTestId('gps-persist-warning')).not.toBeInTheDocument()
    const persisted = JSON.parse(localStorage.getItem('iett-prefs') || '{}')
    expect(persisted.gpsConsent).toBe('denied')
  })

  // M1 — D-pad bus-card dismissal restores focus to stable map trigger for every Back key
  it('dpad_bus_dismissal_restores_stable_trigger_focus', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )
    vi.spyOn(api.fleet, 'all').mockResolvedValue([SAMPLE_BUS])
    vi.spyOn(api.stops, 'nearby').mockResolvedValue([])
    vi.spyOn(api.fleet, 'detail').mockResolvedValue({
      ...SAMPLE_BUS,
      resolved_route_code: '500T',
      route_is_live: true,
      route_stops: [],
    })
    vi.spyOn(api.arac, 'autoDetail').mockResolvedValue({
      profile: SAMPLE_BUS,
      missions: {
        kapino: 'C-466',
        summary: {
          mission_count: 0,
          completed_count: 0,
          pending_count: 0,
          distinct_line_codes: [],
        },
        missions: [],
      },
    })
    vi.spyOn(api.routes, 'metadata').mockResolvedValue([])

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Wait for fleet query to populate
    await waitFor(() => expect(api.fleet.all).toHaveBeenCalled())
    const dpadToggle = screen.getByTestId('map-dpad-toggle')

    for (const backKey of ['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'XF86Back']) {
      // Enter D-pad pan mode, cycle to C-466 bus pin, and select it with Enter
      fireEvent.click(dpadToggle)
      const capture = await screen.findByTestId('map-dpad-surface')
      fireEvent.keyDown(capture, { key: 'Enter' })
      fireEvent.keyDown(capture, { key: 'Enter' })

      const busCard = await screen.findByTestId('map-selected-bus-card')
      expect(busCard).toBeInTheDocument()

      // Dismiss card with each Back key -> focus MUST return to stable map-dpad-toggle button
      fireEvent.keyDown(busCard, { key: backKey })
      await waitFor(() =>
        expect(screen.queryByTestId('map-selected-bus-card')).not.toBeInTheDocument(),
      )
      expect(document.activeElement).toBe(dpadToggle)
    }
  })

  // M3 — Superseded area search resolving late must not clear newer area search loading state
  it('superseded_area_search_cannot_clear_newer_loading_state', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )
    vi.spyOn(api.fleet, 'all').mockResolvedValue([])

    const searchADeferred = createDeferred<NearbyStop[]>()
    const searchBDeferred = createDeferred<NearbyStop[]>()
    let areaSearchIdx = 0

    vi.spyOn(api.stops, 'nearby').mockImplementation((_lat, _lon, limit) => {
      // Area searches pass limit=1000, whereas GPS nearby uses limit=15
      if (limit === 1000) {
        areaSearchIdx += 1
        return areaSearchIdx === 1 ? searchADeferred.promise : searchBDeferred.promise
      }
      return Promise.resolve([])
    })

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const getSearchBtn = () =>
      screen.getByRole('button', {
        name: /Bu Bölgedeki Durakları Ara|Search Stops Here|Duraklar aranıyor|Searching stops/i,
      })

    // Start area search A -> button enters disabled loading state
    fireEvent.click(getSearchBtn())
    expect(getSearchBtn()).toBeDisabled()

    // Trigger app reset -> cancels A and clears loading state cleanly
    act(() => {
      triggerAppResetSync()
    })
    expect(getSearchBtn()).not.toBeDisabled()

    // Start area search B -> button enters disabled loading state again
    fireEvent.click(getSearchBtn())
    expect(getSearchBtn()).toBeDisabled()

    // Resolve stale area search A late -> MUST NOT clear B's loading state!
    await act(async () => {
      searchADeferred.resolve([])
      await Promise.resolve()
    })
    expect(getSearchBtn()).toBeDisabled()

    // Now resolve B -> loading state clears cleanly
    await act(async () => {
      searchBDeferred.resolve([])
      await Promise.resolve()
    })
    await waitFor(() => expect(getSearchBtn()).not.toBeDisabled())
  })
})
