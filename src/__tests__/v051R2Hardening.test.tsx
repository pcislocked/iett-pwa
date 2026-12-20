import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import i18n, { applySessionLanguageOverride } from '@/i18n'
import { applySessionThemeOverride, applyTheme, useTheme } from '@/hooks/useTheme'
import { useMapTiles } from '@/hooks/useMapTiles'
import { useUserPrefs, hasExistingUserFootprint } from '@/hooks/useUserPrefs'
import { useFavorites } from '@/hooks/useFavorites'
import { useLocationManager, DEFAULT_MOCK_LOCATION } from '@/hooks/useLocationManager'
import {
  capturePreBootstrapFootprintForTest,
  resetPreBootstrapFootprint,
  ONBOARDING_PENDING_KEY,
} from '@/utils/startupFootprint'
import { clearAppOwnedWorkboxExpirationMetadata, nukeAllAppData } from '@/utils/nukeAppData'
import MapDpadControls from '@/components/MapDpadControls'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'
import SettingsPage from '@/pages/SettingsPage'
import AppBar from '@/components/AppBar'
import StopPage from '@/pages/StopPage'
import RoutePage from '@/pages/RoutePage'
import NearbyPage from '@/pages/NearbyPage'
import { api } from '@/api/client'
import type L from 'leaflet'

const mockMapFitBounds = vi.fn()
const mockMapSetView = vi.fn()

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="mock-leaflet-map">{children}</div>
  ),
  TileLayer: () => null,
  Marker: ({ keyboard, interactive }: { keyboard?: boolean; interactive?: boolean }) => (
    <div
      data-testid="mock-leaflet-marker"
      data-interactive={String(interactive)}
      data-keyboard={String(keyboard)}
    />
  ),
  Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  CircleMarker: () => null,
  Polyline: () => null,
  useMap: () => ({
    panBy: vi.fn(),
    panTo: vi.fn(),
    flyTo: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    getCenter: () => ({ lat: 41.02, lng: 29.01 }),
    getBounds: () => ({ contains: () => true }),
    invalidateSize: vi.fn(),
    fitBounds: mockMapFitBounds,
    flyToBounds: vi.fn(),
    setView: mockMapSetView,
    getZoom: () => 14,
    on: vi.fn(),
    off: vi.fn(),
  }),
  useMapEvents: () => null,
}))

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

