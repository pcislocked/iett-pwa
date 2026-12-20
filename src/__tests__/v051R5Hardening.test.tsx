import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api } from '@/api/client'
import NearbyPage from '@/pages/NearbyPage'
import MapPage from '@/pages/MapPage'
import AracBusOverlayPage from '@/pages/AracBusOverlayPage'
import SettingsPage from '@/pages/SettingsPage'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { useLocationManager, DEFAULT_MOCK_LOCATION } from '@/hooks/useLocationManager'
import { loadAracSession } from '@/api/aracSession'
import { APP_RESET_EVENT } from '@/utils/nukeAppData'
import { triggerAppResetSync } from '@/utils/appResetBus'
import { registerEphemeralMapCoords } from '@/utils/ephemeralMapCoords'
import { DISMISSED_STORAGE_KEY, SEEN_SINGLE_STORAGE_KEY } from '@/hooks/usePwaAnnouncements'
import { LAST_SEEN_VERSION_KEY } from '@/hooks/useVersionBanner'
import { resetPreBootstrapFootprint } from '@/utils/startupFootprint'
import i18n from '@/i18n'

vi.mock('@/components/CanvasFleetLayer', () => ({
  default: () => null,
}))

const mockMapFlyTo = vi.fn()
let capturedMapEvents: { zoomend?: () => void; moveend?: () => void } = {}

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
    getZoom: () => 15,
    getCenter: () => ({ lat: 41.0555, lng: 29.0555, distanceTo: () => 500 }),
    getBounds: () => ({
      contains: () => true,
      getNorthEast: () => ({ lat: 41.06, lng: 29.06 }),
    }),
    latLngToContainerPoint: () => ({ distanceTo: () => 999 }),
    on: vi.fn(),
    off: vi.fn(),
  }
  return {
    MapContainer: React.forwardRef(function MockMapContainer(
      { children }: { children?: React.ReactNode },
      ref: React.ForwardedRef<unknown>,
    ) {
      React.useEffect(() => {
        if (typeof ref === 'function') ref(fakeMap)
        else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = fakeMap
        return () => {
          if (typeof ref === 'function') ref(null)
          else if (ref && typeof ref === 'object') (ref as { current: unknown }).current = null
        }
      }, [ref])
      return <div data-testid="mock-leaflet-map">{children}</div>
    }),
    TileLayer: () => null,
    Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    CircleMarker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    useMap: () => fakeMap,
    useMapEvents: (handlers: { zoomend?: () => void; moveend?: () => void }) => {
      capturedMapEvents = handlers
      return fakeMap
    },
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

describe('v0.5.1 Astra R5 hardening regressions', () => {
  beforeEach(async () => {
    vi.restoreAllMocks()
    vi.stubGlobal('__APP_VERSION__', '0.5.1')
    localStorage.clear()
    sessionStorage.clear()
    resetPreBootstrapFootprint()
    mockMapFlyTo.mockReset()
    capturedMapEvents = {}
    await i18n.changeLanguage('tr')
    window.dispatchEvent(new CustomEvent(APP_RESET_EVENT))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('nearby_revocation_invalidates_gps_override_and_reset_prevents_url_replay', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1',
        nearbyRadius: 1100,
        nearbyMax: 16,
      }),
    )

    const getCurrentPosition = vi.fn((success: PositionCallback) => {
      success({
        coords: { latitude: 41.0555, longitude: 29.0555 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition },
    })

    const nearbyCalls: Array<[number, number]> = []
    vi.spyOn(api.stops, 'nearby').mockImplementation(async (lat, lon) => {
      nearbyCalls.push([lat, lon])
      return [
        {
          stop_code: '225652',
          stop_name: 'Kadıköy',
          latitude: lat,
          longitude: lon,
          distance_m: 120,
          direction: 'G',
          district: null,
        },
      ]
    })
    vi.spyOn(api.stops, 'routes').mockResolvedValue(['500T'])

    const qc = createTestClient()
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/nearby']}>
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(nearbyCalls.some(([lat, lon]) => lat === 41.0555 && lon === 29.0555)).toBe(true)
    })

    // Confirm location picker WITHOUT moving the GPS point -> source must be tracked as 'gps'
    fireEvent.click(screen.getByRole('button', { name: /Haritadan Seç|Konum Seç/i }))
    await screen.findByTestId('nearby-location-modal')
    fireEvent.click(screen.getByRole('button', { name: /Bu Noktayı Seç/i }))

    const callsBeforeRevoke = nearbyCalls.length

    // Revoke GPS from another tab
    const revokedPayload = JSON.stringify({
      onboardingCompleted: true,
      gpsConsent: 'denied',
      nearbyRadius: 1100,
      nearbyMax: 16,
    })
    localStorage.setItem('iett-prefs', revokedPayload)
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'iett-prefs',
          newValue: revokedPayload,
        }),
      )
    })

    // After revocation, Nearby must drop the GPS-derived override and query default mock coords instead
    await waitFor(() => {
      const after = nearbyCalls.slice(callsBeforeRevoke)
      expect(
        after.some(
          ([lat, lon]) =>
            Math.abs(lat - DEFAULT_MOCK_LOCATION[0]) < 1e-4 &&
            Math.abs(lon - DEFAULT_MOCK_LOCATION[1]) < 1e-4,
        ),
      ).toBe(true)
    })
    expect(
      nearbyCalls
        .slice(callsBeforeRevoke)
        .some(([lat, lon]) => lat === 41.0555 && lon === 29.0555),
    ).toBe(false)

    unmount()

    // Part B: Remounting Map's "Show as list" router entry after factory reset MUST NOT replay pre-reset coordinates
    const preResetToken = registerEphemeralMapCoords(41.0555, 29.0555)
    window.history.replaceState(null, '', '/nearby?lat=41.0555&lon=29.0555')
    localStorage.clear()
    act(() => {
      triggerAppResetSync()
    })
    // notifyReset() strips ?lat=&lon= from window.location as defense-in-depth
    expect(window.location.search).not.toContain('lat=')
    expect(window.location.search).not.toContain('lon=')

    const callsAfterReset = nearbyCalls.length

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter
          initialEntries={[
            {
              pathname: '/nearby',
              state: {
                mapAreaToken: preResetToken,
              },
            },
          ]}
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
    expect(nearbyCalls.slice(callsAfterReset)).toEqual([])
  })

  it('legacy_partial_import_preserves_denial_pins_and_string_favorites', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'denied',
        pinnedStops: [{ dcode: '301341', nick: 'Ev', order: 0 }],
        favStops: [{ dcode: '301341', name: 'Ev' }],
        favRoutes: ['15F'],
      }),
    )

    const { result } = renderHook(() => useUserPrefs())
    expect(result.current.prefs.gpsConsent).toBe('denied')
    expect(result.current.prefs.pinnedStops).toHaveLength(1)

    // Partial legacy v1 import containing ONLY favRoutes must preserve pinnedStops & explicit denial
    const partialV1 = new File([JSON.stringify({ favRoutes: ['500T'] })], 'v1.json', {
      type: 'application/json',
    })
    let res = await act(async () => result.current.importAllData(partialV1))
    expect(res.success).toBe(true)
    expect(result.current.prefs.gpsConsent).toBe('denied')
    expect(result.current.prefs.pinnedStops).toEqual([{ dcode: '301341', nick: 'Ev', order: 0 }])
    expect(result.current.prefs.favRoutes).toEqual(['500T'])

    // Legacy string favStops representation survives normalization and writes favorites
    const stringFavV1 = new File(
      [JSON.stringify({ favStops: ['1111'], nicknames: { '1111': 'Durak 1111' } })],
      'v1-str.json',
      { type: 'application/json' },
    )
    res = await act(async () => result.current.importAllData(stringFavV1))
    expect(res.success).toBe(true)
    expect(result.current.prefs.favStops).toEqual([{ dcode: '1111', name: 'Durak 1111' }])
    expect(result.current.prefs.gpsConsent).toBe('denied')
    expect(localStorage.getItem('iett_favorites')).toContain('1111')

    // Malformed legacy children are rejected before mutating anything
    const malformedV1 = new File([JSON.stringify({ favStops: [12345] })], 'v1-bad.json', {
      type: 'application/json',
    })
    res = await act(async () => result.current.importAllData(malformedV1))
    expect(res.success).toBe(false)
    expect(result.current.prefs.favStops).toEqual([{ dcode: '1111', name: 'Durak 1111' }])
  })

  it('stale_cross_tab_patch_cannot_restore_revoked_or_reset_preferences', () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1',
        homeCompactMode: false,
        pinnedStops: [{ dcode: '301341', nick: 'Ev', order: 0 }],
      }),
    )

    const { result } = renderHook(() => useUserPrefs())
    expect(result.current.prefs.gpsConsent).toBe('granted')

    // Simulate Tab B writing gpsConsent:'denied' to storage BEFORE StorageEvent arrives in Tab A
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'denied',
        homeCompactMode: false,
        pinnedStops: [{ dcode: '301341', nick: 'Ev', order: 0 }],
      }),
    )

    // Unrelated local mutation in Tab A MUST preserve Tab B's denial in both memory and storage
    act(() => {
      result.current.setHomeCompactMode(true)
    })
    expect(result.current.prefs.homeCompactMode).toBe(true)
    expect(result.current.prefs.gpsConsent).toBe('denied')
    const storedAfterPatch = JSON.parse(localStorage.getItem('iett-prefs') || '{}')
    expect(storedAfterPatch.gpsConsent).toBe('denied')
    expect(storedAfterPatch.homeCompactMode).toBe(true)

    // Simulate Tab B clearing storage (factory reset) BEFORE StorageEvent arrives in Tab A
    localStorage.removeItem('iett-prefs')
    act(() => {
      result.current.setHomeCompactMode(false)
    })
    // Must synchronize to reset defaults instead of resurrecting deleted pins / prefs
    expect(localStorage.getItem('iett-prefs')).toBeNull()
    expect(result.current.prefs.pinnedStops).toEqual([])
    expect(result.current.prefs.gpsConsent).toBe('pending')
  })

  it('failed_revocation_persistence_does_not_reload_or_reacquire_gps', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1',
      }),
    )

    const getCurrentPosition = vi.fn((success: PositionCallback) => {
      success({
        coords: { latitude: 41.0555, longitude: 29.0555 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition },
    })

    // Simulate quota failure on setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })

    const reloadSpy = vi.fn()
    const origLocation = window.location
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...origLocation, reload: reloadSpy },
    })

    try {
      render(
        <QueryClientProvider client={createTestClient()}>
          <MemoryRouter initialEntries={['/settings?section=map']}>
            <Routes>
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      const revokeBtn = await screen.findByRole('button', { name: /İzni Geri Al|İzni İptal Et/i })
      fireEvent.click(revokeBtn)

      // Warning is shown and automatic reload is suppressed
      expect(await screen.findByTestId('gps-persist-warning')).toBeTruthy()
      await act(async () => {
        await new Promise((r) => setTimeout(r, 150))
      })
      expect(reloadSpy).not.toHaveBeenCalled()

      // A freshly mounted useLocationManager in the same session MUST NOT reacquire real GPS
      const callsBeforeMount = getCurrentPosition.mock.calls.length
      const { result: locResult } = renderHook(() => useLocationManager())
      expect(getCurrentPosition.mock.calls.length).toBe(callsBeforeMount)
      expect(locResult.current.location).toEqual(DEFAULT_MOCK_LOCATION)
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: origLocation,
      })
    }
  })

  it('reset_during_vehicle_session_or_area_search_discards_late_results_and_allows_retry', async () => {
    // Part A: AracBusOverlayPage reset during in-flight createSession
    const createSessionDef = createDeferred<{ sessionId: string; sessionKey: string }>()
    vi.spyOn(api.arac, 'captcha').mockResolvedValue({
      captchaId: 'cap-1',
      captchaImageBase64: 'data:image/png;base64,AA==',
      suggestedAnswer: '1234',
    })
    vi.spyOn(api.arac, 'createSession').mockImplementation(() => createSessionDef.promise)
    vi.spyOn(api.arac, 'detail').mockResolvedValue({
      profile: {
        kapino: 'C-466',
        plate: '34 HO 3200',
        latitude: 41.01,
        longitude: 29.01,
        speed: 20,
        operator: 'OHO',
        last_seen: '10:00:00',
        route_code: '500T',
        route_name: 'TUZLA',
        direction: 'G',
        direction_letter: 'G',
        nearest_stop: '225652',
        stop_sequence: 1,
      },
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
      server_time: '10:00:00',
    })

    const { unmount } = render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/arac/bus/C-466']}>
          <Routes>
            <Route path="/arac/bus/:kapino" element={<AracBusOverlayPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(api.arac.createSession).toHaveBeenCalledTimes(1)
    })

    // Fire cross-tab reset while createSession is still pending
    act(() => {
      window.dispatchEvent(new CustomEvent(APP_RESET_EVENT))
    })

    // Resolve the stale createSession AFTER reset -> must NOT write arac-session-C-466
    await act(async () => {
      createSessionDef.resolve({ sessionId: 'C-466', sessionKey: 'secret-key' })
      await Promise.resolve()
    })
    expect(loadAracSession('C-466')).toBeNull()

    // Refresh button must be enabled (not stuck in 'booting')
    const refreshBtn = screen.getByRole('button', { name: /Yenile/i })
    expect((refreshBtn as HTMLButtonElement).disabled).toBe(false)
    expect(screen.getByTestId('arac-reset-state')).toBeTruthy()
    unmount()

    // Part B: MapPage area search reset clears areaStopsLoading so search can be retried
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )
    const areaDef = createDeferred<
      Array<{
        stop_code: string
        stop_name: string
        latitude: number
        longitude: number
        distance_m: number
        direction: string | null
        district: string | null
      }>
    >()
    vi.spyOn(api.fleet, 'all').mockResolvedValue([])
    let areaCalls = 0
    vi.spyOn(api.stops, 'nearby').mockImplementation((_lat, _lon, limit) => {
      if (limit === 1000) {
        areaCalls += 1
        if (areaCalls === 1) return areaDef.promise
      }
      return Promise.resolve([])
    })

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/map']}>
          <Routes>
            <Route path="/map" element={<MapPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    act(() => {
      capturedMapEvents.zoomend?.()
    })

    const searchHereBtn = await screen.findByRole('button', {
      name: /Bu Bölgedeki Durakları Ara/i,
    })
    fireEvent.click(searchHereBtn)

    await waitFor(() => {
      expect((screen.getByRole('button', { name: /Duraklar aranıyor/i }) as HTMLButtonElement).disabled).toBe(true)
    })

    // Reset during in-flight area search must reset loading flag and re-enable the search button
    act(() => {
      window.dispatchEvent(new CustomEvent(APP_RESET_EVENT))
    })

    const reEnabledBtn = await screen.findByRole('button', {
      name: /Bu Bölgedeki Durakları Ara/i,
    })
    expect((reEnabledBtn as HTMLButtonElement).disabled).toBe(false)
  })

  it('map_same_coordinate_retry_and_remote_back_keys_work_after_pin_selection', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )

    let geoMode: 'ok' | 'unavailable' = 'ok'
    const getCurrentPosition = vi.fn((success: PositionCallback, error?: PositionErrorCallback) => {
      if (geoMode === 'ok') {
        success({
          coords: { latitude: 41.0555, longitude: 29.0555 } as GeolocationCoordinates,
          timestamp: Date.now(),
        } as GeolocationPosition)
      } else {
        error?.({ code: 2, message: 'Position unavailable' } as GeolocationPositionError)
      }
    })
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition },
    })

    vi.spyOn(api.fleet, 'all').mockResolvedValue([
      {
        kapino: 'C-466',
        plate: '34 HO 3200',
        latitude: 41.0555,
        longitude: 29.0555,
        speed: 25,
        operator: 'OHO',
        last_seen: '10:00:00',
        route_code: '500T',
        route_name: 'TUZLA',
        direction: 'G',
        direction_letter: 'G',
        nearest_stop: '225652',
        stop_sequence: 1,
      },
    ])
    vi.spyOn(api.fleet, 'detail').mockResolvedValue({
      kapino: 'C-466',
      plate: '34 HO 3200',
      latitude: 41.0555,
      longitude: 29.0555,
      speed: 25,
      operator: 'OHO',
      last_seen: '10:00:00',
      route_code: '500T',
      route_name: 'TUZLA',
      direction: 'G',
      direction_letter: 'G',
      nearest_stop: '225652',
      stop_sequence: 1,
      trail: [],
      route_stops: [],
      resolved_route_code: '500T',
      route_is_live: true,
    })
    vi.spyOn(api.routes, 'metadata').mockResolvedValue([])

    let attempt = 0
    const nearbySpy = vi.spyOn(api.stops, 'nearby').mockImplementation(async () => {
      attempt += 1
      if (attempt === 1) throw new Error('temporary network error')
      return [
        {
          stop_code: '225652',
          stop_name: 'Kadıköy',
          latitude: 41.0555,
          longitude: 29.0555,
          distance_m: 80,
          direction: 'G',
          district: null,
        },
      ]
    })

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/map']}>
          <Routes>
            <Route path="/map" element={<MapPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(nearbySpy).toHaveBeenCalledTimes(1)
    })

    // Press Find Me again with identical coordinates -> must retry api.stops.nearby!
    const gpsBtn = screen.getByRole('button', { name: /Konumum|Konumu Bul|Find Me/i })
    fireEvent.click(gpsBtn)
    await waitFor(() => {
      expect(nearbySpy).toHaveBeenCalledTimes(2)
    })

    // Subsequent GPS position-unavailable must invalidate previous real fix and fall back to mock
    geoMode = 'unavailable'
    fireEvent.click(gpsBtn)
    await waitFor(() => {
      expect(nearbySpy).toHaveBeenCalledTimes(3)
      const [lat, lon] = nearbySpy.mock.calls[2]
      expect(lat).toBeCloseTo(DEFAULT_MOCK_LOCATION[0], 4)
      expect(lon).toBeCloseTo(DEFAULT_MOCK_LOCATION[1], 4)
    })

    // Select the bus pin via D-pad controls, then dismiss selected bus card with GoBack (non-Escape back key)
    fireEvent.click(screen.getByTestId('map-dpad-toolbar-toggle'))
    let selectPinBtn: HTMLElement | null = null
    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByTestId('map-dpad-next-pin'))
      const candidate = await screen.findByTestId('map-dpad-select-pin')
      if (candidate.textContent?.includes('C-466')) {
        selectPinBtn = candidate
        break
      }
    }
    expect(selectPinBtn).not.toBeNull()
    fireEvent.click(selectPinBtn!)

    const busCard = await screen.findByTestId('map-selected-bus-card')
    fireEvent.keyDown(busCard, { key: 'GoBack' })
    await waitFor(() => {
      expect(screen.queryByTestId('map-selected-bus-card')).toBeNull()
    })
  })

  it('rejects empty announcements backup and preserves omitted announcement arrays on partial import', async () => {
    localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify([101, 202]))
    localStorage.setItem(SEEN_SINGLE_STORAGE_KEY, JSON.stringify([303]))
    localStorage.setItem(LAST_SEEN_VERSION_KEY, '0.4.9')

    const { result } = renderHook(() => useUserPrefs())

    // Empty preferences + empty announcements {} must be rejected without wiping dismissedIds
    const emptyAnnFile = new File(
      [
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: {},
          announcements: {},
        }),
      ],
      'empty-ann.json',
      { type: 'application/json' },
    )
    const emptyRes = await act(async () => result.current.importAllData(emptyAnnFile))
    expect(emptyRes.success).toBe(false)
    expect(localStorage.getItem(DISMISSED_STORAGE_KEY)).toBe(JSON.stringify([101, 202]))

    // Partial announcements with ONLY lastSeenVersion must update version and preserve dismissed/seen arrays
    const partialAnnFile = new File(
      [
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: {},
          announcements: { lastSeenVersion: '0.5.1' },
        }),
      ],
      'partial-ann.json',
      { type: 'application/json' },
    )
    const partialRes = await act(async () => result.current.importAllData(partialAnnFile))
    expect(partialRes.success).toBe(true)
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe('0.5.1')
    expect(localStorage.getItem(DISMISSED_STORAGE_KEY)).toBe(JSON.stringify([101, 202]))
    expect(localStorage.getItem(SEEN_SINGLE_STORAGE_KEY)).toBe(JSON.stringify([303]))

    // Unreadable localStorage snapshot aborts import without writing anything
    const origGetItem = Storage.prototype.getItem
    let targetedReadAttempted = false
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key === LAST_SEEN_VERSION_KEY) {
        targetedReadAttempted = true
        throw new Error('storage read error')
      }
      return origGetItem.call(this, key)
    })
    const unreadableRes = await act(async () => result.current.importAllData(partialAnnFile))
    expect(targetedReadAttempted).toBe(true)
    expect(unreadableRes.success).toBe(false)
    expect(unreadableRes.cancelled).toBeFalsy()
    expect(unreadableRes.error).toBeTruthy()
    expect(setItemSpy).not.toHaveBeenCalled()
  })
})
