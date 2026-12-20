import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'

// Shared Leaflet mock supporting real asynchronous flyTo animations AND throwing on invalid coords
const mapState = vi.hoisted(() => {
  let activeFlightTimer: ReturnType<typeof setTimeout> | null = null
  const assertFinitePoint = (lat: unknown, lng: unknown) => {
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new TypeError(`Invalid LatLng object: (${String(lat)}, ${String(lng)})`)
    }
  }
  const state = {
    center: { lat: 41.015, lng: 28.98 },
    zoom: 11,
    animated: true,
    stopCalls: 0,
    setViewCalls: 0,
    flyToCalls: 0,
    fitBoundsCalls: 0,
    markerCoords: [] as Array<[number, number]>,
    handlers: {} as Record<string, (...args: unknown[]) => void>,
    reset() {
      if (activeFlightTimer) {
        clearTimeout(activeFlightTimer)
        activeFlightTimer = null
      }
      state.center = { lat: 41.015, lng: 28.98 }
      state.zoom = 11
      state.animated = true
      state.stopCalls = 0
      state.setViewCalls = 0
      state.flyToCalls = 0
      state.fitBoundsCalls = 0
      state.markerCoords = []
      state.handlers = {}
    },
    cancelFlight() {
      if (activeFlightTimer) {
        clearTimeout(activeFlightTimer)
        activeFlightTimer = null
      }
    },
    makeMap() {
      const mapObj = {
        getZoom: () => state.zoom,
        getCenter: () => ({
          lat: state.center.lat,
          lng: state.center.lng,
          distanceTo: (other: [number, number] | { lat: number; lng: number }) => {
            const olat = Array.isArray(other) ? other[0] : other.lat
            const olng = Array.isArray(other) ? other[1] : other.lng
            return Math.hypot(state.center.lat - olat, state.center.lng - olng) * 111_000
          },
        }),
        getBounds: () => ({
          getNorthEast: () => ({ lat: state.center.lat + 0.005, lng: state.center.lng + 0.005 }),
          contains: (pt: [number, number]) => {
            assertFinitePoint(pt[0], pt[1])
            return true
          },
        }),
        latLngToContainerPoint: (pt: [number, number] | { lat: number; lng: number }) => {
          const lat = Array.isArray(pt) ? pt[0] : pt.lat
          const lng = Array.isArray(pt) ? pt[1] : pt.lng
          assertFinitePoint(lat, lng)
          return {
            x: lng * 1000,
            y: lat * 1000,
            distanceTo: (o: { x: number; y: number }) => Math.hypot(lng * 1000 - o.x, lat * 1000 - o.y),
          }
        },
        stop: () => {
          state.stopCalls += 1
          state.cancelFlight()
        },
        setView: (coords: [number, number], zoom: number) => {
          assertFinitePoint(coords[0], coords[1])
          state.setViewCalls += 1
          state.cancelFlight()
          state.center = { lat: coords[0], lng: coords[1] }
          state.zoom = zoom
          state.handlers.moveend?.()
        },
        fitBounds: (pts: Array<[number, number]>) => {
          state.fitBoundsCalls += 1
          for (const [lat, lng] of pts) {
            assertFinitePoint(lat, lng)
          }
          if (pts[0]) {
            state.center = { lat: pts[0][0], lng: pts[0][1] }
          }
        },
        flyTo: (coords: [number, number], zoom: number, opts?: { animate?: boolean; duration?: number }) => {
          assertFinitePoint(coords[0], coords[1])
          state.flyToCalls += 1
          state.cancelFlight()
          if (!state.animated || opts?.animate === false || opts?.duration === 0) {
            state.center = { lat: coords[0], lng: coords[1] }
            state.zoom = zoom
            state.handlers.moveend?.()
            return
          }
          // Keep old center for 200ms during animated flight (exposes reverse-flight races!)
          activeFlightTimer = setTimeout(() => {
            activeFlightTimer = null
            state.center = { lat: coords[0], lng: coords[1] }
            state.zoom = zoom
            state.handlers.moveend?.()
          }, 200)
        },
        on: () => {},
        off: () => {},
      }
      return mapObj
    },
  }
  return state
})

