import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as L from 'leaflet'
import Home from '@/pages/Home'
import MapPage from '@/pages/MapPage'
import NearbyPage from '@/pages/NearbyPage'
import AracBusOverlayPage from '@/pages/AracBusOverlayPage'
import MapEntityPicker from '@/components/MapEntityPicker'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { nukeAllAppData } from '@/utils/nukeAppData'
import { startGuardedGeolocation } from '@/utils/geolocationGuard'
import { SETTINGS_KEY } from '@/utils/settings'
import { triggerAppResetSync } from '@/utils/appResetBus'

function createTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  })
}

function makeGeoPos(lat: number, lon: number): GeolocationPosition {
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

describe('v0.5.1 Astra R15 Hardening Regressions', () => {
  const originalGeolocation = navigator.geolocation
  const originalPermissions = navigator.permissions
  const originalFetch = globalThis.fetch
  const originalMatchMedia = window.matchMedia

  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    triggerAppResetSync()
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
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
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeolocation,
    })
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: originalPermissions,
    })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: originalMatchMedia,
    })
    globalThis.fetch = originalFetch
  })

  // HIGH-1a: Home GPS-derived rows NEVER fall back to page origin after a network failure at origin A
  it('home_gps_rows_never_fallback_after_network_failure', async () => {
    const originA = 'https://a.example'
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: originA }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: originA,
        gpsConsentGrantId: 'grant-home-1',
        gpsConsentRev: 1,
      }),
    )
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGeoPos(41.0911, 29.0922))
        }),
      },
    })

    const requestedUrls: string[] = []
    const requestedInits: Array<{ url: string; redirect?: RequestRedirect }> = []
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      requestedUrls.push(url)
      requestedInits.push({ url, redirect: init?.redirect })
      if (url.includes('/v1/stops/nearby')) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                stop_code: 'GPS9001',
                stop_name: 'Secret GPS Stop',
                latitude: 41.0911,
                longitude: 29.0922,
                distance_m: 35,
                direction: null,
                district: 'Kadikoy',
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        )
      }
      if (url.startsWith(originA) && (url.includes('/v1/stops/GPS9001/arrivals') || url.includes('/v1/stops/GPS9001'))) {
        // Simulate network failure at authorized origin A
        return Promise.reject(new TypeError('Failed to fetch'))
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    })

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Secret GPS Stop')).toBeInTheDocument()
    })

    await waitFor(() => {
      expect(requestedUrls.some((u) => u.startsWith(originA) && u.includes('/v1/stops/GPS9001/arrivals'))).toBe(true)
      expect(requestedUrls.some((u) => u.startsWith(originA) && u.endsWith('/v1/stops/GPS9001'))).toBe(true)
    })

    // Give any potential fallback retry time to fire
    await new Promise((r) => setTimeout(r, 80))

    // ZERO requests containing the GPS-derived stop ID may ever fall back to page origin
    const leakedToPageOrigin = requestedUrls.filter(
      (u) => u.includes('GPS9001') && !u.startsWith(originA),
    )
    expect(leakedToPageOrigin).toEqual([])

    // All GPS-derived stop requests MUST enforce redirect: 'error'
    for (const entry of requestedInits.filter((r) => r.url.includes('GPS9001'))) {
      expect(entry.redirect).toBe('error')
    }
  })

  // HIGH-1b: Home GPS arrivals polling rejects unnotified revocation or destination change
  it('home_gps_arrivals_polling_rejects_revoked_or_changed_destination', async () => {
    const originA = 'https://a.example'
    const originB = 'https://b.example'
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: originA }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: originA,
        gpsConsentGrantId: 'grant-home-2',
        gpsConsentRev: 1,
      }),
    )
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGeoPos(41.0911, 29.0922))
        }),
      },
    })

    const requestedUrls: string[] = []
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      requestedUrls.push(url)
      if (url.includes('/v1/stops/nearby')) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                stop_code: 'GPS9002',
                stop_name: 'Polled GPS Stop',
                latitude: 41.0911,
                longitude: 29.0922,
                distance_m: 40,
                direction: 'Kadikoy',
                district: 'Kadikoy',
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        )
      }
      if (url.includes('/v1/stops/GPS9002/arrivals')) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              { route_code: '500T', eta_minutes: 4, eta_raw: '4 dk', destination: 'Tuzla' },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        )
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    })

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Polled GPS Stop')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.startsWith(originA) && u.includes('/v1/stops/GPS9002/arrivals'))).toBe(true)
    })

    // Query cache MUST isolate GPS-derived stop arrivals under ['arrivals', 'gps', ...]
    const gpsQueries = qc.getQueryCache().findAll({ queryKey: ['arrivals', 'gps', 'GPS9002'] })
    expect(gpsQueries.length).toBeGreaterThan(0)
    const plainQueries = qc.getQueryCache().findAll({ queryKey: ['arrivals', 'GPS9002'] })
    expect(plainQueries.length).toBe(0)

    // Silently change endpoint to B and revoke consent WITHOUT firing StorageEvent
    requestedUrls.length = 0
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: originB }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'denied',
        gpsConsentRev: 2,
      }),
    )

    // Trigger an explicit refetch of all queries (simulating polling tick before StorageEvent)
    await act(async () => {
      await qc.refetchQueries()
    })

    // ZERO requests may leak GPS9002 to originB or originA after revocation
    expect(requestedUrls.filter((u) => u.includes('GPS9002'))).toEqual([])
  })

  // HIGH-2: Real Leaflet 1.9.4 animated GPS flyTo settles via moveend (even when _flyToFrame remains populated)
  it('animated_gps_flight_completion_allows_authorized_area_search', async () => {
    const originA = 'https://a.example'
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: originA }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: originA,
        gpsConsentGrantId: 'grant-map-r15',
        gpsConsentRev: 1,
      }),
    )

    const targetLat = 41.0955
    const targetLon = 29.0955

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGeoPos(targetLat, targetLon))
        }),
      },
    })

    const requestedUrls: string[] = []
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      requestedUrls.push(url)
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    })

    // Simulate real Leaflet 1.9.4 animated flyTo completion: _flyToFrame stays populated AFTER moveend!
    const flyToSpy = vi.spyOn(L.Map.prototype, 'flyTo').mockImplementation(function (
      this: L.Map,
      center: L.LatLngExpression,
      zoom?: number,
    ) {
      const target = L.latLng(center)
      ;(this as unknown as { _flyToFrame: number })._flyToFrame = 777
      window.setTimeout(() => {
        // Real Leaflet 1.9.4 calls _move(target, zoom)._moveEnd(true) WITHOUT clearing _flyToFrame
        ;(this as unknown as { _flyToFrame: number })._flyToFrame = 777
        this.setView(target, zoom ?? 15, { animate: false })
        ;(this as unknown as { _flyToFrame: number })._flyToFrame = 777
      }, 25)
      return this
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

      // Wait for animated flight to complete via moveend and enable Search Area button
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

      requestedUrls.length = 0
      fireEvent.click(searchBtn)

      // Authorized area search MUST dispatch to originA after animated flight settles
      await waitFor(() => {
        expect(
          requestedUrls.some(
            (u) =>
              u.startsWith(originA) &&
              u.includes('/v1/stops/nearby') &&
              u.includes('limit=1000'),
          ),
        ).toBe(true)
      })
    } finally {
      flyToSpy.mockRestore()
    }
  })

  // MEDIUM-1: Explicit re-consent succeeds after a partial reset removes iett-prefs while iett-reset-incomplete stays set
  it('partial_reset_with_missing_prefs_allows_explicit_reconsent', async () => {
    const originA = 'https://a.example'
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: originA }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: originA,
        gpsConsentGrantId: 'old-grant',
        gpsConsentRev: 3,
      }),
    )
    localStorage.setItem('iett_favorites', JSON.stringify([{ kind: 'stop', dcode: '1001', name: 'Test' }]))

    // Partial reset: iett-prefs deletes cleanly, ONLY iett_favorites fails to delete -> iett-reset-incomplete remains set
    const origRemove = Storage.prototype.removeItem
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === 'iett_favorites') {
        throw new Error('Quota/permission error removing favorites')
      }
      return origRemove.call(this, key)
    })

    const report = await nukeAllAppData()
    removeSpy.mockRestore()

    expect(report.ok).toBe(false)
    expect(localStorage.getItem('iett-prefs')).toBeNull()
    expect(localStorage.getItem('iett-reset-incomplete')).toBe('1')

    // Re-point settings to originA and simulate explicit user re-consent
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: originA }))
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGeoPos(41.0555, 29.0555))
        }),
      },
    })

    const { result } = renderHook(() => useUserPrefs())
    // Fail-closed effective state before explicit re-consent
    expect(result.current.prefs.gpsConsent).toBe('denied')

    let commitOk = false
    await new Promise<void>((resolve, reject) => {
      startGuardedGeolocation({
        mode: 'reconsent',
        onSuccess: (_pos, guard) => {
          act(() => {
            commitOk = result.current.setGpsConsent('granted', guard)
          })
          resolve()
        },
        onError: () => reject(new Error('Expected geolocation success')),
        onRejected: () => reject(new Error('Expected re-consent not to be rejected')),
      })
    })

    expect(commitOk).toBe(true)
    expect(result.current.prefs.gpsConsent).toBe('granted')
    expect(result.current.prefs.gpsConsentOrigin).toBe(originA)
    expect(result.current.prefs.gpsConsentGrantId).toBeTruthy()
    expect(localStorage.getItem('iett-reset-incomplete')).toBeNull()
  })

  // MEDIUM-2a: Nearby post-response transient storage read failure transitions to retryable error instead of hanging in loading
  it('nearby_post_response_storage_error_exposes_retry', async () => {
    const originA = 'https://a.example'
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: originA }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: originA,
        gpsConsentGrantId: 'grant-nearby-r15',
        gpsConsentRev: 1,
      }),
    )
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGeoPos(41.0611, 29.0622))
        }),
      },
    })

    const origGetItem = Storage.prototype.getItem
    let failNextPrefsRead = false
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (failNextPrefsRead && key === 'iett-prefs') {
        failNextPrefsRead = false
        throw new Error('Transient storage failure')
      }
      return origGetItem.call(this, key)
    })

    let resolveNearby!: (resp: Response) => void
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/v1/stops/nearby')) {
        return new Promise<Response>((resolve) => {
          resolveNearby = resolve
        })
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    })

    try {
      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/nearby']}>
            <NearbyPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      await waitFor(() => {
        expect(resolveNearby).toBeDefined()
      })

      // Inject single transient storage read failure right before resolving the nearby response
      failNextPrefsRead = true
      await act(async () => {
        resolveNearby(
          new Response(
            JSON.stringify([
              {
                stop_code: 'NB555',
                stop_name: 'Transient Guard Stop',
                latitude: 41.0611,
                longitude: 29.0622,
                distance_m: 120,
                direction: null,
                district: null,
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        )
      })

      // Page MUST show retryable error alert instead of hanging forever on "Yükleniyor..."
      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeInTheDocument()
      })
      expect(screen.getByRole('button', { name: /Tekrar Dene|Retry/i })).toBeInTheDocument()
      expect(screen.queryByText('Transient Guard Stop')).not.toBeInTheDocument()
    } finally {
      getItemSpy.mockRestore()
    }
  })

  // MEDIUM-2b: Error-state Nearby picker override preserves GPS grantId so a reset+regrant invalidates it
  it('nearby_error_picker_preserves_gps_grant_identity', async () => {
    const originA = 'https://a.example'
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: originA }))
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: originA,
        gpsConsentGrantId: 'grant-err-1',
        gpsConsentRev: 1,
      }),
    )
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) => {
          success(makeGeoPos(41.0711, 29.0722))
        }),
      },
    })

    let failNearby = true
    const requestedUrls: string[] = []
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      requestedUrls.push(url)
      if (url.includes('/v1/stops/nearby') && failNearby) {
        return Promise.resolve(new Response('Server Error', { status: 500 }))
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    })

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/nearby']}>
          <NearbyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Wait for error phase
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument()
    })

    // Open location picker from error phase and confirm the unchanged GPS coordinates
    fireEvent.click(screen.getByRole('button', { name: /Haritadan Seç|Pick from Map/i }))
    const confirmBtn = await waitFor(() =>
      screen.getByRole('button', { name: /Bu Noktayı Seç|Select This Point|Bu Konumu Kullan|Use This Location/i }),
    )
    failNearby = false
    requestedUrls.length = 0
    fireEvent.click(confirmBtn)
    // Click Retry with the unchanged GPS override active: ONLY succeeds if grantId was preserved
    fireEvent.click(screen.getByRole('button', { name: /Tekrar Dene|Retry/i }))

    // With grant-err-1 preserved on the override, the request succeeds against originA
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.startsWith(originA) && u.includes('lat=41.0711'))).toBe(true)
    })

    // Now simulate same-origin reset + regrant (different grantId, same rev=1!) without StorageEvent
    requestedUrls.length = 0
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        onboardingCompleted: true,
        gpsConsent: 'granted',
        gpsConsentOrigin: originA,
        gpsConsentGrantId: 'grant-err-2',
        gpsConsentRev: 1,
      }),
    )

    // Re-opening and confirming the error/done picker or refreshing MUST NOT dispatch old grant-err-1 coords
    await new Promise((r) => setTimeout(r, 60))
    expect(requestedUrls.filter((u) => u.includes('lat=41.0711'))).toEqual([])
  })

  // Section 4 Accessibility: MapEntityPicker route contrast & AracBusOverlayPage captcha validation semantics
  it('accessibility_route_contrast_and_arac_captcha_semantics', async () => {
    // 1. MapEntityPicker route badge uses WCAG-compliant light/dark brand text contrast
    const { unmount } = render(
      <MapEntityPicker
        stops={[]}
        buses={[
          {
            kapino: 'C-466',
            plate: '34 HO 1001',
            latitude: 41.01,
            longitude: 29.01,
            speed: 25,
            last_seen: '10:00:00',
            route_code: '500T',
            route_name: 'Tuzla - Cevizlibag',
            direction: 'Cevizlibag',
            direction_letter: 'G',
            operator: null,
            nearest_stop: null,
            stop_sequence: null,
          },
        ]}
        onSelectStop={() => {}}
        onSelectBus={() => {}}
        onClose={() => {}}
      />,
    )
    const routeBadge = screen.getByText('500T')
    expect(routeBadge.className).toContain('text-brand-700')
    expect(routeBadge.className).toContain('dark:text-brand-400')
    unmount()

    // 2. AracBusOverlayPage: automatic OCR fallback warning does NOT mark captcha input aria-invalid;
    //    empty submit validation error DOES mark aria-invalid="true" and input has required + visible focus ring.
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/v1/arac/session/captcha')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              captchaId: 'cap-1',
              captchaImageBase64: 'AAAA',
              suggestedAnswer: null,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        )
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }))
    })

    const qc = createTestClient()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/arac/C-466']}>
          <Routes>
            <Route path="/arac/:kapino" element={<AracBusOverlayPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const input = await waitFor(() => screen.getByRole('textbox'))
    expect(input).toHaveAttribute('required')
    expect(input).toHaveAttribute('aria-required', 'true')
    // Auto-OCR fallback warning (when suggestedAnswer is null) must NOT mark user input invalid
    expect(input).toHaveAttribute('aria-invalid', 'false')
    expect(input.className).toContain('focus-visible:ring-2')
    expect(input.className).not.toContain('focus:border-primary')

    // Submitting empty answer sets validation error -> aria-invalid="true"
    fireEvent.click(screen.getByRole('button', { name: /Oturumu Aç|Login/i }))
    await waitFor(() => {
      expect(input).toHaveAttribute('aria-invalid', 'true')
    })

    // Typing clears aria-invalid back to false
    fireEvent.change(input, { target: { value: 'AB12' } })
    expect(input).toHaveAttribute('aria-invalid', 'false')
  })
})
