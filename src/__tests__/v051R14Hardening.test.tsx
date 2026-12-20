import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as L from 'leaflet'

import { clearAracSession } from '@/api/aracSession'
import {
  authorizeGpsDispatch,
  coercePrefs,
  useUserPrefs,
} from '@/hooks/useUserPrefs'
import { SETTINGS_KEY } from '@/utils/settings'
import { validateV2BackupPayload } from '@/utils/backupStorage'
import { nukeAllAppData } from '@/utils/nukeAppData'
import {
  ONBOARDING_PENDING_KEY,
  RESET_INCOMPLETE_KEY,
  resetPreBootstrapFootprint,
} from '@/utils/startupFootprint'
import {
  getConsentGeneration,
  getResetGeneration,
  triggerAppResetSync,
} from '@/utils/appResetBus'
import {
  clearEphemeralMapCoords,
  readEphemeralMapCoords,
  registerEphemeralMapCoords,
} from '@/utils/ephemeralMapCoords'
import { startGuardedGeolocation } from '@/utils/geolocationGuard'
import MapPage from '@/pages/MapPage'
import NearbyPage from '@/pages/NearbyPage'
import AracBusOverlayPage from '@/pages/AracBusOverlayPage'
import LocationConsentModal from '@/components/LocationConsentModal'
import MapEntityPicker from '@/components/MapEntityPicker'

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
}