vi.mock('react-leaflet', () => {
  const MapContainer = React.forwardRef(function MockMapContainer(
    props: { center?: [number, number]; children?: React.ReactNode },
    ref: React.ForwardedRef<unknown>,
  ) {
    if (props.center) {
      if (
        typeof props.center[0] !== 'number' ||
        typeof props.center[1] !== 'number' ||
        !Number.isFinite(props.center[0]) ||
        !Number.isFinite(props.center[1])
      ) {
        throw new TypeError(`Invalid MapContainer center: (${String(props.center[0])}, ${String(props.center[1])})`)
      }
    }
    const [instance] = React.useState(() => mapState.makeMap())
    React.useImperativeHandle(ref, () => instance, [instance])
    return <div data-testid="mock-map-container">{props.children}</div>
  })

  return {
    MapContainer,
    TileLayer: () => null,
    CircleMarker: ({
      center,
      eventHandlers,
      children,
    }: {
      center: [number, number]
      eventHandlers?: { click?: (e: unknown) => void }
      children?: React.ReactNode
    }) => {
      if (
        typeof center[0] !== 'number' ||
        typeof center[1] !== 'number' ||
        !Number.isFinite(center[0]) ||
        !Number.isFinite(center[1])
      ) {
        throw new TypeError(`Invalid CircleMarker LatLng: (${String(center[0])}, ${String(center[1])})`)
      }
      mapState.markerCoords.push([center[0], center[1]])
      return (
        <button
          type="button"
          data-testid={`circle-marker-${center[0]}-${center[1]}`}
          onClick={() =>
            eventHandlers?.click?.({
              latlng: { lat: center[0], lng: center[1] },
              originalEvent: { stopPropagation: () => {} },
            })
          }
        >
          {children}
        </button>
      )
    },
    Marker: ({ position, children }: { position: [number, number]; children?: React.ReactNode }) => {
      if (
        typeof position[0] !== 'number' ||
        typeof position[1] !== 'number' ||
        !Number.isFinite(position[0]) ||
        !Number.isFinite(position[1])
      ) {
        throw new TypeError(`Invalid Marker LatLng: (${String(position[0])}, ${String(position[1])})`)
      }
      return <div data-testid={`marker-${position[0]}-${position[1]}`}>{children}</div>
    },
    Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    useMap: () => mapState.makeMap(),
    useMapEvents: (handlers: Record<string, (...args: unknown[]) => void>) => {
      Object.assign(mapState.handlers, handlers)
      return mapState.makeMap()
    },
  }
})

vi.mock('@/hooks/useFleet', () => ({
  useFleet: () => ({ data: [], error: null }),
  useRouteBuses: () => ({ data: [], stale: false }),
}))

vi.mock('@/hooks/useGlobalNotices', () => ({
  useGlobalNotices: () => ({ notices: [], dismiss: vi.fn() }),
}))

vi.mock('@/hooks/usePwaAnnouncements', () => ({
  DISMISSED_STORAGE_KEY: 'iett_dismissed_pwa_announcements',
  SEEN_SINGLE_STORAGE_KEY: 'iett_seen_single_pwa_announcements',
  resetDismissedPwaAnnouncements: vi.fn(),
  usePwaAnnouncements: () => ({
    announcements: [],
    activeAnnouncements: [],
    dismiss: vi.fn(),
    markSeen: vi.fn(),
  }),
}))

vi.mock('@/hooks/useVersionBanner', () => ({
  LAST_SEEN_VERSION_KEY: 'iett_last_seen_version',
  ensureCurrentVersionStored: vi.fn(),
  useVersionBanner: () => ({
    showBanner: false,
    previousVersion: null,
    currentVersion: '0.5.1',
    dismiss: vi.fn(),
  }),
}))

