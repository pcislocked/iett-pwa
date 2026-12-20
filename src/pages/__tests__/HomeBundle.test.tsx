import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiHttpError, type HomeBundleResponse } from '@/api/client'
import Home from '@/pages/Home'

describe('Home bundle errors', () => {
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
})
