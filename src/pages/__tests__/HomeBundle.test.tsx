import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiHttpError, type HomeBundleResponse } from '@/api/client'
import Home from '@/pages/Home'

describe('Home bundle fallback & errors', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  function renderWithUnsupportedBundle(status: number) {
    localStorage.setItem('iett-prefs', JSON.stringify({
      gpsConsent: 'denied', pinnedStops: [{ dcode: '401031', nick: 'Home', order: 0 }],
    }))
    const fetch = vi.fn().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', fetch)
    vi.spyOn(api.home, 'bundleStream').mockRejectedValue(
      new ApiHttpError('/v1/home/bundle/stream', status === 429 || status === 503 ? 404 : status, ''),
    )
    const bundle = vi.spyOn(api.home, 'bundle').mockRejectedValue(new ApiHttpError('/v1/home/bundle', status, ''))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter><Home /></MemoryRouter>
      </QueryClientProvider>,
    )
    return { bundle, fetch }
  }

  it.each([404, 405, 501])('uses legacy stop data on older servers returning HTTP %i', async (status) => {
    const arrivals = vi.spyOn(api.stops, 'arrivals').mockResolvedValue({ data: [], headers: new Headers() })
    const { bundle } = renderWithUnsupportedBundle(status)
    await waitFor(() => expect(arrivals).toHaveBeenCalledTimes(1))
    expect(arrivals.mock.calls[0][0]).toBe('401031')
    expect(bundle).toHaveBeenCalledTimes(1)
  })

  it.each([429, 503])('does not fan out row requests on transient HTTP %i', async (status) => {
    const { bundle, fetch } = renderWithUnsupportedBundle(status)
    expect(await screen.findByText('Tekrar Dene')).toBeInTheDocument()
    expect(bundle).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls.filter(([url]) => String(url).includes('/v1/'))).toHaveLength(0)
  })

  it('does not fan out row requests while the bundle is loading', async () => {
    localStorage.setItem('iett-prefs', JSON.stringify({
      gpsConsent: 'denied', pinnedStops: [{ dcode: '401031', nick: 'Home', order: 0 }],
    }))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const arrivals = vi.spyOn(api.stops, 'arrivals')
    const detail = vi.spyOn(api.stops, 'detail')
    const bundleResponse: HomeBundleResponse = {
      server_time: {
        status: 'ok', iso: '', time: '', timestamp: Date.now() / 1000, timezone: 'Europe/Istanbul',
      },
      stops: {
        '401031': { detail: { dcode: '401031', name: 'Home', latitude: null, longitude: null }, arrivals: [] },
      },
      nearby: [],
      routes: {},
      global_notices: [],
      official_announcements: { page: 0, total_items: 0, items: [] },
    }
    vi.spyOn(api.home, 'bundleStream').mockRejectedValue(new ApiHttpError('/v1/home/bundle/stream', 404, ''))
    const bundle = vi.spyOn(api.home, 'bundle').mockResolvedValue(bundleResponse)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter><Home /></MemoryRouter>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(bundle).toHaveBeenCalledTimes(1))
    expect(arrivals).not.toHaveBeenCalled()
    expect(detail).not.toHaveBeenCalled()
  })

  it('reuses hydrated server-discovered nearby stops', async () => {
    localStorage.setItem('iett-prefs', JSON.stringify({ gpsConsent: 'denied', pinnedStops: [] }))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const arrivals = vi.spyOn(api.stops, 'arrivals')
    const detail = vi.spyOn(api.stops, 'detail')
    const bundleResponse: HomeBundleResponse = {
      server_time: {
        status: 'ok', iso: '', time: '', timestamp: Date.now() / 1000, timezone: 'Europe/Istanbul',
      },
      stops: {
        '999999': {
          detail: { dcode: '999999', name: 'Nearby Stop', latitude: null, longitude: null, direction: 'KADIKÖY' },
          arrivals: [{
            route_code: '500T', destination: 'TUZLA', eta_minutes: 4, eta_raw: '4 dk',
            plate: null, kapino: null, lat: null, lon: null, speed_kmh: null, last_seen_ts: null,
            amenities: null,
          }],
        },
        '999998': { detail: null, arrivals: [] },
      },
      nearby: [
        {
          stop_code: '999999', stop_name: 'Nearby Stop', latitude: 41, longitude: 29,
          district: null, direction: null, distance_m: 120,
        },
        {
          stop_code: '999998', stop_name: 'Nearby Stop No Detail', latitude: 41.001, longitude: 29.001,
          district: null, direction: null, distance_m: 180,
        },
      ],
      routes: {},
      global_notices: [],
      official_announcements: { page: 0, total_items: 0, items: [] },
    }
    vi.spyOn(api.home, 'bundleStream').mockRejectedValue(new ApiHttpError('/v1/home/bundle/stream', 404, ''))
    const bundle = vi.spyOn(api.home, 'bundle').mockResolvedValue(bundleResponse)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter><Home /></MemoryRouter>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(bundle).toHaveBeenCalledTimes(1))
    expect(bundle.mock.calls[0][0].stop_codes).toEqual([])
    expect(await screen.findByText('Nearby Stop')).toBeInTheDocument()
    expect(screen.getByText('Nearby Stop No Detail')).toBeInTheDocument()
    expect(screen.getByText('500T:4dk')).toBeInTheDocument()
    expect(arrivals).not.toHaveBeenCalled()
    expect(detail).not.toHaveBeenCalled()
  })

  it('scopes home bundle requests to the 10 favorites displayed on Home', async () => {
    const favorites = Array.from({ length: 14 }, (_, idx) => ({
      kind: 'stop' as const,
      dcode: String(401000 + idx),
      name: `Fav Stop ${idx + 1}`,
    }))
    localStorage.setItem('iett-prefs', JSON.stringify({ gpsConsent: 'denied', pinnedStops: [] }))
    localStorage.setItem('iett_favorites', JSON.stringify(favorites))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const arrivals = vi.spyOn(api.stops, 'arrivals')
    const detail = vi.spyOn(api.stops, 'detail')
    const stops: HomeBundleResponse['stops'] = {}
    for (const fav of favorites.slice(0, 10)) {
      stops[fav.dcode] = {
        detail: { dcode: fav.dcode, name: fav.name, latitude: null, longitude: null },
        arrivals: [],
      }
    }
    vi.spyOn(api.home, 'bundleStream').mockRejectedValue(new ApiHttpError('/v1/home/bundle/stream', 404, ''))
    const bundle = vi.spyOn(api.home, 'bundle').mockResolvedValue({
      server_time: {
        status: 'ok', iso: '', time: '', timestamp: Date.now() / 1000, timezone: 'Europe/Istanbul',
      },
      stops,
      nearby: [],
      routes: {},
      global_notices: [],
      official_announcements: { page: 0, total_items: 0, items: [] },
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter><Home /></MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(bundle).toHaveBeenCalledTimes(1))
    expect(bundle.mock.calls[0][0].stop_codes).toHaveLength(10)
    expect(bundle.mock.calls[0][0].stop_codes).not.toContain('401010')
    expect(await screen.findByText('Fav Stop 10')).toBeInTheDocument()
    expect(screen.queryByText('Fav Stop 11')).not.toBeInTheDocument()
    expect(screen.getByTestId('home-all-favorites-link')).toHaveAttribute('href', '/favorites')
    expect(arrivals).not.toHaveBeenCalled()
    expect(detail).not.toHaveBeenCalled()
  })
})
