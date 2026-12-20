import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React, { StrictMode } from 'react'

// Minimal Leaflet DOM shim with mutable viewport center/zoom to test MapPage reset & D-pad flows
const mapState = {
  center: { lat: 41.015, lng: 28.98 },
  zoom: 15,
}
const mockLeafletMap = {
  getCenter: () => ({
    lat: mapState.center.lat,
    lng: mapState.center.lng,
    distanceTo: () => 500,
  }),
  getBounds: () => ({
    contains: () => true,
    getNorthEast: () => ({ lat: mapState.center.lat + 0.01, lng: mapState.center.lng + 0.01 }),
  }),
  getZoom: () => mapState.zoom,
  setView: vi.fn((coords: [number, number], zoom?: number) => {
    mapState.center = { lat: coords[0], lng: coords[1] }
    if (typeof zoom === 'number') mapState.zoom = zoom
  }),
  flyTo: vi.fn((coords: [number, number], zoom?: number) => {
    mapState.center = { lat: coords[0], lng: coords[1] }
    if (typeof zoom === 'number') mapState.zoom = zoom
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
  useMapEvents: () => mockLeafletMap,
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
}))

vi.mock('@/hooks/useArrivals', () => ({
  useArrivals: () => ({ data: [], loading: false, error: null }),
}))

vi.mock('@/components/CanvasFleetLayer', () => ({
  default: () => null,
}))

import MapPage from '@/pages/MapPage'
import { api } from '@/api/client'
import { useUserPrefs, readPersistedPrefsStrict } from '@/hooks/useUserPrefs'
import { useLocationManager } from '@/hooks/useLocationManager'
import { useFavorites } from '@/hooks/useFavorites'
import { addRecent, getRecent } from '@/hooks/useRecentSearches'
import { triggerAppResetSync } from '@/utils/appResetBus'
import { SETTINGS_KEY, loadSettings } from '@/utils/settings'

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

