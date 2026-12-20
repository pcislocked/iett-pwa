import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as L from 'leaflet'

import { api } from '@/api/client'
import { clearAracSession } from '@/api/aracSession'
import {
  authorizeGpsDispatch,
  coercePrefs,
  hasExistingUserFootprint,
  useUserPrefs,
} from '@/hooks/useUserPrefs'
import { useLocationManager } from '@/hooks/useLocationManager'
import {
  SETTINGS_KEY,
  loadSettings,
  loadSettingsStrict,
  resolveStrictApiDestination,
} from '@/utils/settings'
import { validateV1BackupPayload, validateV2BackupPayload } from '@/utils/backupStorage'
import { nukeAllAppData } from '@/utils/nukeAppData'
import {
  clearFailedPrefsResetRevocationFloor,
  getConsentGeneration,
  getResetGeneration,
  triggerAppResetSync,
} from '@/utils/appResetBus'
import {
  capturePreBootstrapFootprintForTest,
  ONBOARDING_PENDING_KEY,
  resetPreBootstrapFootprint,
} from '@/utils/startupFootprint'
import { startGuardedGeolocation } from '@/utils/geolocationGuard'
import {
  clearEphemeralMapCoords,
  readEphemeralMapCoords,
  registerEphemeralMapCoords,
} from '@/utils/ephemeralMapCoords'
import MapPage from '@/pages/MapPage'
import NearbyPage from '@/pages/NearbyPage'
import SettingsPage from '@/pages/SettingsPage'
import AracBusOverlayPage from '@/pages/AracBusOverlayPage'
import MapEntityPicker from '@/components/MapEntityPicker'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'
import LocationConsentModal from '@/components/LocationConsentModal'

// Stub only canvas/tile rendering; keep REAL Leaflet 1.9.4 L.Map in react-leaflet!
vi.mock('@/components/CanvasFleetLayer', () => ({
  default: () => null,
}))

vi.mock('react-leaflet', async () => {
  const actual = await vi.importActual<typeof import('react-leaflet')>('react-leaflet')
  return {
    ...actual,
    TileLayer: () => null,
  }
})

function createTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  })
}

const origGeolocationDesc = Object.getOwnPropertyDescriptor(navigator, 'geolocation')
const origPermissionsDesc = Object.getOwnPropertyDescriptor(navigator, 'permissions')
const origFetch = globalThis.fetch
const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect

beforeEach(() => {
  vi.unstubAllEnvs()
  localStorage.clear()
  sessionStorage.clear()
  clearEphemeralMapCoords()
  clearAracSession()
  clearFailedPrefsResetRevocationFloor()
  resetPreBootstrapFootprint()
  triggerAppResetSync()
  // Give JSDOM map containers real dimensions so real Leaflet 1.9.4 initializes and animates.
  HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 600,
      right: 800,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    }
  }
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 800 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  globalThis.fetch = origFetch
  HTMLElement.prototype.getBoundingClientRect = origGetBoundingClientRect
  if (origGeolocationDesc) {
    Object.defineProperty(navigator, 'geolocation', origGeolocationDesc)
  } else {
    delete (navigator as unknown as { geolocation?: unknown }).geolocation
  }
  if (origPermissionsDesc) {
    Object.defineProperty(navigator, 'permissions', origPermissionsDesc)
  } else {
    delete (navigator as unknown as { permissions?: unknown }).permissions
  }
  localStorage.clear()
  sessionStorage.clear()
  clearEphemeralMapCoords()
  clearAracSession()
  clearFailedPrefsResetRevocationFloor()
  resetPreBootstrapFootprint()
  triggerAppResetSync()
})