describe('v0.5.1 Round 14 hardening regressions', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    localStorage.clear()
    sessionStorage.clear()
    clearAracSession()
    clearEphemeralMapCoords()
    resetPreBootstrapFootprint()
    triggerAppResetSync()
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    localStorage.clear()
    sessionStorage.clear()
    clearAracSession()
    clearEphemeralMapCoords()
    resetPreBootstrapFootprint()
    triggerAppResetSync()
  })

  it('second_gps_flight_never_dispatches_previous_fix_as_manual', async () => {
    // H1: Real Leaflet 1.9.4 integration. Settle map at GPS fix 1 under endpoint A,
    // trigger animated flight toward GPS fix 2, revoke consent and switch to endpoint B
    // BEFORE delivering storage events, and click Search Area BEFORE the next RAF tick.
    const fix1Lat = 41.0955
    const fix1Lon = 29.0955
    const fix2Lat = 41.1655
    const fix2Lon = 29.1655

    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://a.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://a.example',
        gpsConsentGrantId: 'grant-a-1',
        gpsConsentRev: 1,
        mockLocation: [41.019553, 29.00823],
      }),
    )
    triggerAppResetSync()

    let geoCall = 0
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: PositionCallback) => {
          geoCall += 1
          if (geoCall === 1) {
            ok({ coords: { latitude: fix1Lat, longitude: fix1Lon } } as GeolocationPosition)
          } else {
            ok({ coords: { latitude: fix2Lat, longitude: fix2Lon } } as GeolocationPosition)
          }
        }),
      },
    })

    const requestedUrls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        requestedUrls.push(url)
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }),
    )

    // Spy on Leaflet flyTo to keep fix 2 mid-flight (leaving map center at fix 1!)
    const origFlyTo = L.Map.prototype.flyTo
    const flyToSpy = vi.spyOn(L.Map.prototype, 'flyTo').mockImplementation(function (
      this: L.Map,
      center: L.LatLngExpression,
      zoom?: number,
      opts?: L.ZoomPanOptions,
    ) {
      const target = L.latLng(center)
      if (Math.abs(target.lat - fix1Lat) < 0.001) {
        // Settle fix 1 at zoom 15
        this.setView(target, zoom ?? 15, { animate: false })
        return this
      }
      // For fix 2: leave center at fix 1 and mark an active RAF flight frame like real Leaflet 1.9.4
      ;(this as unknown as { _flyToFrame: number })._flyToFrame = 42
      return origFlyTo.call(this, center, zoom, { ...opts, animate: true, duration: 1.5 })
    })

    try {
      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/map']}>
            <MapPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      // 1. Wait until fix 1 settles at zoom 15 and Search Area button is enabled
      const searchBtn = await waitFor(
        () => {
          const btn = screen.getByRole('button', {
            name: /Bu Bölgedeki Durakları Ara|Search Stops Here/i,
          })
          expect(btn).not.toBeDisabled()
          return btn
        },
        { timeout: 2500 },
      )
      await waitFor(() => {
        expect(requestedUrls.some((u) => u.startsWith('https://a.example/v1/stops/nearby'))).toBe(true)
      })
      requestedUrls.length = 0

      // 2. Trigger second GPS fix (41.1655, 29.1655) via the GPS recenter button
      const gpsBtn = screen.getByRole('button', { name: /Konumum|My Location/i })
      fireEvent.click(gpsBtn)
      await waitFor(() => {
        expect(geoCall).toBeGreaterThanOrEqual(2)
      })

      // 3. Persist revoked consent + endpoint B WITHOUT delivering StorageEvent
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ apiBase: 'https://b.example', refreshInterval: 20, autoLocate: false }),
      )
      localStorage.setItem(
        'iett-prefs',
        JSON.stringify({
          onboardingCompleted: true,
          gpsConsent: 'denied',
          gpsConsentRev: 2,
          mockLocation: [41.019553, 29.00823],
        }),
      )
      // Record ONLY requests dispatched after revocation/origin switch
      requestedUrls.length = 0

      // 4. Positively click Search Area BEFORE next animation frame while map center is still fix 1
      fireEvent.click(searchBtn)
      await new Promise((r) => setTimeout(r, 80))

      // ZERO post-revocation requests may ever reach endpoint B or carry fix 1 / fix 2 coords
      expect(requestedUrls.filter((u) => u.startsWith('https://b.example'))).toEqual([])
      expect(requestedUrls.some((u) => u.includes('41.0955') || u.includes('41.1655'))).toBe(false)
    } finally {
      flyToSpy.mockRestore()
    }
  })

  it('v2_import_cannot_restore_effectively_denied_origin_grant', async () => {
    // H2: Stored grant bound to A (rev 2) while effective endpoint is B (or invalid).
    // Importing a V2 backup pointing back to A must NOT reactivate the effectively denied grant.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://b.example', refreshInterval: 20, autoLocate: false }),
    )
    const rawStoredA = coercePrefs({
      onboardingCompleted: true,
      gpsConsent: 'granted',
      gpsConsentOrigin: 'https://a.example',
      gpsConsentGrantId: 'grant-a-old',
      gpsConsentRev: 2,
    })

    const v2BackToA = {
      _schemaVersion: 2,
      _app: 'iett-pwa',
      preferences: { homeCompactMode: true },
      settings: { apiBase: 'https://a.example', refreshInterval: 20, autoLocate: false },
    }

    // 1. Direct validator check
    const valRes = validateV2BackupPayload(v2BackToA, rawStoredA, coercePrefs)
    expect(valRes.ok).toBe(true)
    if (valRes.ok) {
      expect(valRes.coerced.gpsConsent).toBe('denied')
      expect(valRes.coerced.gpsConsentOrigin).toBeUndefined()
      expect(valRes.coerced.gpsConsentGrantId).toBeUndefined()
      expect(valRes.coerced.gpsConsentRev).toBe(3)
    }

    // 2. Same check when current endpoint is corrupted/invalid
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'javascript:alert(1)', refreshInterval: 20, autoLocate: false }),
    )
    const valCorruptRes = validateV2BackupPayload(v2BackToA, rawStoredA, coercePrefs)
    expect(valCorruptRes.ok).toBe(true)
    if (valCorruptRes.ok) {
      expect(valCorruptRes.coerced.gpsConsent).toBe('denied')
      expect(valCorruptRes.coerced.gpsConsentOrigin).toBeUndefined()
      expect(valCorruptRes.coerced.gpsConsentGrantId).toBeUndefined()
      expect(valCorruptRes.coerced.gpsConsentRev).toBe(3)
    }

    // 3. Hook-level importAllData check
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://b.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem('iett-prefs', JSON.stringify(rawStoredA))
    triggerAppResetSync()
    const { result } = renderHook(() => useUserPrefs())
    expect(result.current.prefs.gpsConsent).toBe('denied')

    const importRes = await act(async () =>
      result.current.importAllData(JSON.stringify(v2BackToA)),
    )
    expect(importRes.success).toBe(true)
    expect(result.current.prefs.gpsConsent).toBe('denied')
    const saved = JSON.parse(localStorage.getItem('iett-prefs') || '{}')
    expect(saved.gpsConsent).toBe('denied')
    expect(saved.gpsConsentOrigin).toBeUndefined()
    expect(saved.gpsConsentGrantId).toBeUndefined()
    expect(saved.gpsConsentRev).toBe(3)
  })

  it.each(['granted', 'pending'] as const)(
    'failed_prefs_erasure_blocks_gps_after_fresh_document (%s)',
    async (retainedConsent) => {
      // H3: Block ONLY removeItem('iett-prefs') during factory reset while retaining either
      // a valid origin-bound grant OR pending+onboardingCompleted preferences.
      // After simulating a fresh document reload (vi.resetModules), geolocation MUST stay blocked.
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ apiBase: 'https://a.example', refreshInterval: 20, autoLocate: false }),
      )
      localStorage.setItem(
        'iett-prefs',
        JSON.stringify(
          retainedConsent === 'granted'
            ? {
                onboardingCompleted: true,
                gpsConsent: 'granted',
                gpsConsentOrigin: 'https://a.example',
                gpsConsentGrantId: 'grant-a-1',
                gpsConsentRev: 1,
              }
            : {
                onboardingCompleted: true,
                gpsConsent: 'pending',
              },
        ),
      )

      const origRemove = Storage.prototype.removeItem
      const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
        this: Storage,
        key: string,
      ) {
        if (key === 'iett-prefs') {
          throw new DOMException('Quota/blocked', 'SecurityError')
        }
        return origRemove.call(this, key)
      })

      try {
        const report = await nukeAllAppData()
        expect(report.remainingKeys).toContain('iett-prefs')
        expect(localStorage.getItem(RESET_INCOMPLETE_KEY)).toBe('1')
        expect(localStorage.getItem(ONBOARDING_PENDING_KEY)).toBe('1')
      } finally {
        removeSpy.mockRestore()
      }

      // Simulate a brand-new document reload by resetting module singletons
      vi.resetModules()
      const geoSpy = vi.fn()
      const permSpy = vi.fn().mockResolvedValue({ state: 'granted' })
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: { getCurrentPosition: geoSpy },
      })
      Object.defineProperty(navigator, 'permissions', {
        configurable: true,
        value: { query: permSpy },
      })

      const freshFootprint = await import('@/utils/startupFootprint')
      freshFootprint.capturePreBootstrapFootprintForTest()
      const freshPrefsMod = await import('@/hooks/useUserPrefs')
      const freshLocMod = await import('@/hooks/useLocationManager')

      expect(freshPrefsMod.authorizeGpsDispatch(true, 'https://a.example', 1, 'grant-a-1')).toBe(false)

      const { result } = renderHook(() => freshLocMod.useLocationManager())
      await new Promise((r) => setTimeout(r, 60))

      expect(result.current.isGpsLocation).toBe(false)
      expect(geoSpy).not.toHaveBeenCalled()
      expect(permSpy).not.toHaveBeenCalled()
    },
  )

  it('legacy_unbound_grant_allows_explicit_reconsent', async () => {
    // H4: Upgrading user from master has { onboardingCompleted: true, gpsConsent: 'granted' }
    // with NO gpsConsentOrigin and NO gpsConsentGrantId. UI sees effective 'denied', and
    // clicking Allow in LocationConsentModal MUST succeed and persist a fresh bound grant.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://a.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ onboardingCompleted: true, gpsConsent: 'granted' }),
    )
    triggerAppResetSync()

    // Ordinary GPS dispatch remains strictly blocked for unbound legacy grant
    expect(authorizeGpsDispatch(true, 'https://a.example')).toBe(false)

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: PositionCallback) =>
          ok({ coords: { latitude: 41.05, longitude: 29.05 } } as GeolocationPosition),
        ),
      },
    })

    const { result: prefsHook } = renderHook(() => useUserPrefs())
    expect(prefsHook.current.prefs.gpsConsent).toBe('denied')

    const onConfirm = vi.fn((guard) => prefsHook.current.setGpsConsent('granted', guard))
    render(<LocationConsentModal onConfirm={onConfirm} onDismiss={vi.fn()} />)

    const allowBtn = screen.getByRole('button', {
      name: /GPS Konumumu Kullan|Use My GPS Location|Konum İzni Ver|Allow Location/i,
    })
    fireEvent.click(allowBtn)

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1)
    })
    expect(onConfirm.mock.results[0]?.value).toBe(true)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    const saved = JSON.parse(localStorage.getItem('iett-prefs') || '{}')
    expect(saved.gpsConsent).toBe('granted')
    expect(saved.gpsConsentOrigin).toBe('https://a.example')
    expect(typeof saved.gpsConsentGrantId).toBe('string')
    expect(saved.gpsConsentGrantId.length).toBeGreaterThan(4)
    expect(saved.gpsConsentRev).toBe(1)
    expect(
      authorizeGpsDispatch(true, 'https://a.example', saved.gpsConsentRev, saved.gpsConsentGrantId),
    ).toBe(true)
  })

  it('sibling_reset_regrant_rejects_old_callback_token_and_enrichment', async () => {
    // H5 + M1: Tab A starts geolocation + registers ephemeral map token + starts Nearby fetch
    // under rev 1, grantId 'grant-1' on https://a.example.
    // Tab B completes a clean factory reset and regrants GPS on the EXACT SAME origin
    // (which resets gpsConsentRev back to 1, but issues a new unique gpsConsentGrantId 'grant-2'!).
    // BEFORE any StorageEvent arrives, Tab A rejects old callback, old token, and enrichment!
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://a.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://a.example',
        gpsConsentGrantId: 'grant-tab-a-1',
        gpsConsentRev: 1,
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

    const oldToken = registerEphemeralMapCoords(41.0888, 29.0888, 'gps', {
      origin: 'https://a.example',
      consentRev: 1,
      grantId: 'grant-tab-a-1',
      resetGen: getResetGeneration(),
      consentGen: getConsentGeneration(),
    })
    expect(readEphemeralMapCoords(oldToken)).not.toBeNull()

    // Simulate Tab B performing clean factory reset + regrant on the EXACT SAME origin with rev 1
    localStorage.removeItem('iett-prefs')
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://a.example',
        gpsConsentGrantId: 'grant-tab-b-2',
        gpsConsentRev: 1,
      }),
    )

    // 1. Old geolocation callback is rejected synchronously (even though rev === 1 and origin === A!)
    deliverOldGeo({ coords: { latitude: 41.0888, longitude: 29.0888 } } as GeolocationPosition)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onRejected).toHaveBeenCalledTimes(1)

    // 2. Old ephemeral map token is rejected purely & synchronously
    expect(readEphemeralMapCoords(oldToken)).toBeNull()

    // 3. M1: Nearby route enrichment never sends GPS-derived stop IDs to endpoint B after revocation
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://a.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: 'https://a.example',
        gpsConsentGrantId: 'grant-enrich-1',
        gpsConsentRev: 1,
      }),
    )
    triggerAppResetSync()

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((ok: PositionCallback) =>
          ok({ coords: { latitude: 41.0911, longitude: 29.0911 } } as GeolocationPosition),
        ),
      },
    })

    let resolveNearbyA!: (res: Response) => void
    const fetchedUrls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        fetchedUrls.push(url)
        if (url.includes('/v1/stops/nearby')) {
          return new Promise<Response>((resolve) => {
            resolveNearbyA = resolve
          })
        }
        return Promise.resolve(
          new Response(JSON.stringify(['500T']), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        )
      }),
    )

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

    await waitFor(() => {
      expect(fetchedUrls.some((u) => u.startsWith('https://a.example/v1/stops/nearby'))).toBe(true)
    })

    // Persist revocation + endpoint B BEFORE endpoint A's nearby response resolves (no StorageEvent)
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://b.example', refreshInterval: 20, autoLocate: false }),
    )
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'denied',
        gpsConsentRev: 2,
      }),
    )

    await act(async () => {
      resolveNearbyA(
        new Response(
          JSON.stringify([
            {
              stop_code: 'NEAREST',
              stop_name: 'Private GPS Stop',
              latitude: 41.0911,
              longitude: 29.0911,
              distance_m: 42,
              district: 'Kadıköy',
              direction: 'Merkez',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      await new Promise((r) => setTimeout(r, 60))
    })

    // Endpoint B MUST NEVER receive /v1/stops/NEAREST/routes, and the stale stop MUST NOT be published
    expect(fetchedUrls.some((u) => u.includes('b.example'))).toBe(false)
    expect(fetchedUrls.some((u) => u.includes('/stops/NEAREST/routes'))).toBe(false)
    expect(screen.queryByText('Private GPS Stop')).not.toBeInTheDocument()
  })

  it('arac_transient_dispatch_guard_failure_exposes_retry', async () => {
    // M2: Fail ONLY the settings read at captcha dispatch while the subsequent origin check
    // succeeds. Overlay must NOT hang in booting; it must enter a retryable error state with role="alert".
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ apiBase: 'https://a.example', refreshInterval: 20, autoLocate: false }),
    )

    const origGetItem = Storage.prototype.getItem
    let settingsReadCount = 0
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === SETTINGS_KEY) {
        settingsReadCount += 1
        // Read 1: startFlow startDest -> ok; Read 2: fetchJson strict dispatch -> throw transient error;
        // Read 3+: catch isOriginCurrent & retry -> ok!
        if (settingsReadCount === 2) {
          throw new DOMException('Transient storage glitch', 'SecurityError')
        }
      }
      return origGetItem.call(this, key)
    })

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          captchaId: 'cap-1',
          captchaImageBase64: 'ZmFrZQ==',
          suggestedAnswer: null,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    try {
      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/arac/C-100']}>
            <Routes>
              <Route path="/arac/:kapino" element={<AracBusOverlayPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      // Overlay must surface a retryable role="alert" error (NOT remain stuck in booting)
      const alertEl = await waitFor(() => screen.getByRole('alert'))
      expect(alertEl).toBeInTheDocument()
      expect(fetchMock).not.toHaveBeenCalled()

      // Refresh button must be enabled so the user can retry cleanly
      const refreshBtn = screen.getByRole('button', { name: /Yenile|Refresh/i })
      expect(refreshBtn).not.toBeDisabled()
      fireEvent.click(refreshBtn)

      // Retry succeeds and shows manual captcha form with accessible aria-describedby
      const captchaInput = await waitFor(() =>
        screen.getByRole('textbox', { name: /Captcha/i }),
      )
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(captchaInput.getAttribute('aria-describedby')).toContain('arac-captcha-instruction')
    } finally {
      getItemSpy.mockRestore()
    }
  })

  it('a11y_picker_filters_expose_aria_pressed', () => {
    // Section 4: MapEntityPicker filter pills expose aria-pressed state to screen readers.
    render(
      <MapEntityPicker
        buses={[
          {
            kapino: 'C-100',
            route_code: '500T',
            route_name: 'Tuzla - Cevizlibağ',
            operator: 'IETT',
            latitude: 41.01,
            longitude: 29.01,
            speed: 20,
            last_seen: '10:00:00',
            direction: 'Tuzla',
            direction_letter: 'G',
            nearest_stop: '1001',
            stop_sequence: 1,
            plate: '34 ABC 01',
          },
        ]}
        stops={[
          {
            stop_code: '1001',
            stop_name: 'Kadıköy',
            latitude: 41.01,
            longitude: 29.01,
            distance_m: 100,
            district: 'Kadıköy',
            direction: 'Merkez',
          },
        ]}
        onSelectBus={vi.fn()}
        onSelectStop={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    const allBtn = screen.getByRole('button', { name: /Tümü|All/i })
    const stopsBtn = screen.getByRole('button', { name: /Duraklar|Stops/i })
    const busesBtn = screen.getByRole('button', { name: /Araçlar|Vehicles/i })

    expect(allBtn).toHaveAttribute('aria-pressed', 'true')
    expect(stopsBtn).toHaveAttribute('aria-pressed', 'false')
    expect(busesBtn).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(stopsBtn)
    expect(allBtn).toHaveAttribute('aria-pressed', 'false')
    expect(stopsBtn).toHaveAttribute('aria-pressed', 'true')
    expect(busesBtn).toHaveAttribute('aria-pressed', 'false')
  })
})
