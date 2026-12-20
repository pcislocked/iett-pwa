import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type L from 'leaflet'
import { api } from '@/api/client'
import NearbyPage from '@/pages/NearbyPage'
import MapPage from '@/pages/MapPage'
import MapDpadControls from '@/components/MapDpadControls'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { useLocationManager } from '@/hooks/useLocationManager'
import { useDpadNavigation } from '@/hooks/useDpadNavigation'
import { scheduleAddRecent, getRecent } from '@/hooks/useRecentSearches'
import { saveAracSession, loadAracSession } from '@/api/aracSession'
import { APP_RESET_EVENT } from '@/utils/nukeAppData'
import { resetPreBootstrapFootprint } from '@/utils/startupFootprint'
import i18n from '@/i18n'

const mockMapFlyTo = vi.fn()

vi.mock('react-leaflet', () => {
  const fakeMap = {
    fitBounds: vi.fn(),
    setView: vi.fn(),
    flyTo: (...args: unknown[]) => mockMapFlyTo(...args),
    flyToBounds: vi.fn(),
    panTo: vi.fn(),
    panBy: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    getZoom: () => 14,
    getCenter: () => ({ lat: 41.015, lng: 28.98, distanceTo: () => 500 }),
    getBounds: () => ({
      contains: () => true,
      getNorthEast: () => ({ lat: 41.05, lng: 29.05 }),
    }),
    latLngToContainerPoint: () => ({ distanceTo: () => 999 }),
    on: vi.fn(),
    off: vi.fn(),
  }
  return {
    MapContainer: ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="mock-leaflet-map">{children}</div>
    ),
    TileLayer: () => null,
    Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    CircleMarker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    useMap: () => fakeMap,
    useMapEvents: () => fakeMap,
  }
})

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

function DpadHost({
  onBack,
  children,
}: {
  onBack: () => void
  children: React.ReactNode
}) {
  useDpadNavigation({ onBack })
  return <>{children}</>
}

