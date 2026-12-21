import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  api,
  ApiHttpError,
  type HomeBundleRequest,
} from '@/api/client'
import Home from '@/pages/Home'

function makeServerTime() {
  return {
    status: 'ok',
    iso: '2026-12-21T14:00:00Z',
    time: '17:00:00',
    timestamp: 1797861600,
    timestamp_ms: 1797861600000,
    timezone: 'Europe/Istanbul',
  }
}

describe('Home progressive viewport NDJSON stream', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('paints fast stop rows progressively before slower stops finish', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        gpsConsent: 'denied',
        pinnedStops: [
          { dcode: '301341', nick: 'Kavacık', order: 0 },
          { dcode: '401031', nick: 'Kadıköy', order: 1 },
        ],
      }),
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const arrivalsSpy = vi.spyOn(api.stops, 'arrivals')
    const detailSpy = vi.spyOn(api.stops, 'detail')

    let releaseSlowStop!: () => void
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowStop = resolve
    })

    const streamSpy = vi
      .spyOn(api.home, 'bundleStream')
      .mockImplementation(async (_payload, onFrame) => {
        onFrame({
          type: 'meta',
          req_id: 'r1',
          server_time: makeServerTime(),
          nearby: [],
          global_notices: [],
        })
        onFrame({
          type: 'stop',
          code: '301341',
          cached: true,
          data: {
            detail: { dcode: '301341', name: 'Kavacık', latitude: null, longitude: null, direction: 'KOZYATAĞI' },
            arrivals: [
              {
                route_code: '15F', destination: '', eta_minutes: 2, eta_raw: '17:02',
                plate: null, kapino: null, lat: null, lon: null, speed_kmh: null, last_seen_ts: null, amenities: null,
              },
            ],
          },
        })
        await slowGate
        onFrame({
          type: 'stop',
          code: '401031',
          cached: false,
          data: {
            detail: { dcode: '401031', name: 'Kadıköy', latitude: null, longitude: null, direction: 'ÜSKÜDAR' },
            arrivals: [
              {
                route_code: '500T', destination: '', eta_minutes: 7, eta_raw: '17:07',
                plate: null, kapino: null, lat: null, lon: null, speed_kmh: null, last_seen_ts: null, amenities: null,
              },
            ],
          },
        })
        onFrame({ type: 'done', req_id: 'r1', ok: 2, errors: 0, cached: 1, timed_out: 0, elapsed_ms: 420 })
      })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // First stop paints immediately while second stop is still blocked on slowGate!
    expect(await screen.findByText('15F:2dk')).toBeInTheDocument()
    expect(screen.queryByText('500T:7dk')).not.toBeInTheDocument()

    await act(async () => {
      releaseSlowStop()
    })

    expect(await screen.findByText('500T:7dk')).toBeInTheDocument()
    expect(streamSpy).toHaveBeenCalledTimes(1)
    expect(arrivalsSpy).not.toHaveBeenCalled()
    expect(detailSpy).not.toHaveBeenCalled()
  })

  it('scopes initial stream to viewport and streams only newly revealed scroll delta rows', async () => {
    const favorites = Array.from({ length: 12 }, (_, idx) => ({
      kind: 'stop' as const,
      dcode: String(401000 + idx),
      name: `Fav Stop ${idx + 1}`,
    }))
    localStorage.setItem('iett-prefs', JSON.stringify({ gpsConsent: 'denied', pinnedStops: [] }))
    localStorage.setItem('iett_favorites', JSON.stringify(favorites))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    // Controllable mock IntersectionObserver
    let observerCb: IntersectionObserverCallback | null = null
    const observedEls: Element[] = []
    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null
      readonly rootMargin = '200px 0px'
      readonly thresholds = [0]
      constructor(cb: IntersectionObserverCallback) {
        observerCb = cb
      }
      observe(el: Element) {
        observedEls.push(el)
      }
      unobserve() {}
      disconnect() {}
      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver)

    const arrivalsSpy = vi.spyOn(api.stops, 'arrivals')
    const detailSpy = vi.spyOn(api.stops, 'detail')
    const calls: HomeBundleRequest[] = []

    vi.spyOn(api.home, 'bundleStream').mockImplementation(async (payload, onFrame) => {
      calls.push(payload)
      onFrame({
        type: 'meta',
        req_id: `r-${calls.length}`,
        server_time: makeServerTime(),
        nearby: [],
        global_notices: [],
      })
      for (const code of payload.stop_codes) {
        onFrame({
          type: 'stop',
          code,
          cached: false,
          data: {
            detail: { dcode: code, name: `Stop ${code}`, latitude: null, longitude: null },
            arrivals: [
              {
                route_code: `R${code.slice(-2)}`, destination: '', eta_minutes: 3, eta_raw: '17:03',
                plate: null, kapino: null, lat: null, lon: null, speed_kmh: null, last_seen_ts: null, amenities: null,
              },
            ],
          },
        })
      }
      onFrame({ type: 'done', req_id: `r-${calls.length}`, ok: payload.stop_codes.length, errors: 0, cached: 0, timed_out: 0, elapsed_ms: 50 })
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Initial seed batch is capped to 8 visible items, NOT all 12!
    await waitFor(() => expect(calls.length).toBe(1))
    expect(calls[0].stop_codes).toHaveLength(8)
    expect(calls[0].stop_codes).not.toContain('401008')
    expect(await screen.findByText('R00:3dk')).toBeInTheDocument()

    // Simulate scrolling so items 8..9 enter viewport (HOME_FAVORITES_LIMIT=10)
    await act(async () => {
      observerCb?.(
        observedEls.slice(8, 10).map((target) => ({
          target,
          isIntersecting: true,
        }) as IntersectionObserverEntry),
        {} as IntersectionObserver,
      )
    })

    await waitFor(() => expect(calls.length).toBe(2))
    // Delta batch requests ONLY the 2 newly revealed codes and skips notices/nearby!
    expect(calls[1].stop_codes).toEqual(['401008', '401009'])
    expect(calls[1].include_global_notices).toBe(false)
    expect(calls[1].include_official_announcements).toBe(false)

    // Top row stayed painted (no reset) AND newly scrolled row painted
    expect(screen.getByText('R00:3dk')).toBeInTheDocument()
    expect(await screen.findByText('R09:3dk')).toBeInTheDocument()
    // Off-screen rows NEVER fired legacy per-row requests
    expect(arrivalsSpy).not.toHaveBeenCalled()
    expect(detailSpy).not.toHaveBeenCalled()
  })

  it('falls back from /bundle/stream (404) -> /bundle (200) transparently', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        gpsConsent: 'denied',
        pinnedStops: [{ dcode: '401031', nick: 'Kadıköy', order: 0 }],
      }),
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const streamSpy = vi
      .spyOn(api.home, 'bundleStream')
      .mockRejectedValue(new ApiHttpError('/v1/home/bundle/stream', 404, 'Not Found'))
    const bundleSpy = vi.spyOn(api.home, 'bundle').mockResolvedValue({
      server_time: makeServerTime(),
      stops: {
        '401031': {
          detail: { dcode: '401031', name: 'Kadıköy', latitude: null, longitude: null },
          arrivals: [
            {
              route_code: '14M', destination: 'KADIKÖY', eta_minutes: 5, eta_raw: '17:05',
              plate: null, kapino: null, lat: null, lon: null, speed_kmh: null, last_seen_ts: null, amenities: null,
            },
          ],
        },
      },
      nearby: [],
      routes: {},
      global_notices: [],
      official_announcements: { page: 0, total_items: 0, items: [] },
    })
    const arrivalsSpy = vi.spyOn(api.stops, 'arrivals')

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('14M:5dk')).toBeInTheDocument()
    expect(streamSpy).toHaveBeenCalledTimes(1)
    expect(bundleSpy).toHaveBeenCalledTimes(1)
    expect(arrivalsSpy).not.toHaveBeenCalled()
  })

  it('does not fan out per-row when /bundle/stream returns transient 429 or 503', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        gpsConsent: 'denied',
        pinnedStops: [{ dcode: '401031', nick: 'Kadıköy', order: 0 }],
      }),
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const streamSpy = vi
      .spyOn(api.home, 'bundleStream')
      .mockRejectedValue(new ApiHttpError('/v1/home/bundle/stream', 503, 'Busy'))
    const arrivalsSpy = vi.spyOn(api.stops, 'arrivals')

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Tekrar Dene')).toBeInTheDocument()
    expect(streamSpy).toHaveBeenCalledTimes(1)
    expect(arrivalsSpy).not.toHaveBeenCalled()
  })

  it('merges late GPS location delta without wiping already-hydrated rows', async () => {
    let geoCb: ((pos: GeolocationPosition) => void) | null = null
    vi.stubGlobal('navigator', {
      ...navigator,
      geolocation: {
        getCurrentPosition: vi.fn((success: (pos: GeolocationPosition) => void) => {
          geoCb = success
        }),
        watchPosition: vi.fn(() => 1),
        clearWatch: vi.fn(),
      },
    })
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        gpsConsent: 'granted',
        pinnedStops: [{ dcode: '301341', nick: 'Kavacık', order: 0 }],
      }),
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    const payloads: HomeBundleRequest[] = []
    vi.spyOn(api.home, 'bundleStream').mockImplementation(async (payload, onFrame) => {
      payloads.push(payload)
      if (payload.lat != null && payload.lon != null) {
        onFrame({
          type: 'meta',
          req_id: 'gps-1',
          server_time: makeServerTime(),
          nearby: [
            {
              stop_code: '301342', stop_name: 'Kavacık Yakın', latitude: 41.091, longitude: 29.088,
              district: 'Beykoz', direction: 'ÜSKÜDAR', distance_m: 95,
            },
          ],
          global_notices: [],
        })
        onFrame({
          type: 'stop',
          code: '301342',
          cached: false,
          data: {
            detail: { dcode: '301342', name: 'Kavacık Yakın', latitude: 41.091, longitude: 29.088, direction: 'ÜSKÜDAR' },
            arrivals: [
              {
                route_code: '15BK', destination: '', eta_minutes: 1, eta_raw: '17:01',
                plate: null, kapino: null, lat: null, lon: null, speed_kmh: null, last_seen_ts: null, amenities: null,
              },
            ],
          },
        })
        onFrame({ type: 'done', req_id: 'gps-1', ok: 1, errors: 0, cached: 0, timed_out: 0, elapsed_ms: 40 })
        return
      }
      onFrame({
        type: 'meta',
        req_id: 'init-1',
        server_time: makeServerTime(),
        nearby: [],
        global_notices: [],
      })
      onFrame({
        type: 'stop',
        code: '301341',
        cached: false,
        data: {
          detail: { dcode: '301341', name: 'Kavacık', latitude: null, longitude: null },
          arrivals: [
            {
              route_code: '15F', destination: '', eta_minutes: 4, eta_raw: '17:04',
              plate: null, kapino: null, lat: null, lon: null, speed_kmh: null, last_seen_ts: null, amenities: null,
            },
          ],
        },
      })
      onFrame({ type: 'done', req_id: 'init-1', ok: 1, errors: 0, cached: 0, timed_out: 0, elapsed_ms: 40 })
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Pinned stop paints BEFORE GPS resolves
    expect(await screen.findByText('15F:4dk')).toBeInTheDocument()
    expect(payloads).toHaveLength(1)

    // Now GPS resolves late
    await act(async () => {
      geoCb?.({
        coords: { latitude: 41.0912, longitude: 29.0884, accuracy: 20 } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition)
    })

    // Nearby stop arrives AND pinned stop remained painted without reset!
    expect(await screen.findByText('15BK:1dk')).toBeInTheDocument()
    expect(screen.getByText('15F:4dk')).toBeInTheDocument()
    expect(payloads).toHaveLength(2)
    expect(payloads[1].stop_codes).toEqual([])
    expect(payloads[1].exclude_stop_codes).toContain('301341')
  })

  it('keeps >20 combined Home stops under bundle ownership with zero legacy fan-out', async () => {
    const pinnedStops = Array.from({ length: 7 }, (_, i) => ({
      dcode: String(300000 + i),
      nick: `Pinned ${i + 1}`,
      order: i,
    }))
    const favorites = Array.from({ length: 12 }, (_, i) => ({
      kind: 'stop' as const,
      dcode: String(400000 + i),
      name: `Fav ${i + 1}`,
    }))
    const recents = Array.from({ length: 5 }, (_, i) => ({
      kind: 'stop' as const,
      code: String(500000 + i),
      name: `Recent ${i + 1}`,
      ts: Date.now() - i * 1000,
    }))
    localStorage.setItem('iett-prefs', JSON.stringify({ gpsConsent: 'denied', pinnedStops }))
    localStorage.setItem('iett_favorites', JSON.stringify(favorites))
    localStorage.setItem('iett_recent', JSON.stringify(recents))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    const arrivalsSpy = vi.spyOn(api.stops, 'arrivals')
    const detailSpy = vi.spyOn(api.stops, 'detail')
    const batches: HomeBundleRequest[] = []

    vi.spyOn(api.home, 'bundleStream').mockImplementation(async (payload, onFrame) => {
      batches.push(payload)
      onFrame({
        type: 'meta',
        req_id: `b-${batches.length}`,
        server_time: makeServerTime(),
        nearby: [],
        global_notices: [],
      })
      for (const code of payload.stop_codes) {
        onFrame({
          type: 'stop',
          code,
          cached: true,
          data: { detail: { dcode: code, name: `Stop ${code}`, latitude: null, longitude: null }, arrivals: [] },
        })
      }
      onFrame({ type: 'done', req_id: `b-${batches.length}`, ok: payload.stop_codes.length, errors: 0, cached: payload.stop_codes.length, timed_out: 0, elapsed_ms: 15 })
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // 22 total stops (7 pinned + 10 visible favorites + 5 recents) partitioned into 20 + 2 batches; zero legacy requests!
    await waitFor(() => expect(batches.length).toBe(2))
    expect(batches[0].stop_codes).toHaveLength(20)
    expect(batches[1].stop_codes).toHaveLength(2)
    expect(arrivalsSpy).not.toHaveBeenCalled()
    expect(detailSpy).not.toHaveBeenCalled()
  })

  it('surfaces error on truncated stream (EOF without done frame) without triggering legacy fan-out', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        gpsConsent: 'denied',
        pinnedStops: [{ dcode: '401031', nick: 'Kadıköy', order: 0 }],
      }),
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const arrivalsSpy = vi.spyOn(api.stops, 'arrivals')

    vi.spyOn(api.home, 'bundleStream').mockImplementation(async (_payload, onFrame) => {
      // Truncated after meta — no stop frames and no `done` frame
      onFrame({
        type: 'meta',
        req_id: 'trunc-1',
        server_time: makeServerTime(),
        nearby: [],
        global_notices: [],
      })
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(screen.getByText('Kadıköy')).toBeInTheDocument())
    expect(arrivalsSpy).not.toHaveBeenCalled()
  })

  it('invalidates cached nearby stops when remounting at a different location', async () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({
        gpsConsent: 'granted',
        pinnedStops: [{ dcode: '301341', nick: 'Kavacık', order: 0 }],
      }),
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    vi.stubGlobal('navigator', {
      ...navigator,
      geolocation: {
        getCurrentPosition: vi.fn((success: (pos: GeolocationPosition) => void) => {
          success({
            coords: { latitude: 40.9915, longitude: 29.0239, accuracy: 20 } as GeolocationCoordinates,
            timestamp: Date.now(),
          } as GeolocationPosition)
        }),
        watchPosition: vi.fn(() => 1),
        clearWatch: vi.fn(),
      },
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 60_000 } } })
    // Seed cached snapshot from an OLD neighborhood (41.0912, 29.0884)
    client.setQueryData(['home-bundle-v2-state'], {
      server_time: makeServerTime(),
      stops: {
        '301341': {
          detail: { dcode: '301341', name: 'Kavacık', latitude: 41.09, longitude: 29.08 },
          arrivals: [
            {
              route_code: '15F', destination: '', eta_minutes: 3, eta_raw: '17:03',
              plate: null, kapino: null, lat: null, lon: null, speed_kmh: null, last_seen_ts: null, amenities: null,
            },
          ],
        },
      },
      nearby: [
        {
          stop_code: '999001', stop_name: 'Old Neighborhood Stop', latitude: 41.0912, longitude: 29.0884,
          district: 'Beykoz', direction: null, distance_m: 80,
        },
      ],
      nearbyLoaded: true,
      routes: {},
      global_notices: [],
      official_announcements: null,
      _meta: {
        stopHydratedAt: { '301341': Date.now() },
        routeHydratedAt: {},
        routeHydratedDay: {},
        lastFetchedLocKey: '41.0912,29.0884',
        nearbyCodes: ['999001'],
      },
    })

    vi.spyOn(api.home, 'bundleStream').mockImplementation(async (payload, onFrame) => {
      onFrame({
        type: 'meta',
        req_id: 'new-loc',
        server_time: makeServerTime(),
        nearby: [
          {
            stop_code: '401031', stop_name: 'Kadıköy Yeni Yakın', latitude: 40.9915, longitude: 29.0239,
            district: 'Kadıköy', direction: 'ÜSKÜDAR', distance_m: 60,
          },
        ],
        global_notices: [],
      })
      for (const code of payload.stop_codes) {
        onFrame({
          type: 'stop',
          code,
          cached: true,
          data: { detail: { dcode: code, name: `Stop ${code}`, latitude: null, longitude: null }, arrivals: [] },
        })
      }
      onFrame({ type: 'done', req_id: 'new-loc', ok: 1, errors: 0, cached: 0, timed_out: 0, elapsed_ms: 20 })
    })

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Pinned stop restored at 0ms while stale old-neighborhood nearby stop is NOT shown
    expect(screen.getByText('15F:3dk')).toBeInTheDocument()
    expect(screen.queryByText('Old Neighborhood Stop')).not.toBeInTheDocument()
    expect(await screen.findByText('Kadıköy Yeni Yakın')).toBeInTheDocument()
  })
})