describe('v0.5.1 Astra R9 Hardening Regressions', () => {
  const originalGeolocation = navigator.geolocation
  const originalPermissions = navigator.permissions
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    localStorage.clear()
    sessionStorage.clear()
    triggerAppResetSync()
    mapState.center = { lat: 41.015, lng: 28.98 }
    mapState.zoom = 15
    mockLeafletMap.setView.mockClear()
    mockLeafletMap.flyTo.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeolocation,
    })
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: originalPermissions,
    })
    globalThis.fetch = originalFetch
  })

  // H1 — Map factory reset recenter & provenance guard prevent reusing old GPS viewport center
  it('map_reset_never_reuses_previous_gps_center', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => {
          ok({
            coords: { latitude: 41.05551234, longitude: 29.05554321 } as GeolocationCoordinates,
            timestamp: Date.now(),
          } as GeolocationPosition)
        }),
      },
    })

    const nearbySpy = vi.spyOn(api.stops, 'nearby').mockResolvedValue([])

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(nearbySpy).toHaveBeenCalled())
    expect(mapState.center.lat).toBeCloseTo(41.05551234, 6)

    // Simulate cross-tab reset while keeping Leaflet zoom >= 14 or stale center in mock
    nearbySpy.mockClear()
    localStorage.removeItem('iett-prefs')
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: null }))
    })

    // Viewport MUST be reset to safe Istanbul center & zoom 11 (Search Area button unavailable at zoom 11)
    expect(mockLeafletMap.setView).toHaveBeenCalledWith([41.015, 28.98], 11, { animate: false })
    expect(mapState.center).toEqual({ lat: 41.015, lng: 28.98 })
    expect(mapState.zoom).toBe(11)
    expect(screen.queryByRole('button', { name: /Bu Bölgedeki Durakları Ara|Search Stops Here/i })).not.toBeInTheDocument()
    expect(nearbySpy).not.toHaveBeenCalled()
  })

  // H2 — Invalid gpsConsent enum fails closed and never enters legacy auto-grant migration
  it('invalid_consent_enum_never_enters_legacy_migration', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'invalid' }),
    )
    const permQuerySpy = vi.fn().mockResolvedValue({ state: 'granted' })
    const geoSpy = vi.fn()
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query: permQuerySpy },
    })
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: geoSpy },
    })

    expect(readPersistedPrefsStrict().status).toBe('error')

    const { result } = renderHook(() => ({
      prefsHook: useUserPrefs(),
      locHook: useLocationManager(),
    }))
    await act(async () => {
      await Promise.resolve()
    })

    expect(result.current.prefsHook.prefs.gpsConsent).toBe('denied')
    expect(result.current.locHook.loading).toBe(false)
    expect(permQuerySpy).not.toHaveBeenCalled()
    expect(geoSpy).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('iett-prefs') || '{}').gpsConsent).toBe('invalid')
  })

  // H3 — Failed consent revocation survives remount (pending + granted) AND storage read exceptions
  it('failed_revocation_survives_remount_and_storage_read_errors', async () => {
    // Part A: Failed denial write against persisted `pending` consent blocks legacy auto-grant on remount
    localStorage.setItem('iett-prefs', JSON.stringify({ onboardingCompleted: true }))
    const permQuerySpy = vi.fn().mockResolvedValue({ state: 'granted' })
    const geoSpy = vi.fn()
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query: permQuerySpy },
    })
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: geoSpy },
    })

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })

    const hook1 = renderHook(() => useUserPrefs())
    act(() => {
      const ok = hook1.result.current.setGpsConsent('denied')
      expect(ok).toBe(false)
    })
    hook1.unmount()

    // Newly mounted location hook MUST respect in-memory revocation floor even though storage still says 'pending'
    const hook2 = renderHook(() => ({
      prefsHook: useUserPrefs(),
      locHook: useLocationManager(),
    }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(hook2.result.current.prefsHook.prefs.gpsConsent).toBe('denied')
    expect(permQuerySpy).not.toHaveBeenCalled()
    expect(geoSpy).not.toHaveBeenCalled()
    hook2.unmount()
    setItemSpy.mockRestore()

    // Part B: Failed denial write against persisted `granted` + prefs read throw during favorite toggle
    // MUST NOT trigger a false reset that clears the in-memory denial and restores granted GPS!
    triggerAppResetSync()
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    localStorage.setItem('iett_favorites', JSON.stringify([]))

    const setSpy2 = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })
    const { result: combined } = renderHook(() => ({
      prefsHook: useUserPrefs(),
      favHook: useFavorites(),
    }))
    act(() => {
      expect(combined.current.prefsHook.setGpsConsent('denied')).toBe(false)
    })
    expect(combined.current.prefsHook.prefs.gpsConsent).toBe('denied')
    setSpy2.mockRestore()

    // Throw on localStorage.getItem('iett-prefs') during favorites toggle
    const origGet = Storage.prototype.getItem
    const getSpy = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(function (this: Storage, key: string) {
        if (key === 'iett-prefs') throw new Error('Transient read error')
        return origGet.call(this, key)
      })
    act(() => {
      combined.current.favHook.toggle({ kind: 'route', hat_kodu: '500T', name: '500T' })
    })
    getSpy.mockRestore()

    // In-memory denial floor MUST still be active; newly mounted location hook MUST NOT acquire GPS
    const hook3 = renderHook(() => ({
      prefsHook: useUserPrefs(),
      locHook: useLocationManager(),
    }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(hook3.result.current.prefsHook.prefs.gpsConsent).toBe('denied')
    expect(geoSpy).not.toHaveBeenCalled()
  })

  // H4 — Importing a backup that changes API origin requires fresh GPS consent & preserves local denial
  it('backup_api_origin_change_requires_fresh_gps_consent', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: 'https://trusted.example.com', gpsConsentGrantId: 'test-grant-1' }),
    )
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://trusted.example.com', refreshInterval: 20, autoLocate: false }),
    )

    const { result: prefsHook } = renderHook(() => useUserPrefs())
    expect(prefsHook.current.prefs.gpsConsent).toBe('granted')

    // Partial v2 backup with empty preferences + different HTTPS API origin MUST NOT inherit 'granted'
    const res = await act(async () =>
      prefsHook.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: {},
          settings: { apiBase: 'https://other-origin.example.net' },
        }),
      ),
    )
    expect(res.success).toBe(true)
    expect(loadSettings().apiBase).toBe('https://other-origin.example.net')
    expect(prefsHook.current.prefs.gpsConsent).toBe('denied')

    // Even a backup explicitly specifying gpsConsent: 'granted', gpsConsentOrigin: window.location.origin MUST preserve local denial
    const res2 = await act(async () =>
      prefsHook.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { gpsConsent: 'granted' },
        }),
      ),
    )
    expect(res2.success).toBe(true)
    expect(prefsHook.current.prefs.gpsConsent).toBe('denied')
  })

  // M1 — Location migration settles under StrictMode replay & post-permission/callback storage read errors
  it('location_migration_settles_under_strictmode_and_read_failures', async () => {
    // Part A: React StrictMode double-effect replay must NOT strand loading=true
    localStorage.setItem('iett-prefs', JSON.stringify({ onboardingCompleted: true }))
    const permQuerySpy = vi.fn().mockResolvedValue({ state: 'denied' })
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query: permQuerySpy },
    })

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StrictMode>{children}</StrictMode>
    )
    const { result: strictRes, unmount } = renderHook(() => useLocationManager(), { wrapper })
    await waitFor(() => {
      expect(strictRes.current.loading).toBe(false)
    })
    expect(strictRes.current.location).not.toBeNull()
    unmount()

    // Part B: Storage read throw AFTER navigator.permissions.query resolves settles into non-loading fallback
    triggerAppResetSync()
    localStorage.clear()
    localStorage.setItem('iett-prefs', JSON.stringify({ onboardingCompleted: true }))

    let resolvePerm!: (val: { state: PermissionState }) => void
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: {
        query: vi.fn(
          () =>
            new Promise<{ state: PermissionState }>((res) => {
              resolvePerm = res
            }),
        ),
      },
    })

    const { result: postThrowRes, unmount: unmountB } = renderHook(() => useLocationManager())
    const origGet = Storage.prototype.getItem
    const getSpy = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(function (this: Storage, key: string) {
        if (key === 'iett-prefs') throw new Error('Read failed after permission query')
        return origGet.call(this, key)
      })

    await act(async () => {
      resolvePerm({ state: 'granted' })
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(postThrowRes.current.loading).toBe(false)
    })
    expect(postThrowRes.current.location).not.toBeNull()
    getSpy.mockRestore()
    unmountB()

    // Part C: Storage read throw during a granted GPS callback settles loading=false via mock fallback
    triggerAppResetSync()
    localStorage.clear()
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    let geoSuccess!: (pos: GeolocationPosition) => void
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => {
          geoSuccess = ok
        }),
      },
    })

    const { result: cbThrowRes } = renderHook(() => useLocationManager())
    expect(cbThrowRes.current.loading).toBe(true)

    const getSpy2 = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(function (this: Storage, key: string) {
        if (key === 'iett-prefs') throw new Error('Read failed in GPS callback')
        return origGet.call(this, key)
      })
    act(() => {
      geoSuccess({
        coords: { latitude: 41.09, longitude: 29.09 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })
    getSpy2.mockRestore()

    expect(cbThrowRes.current.loading).toBe(false)
    expect(cbThrowRes.current.location).not.toEqual([41.09, 29.09])
    expect(cbThrowRes.current.location).not.toBeNull()
  })

  // M2 — Transient read failures abort partial settings imports and recent-search mutations without data loss
  it('partial_settings_import_and_recents_abort_on_storage_read_failure', async () => {
    const initialSettings = {
      apiBase: 'https://keep.example.com',
      refreshInterval: 20,
      autoLocate: true,
    }
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(initialSettings))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )

    const { result: prefsHook } = renderHook(() => useUserPrefs())
    const origGet = Storage.prototype.getItem
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const getSpy = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(function (this: Storage, key: string) {
        if (key === SETTINGS_KEY) throw new Error('Transient settings read error')
        return origGet.call(this, key)
      })

    const importRes = await act(async () =>
      prefsHook.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: {},
          settings: { refreshInterval: 45 },
        }),
      ),
    )
    expect(importRes.success).toBe(false)
    expect(setItemSpy).not.toHaveBeenCalled()
    getSpy.mockRestore()
    expect(loadSettings()).toEqual(initialSettings)

    // Recent-search mutation MUST also abort without overwriting existing history on read failure
    const initialRecents = [{ kind: 'route', code: '500T', name: '500T' }]
    localStorage.setItem('iett_recent', JSON.stringify(initialRecents))
    setItemSpy.mockClear()
    const recentGetSpy = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(function (this: Storage, key: string) {
        if (key === 'iett_recent') throw new Error('Transient recents read error')
        return origGet.call(this, key)
      })
    addRecent({ kind: 'stop', code: '225652', name: 'KADIKÖY' })
    expect(setItemSpy).not.toHaveBeenCalled()
    recentGetSpy.mockRestore()
    expect(getRecent()).toEqual(initialRecents)
  })

  // M3 — MapPage D-pad stop selection focuses Close, handles all 5 Back keys, and restores D-pad trigger
  it('map_stop_dpad_selection_transfers_focus_and_handles_all_back_keys', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )
    vi.spyOn(api.stops, 'nearby').mockResolvedValue([
      {
        stop_code: '225652',
        stop_name: 'KADIKÖY',
        latitude: 41.015,
        longitude: 28.98,
        distance_m: 30,
        district: 'KADIKÖY',
        direction: 'G',
      },
    ])

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const dpadToggle = await screen.findByTestId('map-dpad-toggle')
    await waitFor(() => expect(api.stops.nearby).toHaveBeenCalled())

    for (const backKey of ['Escape', 'GoBack', 'BrowserBack', 'XF86Back', 'Backspace']) {
      // Open D-pad pan mode -> focus stop pin -> activate stop pin with Enter
      fireEvent.click(dpadToggle)
      const surface = await screen.findByTestId('map-dpad-surface')
      fireEvent.keyDown(surface, { key: 'Enter' })
      fireEvent.keyDown(surface, { key: 'Enter' })

      // Stop card MUST open with focus transferred to its Close button (never document.body)
      const closeBtn = await screen.findByTestId('map-stop-card-close')
      expect(document.activeElement).toBe(closeBtn)

      // Each of the 5 Back keys MUST dismiss the card and restore focus to stable dpadToggle
      fireEvent.keyDown(closeBtn, { key: backKey })
      await waitFor(() => {
        expect(screen.queryByTestId('map-stop-card')).not.toBeInTheDocument()
      })
      expect(document.activeElement).toBe(dpadToggle)
    }
  })
})
