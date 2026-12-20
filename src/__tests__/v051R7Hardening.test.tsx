import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api, type Arrival } from '@/api/client'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { useFavorites } from '@/hooks/useFavorites'
import { DEFAULT_MOCK_LOCATION, useLocationManager } from '@/hooks/useLocationManager'
import { scheduleAddRecent, getRecent } from '@/hooks/useRecentSearches'
import { SETTINGS_KEY } from '@/utils/settings'
import { APP_RESET_CHANNEL, nukeAllAppData } from '@/utils/nukeAppData'
import { bumpConsentGeneration } from '@/utils/appResetBus'
import {
  clearEphemeralMapCoords,
  readEphemeralMapCoords,
  registerEphemeralMapCoords,
} from '@/utils/ephemeralMapCoords'
import NearbyPage from '@/pages/NearbyPage'
import SettingsPage from '@/pages/SettingsPage'
import StopPage from '@/pages/StopPage'

const mockLeafletMapInstance = {
  getZoom: () => 15,
  getCenter: () => ({
    lat: 41.02,
    lng: 29.01,
    distanceTo: () => 500,
  }),
  getBounds: () => ({
    getNorthEast: () => ({ lat: 41.03, lng: 29.02 }),
    contains: () => true,
  }),
  panBy: vi.fn(),
  panTo: vi.fn(),
  flyTo: vi.fn(),
  flyToBounds: vi.fn(),
  fitBounds: vi.fn(),
  setView: vi.fn(),
  invalidateSize: vi.fn(),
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
  Polyline: () => null,
  Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Tooltip: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  useMap: () => mockLeafletMapInstance,
  useMapEvents: () => mockLeafletMapInstance,
}))

vi.mock('framer-motion', async () => {
  const actual = await vi.importActual<typeof import('framer-motion')>('framer-motion')
  return {
    ...actual,
    AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  }
})

vi.mock('@/components/MockLocationPicker', () => ({
  default: () => <div data-testid="mock-location-picker" />,
}))

let latestPullToRefresh: (() => Promise<void>) | null = null
vi.mock('@/components/PullToRefresh', () => ({
  default: ({
    children,
    onRefresh,
  }: {
    children?: React.ReactNode
    onRefresh?: () => Promise<void>
  }) => {
    latestPullToRefresh = onRefresh ?? null
    return <div data-testid="mock-ptr">{children}</div>
  },
}))

function createTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  })
}

const SAMPLE_ARRIVAL: Arrival = {
  route_code: '500T',
  destination: 'CEVİZLİBAĞ',
  eta_minutes: 4,
  eta_raw: '4 dk',
  kapino: 'C-466',
  plate: '34 HO 1000',
  lat: 41.02,
  lon: 29.01,
  speed_kmh: 35,
  last_seen_ts: '10:00:00',
  amenities: { usb: true, wifi: true, ac: true, accessible: true },
}

