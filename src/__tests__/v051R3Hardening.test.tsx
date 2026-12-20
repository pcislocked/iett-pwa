import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type L from 'leaflet'
import { api } from '@/api/client'
import NearbyPage from '@/pages/NearbyPage'
import RoutePage from '@/pages/RoutePage'
import StopPage from '@/pages/StopPage'
import SettingsPage from '@/pages/SettingsPage'
import MapPage from '@/pages/MapPage'
import Home from '@/pages/Home'
import { AnimatedMain } from '@/App'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'
import LocationConsentModal from '@/components/LocationConsentModal'
import MapDpadControls from '@/components/MapDpadControls'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { useDpadNavigation } from '@/hooks/useDpadNavigation'
import { useRecentSearches, addRecent } from '@/hooks/useRecentSearches'
import { initThemeFromStorage } from '@/hooks/useTheme'
import { classifyUkBus } from '@/utils/ukRouteRules'
import { APP_RESET_EVENT, clearAppOwnedWorkboxExpirationMetadata, nukeAllAppData } from '@/utils/nukeAppData'
import { capturePreBootstrapFootprintForTest, resetPreBootstrapFootprint } from '@/utils/startupFootprint'
import i18n from '@/i18n'

const mockMapFitBounds = vi.fn()
const mockMapSetView = vi.fn()
const mockMapFlyTo = vi.fn()
const mockMapPanTo = vi.fn()
const mockMapPanBy = vi.fn()
const mockMapOn = vi.fn()
const mockMapOff = vi.fn()
const mockMapListeners: Record<string, Array<() => void>> = {}
const mockMapContainerProps: Array<Record<string, unknown>> = []

