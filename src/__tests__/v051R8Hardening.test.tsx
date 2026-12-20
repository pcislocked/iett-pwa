import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'

// Minimal Leaflet DOM shim — keeps real MockLocationPicker, MapDpadControls, NearbyPage, etc.
let mockPickerCenter = { lat: 41.05551234, lng: 29.05554321 }
const mockLeafletMap = {
  getCenter: () => ({ ...mockPickerCenter }),
  getBounds: () => ({
    contains: () => true,
    getNorthEast: () => ({ lat: 41.08, lng: 29.08 }),
  }),
  getZoom: () => 15,
  panTo: vi.fn(),
  panBy: vi.fn(),
  flyTo: vi.fn(),
  flyToBounds: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  invalidateSize: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
}

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="mock-map">{children}</div>
  ),
  TileLayer: () => null,
  CircleMarker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  useMap: () => mockLeafletMap,
  useMapEvents: (handlers: { click?: (e: { latlng: { lat: number; lng: number } }) => void }) => {
    ;(globalThis as unknown as { __lastMapEvents?: typeof handlers }).__lastMapEvents = handlers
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

import NearbyPage from '@/pages/NearbyPage'
import SettingsPage from '@/pages/SettingsPage'
import { api } from '@/api/client'
import {
  authorizeGpsDispatch,
  reconcileLiveConsentForGeolocation,
  useUserPrefs,
} from '@/hooks/useUserPrefs'
import { useLocationManager } from '@/hooks/useLocationManager'
import { useFavorites } from '@/hooks/useFavorites'
import {
  getRecent,
  scheduleAddRecent,
  useRecentSearches,
} from '@/hooks/useRecentSearches'
import {
  getConsentGeneration,
  getResetGeneration,
  subscribeAppReset,
} from '@/utils/appResetBus'
import {
  clearEphemeralMapCoords,
  readEphemeralMapCoords,
  registerEphemeralMapCoords,
} from '@/utils/ephemeralMapCoords'
import { nukeAllAppData } from '@/utils/nukeAppData'
import { SETTINGS_KEY } from '@/utils/settings'
import * as nukeModule from '@/utils/nukeAppData'

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

describe('v0.5.1 Astra R8 Hardening Regressions', () => {
  const originalGeolocation = navigator.geolocation
  const originalPermissions = navigator.permissions
  const originalFetch = globalThis.fetch
  const originalScrollIntoView = Element.prototype.scrollIntoView

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    localStorage.clear()
    sessionStorage.clear()
    clearEphemeralMapCoords()
    mockPickerCenter = { lat: 41.05551234, lng: 29.05554321 }
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeolocation,
    })
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: originalPermissions,
    })
    globalThis.fetch = originalFetch
    Element.prototype.scrollIntoView = originalScrollIntoView
    clearEphemeralMapCoords()
  })

  // H1 — Rounded GPS picker center (and moving away + returning) preserves GPS provenance
  it('unchanged_rounded_gps_picker_center_expires_on_revocation', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1', nearbyRadius: 1100, nearbyMax: 16 }),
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

    const nearbySpy = vi.spyOn(api.stops, 'nearby').mockResolvedValue([
      {
        stop_code: '225652',
        stop_name: 'KADIKÖY',
        latitude: 41.0556,
        longitude: 29.0556,
        distance_m: 35,
        district: 'KADIKÖY',
        direction: 'G',
      },
    ])
    vi.spyOn(api.stops, 'routes').mockResolvedValue(['500T'])

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/nearby']}>
          <NearbyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(nearbySpy).toHaveBeenCalled())

    // Open real MockLocationPicker modal, move away, then return to rounded GPS center and confirm
    const openPickerBtn = await screen.findByTitle(/Haritadan Seç|Pick from Map/i)
    fireEvent.click(openPickerBtn)

    // Simulate moving away first, then confirming the original rounded GPS center
    mockPickerCenter = { lat: 41.06123456, lng: 29.06123456 }
    fireEvent.click(await screen.findByTestId('mock-picker-confirm-center'))

    mockPickerCenter = { lat: 41.05551234, lng: 29.05554321 }
    fireEvent.click(screen.getByTestId('mock-picker-confirm-center'))

    fireEvent.click(screen.getByRole('button', { name: /Bu Noktayı Seç|Select This Point/i }))

    // Revoke GPS consent from another tab + deliver StorageEvent
    nearbySpy.mockClear()
    const revoked = JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' })
    localStorage.setItem('iett-prefs', revoked)
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: revoked }))
    })

    // The rounded GPS override MUST expire on revocation and never resend (41.055512, 29.055543)
    await waitFor(() => {
      expect(nearbySpy).toHaveBeenCalled()
    })
    for (const call of nearbySpy.mock.calls) {
      expect(Number(call[0].toFixed(6))).not.toBe(41.055512)
      expect(Number(call[1].toFixed(6))).not.toBe(29.055543)
    }
  })

  // H2 — API same-origin fallback retry revalidates live GPS consent before dispatch
  it('gps_fallback_retry_rechecks_live_consent', async () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://primary.example.com', refreshInterval: 30, autoLocate: true }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: 'https://primary.example.com', gpsConsentGrantId: 'test-grant-1' }),
    )

    const fetchMock = vi.fn().mockImplementationOnce(async () => {
      // Another tab revokes GPS consent while primary request is in flight
      localStorage.setItem(
        'iett-prefs',
        JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
      )
      throw new TypeError('Failed to fetch')
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    await expect(
      api.stops.nearby(41.0555, 29.0555, 10, 2000, {
        beforeDispatch: () => authorizeGpsDispatch(true),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    // Only the initial request ran; the same-origin fallback retry was blocked!
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toContain('https://primary.example.com/v1/stops/nearby')

    // Explicitly manual coordinates (no GPS guard) STILL perform normal same-origin fallback retry
    const manualFetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    globalThis.fetch = manualFetch as unknown as typeof fetch

    const manualRes = await api.stops.nearby(41.015, 28.98, 10, 2000)
    expect(manualRes).toEqual([])
    expect(manualFetch).toHaveBeenCalledTimes(2)
    expect(manualFetch.mock.calls[1][0]).toMatch(/^\/v1\/stops\/nearby/)
  })

  // H3 — Storage read failures & corrupt prefs fail closed (never restore revoked consent or auto-grant)
  it('failed_prefs_read_cannot_restore_revoked_consent', async () => {
    // Part A: Stale in-memory granted hook + unnotified remote denial + throwing getItem
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1', homeCompactMode: false }),
    )
    const { result } = renderHook(() => useUserPrefs())
    expect(result.current.prefs.gpsConsent).toBe('granted')

    // Remote denial persisted without delivering StorageEvent
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied', homeCompactMode: false }),
    )

    const origGetItem = Storage.prototype.getItem
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const getItemSpy = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(function (this: Storage, key: string) {
        if (key === 'iett-prefs') throw new Error('Storage read failed')
        return origGetItem.call(this, key)
      })

    // Unrelated preference toggle MUST abort without overwriting remote denial
    act(() => {
      result.current.setHomeCompactMode(true)
    })
    expect(setItemSpy).not.toHaveBeenCalled()
    // Geolocation guard MUST also fail closed on read error
    expect(reconcileLiveConsentForGeolocation('granted', true)).toBe(false)

    getItemSpy.mockRestore()
    expect(JSON.parse(localStorage.getItem('iett-prefs') || '{}').gpsConsent).toBe('denied')

    // Part B: Corrupt preferences alongside existing-user footprint must NEVER enter legacy auto-grant
    localStorage.clear()
    localStorage.setItem('iett_favorites', JSON.stringify([{ kind: 'route', hat_kodu: '500T', name: '500T' }]))
    localStorage.setItem('iett-prefs', '{corrupt-json')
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

    const { result: corruptLoc } = renderHook(() => ({
      prefsHook: useUserPrefs(),
      locHook: useLocationManager(),
    }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(corruptLoc.current.prefsHook.prefs.gpsConsent).toBe('denied')
    expect(permQuerySpy).not.toHaveBeenCalled()
    expect(geoSpy).not.toHaveBeenCalled()
    expect(reconcileLiveConsentForGeolocation('granted', true)).toBe(false)
  })

  // H4 — Delayed reset notifications invalidate pre-reset tokens & pending recents while hydrating live keys
  it('delayed_reset_invalidates_tokens_and_pending_recents', () => {
    vi.useFakeTimers()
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

    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied', homeCompactMode: false }),
    )
    localStorage.setItem(
      'iett_favorites',
      JSON.stringify([{ kind: 'stop', dcode: '225652', name: 'KADIKÖY' }]),
    )
    localStorage.setItem(
      'iett_recent',
      JSON.stringify([{ kind: 'route', code: '500T', name: '500T' }]),
    )

    const resetSpy = vi.fn()
    const unsubReset = subscribeAppReset(resetSpy)
    const { result } = renderHook(() => ({
      prefsHook: useUserPrefs(),
      favHook: useFavorites(),
      recentHook: useRecentSearches(),
    }))
    const initialResetGen = getResetGeneration()

    // Create pre-reset ephemeral GPS token & schedule deferred recent search
    const oldToken = registerEphemeralMapCoords(41.0555, 29.0555, 'gps')
    scheduleAddRecent({ kind: 'stop', code: '111111', name: 'PRE-RESET STOP' }, 300)

    // Another tab wipes everything, then writes fresh granted preferences (leaving favorites & recents absent)
    const freshPrefs = JSON.stringify({
      onboardingCompleted: true,
      gpsConsent: 'granted', gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1',
      homeCompactMode: true,
    })
    localStorage.removeItem('iett-prefs')
    localStorage.removeItem('iett_favorites')
    localStorage.removeItem('iett_recent')
    localStorage.setItem('iett-prefs', freshPrefs)

    // Deliver delayed storage events + unique BroadcastChannel reset message
    const resetChannel = channels.find((c) => c.onmessage !== null)
    expect(resetChannel).toBeDefined()
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: null }))
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: freshPrefs }))
      resetChannel!.onmessage?.({
        data: { type: 'reset', id: 'rst-delayed-unique', ts: Date.now() },
      } as MessageEvent)
    })

    // Advance timers past scheduled pre-reset recent search
    act(() => {
      vi.advanceTimersByTime(500)
    })

    // Transient pre-reset state MUST be invalidated
    expect(resetSpy).toHaveBeenCalled()
    expect(getResetGeneration()).toBeGreaterThan(initialResetGen)
    expect(readEphemeralMapCoords(oldToken)).toBeNull()
    expect(localStorage.getItem('iett_recent')).toBeNull()
    expect(getRecent()).toEqual([])
    expect(result.current.recentHook[0]).toEqual([])

    // Absent keys deleted by reset MUST reconcile to empty, while newer persisted prefs survive
    expect(result.current.favHook.favorites).toEqual([])
    expect(result.current.prefsHook.prefs.gpsConsent).toBe('granted')
    expect(result.current.prefsHook.prefs.homeCompactMode).toBe(true)

    unsubReset()
  })

  // M1 — Failed legacy consent migration settles cleanly without retry loop
  it('legacy_grant_quota_failure_settles_without_retry_loop', async () => {
    localStorage.setItem('iett-prefs', JSON.stringify({ onboardingCompleted: true }))
    const permQuerySpy = vi.fn().mockResolvedValue({ state: 'granted' })
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query: permQuerySpy },
    })

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    })

    const startConsentGen = getConsentGeneration()
    const { result } = renderHook(() => ({
      prefsHook: useUserPrefs(),
      locHook: useLocationManager(),
    }))

    await waitFor(() => {
      expect(result.current.locHook.loading).toBe(false)
    })
    // Allow extra microtasks to prove no automatic loop occurs
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(permQuerySpy).toHaveBeenCalledTimes(1)
    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(getConsentGeneration()).toBe(startConsentGen)
    expect(result.current.locHook.loading).toBe(false)
    expect(result.current.locHook.location).not.toBeNull()
    expect(result.current.prefsHook.prefs.gpsConsent).toBe('pending')
  })

  // M2 — Factory reset protects throwing storage getters and aggregates session/cache cleanup failures
  it('nuke_protects_storage_getters_and_aggregates_cleanup_failures', async () => {
    // Part A: Throwing window.localStorage getter must not reject nukeAllAppData
    const origLocalDesc = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => {
        throw new Error('localStorage access blocked')
      },
    })
    const blockedRes = await nukeAllAppData()
    expect(blockedRes.ok).toBe(false)
    expect(blockedRes.remainingKeys).toContain('localStorage')
    if (origLocalDesc) {
      Object.defineProperty(window, 'localStorage', origLocalDesc)
    }

    // Part B: Failing sessionStorage removal + Cache Storage delete failure MUST set ok: false
    sessionStorage.setItem('arac-session-123', '{"sessionId":"s1"}')
    const origSessionRemove = Storage.prototype.removeItem
    const removeSpy = vi
      .spyOn(Storage.prototype, 'removeItem')
      .mockImplementation(function (this: Storage, key: string) {
        if (this === sessionStorage && key === 'arac-session-123') {
          throw new Error('sessionStorage delete blocked')
        }
        return origSessionRemove.call(this, key)
      })
    const origCachesDesc = Object.getOwnPropertyDescriptor(window, 'caches')
    Object.defineProperty(window, 'caches', {
      configurable: true,
      value: {
        keys: vi.fn().mockResolvedValue(['iett-api']),
        delete: vi.fn().mockResolvedValue(false),
      },
    })

    const partialFail = await nukeAllAppData()
    expect(partialFail.ok).toBe(false)
    expect(partialFail.remainingKeys).toContain('sessionStorage:arac-session-123')
    expect(partialFail.remainingKeys).toContain('cache:iett-api')

    removeSpy.mockRestore()
    if (origCachesDesc) {
      Object.defineProperty(window, 'caches', origCachesDesc)
    } else {
      delete (window as unknown as { caches?: unknown }).caches
    }

    // Part C: SettingsPage catches unexpected nukeAllAppData rejection, releases busy state & shows Retry
    localStorage.setItem('iett-prefs', JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }))
    vi.spyOn(nukeModule, 'nukeAllAppData').mockRejectedValueOnce(new Error('Unexpected crash'))

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByTestId('nuke-all-btn'))
    const confirmBtn = await screen.findByTestId('nuke-confirm-btn')
    await act(async () => {
      fireEvent.click(confirmBtn)
    })

    expect(await screen.findByTestId('nuke-error-alert')).toBeInTheDocument()
    expect(screen.getByTestId('nuke-retry-btn')).toBeInTheDocument()
  })

  // M3 — Partially corrupt favorites arrays are rejected in read-modify-write & partial imports
  it('partial_favorites_import_preserves_corrupt_unsupplied_category', async () => {
    const partiallyCorrupt = JSON.stringify([
      { kind: 'stop', dcode: '225652' }, // missing required `name`
    ])
    localStorage.setItem('iett_favorites', partiallyCorrupt)

    const { result: prefsHook } = renderHook(() => useUserPrefs())
    const { result: favHook } = renderHook(() => useFavorites())
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

    // Routes-only partial import MUST fail cleanly without deleting the unsupplied stop
    const importRes = await act(async () =>
      prefsHook.current.importAllData(JSON.stringify({ favRoutes: ['15F'] })),
    )
    expect(importRes.success).toBe(false)
    expect(localStorage.getItem('iett_favorites')).toBe(partiallyCorrupt)
    expect(setItemSpy).not.toHaveBeenCalled()

    // Direct toggle mutation MUST also refuse to overwrite partially corrupt favorites
    act(() => {
      favHook.current.toggle({ kind: 'route', hat_kodu: '15F', name: '15F' })
    })
    expect(localStorage.getItem('iett_favorites')).toBe(partiallyCorrupt)
    expect(setItemSpy).not.toHaveBeenCalled()
  })

  // M4 — Nearby D-pad pin selection moves focus to selected stop link & clears programmatic-scroll flag
  it('nearby_dpad_pin_selection_preserves_focus_and_clears_programmatic_scroll', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied' }),
    )

    vi.spyOn(api.stops, 'nearby').mockResolvedValue([
      {
        stop_code: '1001',
        stop_name: 'İLK DURAK',
        latitude: 41.015,
        longitude: 28.98,
        distance_m: 40,
        district: 'FATİH',
        direction: 'G',
      },
      {
        stop_code: '1002',
        stop_name: 'İKİNCİ DURAK',
        latitude: 41.016,
        longitude: 28.981,
        distance_m: 120,
        district: 'FATİH',
        direction: 'D',
      },
    ])
    vi.spyOn(api.stops, 'routes').mockResolvedValue(['500T'])

    render(
      <QueryClientProvider client={createTestClient()}>
        <MemoryRouter initialEntries={['/nearby']}>
          <NearbyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const dpadToggle = await screen.findByTestId('map-dpad-toggle')
    await screen.findAllByText('İLK DURAK')

    // Enter map pan mode -> focus first pin (already selected 1001) -> activate pin with Enter
    fireEvent.click(dpadToggle)
    const surface = await screen.findByTestId('map-dpad-surface')
    fireEvent.keyDown(surface, { key: 'Enter' })
    fireEvent.keyDown(surface, { key: 'Enter' })

    // Focus MUST land on the selected stop link instead of dropping to document.body
    expect(document.activeElement).not.toBe(document.body)
    expect(document.activeElement?.tagName).toBe('A')
    expect(document.activeElement?.getAttribute('href')).toBe('/stops/1001')

    // Programmatic scroll timer clears cleanly even when re-selecting the already-selected stop,
    // allowing manual scrolling to sync selection again once the 400ms settle window expires.
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
    await new Promise((r) => setTimeout(r, 450))
    const stop1Link = document.querySelector('a[href="/stops/1001"]:not(.popup-link-btn)') as HTMLElement
    const stop2Link = document.querySelector('a[href="/stops/1002"]:not(.popup-link-btn)') as HTMLElement
    const stop1Wrapper = stop1Link.parentElement as HTMLElement
    const stop2Wrapper = stop2Link.parentElement as HTMLElement
    const scrollContainer = stop1Wrapper.parentElement!.parentElement as HTMLElement
    vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 400,
      left: 0,
      right: 300,
      width: 300,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => {},
    })
    vi.spyOn(stop1Wrapper, 'getBoundingClientRect').mockReturnValue({
      top: -120,
      bottom: -20,
      left: 0,
      right: 300,
      width: 300,
      height: 100,
      x: 0,
      y: -120,
      toJSON: () => {},
    })
    vi.spyOn(stop2Wrapper, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 100,
      left: 0,
      right: 300,
      width: 300,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => {},
    })
    fireEvent.scroll(scrollContainer)
    await waitFor(() => {
      expect(stop2Link).toHaveAttribute('aria-current', 'true')
      expect(stop2Link).toHaveAttribute('data-selected', 'true')
    })
  })
})