describe('v0.5.1 Round 7 Astra Hardening Fixes', () => {
  beforeEach(() => {
    vi.stubGlobal('__APP_VERSION__', '0.5.1')
    localStorage.clear()
    sessionStorage.clear()
    clearEphemeralMapCoords()
    latestPullToRefresh = null
    vi.restoreAllMocks()
  })

  afterEach(() => {
    clearEphemeralMapCoords()
    vi.useRealTimers()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  // H1 — Cached GPS refresh rejects unnotified denial & GPS map-to-list provenance expires on revocation
  it('cached_gps_refresh_rejects_unnotified_denial', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    const nearbyCalls: Array<[number, number]> = []
    vi.spyOn(api.stops, 'nearby').mockImplementation(async (lat, lon) => {
      nearbyCalls.push([lat, lon])
      return [
        {
          stop_code: '225652',
          stop_name: 'KADIKÖY',
          latitude: 41.0555,
          longitude: 29.0555,
          direction: 'G',
          district: 'Kadıköy',
          distance_m: 120,
        },
      ]
    })
    vi.spyOn(api.stops, 'routes').mockResolvedValue(['500T'])

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => {
          ok({
            coords: { latitude: 41.0555, longitude: 29.0555 } as GeolocationCoordinates,
            timestamp: Date.now(),
          } as GeolocationPosition)
        }),
      },
    })

    const { unmount } = render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/nearby']}>
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() =>
      expect(nearbyCalls.some(([lat, lon]) => lat === 41.0555 && lon === 29.0555)).toBe(true),
    )
    expect(latestPullToRefresh).not.toBeNull()

    // Persist remote denial WITHOUT delivering StorageEvent, then trigger pull-to-refresh
    nearbyCalls.length = 0
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )

    await act(async () => {
      await latestPullToRefresh!()
    })

    // Previous real GPS coordinates MUST NOT be sent again; reconciles to mock location
    expect(nearbyCalls.some(([lat, lon]) => lat === 41.0555 && lon === 29.0555)).toBe(false)
    await waitFor(() => {
      expect(
        nearbyCalls.some(
          ([lat, lon]) =>
            Math.abs(lat - DEFAULT_MOCK_LOCATION[0]) < 1e-5 &&
            Math.abs(lon - DEFAULT_MOCK_LOCATION[1]) < 1e-5,
        ),
      ).toBe(true)
    })
    unmount()

    // GPS-sourced map-to-list handoff token must expire when consent generation advances,
    // whereas genuinely manual map handoff token survives consent revocation.
    const gpsToken = registerEphemeralMapCoords(41.0555, 29.0555, 'gps')
    const manualToken = registerEphemeralMapCoords(41.0888, 29.0888, 'manual')
    bumpConsentGeneration()
    expect(readEphemeralMapCoords(gpsToken)).toBeNull()
    expect(readEphemeralMapCoords(manualToken)).toMatchObject({
      lat: 41.0888,
      lon: 29.0888,
      source: 'manual',
    })
  })

  // H2 — Importing pending consent backup cannot reverse explicit denial or auto-grant GPS
  it('pending_backup_cannot_reverse_explicit_gps_denial', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )

    const geoSpy = vi.fn()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: geoSpy },
    })
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: {
        query: vi.fn(async () => ({ state: 'granted' as PermissionState })),
      },
    })

    const { result } = renderHook(() => ({
      prefsHook: useUserPrefs(),
      locHook: useLocationManager(),
    }))
    expect(result.current.prefsHook.prefs.gpsConsent).toBe('denied')

    const importRes = await act(async () =>
      result.current.prefsHook.importAllData(
        JSON.stringify({
          _schemaVersion: 2,
          _app: 'iett-pwa',
          preferences: {
            onboardingCompleted: true,
            gpsConsent: 'pending',
            homeCompactMode: true,
          },
        }),
      ),
    )

    expect(importRes.success).toBe(true)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.prefsHook.prefs.gpsConsent).toBe('denied')
    expect(result.current.prefsHook.prefs.homeCompactMode).toBe(true)
    expect(geoSpy).not.toHaveBeenCalled()
  })

  // H3 — Remote reset blocks unchanged Settings draft blur and deferred recent-search timer writes
  it('remote_reset_blocks_unchanged_draft_and_deferred_recent_writes', async () => {
    vi.useFakeTimers()
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        apiBase: 'https://secret.example.com',
        refreshInterval: 45,
        autoLocate: false,
      }),
    )

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const apiInput = screen.getByLabelText(/Sunucu Adresi|Server/i) as HTMLInputElement
    expect(apiInput.value).toBe('https://secret.example.com')

    // Focus unchanged field, remotely delete storage WITHOUT notifications, then blur unchanged field
    fireEvent.focus(apiInput)
    localStorage.removeItem(SETTINGS_KEY)
    localStorage.removeItem('iett-prefs')
    fireEvent.blur(apiInput)

    // Old endpoint MUST NOT be resurrected into storage
    expect(localStorage.getItem(SETTINGS_KEY)).toBeNull()

    // Deferred recent search scheduled before unnotified remote clear must not write on timer fire
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )
    localStorage.setItem(
      'iett_recent',
      JSON.stringify([{ kind: 'route', code: '15F', name: '15F' }]),
    )
    scheduleAddRecent({ kind: 'stop', code: '225652', name: 'KADIKÖY' }, 300)

    // Remotely clear storage BEFORE any event arrives
    localStorage.clear()
    act(() => {
      vi.advanceTimersByTime(400)
    })

    expect(localStorage.getItem('iett_recent')).toBeNull()
    expect(getRecent()).toEqual([])
  })

  // H4 — Unreadable or corrupt favorites never trigger destructive overwrites
  it('unreadable_favorites_never_trigger_destructive_writes', async () => {
    const initialFavs = [
      { kind: 'stop', dcode: '225652', name: 'KADIKÖY' },
      { kind: 'route', hat_kodu: '500T', name: '500T' },
    ]
    localStorage.setItem('iett_favorites', JSON.stringify(initialFavs))

    const { result: favHook } = renderHook(() => useFavorites())
    const { result: prefsHook } = renderHook(() => useUserPrefs())
    expect(favHook.current.favorites).toHaveLength(2)

    // Simulate a transient getItem failure on iett_favorites during toggle
    const origGetItem = Storage.prototype.getItem
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const getItemSpy = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(function (this: Storage, key: string) {
        if (key === 'iett_favorites') throw new Error('Transient read error')
        return origGetItem.call(this, key)
      })

    act(() => {
      favHook.current.toggle({ kind: 'route', hat_kodu: '15F', name: '15F' })
    })

    expect(setItemSpy).not.toHaveBeenCalled()
    getItemSpy.mockRestore()
    expect(JSON.parse(localStorage.getItem('iett_favorites') || '[]')).toEqual(initialFavs)
    expect(favHook.current.favorites).toEqual(initialFavs)

    // Partial import must reject malformed/corrupt persisted favorites rather than overwriting them
    localStorage.setItem('iett_favorites', '{corrupt-json')
    setItemSpy.mockClear()
    const badImportRes = await act(async () =>
      prefsHook.current.importAllData(JSON.stringify({ favRoutes: ['15F'] })),
    )
    expect(badImportRes.success).toBe(false)
    expect(localStorage.getItem('iett_favorites')).toBe('{corrupt-json')
    expect(setItemSpy).not.toHaveBeenCalled()
  })

  // M1 — Cancelled GPS callback cannot erase a newer replacement GPS fix
  it('cancelled_gps_callback_cannot_erase_replacement_fix', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )

    const callbacks: Array<{
      ok: (pos: GeolocationPosition) => void
      err: (err: GeolocationPositionError) => void
    }> = []
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn(
          (ok: (pos: GeolocationPosition) => void, err: (e: GeolocationPositionError) => void) => {
            callbacks.push({ ok, err })
          },
        ),
      },
    })

    const { result } = renderHook(() => ({
      prefsHook: useUserPrefs(),
      locHook: useLocationManager(),
    }))
    expect(callbacks).toHaveLength(1) // Request A

    // Revoke consent (cancels Request A), then re-grant (starts Request B)
    act(() => {
      result.current.prefsHook.setGpsConsent('denied')
    })
    act(() => {
      result.current.prefsHook.setGpsConsent('granted')
    })
    expect(callbacks).toHaveLength(2) // Request B

    // Request B succeeds with valid coordinates
    act(() => {
      callbacks[1].ok({
        coords: { latitude: 41.09, longitude: 29.09 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })
    expect(result.current.locHook.location).toEqual([41.09, 29.09])
    expect(result.current.locHook.loading).toBe(false)

    // Delayed callback for cancelled Request A arrives late -> MUST NOT erase Request B's fix!
    act(() => {
      callbacks[0].ok({
        coords: { latitude: 41.01, longitude: 29.01 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })
    expect(result.current.locHook.location).toEqual([41.09, 29.09])
    expect(result.current.locHook.loading).toBe(false)
  })

  // M2 — Delayed BroadcastChannel reset reconciles newer persisted state instead of wiping hooks
  it('delayed_broadcast_reset_reconciles_newer_persisted_state', () => {
    const channels: Array<{ onmessage: ((ev: MessageEvent) => void) | null; close: () => void; postMessage: () => void }> = []
    class FakeBroadcastChannel {
      name: string
      onmessage: ((ev: MessageEvent) => void) | null = null
      constructor(name: string) {
        this.name = name
        channels.push(this)
      }
      postMessage = vi.fn()
      close = vi.fn()
    }
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)

    const { result: prefsHook } = renderHook(() => useUserPrefs())
    const { result: favHook } = renderHook(() => useFavorites())

    // Commit fresh prefs & favorites after an earlier reset
    act(() => {
      prefsHook.current.setHomeCompactMode(true)
      favHook.current.toggle({ kind: 'route', hat_kodu: '500T', name: '500T' })
    })
    expect(prefsHook.current.prefs.homeCompactMode).toBe(true)
    expect(favHook.current.favorites).toHaveLength(1)

    // Deliver a delayed BroadcastChannel reset message while newer persisted data is in storage
    const resetChannel = channels.find((c) => c.onmessage !== null)
    expect(resetChannel).toBeDefined()
    act(() => {
      resetChannel!.onmessage?.({
        data: { type: 'reset', id: 'delayed-old-reset', ts: Date.now() - 5000 },
      } as MessageEvent)
    })

    // Mounted hooks MUST keep newer persisted state instead of diverging from storage
    expect(prefsHook.current.prefs.homeCompactMode).toBe(true)
    expect(favHook.current.favorites).toHaveLength(1)
    expect(APP_RESET_CHANNEL).toBeTruthy()
    vi.unstubAllGlobals()
  })

  // M3 — Failed settings save & failed reset deletion report explicit recoverable failures
  it('failed_settings_save_and_failed_nuke_expose_recoverable_errors', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1' }),
    )
    localStorage.setItem(
      'iett_recent',
      JSON.stringify([{ kind: 'route', code: '500T', name: '500T' }]),
    )

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Part A: Failing localStorage.setItem during Settings save shows alert and NO saved confirmation
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })

    const apiInput = screen.getByLabelText(/Sunucu Adresi|Server/i)
    fireEvent.change(apiInput, { target: { value: 'https://api.example.com' } })
    fireEvent.blur(apiInput)

    expect(screen.getByTestId('settings-save-error')).toBeInTheDocument()
    expect(screen.getByTestId('settings-save-error')).toHaveAttribute('role', 'alert')
    expect(screen.queryByText(/Ayarlar kaydedildi|Settings saved/i)).not.toBeInTheDocument()
    setItemSpy.mockRestore()

    // Part B: Failing localStorage.removeItem during nukeAllAppData reports failure & blocks redirect
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage delete blocked')
    })
    const nukeOutcome = await nukeAllAppData()
    expect(nukeOutcome.ok).toBe(false)
    expect(nukeOutcome.remainingKeys).toContain('iett-prefs')

    // Triggering nuke via SettingsPage UI shows recoverable error alert instead of redirecting
    fireEvent.click(screen.getByTestId('nuke-all-btn'))
    const confirmBtn = await screen.findByTestId('nuke-confirm-btn')
    await act(async () => {
      fireEvent.click(confirmBtn)
    })

    expect(await screen.findByTestId('nuke-error-alert')).toBeInTheDocument()
    expect(screen.getByTestId('nuke-error-alert')).toHaveAttribute('role', 'alert')
    expect(screen.getByTestId('nuke-retry-btn')).toBeInTheDocument()
    removeSpy.mockRestore()
  })

  // M4 — StopPage D-pad vehicle sheet closes and restores trigger focus for all 5 Back keys
  it('stop_vehicle_sheet_restores_trigger_for_all_back_keys', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'denied',
        stopMapSplitMode: 'always-split',
      }),
    )

    vi.spyOn(api.stops, 'detail').mockResolvedValue({
      dcode: '225652',
      name: 'KADIKÖY',
      latitude: 41.02,
      longitude: 29.01,
      direction: 'G',
    })
    vi.spyOn(api.stops, 'arrivals').mockResolvedValue({
      data: [SAMPLE_ARRIVAL],
      headers: new Headers(),
    })
    vi.spyOn(api.stops, 'routes').mockResolvedValue(['500T'])
    vi.spyOn(api.stops, 'announcements').mockResolvedValue([])
    vi.spyOn(api.notices, 'global').mockResolvedValue([])

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/stops/225652']}>
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const dpadToggle = await screen.findByTestId('map-dpad-toggle')
    await waitFor(() => expect(api.stops.arrivals).toHaveBeenCalled())

    for (const backKey of ['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'XF86Back']) {
      // Open BusDetailSheet via StopPage D-pad pan mode -> Enter (focus bus) -> Enter (open sheet)
      fireEvent.click(dpadToggle)
      const surface = await screen.findByTestId('map-dpad-surface')
      fireEvent.keyDown(surface, { key: 'Enter' })
      fireEvent.keyDown(surface, { key: 'Enter' })

      const dialog = await screen.findByRole('dialog')
      expect(dialog).toBeInTheDocument()

      // Dismiss with each supported Back key -> focus MUST return to stable map-dpad-toggle button
      fireEvent.keyDown(document, { key: backKey })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(document.activeElement).toBe(dpadToggle)
    }
  })
})