vi.mock('react-leaflet', () => {
  const fakeMap = {
    fitBounds: (...args: unknown[]) => mockMapFitBounds(...args),
    setView: (...args: unknown[]) => mockMapSetView(...args),
    flyTo: (...args: unknown[]) => mockMapFlyTo(...args),
    flyToBounds: vi.fn(),
    panTo: (...args: unknown[]) => mockMapPanTo(...args),
    panBy: (...args: unknown[]) => mockMapPanBy(...args),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    getZoom: () => 13,
    getCenter: () => ({ lat: 41.015, lng: 28.98, distanceTo: () => 500 }),
    getBounds: () => ({
      contains: () => true,
      getNorthEast: () => ({ lat: 41.05, lng: 29.05 }),
    }),
    latLngToContainerPoint: () => ({ distanceTo: () => 999 }),
    on: (ev: string, fn: () => void) => {
      mockMapOn(ev, fn)
      mockMapListeners[ev] = mockMapListeners[ev] ?? []
      mockMapListeners[ev].push(fn)
    },
    off: (ev: string, fn: () => void) => {
      mockMapOff(ev, fn)
      if (mockMapListeners[ev]) {
        mockMapListeners[ev] = mockMapListeners[ev].filter((cb) => cb !== fn)
      }
    },
  }
  return {
    MapContainer: ({
      children,
      attributionControl,
      ...rest
    }: {
      children?: React.ReactNode
      attributionControl?: boolean
      [key: string]: unknown
    }) => {
      mockMapContainerProps.push({ attributionControl, ...rest })
      return (
        <div
          data-testid="mock-leaflet-map"
          data-attribution-control={attributionControl === false ? 'false' : 'true'}
        >
          {attributionControl !== false && (
            <div className="leaflet-control-attribution">
              <a href="https://leafletjs.com">Leaflet</a>
            </div>
          )}
          {children}
        </div>
      )
    },
    TileLayer: () => null,
    Marker: ({
      children,
      keyboard,
    }: {
      children?: React.ReactNode
      keyboard?: boolean
    }) => (
      <div
        data-testid="mock-leaflet-marker"
        data-keyboard={keyboard === false ? 'false' : 'true'}
      >
        {children}
      </div>
    ),
    CircleMarker: ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="mock-leaflet-circle">{children}</div>
    ),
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

describe('v0.5.1 Astra Round 3 Hardening', () => {
  const originalGeo = navigator.geolocation

  beforeEach(async () => {
    vi.restoreAllMocks()
    vi.stubGlobal('__APP_VERSION__', '0.5.1')
    localStorage.clear()
    sessionStorage.clear()
    resetPreBootstrapFootprint()
    mockMapFitBounds.mockClear()
    mockMapSetView.mockClear()
    mockMapFlyTo.mockClear()
    mockMapPanTo.mockClear()
    mockMapPanBy.mockClear()
    mockMapOn.mockClear()
    mockMapOff.mockClear()
    Object.keys(mockMapListeners).forEach((k) => delete mockMapListeners[k])
    mockMapContainerProps.length = 0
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
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeo,
    })
  })

  it('reset_never_dispatches_previous_gps_coordinates_or_accepts_old_callbacks', async () => {
    // Part A: NearbyPage must NOT dispatch old real GPS coordinates on reset render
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

    const { unmount } = render(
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

    nearbySpy.mockClear()

    // Simulate cross-tab reset removing `iett-prefs` (consent -> pending, radius -> 2000, max -> 10)
    await act(async () => {
      localStorage.removeItem('iett-prefs')
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'iett-prefs', newValue: null }),
      )
    })

    // Zero additional requests with old GPS coordinates!
    expect(nearbySpy).not.toHaveBeenCalled()
    unmount()

    // Part B: WelcomeOnboardingModal must ignore delayed geolocation callbacks after reset
    let onboardingOk: ((pos: GeolocationPosition) => void) | null = null
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => {
          onboardingOk = ok
        }),
      },
    })

    const onGrantGps = vi.fn()
    const onUseMockLocation = vi.fn()
    const { unmount: unmountWelcome } = render(
      <WelcomeOnboardingModal onGrantGps={onGrantGps} onUseMockLocation={onUseMockLocation} />,
    )

    fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
    fireEvent.click(screen.getByTestId('onboarding-gps-btn'))
    expect(onboardingOk).not.toBeNull()

    // Dispatch app reset mid-flight -> onboarding restarts to Step 1
    await act(async () => {
      window.dispatchEvent(new CustomEvent(APP_RESET_EVENT))
    })
    expect(screen.getByTestId('onboarding-continue-btn')).toBeInTheDocument()

    // Now resolve the stale geolocation callback from before reset
    await act(async () => {
      onboardingOk!({
        coords: { latitude: 41.01, longitude: 29.01 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })
    expect(onGrantGps).not.toHaveBeenCalled()
    unmountWelcome()

    // Part C: LocationConsentModal must also drop delayed callbacks after reset
    let consentOk: ((pos: GeolocationPosition) => void) | null = null
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => {
          consentOk = ok
        }),
      },
    })
    const onConfirm = vi.fn()
    const onDismiss = vi.fn()
    render(<LocationConsentModal onConfirm={onConfirm} onDismiss={onDismiss} />)
    fireEvent.click(screen.getByRole('button', { name: /GPS|Konum/i }))
    expect(consentOk).not.toBeNull()

    await act(async () => {
      window.dispatchEvent(new CustomEvent(APP_RESET_EVENT))
    })
    await act(async () => {
      consentOk!({
        coords: { latitude: 41.02, longitude: 29.02 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('cross_tab_reset_cannot_restore_api_base_or_other_deleted_settings', async () => {
    localStorage.setItem(
      'iett_settings',
      JSON.stringify({ apiBase: 'https://secret.example.com', refreshInterval: 30, autoLocate: false }),
    )
    addRecent({ kind: 'stop', code: '225652', name: 'KADIKÖY' })

    const qc = createTestClient()
    qc.setQueryData(['test-cache'], { stale: true })

    const recentsHook = renderHook(() => useRecentSearches())
    expect(recentsHook.result.current[0]).toHaveLength(1)

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <Routes>
            <Route path="/settings" element={<SettingsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const apiInput = screen.getByLabelText(/Sunucu Adresi|Server URL/i) as HTMLInputElement
    const refreshInput = screen.getByLabelText(/Yenileme Aralığı|Refresh Interval/i) as HTMLInputElement
    expect(apiInput.value).toBe('https://secret.example.com')
    expect(refreshInput.value).toBe('30')

    // Simulate Tab A factory reset
    await act(async () => {
      await nukeAllAppData(qc)
    })

    expect(apiInput.value).toBe('')
    expect(refreshInput.value).toBe('20')
    expect(recentsHook.result.current[0]).toEqual([])
    expect(qc.getQueryData(['test-cache'])).toBeUndefined()

    // In Tab B, edit ONLY refreshInterval and blur -> deleted apiBase must NOT be resurrected
    fireEvent.change(refreshInput, { target: { value: '45' } })
    fireEvent.blur(refreshInput)

    const savedAfterEdit = JSON.parse(localStorage.getItem('iett_settings') || '{}')
    expect(savedAfterEdit.apiBase).toBe('')
    expect(savedAfterEdit.refreshInterval).toBe(45)

    // Invalid API draft sequence: save valid URL, clear to '', then type 'https://' without blur
    fireEvent.change(apiInput, { target: { value: 'https://good.example.com' } })
    fireEvent.keyDown(apiInput, { key: 'Enter' })
    expect(JSON.parse(localStorage.getItem('iett_settings') || '{}').apiBase).toBe(
      'https://good.example.com',
    )

    fireEvent.change(apiInput, { target: { value: '' } })
    fireEvent.change(apiInput, { target: { value: 'https://' } })
    expect(apiInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByTestId('settings-api-base-error')).toBeInTheDocument()
    // Saved badge must not show alongside an error, and committed endpoint stays intact
    expect(screen.queryByText(/Ayarlar kaydedildi|Settings saved/i)).not.toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('iett_settings') || '{}').apiBase).toBe(
      'https://good.example.com',
    )
  })

  it('malformed_v2_backup_preserves_existing_data_and_rejects_invalid_children', async () => {
    const { result } = renderHook(() => useUserPrefs())
    act(() => {
      result.current.pinStop('225652', 'Ev')
    })
    localStorage.setItem(
      'iett_settings',
      JSON.stringify({ apiBase: 'https://keep.example.com', refreshInterval: 25, autoLocate: false }),
    )

    // 1. Minimal v2 shell without preferences must fail without touching existing prefs or onboardingCompleted
    let res = await act(async () =>
      result.current.importAllData(JSON.stringify({ _schemaVersion: 2, _app: 'iett-pwa' })),
    )
    expect(res.success).toBe(false)
    expect(result.current.prefs.pinnedStops).toHaveLength(1)
    expect(result.current.prefs.onboardingCompleted).toBe(false)

    // 2. Object-valued direction in searchHistory must be rejected before mutation
    res = await act(async () =>
      result.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { pinnedStops: [] },
          searchHistory: [{ kind: 'stop', code: '225652', name: 'Kadıköy', direction: { bad: 1 } }],
        }),
      ),
    )
    expect(res.success).toBe(false)
    expect(result.current.prefs.pinnedStops).toHaveLength(1)

    // 3. Malformed favorite missing dcode must be rejected before mutation
    res = await act(async () =>
      result.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { pinnedStops: [] },
          favorites: [{ kind: 'stop', name: 'Broken' }],
        }),
      ),
    )
    expect(res.success).toBe(false)
    expect(result.current.prefs.pinnedStops).toHaveLength(1)

    // 4. Out-of-range refreshInterval must be rejected before mutation
    res = await act(async () =>
      result.current.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: { pinnedStops: [] },
          settings: { apiBase: '', refreshInterval: 999, autoLocate: false },
        }),
      ),
    )
    expect(res.success).toBe(false)
    expect(JSON.parse(localStorage.getItem('iett_settings') || '{}').apiBase).toBe(
      'https://keep.example.com',
    )

    // 5. Valid canonical refreshInterval boundary values (5 and 300) round-trip cleanly
    for (const boundary of [5, 300]) {
      res = await act(async () =>
        result.current.importAllData(
          JSON.stringify({
            _schemaVersion: 2,
            _app: 'iett-pwa',
            preferences: { pinnedStops: [{ dcode: '225652', nick: 'Ev', order: 0 }] },
            settings: { apiBase: '', refreshInterval: boundary, autoLocate: false },
          }),
        ),
      )
      expect(res.success).toBe(true)
      expect(JSON.parse(localStorage.getItem('iett_settings') || '{}').refreshInterval).toBe(
        boundary,
      )
    }
  })

  it('locked_embed_has_no_focusable_escape_and_refits_after_delayed_stops', async () => {
    const stopsDeferred = createDeferred<
      Array<{
        route_code: string
        direction: string
        sequence: number
        stop_code: string
        stop_name: string
        latitude: number
        longitude: number
        district: string | null
      }>
    >()

    vi.spyOn(api.routes, 'metadata').mockResolvedValue([
      {
        hat_kodu: '500T',
        variant_code: '500T_G_D0',
        direction: 0,
        direction_name: 'TUZLA - CEVİZLİBAĞ',
        full_name: 'TUZLA - CEVİZLİBAĞ',
        depar_no: 1,
      },
      {
        hat_kodu: '500T',
        variant_code: '500T_D_D0',
        direction: 1,
        direction_name: 'CEVİZLİBAĞ - TUZLA',
        full_name: 'CEVİZLİBAĞ - TUZLA',
        depar_no: 2,
      },
    ])
    vi.spyOn(api.routes, 'stops').mockReturnValue(stopsDeferred.promise)
    vi.spyOn(api.routes, 'schedule').mockResolvedValue([])
    vi.spyOn(api.routes, 'announcements').mockResolvedValue([])

    // Resolve ONLY one opposite-direction ('D') bus BEFORE delayed 'G' stops resolve
    vi.spyOn(api.routes, 'buses').mockResolvedValue([
      {
        kapino: 'D-999',
        plate: null,
        latitude: 41.25,
        longitude: 29.55,
        speed: 20,
        operator: null,
        last_seen: '12:00:00',
        route_code: '500T_D_D0',
        route_name: '500T',
        direction: 'TUZLA',
        direction_letter: 'D',
        nearest_stop: null,
        stop_sequence: null,
      },
    ])

    const qc = createTestClient()
    const { container, unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/embed/routes/500T?map=only&interactive=0']}>
          <Routes>
            <Route path="/embed/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Provisional fit uses the early bus before stops resolve
    await waitFor(() =>
      expect(mockMapSetView).toHaveBeenCalledWith([41.25, 29.55], 14, { animate: false }),
    )

    // Now resolve delayed 'G' stops outside the provisional bus's viewport -> direction filters out 'D' bus AND refits to 'G' stops!
    await act(async () => {
      stopsDeferred.resolve([
        { route_code: '500T_G_D0', direction: 'G', sequence: 1, stop_code: '1001', stop_name: 'TUZLA', latitude: 40.82, longitude: 29.30, district: null },
        { route_code: '500T_G_D0', direction: 'G', sequence: 2, stop_code: '1002', stop_name: 'CEVİZLİBAĞ', latitude: 41.01, longitude: 28.91, district: null },
      ])
    })

    await waitFor(() =>
      expect(mockMapFitBounds).toHaveBeenCalledWith(
        [
          [40.82, 29.30],
          [41.01, 28.91],
        ],
        expect.objectContaining({ animate: false }),
      ),
    )

    // Locked embed must have ZERO <a> links, disabled attributionControl, visible plain attribution, and flex height (not 420px)
    expect(container.querySelectorAll('a')).toHaveLength(0)
    expect(screen.getByTestId('mock-leaflet-map')).toHaveAttribute('data-attribution-control', 'false')
    expect(screen.getByTestId('locked-map-attribution')).toBeInTheDocument()
    expect(screen.getByTestId('route-map-wrapper').style.height).toBe('')
    unmount()

    // StopPage locked embed also has zero focusable links inside map & plain visible attribution
    vi.spyOn(api.stops, 'detail').mockResolvedValue({
      dcode: '225652',
      name: 'KADIKÖY',
      direction: 'Rıhtım',
      latitude: 40.99,
      longitude: 29.02,
    })
    vi.spyOn(api.stops, 'arrivals').mockResolvedValue({ data: [], headers: new Headers() })
    vi.spyOn(api.stops, 'routes').mockResolvedValue([])
    vi.spyOn(api.stops, 'announcements').mockResolvedValue([])

    const stopRender = render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/embed/stops/225652?interactive=0']}>
          <Routes>
            <Route path="/embed/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await screen.findByTestId('locked-map-attribution')
    expect(stopRender.container.querySelectorAll('a')).toHaveLength(0)
    expect(screen.getByTestId('mock-leaflet-map')).toHaveAttribute('data-attribution-control', 'false')
  })

  it('settings_return_restores_focus_and_scroll_with_real_animated_shell', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied', pageTransitions: true }),
    )
    const qc = createTestClient()

    const { container } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/settings']}>
          <AnimatedMain />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Wait for lazy SettingsPage to mount
    const advRow = await screen.findByTestId('settings-nav-advanced')
    const scroller = advRow.closest('.overflow-y-auto') as HTMLElement
    expect(scroller).not.toBeNull()
    scroller.scrollTop = 122

    // Navigate into Advanced submenu (saves section='advanced' and scrollTop=122)
    fireEvent.click(advRow)
    await screen.findByTestId('settings-sub-back-btn')

    // Click Back while animated exit/enter subtrees mount simultaneously
    const backBtns = screen.getAllByTestId('settings-sub-back-btn')
    fireEvent.click(backBtns[backBtns.length - 1])

    // Entering (non-exiting) /settings index must restore BOTH focus AND scrollTop=122
    await waitFor(() => {
      const enteringMenu = Array.from(container.querySelectorAll<HTMLElement>('[data-testid="settings-nav-advanced"]')).find(
        (el) => !el.closest('[data-dpad-exiting="true"]'),
      )
      expect(enteringMenu).toBeDefined()
      expect(document.activeElement).toBe(enteringMenu)
      const enteringScroller = enteringMenu?.closest('.overflow-y-auto') as HTMLElement
      expect(enteringScroller.scrollTop).toBe(122)
    })
  })

  it('global_dpad_preserves_toolbar_escape_radio_selection_and_modal_focus', async () => {
    // 1. MapDpadControls toolbar Escape & BrowserBack must NOT trigger global onBack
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

    const dpadRender = render(
      <DpadHost onBack={onBack}>
        <MapDpadControls mapRef={mapRef} pins={[]} />
      </DpadHost>,
    )

    // Enter toolbar mode; zoom-in button receives focus
    fireEvent.click(screen.getByTestId('map-dpad-toolbar-toggle'))
    const zoomInBtn = screen.getByTestId('map-dpad-zoom-in')
    expect(document.activeElement).toBe(zoomInBtn)

    // Pressing Escape on zoom-in button must exit toolbar WITHOUT calling global onBack
    fireEvent.keyDown(zoomInBtn, { key: 'Escape' })
    expect(onBack).not.toHaveBeenCalled()
    expect(screen.queryByTestId('map-dpad-zoom-in')).not.toBeInTheDocument()

    // Also verify hardware BrowserBack exits toolbar without triggering global onBack
    fireEvent.click(screen.getByTestId('map-dpad-toolbar-toggle'))
    const zoomInBtn2 = screen.getByTestId('map-dpad-zoom-in')
    fireEvent.keyDown(zoomInBtn2, { key: 'BrowserBack' })
    expect(onBack).not.toHaveBeenCalled()
    expect(screen.queryByTestId('map-dpad-zoom-in')).not.toBeInTheDocument()
    dpadRender.unmount()

    // 2. Language radio group with global useDpadNavigation: ArrowDown focuses & selects English; Enter selects
    const langRender = render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/settings?section=language']}>
          <DpadHost onBack={onBack}>
            <Routes>
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </DpadHost>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const radios = screen.getAllByRole('radio') as HTMLInputElement[]
    expect(radios[0].checked).toBe(true) // Turkish
    radios[0].focus()

    fireEvent.keyDown(radios[0], { key: 'ArrowDown' })
    await waitFor(() => {
      expect(document.activeElement).toBe(radios[1])
      expect(radios[1].checked).toBe(true)
      expect(i18n.language).toBe('en')
    })

    // Hardware OK (Enter) on third radio selects it
    radios[2].focus()
    fireEvent.keyDown(radios[2], { key: 'Enter' })
    await waitFor(() => {
      expect(radios[2].checked).toBe(true)
      expect(i18n.language).toBe('ku')
    })
    langRender.unmount()

    // 3. WelcomeOnboardingModal Shift+Tab from initially focused heading wraps inside modal
    const welcomeRender = render(
      <>
        <button type="button" data-testid="outside-btn">Outside</button>
        <WelcomeOnboardingModal onGrantGps={vi.fn()} onUseMockLocation={vi.fn()} />
      </>,
    )
    const dialog = screen.getByTestId('welcome-onboarding-modal')
    const continueBtn = screen.getByTestId('onboarding-continue-btn')
    expect(document.activeElement?.id).toBe('welcome-onboarding-title')

    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true })
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).toBe(continueBtn)
    welcomeRender.unmount()

    // 4. NearbyLocationModal enters focus into dialog, traps Shift+Tab, and restores focus to opener on Escape
    await i18n.changeLanguage('tr')
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )
    vi.spyOn(api.stops, 'nearby').mockResolvedValue([])
    const nearbyRender = render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/nearby']}>
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const openPickerBtn = await screen.findByRole('button', { name: /Haritadan Seç|Pick from Map/i })
    openPickerBtn.focus()
    fireEvent.click(openPickerBtn)

    const nearbyModal = await screen.findByTestId('nearby-location-modal')
    expect(nearbyModal.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true })
    expect(nearbyModal.contains(document.activeElement)).toBe(true)

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByTestId('nearby-location-modal')).not.toBeInTheDocument(),
    )
    expect(document.activeElement).toBe(openPickerBtn)
    nearbyRender.unmount()
  })

  it('fresh direct visits to /map and /embed preserve first-run onboarding and enable map GPS consent', async () => {
    // initThemeFromStorage() must NOT persist inferred theme to localStorage
    initThemeFromStorage()
    expect(localStorage.getItem('iett-pwa-theme')).toBeNull()
    expect(localStorage.getItem('iett-pwa-lang')).toBeNull()

    // Fresh /map visit leaves Find Me enabled and opens consent modal on click
    const qc = createTestClient()
    const mapRender = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/map']}>
          <Routes>
            <Route path="/map" element={<MapPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const findMeBtn = screen.getByTitle(/Konumumu Bul|Find My Location/i) as HTMLButtonElement
    expect(findMeBtn.disabled).toBe(false)
    fireEvent.click(findMeBtn)
    expect(await screen.findByTestId('welcome-onboarding-modal')).toBeInTheDocument()
    mapRender.unmount()

    // Fresh cold visit to Home after visiting /embed or /stops (no theme/lang written) still shows onboarding
    localStorage.clear()
    capturePreBootstrapFootprintForTest()
    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<Home />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByTestId('welcome-onboarding-modal')).toBeInTheDocument()
  })

  it('classifyUkBus uses uniquely matching direction metadata for bare YBS UK vehicles', () => {
    const ybsBus = {
      kapino: 'M-1234',
      plate: null,
      latitude: 40.99,
      longitude: 29.03,
      speed: 22,
      operator: null,
      last_seen: '12:00:00',
      route_code: 'UK',
      route_name: 'UK',
      direction: null,
      direction_letter: 'G',
      nearest_stop: null,
      stop_sequence: null,
    }

    // Single outbound Kadıköy -> Uzunçayır variant in metadata
    const singleOutboundMeta = [
      {
        hat_kodu: 'UK',
        variant_code: 'UK_G_D1',
        direction: 0,
        direction_name: 'KADIKÖY - UZUNÇAYIR',
        full_name: 'UK',
        depar_no: 1,
      },
      {
        hat_kodu: 'UK',
        variant_code: 'UK_D_D0',
        direction: 1,
        direction_name: 'UZUNÇAYIR - KADIKÖY',
        full_name: 'UK',
        depar_no: 2,
      },
    ]
    expect(classifyUkBus(ybsBus, singleOutboundMeta, null)).toBe('kadikoy_to_uzuncayir')

    // Ambiguous metadata (both full ring and short outbound on direction 0) keeps safe full_ring fallback
    const ambiguousMeta = [
      ...singleOutboundMeta,
      {
        hat_kodu: 'UK',
        variant_code: 'UK_G_D0',
        direction: 0,
        direction_name: 'KADIKÖY - UZUNÇAYIR - KADIKÖY',
        full_name: 'UK',
        depar_no: 3,
      },
    ]
    expect(classifyUkBus(ybsBus, ambiguousMeta, null)).toBe('full_ring')
  })

  it('clearAppOwnedWorkboxExpirationMetadata aborts empty DB creation when indexedDB.databases is absent', async () => {
    const abortSpy = vi.fn()
    const origIndexedDB = globalThis.indexedDB

    const fakeOpen = vi.fn(() => {
      const req: {
        onupgradeneeded?: ((ev: { oldVersion: number }) => void) | null
        onerror?: (() => void) | null
        onblocked?: (() => void) | null
        onsuccess?: (() => void) | null
        transaction: { abort: () => void }
        result: { close: () => void; objectStoreNames: { contains: () => boolean } }
      } = {
        transaction: { abort: abortSpy },
        result: { close: vi.fn(), objectStoreNames: { contains: () => false } },
      }
      queueMicrotask(() => {
        req.onupgradeneeded?.({ oldVersion: 0 })
        req.onerror?.()
      })
      return req
    })

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: { open: fakeOpen },
    })

    try {
      await clearAppOwnedWorkboxExpirationMetadata()
      expect(fakeOpen).toHaveBeenCalledWith('workbox-expiration')
      expect(abortSpy).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: origIndexedDB,
      })
    }
  })
})