import MapPage from '@/pages/MapPage'
import SettingsPage from '@/pages/SettingsPage'
import NearbyPage from '@/pages/NearbyPage'
import Home from '@/pages/Home'
import RoutePage from '@/pages/RoutePage'
import { api } from '@/api/client'
import { loadAracSession, saveAracSession } from '@/api/aracSession'
import { DEFAULT_MOCK_LOCATION, useLocationManager } from '@/hooks/useLocationManager'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { nukeAllAppData } from '@/utils/nukeAppData'
import {
  clearEphemeralMapCoords,
  readEphemeralMapCoords,
  registerEphemeralMapCoords,
} from '@/utils/ephemeralMapCoords'
import { SETTINGS_KEY, loadSettingsStrict, resolveStrictApiDestination } from '@/utils/settings'
import { triggerAppResetSync } from '@/utils/appResetBus'

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

describe('v0.5.1 Round 12 Hardening Regressions', () => {
  const originalGeo = navigator.geolocation
  const originalPermissions = navigator.permissions

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    localStorage.clear()
    sessionStorage.clear()
    clearEphemeralMapCoords()
    mapState.reset()
    triggerAppResetSync()
  })

  afterEach(() => {
    mapState.cancelFlight()
    vi.unstubAllEnvs()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeo,
    })
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: originalPermissions,
    })
    localStorage.clear()
    sessionStorage.clear()
    clearEphemeralMapCoords()
    triggerAppResetSync()
  })

  it('animated_mock_recenter_blocks_previous_gps_area_search', async () => {
    // H1: Revocation with animation enabled must synchronously reposition map to mock center
    // BEFORE releasing GPS provenance so immediate area search NEVER sends previous GPS coords.
    mapState.animated = true
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    triggerAppResetSync()

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: PositionCallback) =>
          ok({
            coords: { latitude: 41.0555, longitude: 29.0555 },
          } as GeolocationPosition),
        ),
      },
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

    // Wait for animated GPS flight (200ms) to land at (41.0555, 29.0555)
    await waitFor(
      () => {
        expect(mapState.center.lat).toBeCloseTo(41.0555, 4)
        expect(mapState.zoom).toBe(15)
      },
      { timeout: 1000 },
    )
    await new Promise((r) => setTimeout(r, 120))
    nearbySpy.mockClear()

    // Revoke consent remotely AND IMMEDIATELY click Search Area (zero delay for animation!)
    act(() => {
      const deniedRaw = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' })
      localStorage.setItem('iett-prefs', deniedRaw)
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: deniedRaw }))
    })

    // Map must already be synchronously repositioned to DEFAULT_MOCK_LOCATION (not stuck at 41.0555)
    expect(mapState.center.lat).toBeCloseTo(DEFAULT_MOCK_LOCATION[0], 4)
    expect(mapState.center.lng).toBeCloseTo(DEFAULT_MOCK_LOCATION[1], 4)

    const searchBtn = await screen.findByRole('button', {
      name: /Bu Bölgedeki Durakları Ara|Search Stops Here/i,
    })
    fireEvent.click(searchBtn)

    await waitFor(() => expect(nearbySpy).toHaveBeenCalled())
    // Zero requests after revocation may carry the old real GPS coordinates (41.0555, 29.0555)
    for (const call of nearbySpy.mock.calls) {
      expect(Math.abs(call[0] - 41.0555)).toBeGreaterThan(0.01)
      expect(Math.abs(call[1] - 29.0555)).toBeGreaterThan(0.01)
    }
  })

  it('origin_change_requires_durable_consent_invalidation', async () => {
    // H2: Changing API origin in Settings must durably persist gpsConsent='denied' BEFORE
    // persisting the new endpoint across (a) quota failure, (b) unreported cross-tab grant,
    // and (c) legacy pending consent + browser granted permission.

    // Case A: Quota failure when persisting denial rejects the endpoint change completely
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://server-a.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://server-a.example', gpsConsentGrantId: 'test-grant-1',
      }),
    )
    triggerAppResetSync()

    const origSetItem = Storage.prototype.setItem
    const quotaSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (this === localStorage && key === 'iett-prefs') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError')
      }
      return origSetItem.call(this, key, value)
    })

    const qc1 = createTestClient()
    const { unmount: unmount1 } = render(
      <QueryClientProvider client={qc1}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const apiInput = await screen.findByLabelText(/Sunucu Adresi|Server/i)
    fireEvent.change(apiInput, { target: { value: 'https://server-b.example' } })
    fireEvent.blur(apiInput)

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument()
    })
    // Endpoint in localStorage MUST NOT have switched to server-b.example
    const afterQuotaSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
    expect(afterQuotaSettings.apiBase).toBe('https://server-a.example')
    quotaSpy.mockRestore()
    unmount1()

    // Case B: Unreported cross-tab grant while Settings rendered 'pending' is still durably denied
    localStorage.clear()
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://server-a.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'pending' }),
    )
    triggerAppResetSync()

    const qc2 = createTestClient()
    const { unmount: unmount2 } = render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Another tab silently writes granted consent without firing StorageEvent
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://server-a.example', gpsConsentGrantId: 'test-grant-1',
      }),
    )

    const apiInput2 = await screen.findByLabelText(/Sunucu Adresi|Server/i)
    fireEvent.change(apiInput2, { target: { value: 'https://server-b.example' } })
    fireEvent.blur(apiInput2)

    await waitFor(() => {
      const savedSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
      expect(savedSettings.apiBase).toBe('https://server-b.example')
    })
    const savedPrefsB = JSON.parse(localStorage.getItem('iett-prefs') || '{}')
    expect(savedPrefsB.gpsConsent).toBe('denied')
    expect(savedPrefsB.gpsConsentOrigin).toBeUndefined()
    unmount2()

    // Case C: Legacy pending consent + browser granted permission cannot auto-grant after origin change
    localStorage.clear()
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://server-a.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'pending' }),
    )
    triggerAppResetSync()

    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: {
        query: vi.fn().mockResolvedValue({ state: 'granted' }),
      },
    })
    const getCurrentPosition = vi.fn()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition },
    })

    const qc3 = createTestClient()
    const { unmount: unmount3 } = render(
      <QueryClientProvider client={qc3}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const apiInput3 = await screen.findByLabelText(/Sunucu Adresi|Server/i)
    fireEvent.change(apiInput3, { target: { value: 'https://server-c.example' } })
    fireEvent.blur(apiInput3)

    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}').apiBase).toBe(
        'https://server-c.example',
      )
    })
    unmount3()

    const { result: locRes } = renderHook(() => {
      const p = useUserPrefs()
      const l = useLocationManager()
      return { p, l }
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(locRes.current.p.prefs.gpsConsent).toBe('denied')
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('partial_reset_cannot_reauthorize_gps_on_default_endpoint', async () => {
    // H3: Failing to remove iett-prefs during nukeAllAppData preserves iett_settings AND
    // activates the revocation floor so mounted views never dispatch GPS to VITE_API_BASE_URL.
    vi.stubEnv('VITE_API_BASE_URL', 'https://default-build.example')
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://custom-user.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://custom-user.example', gpsConsentGrantId: 'test-grant-1',
      }),
    )
    triggerAppResetSync()

    const getCurrentPosition = vi.fn((ok: PositionCallback) =>
      ok({ coords: { latitude: 41.0777, longitude: 29.0777 } } as GeolocationPosition),
    )
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition },
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    expect(String(fetchSpy.mock.calls[0][0])).toContain('https://custom-user.example')
    fetchSpy.mockClear()
    getCurrentPosition.mockClear()

    // Block removal of iett-prefs while allowing other removals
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

    const res = await nukeAllAppData(qc)
    removeSpy.mockRestore()

    expect(res.ok).toBe(false)
    expect(res.remainingKeys).toContain('iett-prefs')
    // Existing custom endpoint MUST be preserved when iett-prefs could not be erased
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}').apiBase).toBe(
      'https://custom-user.example',
    )

    await new Promise((r) => setTimeout(r, 80))
    // Zero GPS acquisitions or dispatches to default-build.example after failed partial reset
    expect(getCurrentPosition).not.toHaveBeenCalled()
    for (const call of fetchSpy.mock.calls) {
      expect(String(call[0])).not.toContain('default-build.example')
      expect(String(call[0])).not.toContain('41.0777')
    }
  })

  it('invalid_endpoint_cross_origin_fallback_and_arac_session_isolation', async () => {
    // H4 + H5 + M5: Malformed explicit apiBase fails closed; cross-origin network errors never
    // fall back to page origin for GPS or ARAC credentials; ARAC sessions are origin-bound;
    // malformed HTTP 200 JSON responses redact coordinates from errors and console logs.
    vi.stubEnv('VITE_API_BASE_URL', 'https://build-default.example')

    // 1. Malformed explicit apiBase fails loadSettingsStrict & blocks GPS dispatch
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: '//evil-protocol-relative.example', refreshInterval: 20, autoLocate: false }),
    )
    expect(loadSettingsStrict().status).toBe('invalid_api_base')
    expect(resolveStrictApiDestination().ok).toBe(false)

    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await expect(
      api.stops.nearby(41.0888, 29.0888, 15, 500, {
        beforeDispatch: () => true,
      }),
    ).rejects.toThrow()
    expect(fetchSpy).not.toHaveBeenCalled()

    // 2. Cross-origin network error NEVER falls back to page origin for GPS-guarded or ARAC credential calls
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://primary-api.example', refreshInterval: 20, autoLocate: false }),
    )
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(
      api.stops.nearby(41.0888, 29.0888, 15, 500, {
        beforeDispatch: () => true,
      }),
    ).rejects.toThrow()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0][0])).toBe(
      'https://primary-api.example/v1/stops/nearby?lat=41.0888&lon=29.0888&radius=500&limit=15',
    )

    // 3. ARAC session origin binding & invalidation of legacy unbound sessions
    sessionStorage.setItem(
      'arac-session-C-100',
      JSON.stringify({ sessionId: 'C-100', sessionKey: 'legacy-cookie-secret', savedAt: '2026-01-01T00:00:00Z' }),
    )
    expect(loadAracSession('C-100')).toBeNull()
    expect(sessionStorage.getItem('arac-session-C-100')).toBeNull()

    const saved = saveAracSession({ sessionId: 'C-100', sessionKey: 'synthetic-cookie-a' }, 'C-100')
    expect(saved.apiOrigin).toBe('https://primary-api.example')
    expect(loadAracSession('C-100')?.sessionKey).toBe('synthetic-cookie-a')

    // Credential-bearing ARAC detail request must NOT retry to page origin on network error
    fetchSpy.mockClear()
    await expect(api.arac.detail('C-100', saved)).rejects.toThrow()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0][0])).toContain('https://primary-api.example')

    // Switching API origin invalidates previously saved ARAC session AND blocks replay via client
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://other-api.example', refreshInterval: 20, autoLocate: false }),
    )
    expect(loadAracSession('C-100')).toBeNull()
    fetchSpy.mockClear()
    await expect(api.arac.detail('C-100', saved)).rejects.toThrow()
    expect(fetchSpy).not.toHaveBeenCalled()

    // 4. M5: Malformed HTTP 200 JSON echoing synthetic coordinates must redact coordinates from errors
    fetchSpy.mockResolvedValueOnce(
      new Response('echoed-coords:41.0888,29.0888-not-json', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    let caughtErr: unknown = null
    try {
      await api.stops.nearby(41.0888, 29.0888, 15, 500)
    } catch (e) {
      caughtErr = e
    }
    expect(caughtErr).toBeInstanceOf(Error)
    const errMsg = (caughtErr as Error).message
    expect(errMsg).not.toContain('41.0888')
    expect(errMsg).not.toContain('29.0888')
    expect(errMsg).toContain('[redacted]')
  })

  it('queued_deny_regrant_invalidates_existing_gps_tokens', async () => {
    // M1: Rapid cross-tab deny -> regrant before StorageEvent runs must still bump consentGeneration
    // and invalidate existing GPS ephemeral handoff tokens.
    const initialGranted = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' })
    const deniedRaw = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' })
    const regrantedRaw = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' })
    localStorage.setItem('iett-prefs', initialGranted)
    triggerAppResetSync()

    const { result } = renderHook(() => useUserPrefs())
    const initialGen = result.current.consentGeneration
    const gpsToken = registerEphemeralMapCoords(41.0555, 29.0555, 'gps')
    expect(readEphemeralMapCoords(gpsToken)).not.toBeNull()

    // Simulate another tab persisting denied then immediately persisting granted BEFORE
    // either StorageEvent executes in this tab (final storage value is 'granted').
    act(() => {
      localStorage.setItem('iett-prefs', regrantedRaw)
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'iett-prefs',
          oldValue: initialGranted,
          newValue: deniedRaw,
        }),
      )
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'iett-prefs',
          oldValue: deniedRaw,
          newValue: regrantedRaw,
        }),
      )
    })

    expect(result.current.consentGeneration).toBeGreaterThan(initialGen)
    expect(readEphemeralMapCoords(gpsToken)).toBeNull()
  })

  it('revocation_clears_automatic_nearby_selection', async () => {
    // M2: Selecting an automatically fetched GPS nearby stop then revoking consent MUST clear
    // the selected stop card and pulse marker once GPS stops are invalidated.
    mapState.animated = false
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    triggerAppResetSync()

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: PositionCallback) =>
          ok({ coords: { latitude: 41.0555, longitude: 29.0555 } } as GeolocationPosition),
        ),
      },
    })

    vi.spyOn(api.stops, 'nearby').mockImplementation(async (lat) => {
      if (Math.abs(lat - 41.0555) < 0.01) {
        return [
          {
            stop_code: 'GPS-101',
            stop_name: 'Gizli GPS Durağı',
            latitude: 41.0556,
            longitude: 29.0556,
            direction: 'KADIKÖY',
            district: 'Beşiktaş',
            distance_m: 35,
          },
        ]
      }
      return []
    })
    vi.spyOn(api.stops, 'arrivals').mockResolvedValue({ data: [], headers: new Headers() })

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/map']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Wait for automatic GPS nearby stop marker to appear and click it
    const gpsMarkerBtn = await screen.findByTestId('circle-marker-41.0556-29.0556')
    fireEvent.click(gpsMarkerBtn)

    // MapStopCard and pulse marker should render for the selected automatic GPS stop
    await screen.findByText('Gizli GPS Durağı')
    expect(screen.getByTestId('marker-41.0556-29.0556')).toBeInTheDocument()

    // Revoke GPS consent from another tab
    act(() => {
      const deniedRaw = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' })
      localStorage.setItem('iett-prefs', deniedRaw)
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: deniedRaw }))
    })

    // Both the selected stop card AND the pulse marker MUST disappear cleanly
    await waitFor(() => {
      expect(screen.queryByText('Gizli GPS Durağı')).not.toBeInTheDocument()
      expect(screen.queryByTestId('marker-41.0556-29.0556')).not.toBeInTheDocument()
    })
  })

  it('route_map_handles_nullable_fallback_coordinates', async () => {
    // M3: Backend HTML fallback returns coordinate-less stops (latitude: null, longitude: null).
    // RoutePage map center, fitBounds, CircleMarkers, and D-pad pins must skip null coords without throwing.
    vi.spyOn(api.routes, 'metadata').mockResolvedValue([
      {
        hat_kodu: '500T',
        direction_name: 'TUZLA - CEVİZLİBAĞ',
        full_name: 'TUZLA - CEVİZLİBAĞ',
        variant_code: '500T_G_D0',
        direction: 0,
        depar_no: 1,
      },
    ])
    vi.spyOn(api.routes, 'stops').mockResolvedValue([
      {
        route_code: '500T_G_D0',
        direction: 'G',
        sequence: 1,
        stop_code: 'NULL-1',
        stop_name: 'Koordinatsız İlk Durak',
        latitude: null,
        longitude: null,
        district: 'Tuzla',
      },
      {
        route_code: '500T_G_D0',
        direction: 'G',
        sequence: 2,
        stop_code: 'VALID-2',
        stop_name: 'Geçerli Durak',
        latitude: 41.04,
        longitude: 29.04,
        district: 'Kadıköy',
      },
    ])
    vi.spyOn(api.routes, 'buses').mockResolvedValue([])
    vi.spyOn(api.routes, 'schedule').mockResolvedValue([])
    vi.spyOn(api.routes, 'announcements').mockResolvedValue([])

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/routes/500T?tab=map']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Switch to Map tab if not already active
    const mapTab = await screen.findByRole('tab', { name: /Harita|Map/i })
    fireEvent.click(mapTab)

    // Valid stop marker renders and map mounts without throwing Invalid LatLng
    await screen.findByTestId('circle-marker-41.04-29.04')
    expect(mapState.markerCoords).toEqual([[41.04, 29.04]])
  })

  it('nearby_alert_contrast_home_storage_error_and_settings_default_hint', async () => {
    // M4 + Home storage failure + Settings resolved build default hint
    vi.stubEnv('VITE_API_BASE_URL', 'https://prod-api.example')

    // 1. SettingsPage shows resolved build default instead of promising same-origin
    const qcSettings = createTestClient()
    const { unmount: unmountSettings } = render(
      <QueryClientProvider client={qcSettings}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const hintEl = await screen.findByText(/prod-api\.example/i)
    expect(hintEl).toBeInTheDocument()
    unmountSettings()
    vi.unstubAllEnvs()

    // 2. NearbyPage error alert uses light-mode high-contrast classes (bg-red-50 text-red-800)
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )
    triggerAppResetSync()
    vi.spyOn(api.stops, 'nearby').mockRejectedValueOnce(new Error('network error'))

    const qcNearby = createTestClient()
    const { unmount: unmountNearby } = render(
      <QueryClientProvider client={qcNearby}>
        <MemoryRouter initialEntries={['/nearby']}>
          <NearbyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const alertBox = await screen.findByRole('alert')
    expect(alertBox.className).toContain('bg-red-50')
    expect(alertBox.className).toContain('text-red-800')
    unmountNearby()

    // 3. Home distinguishes consent-storage failure from empty results with recoverable alert
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    triggerAppResetSync()
    let throwPrefsRead = false
    const origGetItem = Storage.prototype.getItem
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: PositionCallback) => {
          ok({ coords: { latitude: 41.0555, longitude: 29.0555 } } as GeolocationPosition)
          throwPrefsRead = true
        }),
      },
    })
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (this === localStorage && key === 'iett-prefs' && throwPrefsRead) {
        throw new DOMException('Blocked', 'SecurityError')
      }
      return origGetItem.call(this, key)
    })

    const qcHome = createTestClient()
    render(
      <QueryClientProvider client={qcHome}>
        <MemoryRouter initialEntries={['/']}>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument()
    })
    getSpy.mockRestore()
  })
})