describe('v0.5.1 Astra Round 4 Hardening', () => {
  const originalGeo = navigator.geolocation
  const originalPermissions = navigator.permissions

  beforeEach(async () => {
    vi.restoreAllMocks()
    vi.stubGlobal('__APP_VERSION__', '0.5.1')
    localStorage.clear()
    sessionStorage.clear()
    resetPreBootstrapFootprint()
    mockMapFlyTo.mockClear()
    await i18n.changeLanguage('tr')
    localStorage.removeItem('iett-pwa-lang')
    localStorage.removeItem('iett-pwa-theme')
    vi.spyOn(api.fleet, 'meta').mockResolvedValue({
      bus_count: 7000,
      updated_at: new Date().toISOString(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeo,
    })
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: originalPermissions,
    })
  })

  it('reset_invalidates_confirmed_gps_override_before_nearby_refetch', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1',
        nearbyRadius: 1100,
        nearbyMax: 16,
      }),
    )

    let geoSuccess: ((pos: GeolocationPosition) => void) | null = null
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => {
          geoSuccess = ok
        }),
      },
    })

    const nearbySpy = vi.spyOn(api.stops, 'nearby').mockResolvedValue([])
    const qc = createTestClient()

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/nearby']}>
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(geoSuccess).not.toBeNull()
    await act(async () => {
      geoSuccess!({
        coords: { latitude: 41.0555, longitude: 29.0555 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })

    await waitFor(() =>
      expect(nearbySpy).toHaveBeenCalledWith(41.0555, 29.0555, 16, 1100, expect.anything()),
    )

    // Open location picker and confirm the existing GPS point without moving it
    fireEvent.click(screen.getByRole('button', { name: /Haritadan Seç|Pick from Map/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Bu Noktayı Seç|Select This Point/i }))

    nearbySpy.mockClear()

    // Trigger cross-tab factory reset
    await act(async () => {
      localStorage.removeItem('iett-prefs')
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: null }))
    })

    // ZERO requests with old GPS coordinates, onboarding becomes visible again
    expect(nearbySpy).not.toHaveBeenCalled()
    expect(await screen.findByTestId('welcome-onboarding-modal')).toBeInTheDocument()
  })

  it('legacy_permission_resolution_cannot_commit_between_reset_and_render', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'pending' }),
    )

    const permDeferred = createDeferred<{ state: PermissionState }>()
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query: vi.fn(() => permDeferred.promise) },
    })

    const geoSpy = vi.fn()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: geoSpy },
    })

    const { result } = renderHook(() => ({
      prefsHook: useUserPrefs(),
      locHook: useLocationManager(),
    }))

    // Deliver reset event FIRST, then resolve legacy permission as 'granted' in the same tick
    await act(async () => {
      localStorage.removeItem('iett-prefs')
      window.dispatchEvent(new CustomEvent(APP_RESET_EVENT))
      permDeferred.resolve({ state: 'granted' })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(result.current.prefsHook.prefs.gpsConsent).toBe('pending')
    expect(result.current.prefsHook.prefs.onboardingCompleted).toBe(false)
    expect(geoSpy).not.toHaveBeenCalled()
  })

  it('unrelated_storage_edit_does_not_deadlock_pending_geolocation', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1', homeCompactMode: false }),
    )

    let geoSuccess: ((pos: GeolocationPosition) => void) | null = null
    const geoSpy = vi.fn((ok: (pos: GeolocationPosition) => void) => {
      geoSuccess = ok
    })
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: geoSpy },
    })

    const { result } = renderHook(() => useLocationManager())
    expect(result.current.loading).toBe(true)
    expect(geoSpy).toHaveBeenCalledTimes(1)

    // Unrelated cross-tab preference toggle (homeCompactMode: true) while GPS is pending
    const updatedPrefs = JSON.stringify({
      onboardingCompleted: true,
      gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1',
      homeCompactMode: true,
    })
    await act(async () => {
      localStorage.setItem('iett-prefs', updatedPrefs)
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'iett-prefs', newValue: updatedPrefs }),
      )
    })

    // Original GPS callback must STILL succeed and deliver coordinates without deadlock
    await act(async () => {
      geoSuccess!({
        coords: { latitude: 41.0444, longitude: 29.0333 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })

    expect(result.current.loading).toBe(false)
    expect(result.current.location).toEqual([41.0444, 29.0333])
  })

  it('partial_backup_preserves_denied_consent_and_existing_pins', async () => {
    const { result } = renderHook(() => useUserPrefs())
    act(() => {
      result.current.pinStop('225652', 'Kadıköy')
      result.current.setGpsConsent('denied')
      result.current.setOnboardingCompleted(true)
    })

    // 1. Stringified boolean ("false") must be rejected before any mutation
    let res = await act(async () =>
      result.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { homeCompactMode: 'false' },
        }),
      ),
    )
    expect(res.success).toBe(false)
    expect(result.current.prefs.pinnedStops).toHaveLength(1)
    expect(result.current.prefs.gpsConsent).toBe('denied')

    // 2. Unknown-only preferences must be rejected
    res = await act(async () =>
      result.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { totallyUnknownKey: 123 },
        }),
      ),
    )
    expect(res.success).toBe(false)

    // 3. Fractional nearbyMax and (0,0) mockLocation must be rejected
    res = await act(async () =>
      result.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { nearbyMax: 12.5 },
        }),
      ),
    )
    expect(res.success).toBe(false)

    res = await act(async () =>
      result.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { mockLocation: [0, 0] },
        }),
      ),
    )
    expect(res.success).toBe(false)

    // 4. Valid partial backup preserves omitted pins AND explicit gpsConsent denial
    res = await act(async () =>
      result.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { homeCompactMode: true },
        }),
      ),
    )
    expect(res.success).toBe(true)
    expect(result.current.prefs.homeCompactMode).toBe(true)
    expect(result.current.prefs.pinnedStops).toHaveLength(1)
    expect(result.current.prefs.gpsConsent).toBe('denied')
  })

  it('quota_failure_does_not_report_successful_partial_restore', async () => {
    const { result } = renderHook(() => useUserPrefs())
    act(() => {
      result.current.pinStop('111111', 'Original')
      result.current.setGpsConsent('denied')
    })
    localStorage.setItem(
      'iett_favorites',
      JSON.stringify([{ kind: 'stop', dcode: '111111', name: 'Original Fav' }]),
    )

    const origSetItem = Storage.prototype.setItem
    const setItemSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, k: string, v: string) {
        if (k === 'iett_favorites') {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError')
        }
        return origSetItem.call(this, k, v)
      })

    const res = await act(async () =>
      result.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { pinnedStops: [{ dcode: '999999', nick: 'New', order: 0 }] },
          favorites: [{ kind: 'stop', dcode: '999999', name: 'New Fav' }],
        }),
      ),
    )

    setItemSpy.mockRestore()

    expect(res.success).toBe(false)
    expect(result.current.prefs.pinnedStops[0].dcode).toBe('111111')
    expect(JSON.parse(localStorage.getItem('iett-prefs') || '{}').pinnedStops[0].dcode).toBe(
      '111111',
    )
    expect(JSON.parse(localStorage.getItem('iett_favorites') || '[]')[0].dcode).toBe('111111')
  })

  it('map_toolbar_releases_back_navigation_when_focus_leaves', () => {
    const onBack = vi.fn()
    const fakeMap = {
      panBy: vi.fn(),
      panTo: vi.fn(),
      zoomIn: vi.fn(),
      zoomOut: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      getBounds: () => ({ contains: () => true }),
    } as unknown as L.Map
    const mapRef = { current: fakeMap }

    render(
      <DpadHost onBack={onBack}>
        <button type="button" data-testid="unrelated-btn">
          Outside
        </button>
        <MapDpadControls mapRef={mapRef} pins={[]} />
      </DpadHost>,
    )

    // Enter toolbar mode -> zoom-in focused
    fireEvent.click(screen.getByTestId('map-dpad-toolbar-toggle'))
    const zoomInBtn = screen.getByTestId('map-dpad-zoom-in')
    expect(document.activeElement).toBe(zoomInBtn)

    // Move focus to unrelated button -> toolbar exits and releases escape trap
    const outsideBtn = screen.getByTestId('unrelated-btn')
    fireEvent.blur(zoomInBtn, { relatedTarget: outsideBtn })
    outsideBtn.focus()
    expect(screen.queryByTestId('map-dpad-zoom-in')).not.toBeInTheDocument()

    // Pressing Escape on unrelated button now triggers global Back normally
    fireEvent.keyDown(outsideBtn, { key: 'Escape' })
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('map_relocation_refreshes_nearby_stops_and_cross_tab_reset_clears_sessions_and_deferred_history', async () => {
    // 1. Cross-tab reset clears tab-local arac-session-* and cancels deferred recent-search writes
    vi.useFakeTimers()
    saveAracSession({ sessionId: 'C-100', sessionKey: 'secret-key' }, 'C-100')
    expect(loadAracSession('C-100')).not.toBeNull()

    scheduleAddRecent({ kind: 'stop', code: '225652', name: 'Kadıköy' }, 270)
    // Simulate cross-tab reset even with zero mounted recent-search hooks
    window.dispatchEvent(new CustomEvent(APP_RESET_EVENT))
    expect(loadAracSession('C-100')).toBeNull()

    vi.advanceTimersByTime(500)
    expect(getRecent()).toEqual([])
    vi.useRealTimers()

    // 2. MapPage refreshes nearby stops when GPS relocates from A to B
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    const geoCallbacks: Array<(pos: GeolocationPosition) => void> = []
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => {
          geoCallbacks.push(ok)
        }),
      },
    })
    const nearbySpy = vi.spyOn(api.stops, 'nearby').mockResolvedValue([
      {
        stop_code: '1001',
        stop_name: 'Stop A',
        latitude: 41.01,
        longitude: 29.01,
        distance_m: 100,
        district: null,
      },
    ])

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/map']}>
          <Routes>
            <Route path="/map" element={<MapPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(geoCallbacks).toHaveLength(1)
    await act(async () => {
      geoCallbacks[0]({
        coords: { latitude: 41.01, longitude: 29.01 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })
    await waitFor(() =>
      expect(nearbySpy).toHaveBeenCalledWith(41.01, 29.01, 15, 500, expect.anything()),
    )

    // Press Find Me and return new coordinates B -> nearby request MUST use B, not A!
    nearbySpy.mockClear()
    fireEvent.click(screen.getByTitle(/Konumumu Bul|Find My Location/i))
    expect(geoCallbacks).toHaveLength(2)
    await act(async () => {
      geoCallbacks[1]({
        coords: { latitude: 41.09, longitude: 29.09 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })

    await waitFor(() =>
      expect(nearbySpy).toHaveBeenCalledWith(41.09, 29.09, 15, 500, expect.anything()),
    )
    expect(nearbySpy).not.toHaveBeenCalledWith(41.01, 29.01, 15, 500, expect.anything())
  })
})