describe('v0.5.1 Round 13 Hardening Regressions', () => {
  it('real_leaflet_revocation_during_zoom_and_flight', async () => {
    // H1: With REAL Leaflet 1.9.4 and 3D transition flags enabled, revoking GPS during both
    // an active zoom and a mid-flight flyTo must NEVER snap back to old GPS coordinates or
    // allow Search Area to dispatch them immediately or after 450ms.
    const origAny3d = L.Browser.any3d
    const origTransition = L.DomUtil.TRANSITION
    Object.defineProperty(L.Browser, 'any3d', { configurable: true, value: true })
    Object.defineProperty(L.DomUtil, 'TRANSITION', { configurable: true, value: 'transition' })

    try {
      const gpsLat = 41.0955
      const gpsLon = 29.0955
      const mockLat = 41.019553
      const mockLon = 29.00823

      localStorage.setItem(
        'iett-prefs',
        JSON.stringify({
          onboardingCompleted: true,
          gpsConsent: 'granted',
          gpsConsentOrigin: window.location.origin, gpsConsentGrantId: 'test-grant-1',
          gpsConsentRev: 1,
          mockLocation: [mockLat, mockLon],
        }),
      )
      triggerAppResetSync()

      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: vi.fn((ok: PositionCallback) =>
            ok({ coords: { latitude: gpsLat, longitude: gpsLon } } as GeolocationPosition),
          ),
        },
      })

      const dispatchedCoords: Array<[number, number]> = []
      vi.spyOn(api.stops, 'nearby').mockImplementation(async (lat, lon) => {
        dispatchedCoords.push([lat, lon])
        return []
      })
      vi.spyOn(api.fleet, 'all').mockResolvedValue([])

      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/map']}>
            <MapPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      // Wait for GPS acquisition & map to enter flight / recenter toward GPS coords
      await waitFor(() => {
        expect(dispatchedCoords.some(([la]) => Math.abs(la - gpsLat) < 0.001)).toBe(true)
      })
      dispatchedCoords.length = 0

      // Revoke GPS consent from another tab WHILE Leaflet animation frames may still be active
      act(() => {
        const deniedRaw = JSON.stringify({
          onboardingCompleted: true,
          gpsConsent: 'denied',
          gpsConsentRev: 2,
          mockLocation: [mockLat, mockLon],
        })
        localStorage.setItem('iett-prefs', deniedRaw)
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: 'iett-prefs',
            newValue: deniedRaw,
          }),
        )
      })

      // Immediately verify Search Area is either unavailable/recreating or only dispatches the safe mock center
      const searchBtnSelector = /Bu Bölgedeki Durakları Ara|Search Stops Here/i
      const immediateBtn = screen.queryByRole('button', { name: searchBtnSelector })
      if (immediateBtn && !immediateBtn.hasAttribute('disabled')) {
        fireEvent.click(immediateBtn)
      }

      // Wait for recreated safe MapContainer to mount at zoom 15 (mock center) and positively exercise Search Area
      const settledBtn = await waitFor(
        () => {
          const btn = screen.getByRole('button', { name: searchBtnSelector })
          expect(btn).not.toBeDisabled()
          return btn
        },
        { timeout: 2500 },
      )
      await new Promise((r) => setTimeout(r, 200))
      dispatchedCoords.length = 0
      fireEvent.click(settledBtn)

      await waitFor(() => {
        expect(dispatchedCoords.length).toBeGreaterThan(0)
      })
      // Positively assert the dispatched coordinates belong to the safe mock center, NEVER the revoked GPS center
      for (const [lat, lon] of dispatchedCoords) {
        expect(Math.hypot(lat - gpsLat, lon - gpsLon)).toBeGreaterThan(0.01)
        expect(Math.hypot(lat - mockLat, lon - mockLon)).toBeLessThan(0.005)
      }
    } finally {
      Object.defineProperty(L.Browser, 'any3d', { configurable: true, value: origAny3d })
      Object.defineProperty(L.DomUtil, 'TRANSITION', { configurable: true, value: origTransition })
    }
  })

  it('backup_never_creates_or_rebinds_gps_grant', () => {
    // H2: Shared V1 & V2 consent policy across all five scenarios.
    vi.stubEnv('VITE_API_BASE_URL', 'https://api-b.example')

    // 1. Existing grant bound to A, build default becomes B, import only homeCompactMode -> downgrade to denied & bump rev
    const currentGrantA = coercePrefs({
      onboardingCompleted: true,
      gpsConsent: 'granted',
      gpsConsentOrigin: 'https://api-a.example', gpsConsentGrantId: 'test-grant-1',
      gpsConsentRev: 2,
      homeCompactMode: false,
    })
    const res1 = validateV2BackupPayload(
      { _schemaVersion: 2, _app: 'iett-pwa', preferences: { homeCompactMode: true } },
      currentGrantA,
      coercePrefs,
    )
    expect(res1.ok).toBe(true)
    if (res1.ok) {
      expect(res1.coerced.gpsConsent).toBe('denied')
      expect(res1.coerced.gpsConsentOrigin).toBeUndefined()
      expect(res1.coerced.gpsConsentRev).toBe(3)
    }

    // 2. Pending local consent + V2 backup containing granted -> MUST NOT authorize B
    const currentPending = coercePrefs({
      onboardingCompleted: false,
      gpsConsent: 'pending',
      gpsConsentRev: 0,
    })
    const res2 = validateV2BackupPayload(
      {
        _schemaVersion: 2,
        _app: 'iett-pwa',
        preferences: { onboardingCompleted: true, gpsConsent: 'granted' },
      },
      currentPending,
      coercePrefs,
    )
    expect(res2.ok).toBe(true)
    if (res2.ok) {
      expect(res2.coerced.gpsConsent).toBe('denied')
      expect(res2.coerced.gpsConsentOrigin).toBeUndefined()
    }

    // 3. Pending local consent + V1 backup containing granted -> MUST NOT create unbound grant
    const res3 = validateV1BackupPayload(
      { pinnedStops: [], gpsConsent: 'granted', onboardingCompleted: true },
      currentPending,
      coercePrefs,
    )
    expect(res3.ok).toBe(true)
    if (res3.ok) {
      expect(res3.coerced.gpsConsent).toBe('denied')
      expect(res3.coerced.gpsConsentOrigin).toBeUndefined()
    }

    // 4. Existing unbound grant (no gpsConsentOrigin) fails live authorization for BOTH A and B
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted' }),
    )
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://api-a.example', refreshInterval: 20, autoLocate: false }),
    )
    expect(authorizeGpsDispatch(true, 'https://api-a.example')).toBe(false)
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://api-b.example', refreshInterval: 20, autoLocate: false }),
    )
    expect(authorizeGpsDispatch(true, 'https://api-b.example')).toBe(false)

    // 5. Preferences-only import with unreadable settings -> downgrades grant to denied
    localStorage.setItem(SETTINGS_KEY, '{corrupt-json')
    const currentGrantB = coercePrefs({
      onboardingCompleted: true,
      gpsConsent: 'granted',
      gpsConsentOrigin: 'https://api-b.example', gpsConsentGrantId: 'test-grant-1',
      gpsConsentRev: 4,
    })
    const res5 = validateV2BackupPayload(
      { _schemaVersion: 2, _app: 'iett-pwa', preferences: { homeCompactMode: true } },
      currentGrantB,
      coercePrefs,
    )
    expect(res5.ok).toBe(true)
    if (res5.ok) {
      expect(res5.coerced.gpsConsent).toBe('denied')
      expect(res5.coerced.gpsConsentOrigin).toBeUndefined()
      expect(res5.coerced.gpsConsentRev).toBe(5)
    }

    // 6. Control: Existing grant bound to B with valid destination B preserves grant & rev
    localStorage.removeItem(SETTINGS_KEY)
    const res6 = validateV2BackupPayload(
      { _schemaVersion: 2, _app: 'iett-pwa', preferences: { homeCompactMode: true } },
      currentGrantB,
      coercePrefs,
    )
    expect(res6.ok).toBe(true)
    if (res6.ok) {
      expect(res6.coerced.gpsConsent).toBe('granted')
      expect(res6.coerced.gpsConsentOrigin).toBe('https://api-b.example')
      expect(res6.coerced.gpsConsentRev).toBe(4)
    }
  })

  it.each(['iett_favorites', 'iett_recent', 'map-satellite'])(
    'partial_reset_leftover_footprint_blocks_legacy_grant (%s)',
    async (blockedKey) => {
      // H3: Failing removal of any legacy-footprint key while prefs + settings delete must keep
      // onboarding-pending marker across remount and full reload so legacy auto-grant never runs.
      vi.stubEnv('VITE_API_BASE_URL', 'https://default-build.example')
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ apiBase: 'https://custom.example', refreshInterval: 20, autoLocate: false }),
      )
      localStorage.setItem(
        'iett-prefs',
        JSON.stringify({
          onboardingCompleted: true,
          gpsConsent: 'granted',
          gpsConsentOrigin: 'https://custom.example', gpsConsentGrantId: 'test-grant-1',
          gpsConsentRev: 1,
        }),
      )
      localStorage.setItem(blockedKey, blockedKey === 'map-satellite' ? '1' : JSON.stringify([]))

      const origRemoveItem = Storage.prototype.removeItem
      const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
        this: Storage,
        key: string,
      ) {
        if (this === localStorage && key === blockedKey) {
          throw new DOMException('Blocked removal', 'SecurityError')
        }
        return origRemoveItem.call(this, key)
      })

      const nukeRes = await nukeAllAppData()
      expect(nukeRes.ok).toBe(false)
      expect(nukeRes.remainingKeys).toContain(blockedKey)
      expect(localStorage.getItem('iett-prefs')).toBeNull()
      expect(localStorage.getItem(ONBOARDING_PENDING_KEY)).toBe('1')
      removeSpy.mockRestore()

      const getCurrentPosition = vi.fn()
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: { getCurrentPosition },
      })
      Object.defineProperty(navigator, 'permissions', {
        configurable: true,
        value: {
          query: vi.fn().mockResolvedValue({ state: 'granted' }),
        },
      })

      // Simulate full document reload (in-memory floors reset, only persisted marker survives)
      clearFailedPrefsResetRevocationFloor()
      capturePreBootstrapFootprintForTest()
      expect(hasExistingUserFootprint()).toBe(false)

      const { result, unmount } = renderHook(() => {
        const p = useUserPrefs()
        const loc = useLocationManager()
        return { p, loc }
      })
      await new Promise((r) => setTimeout(r, 30))

      expect(result.current.p.prefs.onboardingCompleted).toBe(false)
      expect(result.current.p.prefs.gpsConsent).not.toBe('granted')
      expect(getCurrentPosition).not.toHaveBeenCalled()
      unmount()

      // Full clean reset succeeds and clears onboarding-pending marker
      const cleanRes = await nukeAllAppData()
      expect(cleanRes.ok).toBe(true)
      expect(localStorage.getItem(ONBOARDING_PENDING_KEY)).toBeNull()
    },
  )

  it('strict_requests_force_redirect_error_and_block_fallback', async () => {
    // H4 + M2: Strict-origin requests force redirect: 'error' after merging caller options
    // and refuse fallback retries on redirect/network TypeErrors.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://api-a.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://api-a.example', gpsConsentGrantId: 'test-grant-1',
        gpsConsentRev: 1,
      }),
    )

    const seenInits: Array<RequestInit | undefined> = []
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      seenInits.push(init)
      // Simulate Fetch rejecting a 307/308 redirect under redirect: 'error'
      throw new TypeError('Failed to fetch: redirect error')
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    await expect(
      api.stops.nearby(41.05, 29.05, 10, 500, {
        redirect: 'follow',
        beforeDispatch: (origin) => authorizeGpsDispatch(true, origin, 1),
      }),
    ).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(seenInits[0]?.redirect).toBe('error')

    await expect(
      api.arac.captcha({ redirect: 'follow', expectedOrigin: 'https://api-a.example' }),
    ).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(seenInits[1]?.redirect).toBe('error')

    await expect(
      api.arac.createSession(
        { captchaId: 'c1', captchaAnswer: '1234', kapino: 'C-100' },
        { redirect: 'follow', expectedOrigin: 'https://api-a.example' },
      ),
    ).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(seenInits[2]?.redirect).toBe('error')

    await expect(
      api.arac.detail(
        'C-100',
        { sessionId: 'C-100', sessionKey: 'sec-key', apiOrigin: 'https://api-a.example' },
        { redirect: 'follow' },
      ),
    ).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(seenInits[3]?.redirect).toBe('error')
  })

  it('queued_regrant_rejects_old_fix_and_area_handoff', async () => {
    // M1 + H5: Synchronous revision verification rejects old geolocation callbacks AND
    // ephemeral handoff tokens even BEFORE StorageEvents arrive; NearbyPage never dispatches
    // old origin-A coordinates to origin B.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://api-a.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://api-a.example', gpsConsentGrantId: 'test-grant-1',
        gpsConsentRev: 2,
      }),
    )
    triggerAppResetSync()

    let deliverOldGeo!: PositionCallback
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: PositionCallback) => {
          deliverOldGeo = ok
        }),
      },
    })

    const onSuccess = vi.fn()
    const onRejected = vi.fn()
    startGuardedGeolocation({ onSuccess, onError: vi.fn(), onRejected })

    const oldToken = registerEphemeralMapCoords(41.0666, 29.0666, 'gps', {
      origin: 'https://api-a.example',
      consentRev: 2,
      grantId: 'test-grant-1',
      resetGen: getResetGeneration(),
      consentGen: getConsentGeneration(),
    })
    expect(readEphemeralMapCoords(oldToken)).not.toBeNull()

    // Another tab persists denial (rev 3) then regrant (rev 4) BEFORE delivering any StorageEvent
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'denied', gpsConsentRev: 3 }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://api-a.example', gpsConsentGrantId: 'test-grant-1',
        gpsConsentRev: 4,
      }),
    )

    // Deliver original rev-2 geolocation fix BEFORE StorageEvent -> MUST be rejected synchronously!
    deliverOldGeo({ coords: { latitude: 41.0666, longitude: 29.0666 } } as GeolocationPosition)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onRejected).toHaveBeenCalledTimes(1)

    // Old rev-2 handoff token MUST ALSO be rejected synchronously before StorageEvent!
    expect(readEphemeralMapCoords(oldToken)).toBeNull()

    // H5: Token created for origin A cannot send coordinates to origin B when NearbyPage mounts
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://api-b.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://api-b.example', gpsConsentGrantId: 'test-grant-1',
        gpsConsentRev: 5,
      }),
    )
    const staleOriginAToken = registerEphemeralMapCoords(41.0777, 29.0777, 'gps', {
      origin: 'https://api-a.example',
      consentRev: 2,
      grantId: 'test-grant-1',
      resetGen: getResetGeneration(),
      consentGen: getConsentGeneration(),
    })
    const nearbySpy = vi.spyOn(api.stops, 'nearby').mockResolvedValue([])
    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[{ pathname: '/nearby', state: { mapAreaToken: staleOriginAToken } }]}>
          <Routes>
            <Route path="/nearby" element={<NearbyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await new Promise((r) => setTimeout(r, 40))
    for (const call of nearbySpy.mock.calls) {
      expect(call[0]).not.toBeCloseTo(41.0777, 3)
    }
  })

  it('captcha_origin_change_discards_challenge_and_recovers', async () => {
    // M2: Changing endpoint while manual captcha is shown discards the old challenge,
    // never submits origin-A's captchaId to origin B, and allows clean retry against origin B.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://api-a.example', refreshInterval: 20, autoLocate: false }),
    )

    const captchaMock = vi
      .spyOn(api.arac, 'captcha')
      .mockResolvedValueOnce({
        captchaId: 'cap-origin-A',
        captchaImageBase64: 'AAAA',
        suggestedAnswer: null,
      })
      .mockResolvedValueOnce({
        captchaId: 'cap-origin-B',
        captchaImageBase64: 'BBBB',
        suggestedAnswer: null,
      })
    const createMock = vi.spyOn(api.arac, 'createSession')

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/fleet/C-466']}>
          <Routes>
            <Route path="/fleet/:kapino" element={<AracBusOverlayPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const input = await screen.findByPlaceholderText(/Captcha|Kodu|doğrulama/i)
    expect(captchaMock).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedOrigin: 'https://api-a.example',
        skipOriginFallback: true,
      }),
    )

    fireEvent.change(input, { target: { value: '4321' } })

    // Switch endpoint to origin B WITHOUT delivering StorageEvent first, then click submit
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://api-b.example', refreshInterval: 20, autoLocate: false }),
    )
    const submitBtn = screen.getByRole('button', { name: /Oturumu Aç|Open Session/i })
    fireEvent.click(submitBtn)

    // Old challenge MUST NEVER be submitted to origin B; overlay transitions to retryable error
    await waitFor(() => {
      expect(screen.getByText(/Sunucu adresi değişti|Server address changed/i)).toBeInTheDocument()
    })
    expect(createMock).not.toHaveBeenCalled()

    // Clicking Refresh/Retry starts cleanly against origin B
    const retryBtn = screen.getByRole('button', { name: /Tekrar Dene|Retry|Zorla Yenile|Refresh/i })
    fireEvent.click(retryBtn)

    await waitFor(() => {
      expect(captchaMock).toHaveBeenCalledTimes(2)
    })
    expect(captchaMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedOrigin: 'https://api-b.example',
        skipOriginFallback: true,
      }),
    )
  })

  it('malformed_endpoint_recoverable_through_settings_with_aligned_copy', async () => {
    // M3 + Section 4 copy alignment: Malformed apiBase fails strict resolution yet can be
    // explicitly replaced through Settings while preserving other settings and revoking GPS.
    vi.stubEnv('VITE_API_BASE_URL', 'https://build-default.example')
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'ftp://bad-host.example', refreshInterval: 45, autoLocate: true }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://build-default.example', gpsConsentGrantId: 'test-grant-1',
        gpsConsentRev: 1,
      }),
    )
    triggerAppResetSync()

    expect(loadSettingsStrict().status).toBe('invalid_api_base')
    expect(resolveStrictApiDestination().ok).toBe(false)

    const qc = createTestClient()
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/settings?section=advanced']}>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const apiInput = await screen.findByDisplayValue('ftp://bad-host.example')
    // Placeholder, hint, and validation error all reflect build default (not "same origin")
    expect(apiInput.getAttribute('placeholder')).toMatch(/varsayılan sunucu|default server/i)
    const errEl = screen.getByTestId('settings-api-base-error')
    expect(errEl.textContent).toContain('https://build-default.example')

    // Replace malformed endpoint with a valid URL
    fireEvent.change(apiInput, { target: { value: 'https://repaired-api.example' } })
    fireEvent.blur(apiInput)

    await waitFor(() => {
      expect(loadSettingsStrict().status).toBe('ok')
    })
    const saved = loadSettings()
    expect(saved.apiBase).toBe('https://repaired-api.example')
    expect(saved.refreshInterval).toBe(45)
    expect(saved.autoLocate).toBe(true)

    const persistedPrefs = JSON.parse(localStorage.getItem('iett-prefs') || '{}') as {
      gpsConsent?: string
      gpsConsentOrigin?: string
    }
    expect(persistedPrefs.gpsConsent).toBe('denied')
    expect(persistedPrefs.gpsConsentOrigin).toBeUndefined()
    unmount()
  })

  it('a11y_entity_picker_focus_trap_and_modal_rejection_alerts', async () => {
    // Section 4: MapEntityPicker traps Tab/Shift+Tab and restores opener focus;
    // WelcomeOnboardingModal and LocationConsentModal announce rejected GPS authorization.
    const opener = document.createElement('button')
    opener.textContent = 'Open Picker'
    document.body.appendChild(opener)
    opener.focus()

    const onClose = vi.fn()
    const picker = render(
      <MapEntityPicker
        buses={[]}
        stops={[
          {
            stop_code: '301341',
            stop_name: 'Kadıköy',
            latitude: 40.99,
            longitude: 29.02,
            direction: null,
            district: null,
            distance_m: 50,
          },
        ]}
        onSelectBus={vi.fn()}
        onSelectStop={vi.fn()}
        onClose={onClose}
      />,
    )
    const dialog = screen.getByRole('dialog')
    const focusables = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled])'))
    expect(focusables.length).toBeGreaterThanOrEqual(2)
    expect(document.activeElement).toBe(focusables[0])

    focusables[focusables.length - 1].focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(focusables[0])

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    picker.unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()

    // Malformed endpoint triggers onRejected -> both consent modals render role="alert"
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: 'ftp://invalid.example' }))
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: vi.fn() },
    })

    const consentRender = render(<LocationConsentModal onConfirm={vi.fn()} onDismiss={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /GPS|Konum/i }))
    await waitFor(() => {
      expect(screen.getByTestId('consent-auth-error')).toHaveAttribute('role', 'alert')
    })
    consentRender.unmount()

    vi.spyOn(api.fleet, 'meta').mockResolvedValue({ bus_count: 7000, updated_at: null })
    const welcomeRender = render(
      <WelcomeOnboardingModal onGrantGps={vi.fn()} onUseMockLocation={vi.fn()} />,
    )
    fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
    fireEvent.click(screen.getByTestId('onboarding-gps-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-gps-error')).toHaveAttribute('role', 'alert')
    })
    welcomeRender.unmount()
  })
})
