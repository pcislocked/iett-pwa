import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiHttpError } from '@/api/client'
import Home from '@/pages/Home'

describe('Home bundle errors', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it.each([429, 503])('does not request every row again on HTTP %i', async (status) => {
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
    expect(await screen.findByText('Tekrar Dene')).toBeInTheDocument()
    expect(bundle).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls.filter(([url]) => String(url).includes('/v1/'))).toHaveLength(0)
  })
})