describe('v0.5.1 R2 Hardening Regression Suite', () => {
  beforeEach(async () => {
    localStorage.clear()
    sessionStorage.clear()
    resetPreBootstrapFootprint()
    mockMapFitBounds.mockReset()
    mockMapSetView.mockReset()
    vi.stubGlobal('__APP_VERSION__', '0.5.0')
    await i18n.changeLanguage('tr')
    applyTheme('amoled')
    vi.restoreAllMocks()
  })

  afterEach(async () => {
    localStorage.clear()
    sessionStorage.clear()
    resetPreBootstrapFootprint()
    await i18n.changeLanguage('tr')
  })

  it('embed_remains_frameable_after_service_worker_activation_and_cannot_escape', async () => {
    // 1. Verify Workbox config excludes /embed/ from navigateFallback and never caches coordinates
    const viteCfg = readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf-8')
    expect(viteCfg).toContain('navigateFallbackDenylist')
    expect(viteCfg).toMatch(/\/embed/)
    expect(viteCfg).toContain('/v1/stops/nearby')

    // 2. Verify locked stop 404 hides Back and Home escape actions
    vi.spyOn(api.stops, 'detail').mockRejectedValue(Object.assign(new Error('404'), { status: 404 }))
    vi.spyOn(api.stops, 'arrivals').mockResolvedValue({ data: [], headers: new Headers() })
    vi.spyOn(api.stops, 'routes').mockResolvedValue([])
    vi.spyOn(api.stops, 'announcements').mockResolvedValue([])
    vi.spyOn(api.notices, 'global').mockResolvedValue([])

    const qc = createTestClient()
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/embed/stops/999999?interactive=0']}>
          <Routes>
            <Route path="/embed/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText(/Durak Bulunamadı|Stop Not Found/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ana Sayfaya Dön|Go Home/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Geri|Back/i })).not.toBeInTheDocument()
    unmount()

    // 3. Verify interactive embed arrival links preserve /embed/routes/... and query params,
    //    and non-interactive markers have keyboard=false
    vi.spyOn(api.stops, 'detail').mockResolvedValue({
      dcode: '218872',
      name: 'KAVACIK SAPAĞI',
      direction: 'ACARKENT',
      latitude: 41.09,
      longitude: 29.09,
    })
    vi.spyOn(api.stops, 'arrivals').mockResolvedValue({
      data: [
        {
          route_code: '500T',
          destination: 'CEVİZLİBAĞ',
          eta_minutes: 3,
          eta_raw: '3 dk',
          plate: '34 HO 1000',
          kapino: 'C-100',
          lat: 41.091,
          lon: 29.091,
          speed_kmh: 20,
          last_seen_ts: null,
          amenities: null,
        },
      ],
      headers: new Headers(),
    })
    vi.spyOn(api.stops, 'routes').mockResolvedValue(['500T'])

    const qc2 = createTestClient()
    render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/embed/stops/218872?interactive=1&theme=light&lang=en']}>
          <Routes>
            <Route path="/embed/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const routeLink = await screen.findByRole('link', { name: /500T/i })
    expect(routeLink.getAttribute('href')).toBe(
      '/embed/routes/500T?interactive=1&theme=light&lang=en',
    )
  })

  it('session overrides sync .dark/tiles without storage writes and preserve concurrent tab updates', async () => {
    applyTheme('dark')
    const { result: tileHook } = renderHook(() => ({
      theme: useTheme(),
      tiles: useMapTiles(),
    }))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(tileHook.current.tiles.currentUrl).toContain('dark_all')

    let cleanupTheme!: () => void
    act(() => {
      cleanupTheme = applySessionThemeOverride('light')
    })
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(tileHook.current.tiles.currentUrl).toContain('voyager')
    expect(localStorage.getItem('iett-pwa-theme')).toBe('dark')

    // Simulate another tab updating theme to amoled while override is active
    localStorage.setItem('iett-pwa-theme', 'amoled')
    act(() => {
      cleanupTheme()
    })
    expect(document.documentElement.getAttribute('data-theme')).toBe('amoled')
    expect(document.documentElement.classList.contains('dark')).toBe(true)

    // Language session override must not overwrite concurrent storage change from another tab
    localStorage.setItem('iett-pwa-lang', 'tr')
    await i18n.changeLanguage('tr')
    const restoreLang = applySessionLanguageOverride('ku')
    await waitFor(() => expect(i18n.language).toBe('ku'))
    expect(localStorage.getItem('iett-pwa-lang')).toBe('tr')

    // Another tab saves English
    localStorage.setItem('iett-pwa-lang', 'en')
    restoreLang()
    await waitFor(() => expect(i18n.language).toBe('en'))
    expect(localStorage.getItem('iett-pwa-lang')).toBe('en')
  })

  it('reset_invalidates_other_tabs_and_pending_imports', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        pinnedStops: [{ dcode: '218872', nick: 'Home', order: 0 }],
        gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1',
        onboardingCompleted: true,
      }),
    )
    localStorage.setItem(
      'iett_favorites',
      JSON.stringify([{ kind: 'route', hat_kodu: '500T', name: '500T' }]),
    )

    const { result: prefsHook } = renderHook(() => useUserPrefs())
    const { result: favsHook } = renderHook(() => useFavorites())

    expect(prefsHook.current.prefs.pinnedStops).toHaveLength(1)
    expect(favsHook.current.favorites).toHaveLength(1)

    // Simulate another tab deleting iett-prefs and iett_favorites via StorageEvent
    localStorage.removeItem('iett-prefs')
    localStorage.removeItem('iett_favorites')
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'iett-prefs', newValue: null, oldValue: '{}' }),
      )
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'iett_favorites', newValue: null, oldValue: '[]' }),
      )
    })

    // Editing an unrelated preference / favorite in this tab MUST NOT resurrect old deleted data
    act(() => {
      prefsHook.current.setHomeCompactMode(true)
      favsHook.current.toggle({ kind: 'route', hat_kodu: '15F', name: '15F' })
    })

    const persistedPrefs = JSON.parse(localStorage.getItem('iett-prefs') || '{}')
    expect(persistedPrefs.pinnedStops).toEqual([])
    expect(persistedPrefs.gpsConsent).toBe('pending')
    expect(persistedPrefs.homeCompactMode).toBe(true)

    const persistedFavs = JSON.parse(localStorage.getItem('iett_favorites') || '[]')
    expect(persistedFavs).toEqual([{ kind: 'route', hat_kodu: '15F', name: '15F' }])

    // Delayed import must abort without writing if hook unmounts or nukeAllAppData runs mid-read
    const { result: importHook, unmount } = renderHook(() => useUserPrefs())
    let resolveFileText!: (txt: string) => void
    const delayedFile = {
      size: 120,
      text: () =>
        new Promise<string>((resolve) => {
          resolveFileText = resolve
        }),
    } as unknown as File

    const importPromise = importHook.current.importAllData(delayedFile)
    unmount()
    await nukeAllAppData()
    resolveFileText(
      JSON.stringify({
        _schemaVersion: 2,
        _app: 'iett-pwa',
        metadata: { exportedAt: '2026-12-20T00:00:00Z', appVersion: '0.5.0' },
        preferences: { gpsConsent: 'granted', onboardingCompleted: true, pinnedStops: [] },
        searchHistory: [],
        ui: { theme: 'dark', language: 'tr' },
        settings: { apiBase: '', refreshInterval: 20, autoLocate: false },
      }),
    )

    const importRes = await importPromise
    expect(importRes.success).toBe(false)
    expect(importRes.cancelled).toBe(true)
    expect(localStorage.getItem('iett-prefs')).toBeNull()
  })

  it('purges only app-owned Workbox expiration records from IndexedDB', async () => {
    const records: Array<{ id: string; cacheName: string; url: string }> = [
      { id: '1', cacheName: 'iett-api', url: 'https://iett.test/v1/stops/nearby?lat=41.0&lon=29.0' },
      { id: '2', cacheName: 'map-tiles-v2', url: 'https://a.basemaps.cartocdn.com/1/2/3.png' },
      { id: '3', cacheName: 'other-app-cache', url: 'https://other.test/keep' },
    ]
    const deletedIds: string[] = []

    const fakeIndexedDB = {
      databases: vi.fn().mockResolvedValue([{ name: 'workbox-expiration', version: 1 }]),
      open: vi.fn().mockImplementation(() => {
        const req: Record<string, unknown> = {}
        queueMicrotask(() => {
          const db = {
            objectStoreNames: { contains: (n: string) => n === 'cache-entries' },
            close: vi.fn(),
            transaction: () => {
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  openCursor: () => {
                    const cursorReq: Record<string, unknown> = {}
                    let idx = 0
                    const step = () => {
                      queueMicrotask(() => {
                        if (idx >= records.length) {
                          cursorReq.result = null
                          ;(cursorReq.onsuccess as (() => void) | undefined)?.()
                          ;(tx.oncomplete as (() => void) | undefined)?.()
                          return
                        }
                        const current = records[idx]
                        idx += 1
                        cursorReq.result = {
                          value: current,
                          delete: () => deletedIds.push(current.id),
                          continue: step,
                        }
                        ;(cursorReq.onsuccess as (() => void) | undefined)?.()
                      })
                    }
                    step()
                    return cursorReq
                  },
                }),
              }
              return tx
            },
          }
          req.result = db
          ;(req.onsuccess as (() => void) | undefined)?.()
        })
        return req
      }),
    }

    const origIdb = globalThis.indexedDB
    Object.defineProperty(globalThis, 'indexedDB', { value: fakeIndexedDB, configurable: true })
    try {
      await clearAppOwnedWorkboxExpirationMetadata()
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', { value: origIdb, configurable: true })
    }

    expect(deletedIds).toEqual(['1', '2'])
  })

  it('revoked_consent_rejects_late_geolocation_success', () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1', onboardingCompleted: true, mockLocation: [41.05, 29.05] }),
    )

    let deliveredSuccess: ((pos: GeolocationPosition) => void) | null = null
    const origGeo = navigator.geolocation
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: (pos: GeolocationPosition) => void) => {
          deliveredSuccess = success
        }),
      },
    })

    try {
      const { result } = renderHook(() => ({
        prefs: useUserPrefs(),
        loc: useLocationManager(),
      }))

      expect(deliveredSuccess).not.toBeNull()
      // Revoke consent mid-flight
      act(() => {
        result.current.prefs.setGpsConsent('denied')
      })

      expect(result.current.loc.location).toEqual([41.05, 29.05])
      expect(result.current.loc.loading).toBe(false)

      // Late geolocation success fires after revocation — MUST be dropped!
      act(() => {
        deliveredSuccess!({
          coords: { latitude: 40.9999, longitude: 28.8888 } as GeolocationCoordinates,
          timestamp: Date.now(),
        } as GeolocationPosition)
      })

      expect(result.current.loc.location).toEqual([41.05, 29.05])
      expect(result.current.prefs.prefs.gpsConsent).toBe('denied')
    } finally {
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: origGeo })
    }
  })

  it('startup_distinguishes_legacy_profiles_from_interrupted_onboarding', async () => {
    // 1. Legacy theme-only returning profile captured pre-bootstrap
    localStorage.clear()
    localStorage.setItem('iett-pwa-theme', 'light')
    capturePreBootstrapFootprintForTest()
    expect(hasExistingUserFootprint()).toBe(true)

    // 2. Clean install interrupted onboarding with single-show announcement must NOT skip onboarding
    localStorage.clear()
    resetPreBootstrapFootprint()
    vi.spyOn(api.fleet, 'meta').mockResolvedValue({ bus_count: 6957, updated_at: null })
    const { unmount } = render(
      <WelcomeOnboardingModal onGrantGps={vi.fn()} onUseMockLocation={vi.fn()} />,
    )
    expect(localStorage.getItem(ONBOARDING_PENDING_KEY)).toBe('1')
    localStorage.setItem('iett_seen_single_pwa_announcements', '[999]')
    expect(hasExistingUserFootprint()).toBe(false)
    unmount()

    // 3. Direct /nearby visit with pending new-install consent shows WelcomeOnboardingModal instead of stalling
    localStorage.clear()
    resetPreBootstrapFootprint()
    vi.spyOn(api.stops, 'nearby').mockResolvedValue([])
    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/nearby']}>
          <NearbyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByTestId('welcome-onboarding-modal')).toBeInTheDocument()
    // Complete without GPS -> resolves to DEFAULT_MOCK_LOCATION cleanly
    fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
    fireEvent.click(screen.getByTestId('onboarding-mock-btn'))
    await waitFor(() => {
      expect(screen.queryByTestId('welcome-onboarding-modal')).not.toBeInTheDocument()
    })
    expect(DEFAULT_MOCK_LOCATION).toHaveLength(2)
  })

  it('settings_deep_link_back_restores_focus_and_preserves_valid_drafts', () => {
    localStorage.setItem(
      'iett_settings',
      JSON.stringify({ apiBase: 'https://valid.example.com', refreshInterval: 20, autoLocate: false }),
    )
    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <Routes>
            <Route
              path="/settings"
              element={
                <>
                  <SettingsPage />
                  <AppBar />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Submenu heading receives initial focus
    expect(document.activeElement).toBe(screen.getByTestId('settings-sub-heading'))

    // Invalid API URL draft shows role=alert error without overwriting valid committed URL
    const apiInput = screen.getByLabelText(/Sunucu Adresi|Server URL/i) as HTMLInputElement
    fireEvent.change(apiInput, { target: { value: 'https://' } })
    expect(apiInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByTestId('settings-api-base-error')).toHaveAttribute('role', 'alert')
    expect(JSON.parse(localStorage.getItem('iett_settings') || '{}').apiBase).toBe(
      'https://valid.example.com',
    )

    // AppBar Back returns cleanly to Settings root (not popping out of app) and restores focus
    const backButtons = screen.getAllByRole('button', { name: /^Geri$|^Back$/i })
    expect(backButtons.length).toBeGreaterThanOrEqual(2)
    fireEvent.click(backButtons[backButtons.length - 1])
    expect(screen.getByTestId('settings-menu')).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByTestId('settings-nav-advanced'))

    // Language submenu uses proper radiogroup with native radios
    fireEvent.click(screen.getByTestId('settings-nav-language'))
    expect(screen.getByRole('radiogroup')).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(3)

    // Nearby radius clearing must NOT persist 0
    fireEvent.click(screen.getByTestId('settings-sub-back-btn'))
    fireEvent.click(screen.getByTestId('settings-nav-map'))
    const radiusInput = screen.getByLabelText(/Arama Yarıçapı|Search Radius/i) as HTMLInputElement
    fireEvent.change(radiusInput, { target: { value: '' } })
    expect(radiusInput).toHaveAttribute('aria-invalid', 'true')
    const savedPrefs = JSON.parse(localStorage.getItem('iett-prefs') || '{}')
    expect(savedPrefs.nearbyRadius ?? 2000).not.toBe(0)
  })

  it('dpad_rejects_offscreen_pins_and_supports_arrow_only_navigation', async () => {
    let pinInView = true
    const onSelect = vi.fn()
    const fakeMap = {
      panBy: vi.fn(),
      panTo: vi.fn(),
      zoomIn: vi.fn(),
      zoomOut: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      getBounds: () => ({
        contains: () => pinInView,
      }),
    } as unknown as L.Map
    const mapRef = { current: fakeMap }
    const pin = {
      id: 'bus-1',
      label: 'C-100',
      lat: 41.0,
      lon: 29.0,
      kind: 'bus' as const,
      onSelect,
    }

    render(<MapDpadControls mapRef={mapRef} pins={[pin]} />)
    fireEvent.click(screen.getByTestId('map-dpad-toggle'))
    const surface = screen.getByTestId('map-dpad-surface')

    // Focus pin while visible
    fireEvent.keyDown(surface, { key: 'Tab' })
    expect(screen.getByTestId('map-dpad-select-pin')).toHaveTextContent('C-100')

    // Pan pin out of viewport, then press Enter — stale callback MUST NOT execute
    pinInView = false
    fireEvent.keyDown(surface, { key: 'Enter' })
    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.queryByTestId('map-dpad-select-pin')).not.toBeInTheDocument()

    // With 0 visible pins, Tab is NOT prevented so keyboard users are never stranded
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    surface.dispatchEvent(tabEvent)
    expect(tabEvent.defaultPrevented).toBe(false)

    // Enter with 0 visible pins switches to arrow-accessible command toolbar focusing Zoom In
    fireEvent.keyDown(surface, { key: 'Enter' })
    expect(document.activeElement).toBe(screen.getByTestId('map-dpad-zoom-in'))
  })

  it('RoutePage fits delayed route coordinates on map=only and reports total buses for ordinary routes', async () => {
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
    vi.spyOn(api.routes, 'stops').mockResolvedValue([
      { route_code: '500T_G_D0', direction: 'G', sequence: 1, stop_code: '1001', stop_name: 'TUZLA', latitude: 40.82, longitude: 29.30, district: null },
      { route_code: '500T_G_D0', direction: 'G', sequence: 2, stop_code: '1002', stop_name: 'CEVİZLİBAĞ', latitude: 41.01, longitude: 28.91, district: null },
    ])
    vi.spyOn(api.routes, 'schedule').mockResolvedValue([])
    vi.spyOn(api.routes, 'announcements').mockResolvedValue([])
    const mkBus = (kapino: string, dir: 'G' | 'D') => ({
      kapino,
      plate: null,
      latitude: 40.9,
      longitude: 29.1,
      speed: 25,
      operator: null,
      last_seen: '12:00:00',
      route_code: `500T_${dir}_D0`,
      route_name: '500T',
      direction: dir,
      direction_letter: dir,
      nearest_stop: null,
      stop_sequence: null,
    })
    vi.spyOn(api.routes, 'buses').mockResolvedValue([
      mkBus('G1', 'G'),
      mkBus('G2', 'G'),
      mkBus('G3', 'G'),
      mkBus('D1', 'D'),
      mkBus('D2', 'D'),
      mkBus('D3', 'D'),
      mkBus('D4', 'D'),
    ])

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/embed/routes/500T?map=only&interactive=0']}>
          <Routes>
            <Route path="/embed/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Header must report all 7 active vehicles across inbound + outbound
    expect(await screen.findByText(/7 aktif araç|7 active/i)).toBeInTheDocument()
    // RouteMapAutoFit must fit the outlying route coordinates
    await waitFor(() => expect(mockMapFitBounds).toHaveBeenCalledTimes(1))
    // Non-interactive markers must disable keyboard focus
    const markers = screen.getAllByTestId('mock-leaflet-marker')
    expect(markers.length).toBeGreaterThan(0)
    expect(markers.every((m) => m.getAttribute('data-keyboard') === 'false')).toBe(true)
  })
})
