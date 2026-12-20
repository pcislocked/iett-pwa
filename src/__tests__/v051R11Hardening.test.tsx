import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'

// Stateful Leaflet shim supporting asynchronous animated flyTo flights with intermediate frames
const mapState = {
  center: { lat: 41.015, lng: 28.98 },
  zoom: 11,
  animated: false,
  flightTimers: [] as number[],
  handlers: {} as { moveend?: () => void; zoomend?: () => void; dragstart?: () => void },
}

function clearFlightTimers() {
  for (const id of mapState.flightTimers) window.clearTimeout(id)
  mapState.flightTimers = []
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
  stop: vi.fn(() => {
    clearFlightTimers()
  }),
  setView: vi.fn((coords: [number, number], zoom?: number) => {
    clearFlightTimers()
    mapState.center = { lat: coords[0], lng: coords[1] }
    if (typeof zoom === 'number') mapState.zoom = zoom
    mapState.handlers.moveend?.()
    mapState.handlers.zoomend?.()
  }),
  flyTo: vi.fn((coords: [number, number], zoom?: number, opts?: { animate?: boolean }) => {
    clearFlightTimers()
    if (mapState.animated && opts?.animate !== false) {
      const startLat = mapState.center.lat
      const startLng = mapState.center.lng
      // Intermediate frame mid-flight (simulating real Leaflet animation step)
      const midId = window.setTimeout(() => {
        mapState.center = {
          lat: (startLat + coords[0]) / 2,
          lng: (startLng + coords[1]) / 2,
        }
        mapState.handlers.moveend?.()
      }, 40)
      const endId = window.setTimeout(() => {
        mapState.center = { lat: coords[0], lng: coords[1] }
        if (typeof zoom === 'number') mapState.zoom = zoom
        mapState.handlers.moveend?.()
        mapState.handlers.zoomend?.()
      }, 150)
      mapState.flightTimers.push(midId, endId)
      return
    }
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
  useMapEvents: (handlers: { moveend?: () => void; zoomend?: () => void; dragstart?: () => void }) => {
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
}))

vi.mock('@/hooks/useArrivals', () => ({
  useArrivals: () => ({ data: [], loading: false, error: null }),
}))

vi.mock('@/components/CanvasFleetLayer', () => ({
  default: () => null,
}))

import MapPage from '@/pages/MapPage'
import NearbyPage from '@/pages/NearbyPage'
import SettingsPage from '@/pages/SettingsPage'
import { api, ApiHttpError } from '@/api/client'
import { useUserPrefs, authorizeGpsDispatch } from '@/hooks/useUserPrefs'
import { DEFAULT_MOCK_LOCATION, useLocationManager } from '@/hooks/useLocationManager'
import { APP_RESET_CHANNEL, APP_RESET_EVENT } from '@/utils/nukeAppData'
import { triggerAppResetSync } from '@/utils/appResetBus'
import {
  SETTINGS_KEY,
  resolveEffectiveApiOrigin,
  sanitizeApiBase,
} from '@/utils/settings'

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

const originalFetch = globalThis.fetch

function makeGpsPosition(lat: number, lon: number): GeolocationPosition {
  return {
    coords: {
      latitude: lat,
      longitude: lon,
      accuracy: 10,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({}),
    },
    timestamp: Date.now(),
    toJSON: () => ({}),
  } as GeolocationPosition
}

describe('v0.5.1 Round 11 hardening regressions', () => {
  beforeEach(() => {
    clearFlightTimers()
    localStorage.clear()
    sessionStorage.clear()
    triggerAppResetSync()
    mapState.center = { lat: 41.015, lng: 28.98 }
    mapState.zoom = 11
    mapState.animated = false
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
    clearFlightTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('animated_gps_recenter_before_pan_debounce_then_reset', async () => {
    // H1 + M1: Animated GPS flight started within the 100ms pan debounce keeps GPS provenance through
    // intermediate frames so reset returns to zoom 11; and revocation cleanly enables mock-area search.
    mapState.animated = true
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGpsPosition(41.0555, 29.0555))
        }),
      },
    })
    const nearbySpy = vi.spyOn(api.stops, 'nearby').mockResolvedValue([])

    const qc = createTestClient()
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // 1. Wait for initial animated GPS flight to land at (41.0555, 29.0555) zoom 15
    await waitFor(() => {
      expect(mapState.center.lat).toBeCloseTo(41.0555, 4)
      expect(mapState.zoom).toBe(15)
    })
    await new Promise((r) => setTimeout(r, 140))

    // 2. Pan away AND immediately (<100ms debounce) request identical GPS fix while pan timer is pending
    act(() => {
      mapState.handlers.dragstart?.()
      mapState.center = { lat: 41.01, lng: 29.01 }
      mapState.handlers.moveend?.()
    })
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.click(screen.getByTitle(/Konumumu Bul|Find Me/i))

    // 3. Wait for animated GPS flight (including intermediate frame at 40ms) to finish at 150ms + debounce
    await new Promise((r) => setTimeout(r, 320))
    expect(mapState.center.lat).toBeCloseTo(41.0555, 4)
    expect(mapState.zoom).toBe(15)
    nearbySpy.mockClear()

    // 4. Trigger cross-tab reset -> MUST return viewport to safe zoom 11 and block GPS area search
    act(() => {
      localStorage.clear()
      window.dispatchEvent(new CustomEvent(APP_RESET_EVENT, { detail: { id: 'r11-h1-reset' } }))
    })
    await waitFor(() => {
      expect(mapState.zoom).toBe(11)
      expect(mapState.center.lat).toBeCloseTo(41.015, 3)
    })
    expect(nearbySpy).not.toHaveBeenCalled()
    unmount()

    // M1: Revoking grant -> deny aligns map synchronously to mock location EVEN when animation is enabled
    // and allows subsequent mock-location area searches cleanly without leaking previous GPS coords.
    mapState.animated = true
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

    // Revoke consent in another tab
    act(() => {
      const deniedRaw = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' })
      localStorage.setItem('iett-prefs', deniedRaw)
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: deniedRaw }))
    })

    await waitFor(() => {
      expect(mapState.center.lat).toBeCloseTo(DEFAULT_MOCK_LOCATION[0], 4)
      expect(mapState.center.lng).toBeCloseTo(DEFAULT_MOCK_LOCATION[1], 4)
      expect(mapState.zoom).toBe(15)
    })
    await new Promise((r) => setTimeout(r, 140))
    nearbySpy.mockClear()

    // Clicking Search Area on the mock location MUST dispatch mock coordinates and stay at zoom 15
    const searchBtn = await screen.findByRole('button', {
      name: /Bu Bölgedeki Durakları Ara|Search Stops Here/i,
    })
    fireEvent.click(searchBtn)
    await waitFor(() => {
      expect(nearbySpy).toHaveBeenCalledWith(
        expect.closeTo(DEFAULT_MOCK_LOCATION[0], 3),
        expect.closeTo(DEFAULT_MOCK_LOCATION[1], 3),
        1000,
        expect.any(Number),
        expect.any(Object),
      )
    })
    expect(mapState.zoom).toBe(15)
  })

  it('divergent_prefs_reads_never_remove_gps_dispatch_guard', async () => {
    // H2: If page-level useUserPrefs fails its initial read (hydrating denied) while useLocationManager
    // reads granted and acquires real GPS, Nearby MUST still guard every dispatch with beforeDispatch.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://primary.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: 'https://primary.example', gpsConsentGrantId: 'test-grant-1' }),
    )

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGpsPosition(41.0555, 29.0555))
        }),
      },
    })

    const origGetItem = Storage.prototype.getItem
    let failFirstPrefsRead = true
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (this === localStorage && key === 'iett-prefs' && failFirstPrefsRead) {
        failFirstPrefsRead = false
        throw new DOMException('TransientFirstRead', 'SecurityError')
      }
      return origGetItem.call(this, key)
    })

    const fetchMock = vi.fn().mockImplementation(async () => {
      // Revoke persisted consent mid-flight before primary network failure triggers fallback
      localStorage.setItem(
        'iett-prefs',
        JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
      )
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

    // Primary GPS attempt fails; fallback MUST be blocked by beforeDispatch so real GPS coords
    // (41.0555) are sent at most once (never resent on same-origin fallback after revocation!).
    await waitFor(() => {
      const gpsCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes('41.0555'))
      expect(gpsCalls).toHaveLength(1)
    })
    await new Promise((r) => setTimeout(r, 80))
    const gpsCallsAfter = fetchMock.mock.calls.filter((c) => String(c[0]).includes('41.0555'))
    expect(gpsCallsAfter).toHaveLength(1)
    getSpy.mockRestore()
  })

  it('picker_open_before_remote_grant_cannot_reclassify_gps_as_manual', async () => {
    // H3: Picker opened while denied closes automatically on remote grant instead of inheriting GPS coords as manual.
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGpsPosition(41.0555, 29.0555))
        }),
      },
    })
    vi.spyOn(api.stops, 'nearby').mockResolvedValue([])

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/nearby']}>
          <NearbyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Open temporary location picker while consent is denied
    const pickBtn = await screen.findByRole('button', { name: /Haritadan Seç|Pick from map/i })
    fireEvent.click(pickBtn)
    expect(screen.getByTestId('nearby-location-modal')).toBeInTheDocument()

    // Another tab grants GPS -> stale draft MUST close automatically
    act(() => {
      const grantedRaw = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' })
      localStorage.setItem('iett-prefs', grantedRaw)
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: grantedRaw }))
    })

    await waitFor(() => {
      expect(screen.queryByTestId('nearby-location-modal')).not.toBeInTheDocument()
    })
  })

  it('unconfirmed_reset_and_session_clear_preserve_denial_floor', async () => {
    // H4: sessionStorage clear events and legacy reset broadcasts without prefsErased preserve unsaved denial.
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
    const origSetItem = Storage.prototype.setItem
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      val: string,
    ) {
      if (this === localStorage && key === 'iett-prefs') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError')
      }
      return origSetItem.call(this, key, val)
    })

    act(() => {
      expect(result.current.setGpsConsent('denied')).toBe(false)
    })
    setSpy.mockRestore()
    unmount()

    // 1. sessionStorage clear StorageEvent MUST NOT release the localStorage denial floor
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: null, storageArea: window.sessionStorage }),
      )
    })
    const { result: afterSessionClear, unmount: u1 } = renderHook(() => {
      const p = useUserPrefs()
      const l = useLocationManager()
      return { p, l }
    })
    expect(afterSessionClear.current.p.prefs.gpsConsent).toBe('denied')
    expect(getCurrentPosition).not.toHaveBeenCalled()
    u1()

    // 2. Legacy BroadcastChannel reset without prefsErased while iett-prefs still exists MUST preserve denial
    if (typeof BroadcastChannel !== 'undefined') {
      const { result: mountedWhileBroadcast, unmount: u2 } = renderHook(() => useUserPrefs())
      const sender = new BroadcastChannel(APP_RESET_CHANNEL)
      act(() => {
        sender.postMessage({ type: 'reset', id: 'legacy-unconfirmed-r11' })
      })
      sender.close()
      await new Promise((r) => setTimeout(r, 30))
      expect(mountedWhileBroadcast.current.prefs.gpsConsent).toBe('denied')
      u2()
    }
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('settings_origin_changes_and_unreadable_endpoint_fail_closed', async () => {
    // H5 + M4: Ambiguous bases rejected, clearing runtime apiBase in Settings downgrades GPS consent
    // when build-time VITE_API_BASE_URL is cross-origin, unreadable iett_settings fails closed for GPS,
    // and ApiHttpError/429 logs never leak coordinates.
    vi.stubEnv('VITE_API_BASE_URL', '//evil.example')
    expect(sanitizeApiBase('//evil.example')).toBe('')
    expect(sanitizeApiBase('/\\evil.example')).toBe('')
    expect(resolveEffectiveApiOrigin('')).toBe(window.location.origin)

    vi.stubEnv('VITE_API_BASE_URL', 'https://build.example')
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: '/api', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    triggerAppResetSync()

    // 1. Clearing runtime apiBase '/api' -> '' in Settings switches effective origin to https://build.example -> downgrades GPS consent
    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const apiInput = await screen.findByDisplayValue('/api')
    fireEvent.change(apiInput, { target: { value: '' } })
    fireEvent.blur(apiInput)

    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem('iett-prefs') || '{}') as { gpsConsent?: string }
      expect(stored.gpsConsent).toBe('denied')
    })

    // 2. Unreadable iett_settings fails closed for GPS-guarded requests without calling fetch
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    triggerAppResetSync()
    const origGetItem = Storage.prototype.getItem
    const settingsReadSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (this === localStorage && key === SETTINGS_KEY) {
        throw new DOMException('SettingsReadError', 'SecurityError')
      }
      return origGetItem.call(this, key)
    })
    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    await expect(
      api.stops.nearby(41.0555, 29.0555, 10, 500, {
        beforeDispatch: () => authorizeGpsDispatch(true),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchSpy).not.toHaveBeenCalled()
    settingsReadSpy.mockRestore()

    // 3. M4: ApiHttpError and HTTP 429 diagnostic warning redact coordinates and echoed bodies
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: 'Rate limit near 41.0555,29.0555' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch

    let caughtErr: unknown = null
    try {
      await api.stops.nearby(41.0555, 29.0555, 10, 500)
    } catch (e) {
      caughtErr = e
    }
    expect(caughtErr).toBeInstanceOf(ApiHttpError)
    const httpErr = caughtErr as ApiHttpError
    expect(httpErr.path).not.toContain('41.0555')
    expect(httpErr.path).not.toContain('29.0555')
    expect(httpErr.message).not.toContain('41.0555')
    expect(httpErr.message).not.toContain('29.0555')
    expect(httpErr.responseText).not.toContain('41.0555')
    const loggedText = warnSpy.mock.calls.flat().join(' ')
    expect(loggedText).not.toContain('41.0555')
    expect(loggedText).not.toContain('29.0555')
    warnSpy.mockRestore()
  })

  it('nearby_initial_guard_failure_settles_and_retries', async () => {
    // M2 + M3: Initial pre-dispatch storage error settles into role="alert" error UI with working Retry,
    // and selected stops expose aria-current, data-selected, and non-color selection indicator.
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    const origGetItem = Storage.prototype.getItem
    let failNextPrefsRead = false
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGpsPosition(41.0555, 29.0555))
          // Deterministically fail NearbyPage's pre-dispatch reconcileLiveConsentStatus read
          failNextPrefsRead = true
        }),
      },
    })

    const nearbySpy = vi.spyOn(api.stops, 'nearby').mockResolvedValue([
      {
        stop_code: '1001',
        stop_name: 'KADIKÖY',
        latitude: 41.0556,
        longitude: 29.0556,
        direction: 'Rıhtım',
        district: 'Kadıköy',
        distance_m: 45,
      },
    ])
    vi.spyOn(api.stops, 'routes').mockResolvedValue(['500T'])

    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (this === localStorage && key === 'iett-prefs' && failNextPrefsRead) {
        failNextPrefsRead = false
        throw new DOMException('PreDispatchReadError', 'SecurityError')
      }
      return origGetItem.call(this, key)
    })

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/nearby']}>
          <NearbyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Must settle into accessible role="alert" error UI (never blank or permanently loading)
    const alertBox = await screen.findByRole('alert')
    expect(alertBox).toBeInTheDocument()
    expect(nearbySpy).not.toHaveBeenCalled()
    getSpy.mockRestore()

    // Clicking Retry recovers cleanly and renders selected stop with accessible selection attributes
    fireEvent.click(screen.getByRole('button', { name: /Tekrar Dene|Retry/i }))
    const stopLink = await screen.findByRole('link', { name: /KADIKÖY/i })
    expect(stopLink).toHaveAttribute('aria-current', 'true')
    expect(stopLink).toHaveAttribute('data-selected', 'true')
    expect(stopLink.className).toContain('border-l-4')
  })
})
