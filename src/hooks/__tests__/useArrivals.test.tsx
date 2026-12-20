import { renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useArrivals } from '@/hooks/useArrivals'
import { api, type Arrival } from '@/api/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'

vi.mock('@/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/client')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      stops: { ...actual.api.stops, arrivals: vi.fn() },
    },
  }
})

describe('useArrivals', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 }
      }
    })
  })

  function wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  }

  it('fetches arrivals when stopCode is provided', async () => {
    const mockData: Arrival[] = [
      {
        route_code: '15TY',
        destination: 'KADIKÖY',
        eta_minutes: 5,
        eta_raw: '5 dk',
        plate: '34 TP 1234',
        kapino: 'B-1234',
        lat: null,
        lon: null,
        speed_kmh: null,
        last_seen_ts: null,
        amenities: null,
      },
    ]
    const mockHeaders = new Headers()
    vi.mocked(api.stops.arrivals).mockResolvedValue({ data: mockData, headers: mockHeaders })

    const { result } = renderHook(() => useArrivals('1234'), { wrapper })

    expect(result.current.loading).toBe(true)

    await waitFor(() => {
      expect(result.current.loading).toBe(false)
    })

    expect(result.current.data).toEqual(mockData)
    expect(result.current.error).toBeNull()
    expect(api.stops.arrivals).toHaveBeenCalledWith('1234', undefined, expect.any(Object))
  })

  it('handles error states', async () => {
    vi.mocked(api.stops.arrivals).mockRejectedValue(new Error('API Error'))

    const { result } = renderHook(() => useArrivals('1234'), { wrapper })

    await waitFor(() => {
      expect(result.current.error).toContain('API Error')
    })
  })

  it('keeps normal refresh without force=true and sends force=true only on forceRefresh', async () => {
    const initialHeaders = new Headers({ 'X-IETT-Updated-At': '2026-12-06T00:00:00Z' })
    const forcedHeaders = new Headers({ 'X-IETT-Updated-At': '2026-12-06T00:00:15Z' })
    vi.mocked(api.stops.arrivals)
      .mockResolvedValueOnce({ data: [], headers: initialHeaders })
      .mockResolvedValueOnce({ data: [], headers: initialHeaders })
      .mockResolvedValueOnce({ data: [], headers: forcedHeaders })

    const { result } = renderHook(() => useArrivals('1234'), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.iettUpdatedAt).toBe('2026-12-06T00:00:00Z')

    // Normal refresh must NOT pass { force: true }
    await result.current.refresh()
    expect(api.stops.arrivals).toHaveBeenNthCalledWith(2, '1234', undefined, expect.any(Object))

    // Explicit forceRefresh MUST pass { force: true } and update iettUpdatedAt
    await result.current.forceRefresh()
    expect(api.stops.arrivals).toHaveBeenNthCalledWith(
      3,
      '1234',
      undefined,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
      { force: true },
    )
    await waitFor(() => {
      expect(result.current.iettUpdatedAt).toBe('2026-12-06T00:00:15Z')
    })
  })

  it('aborts in-flight forceRefresh on unmount and keeps reference stable across re-renders', async () => {
    let capturedSignal: AbortSignal | undefined
    vi.mocked(api.stops.arrivals)
      .mockResolvedValueOnce({ data: [], headers: new Headers() })
      .mockImplementationOnce((_d, _v, init) => {
        capturedSignal = init?.signal ?? undefined
        return new Promise(() => {})
      })

    const { result, rerender, unmount } = renderHook(() => useArrivals('1234'), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    const ref1 = result.current.forceRefresh
    rerender()
    expect(result.current.forceRefresh).toBe(ref1)

    void result.current.forceRefresh()
    await waitFor(() => expect(capturedSignal).toBeDefined())
    expect(capturedSignal?.aborted).toBe(false)

    unmount()
    expect(capturedSignal?.aborted).toBe(true)
  })

  it('aborts superseded forceRefresh on rapid double call without extra fallback requests', async () => {
    let rejectFirst!: (err: unknown) => void
    const firstSignalStates: boolean[] = []
    const forcedHeaders = new Headers({ 'X-IETT-Updated-At': '2026-12-06T00:00:30Z' })

    vi.mocked(api.stops.arrivals)
      .mockResolvedValueOnce({ data: [], headers: new Headers({ 'X-IETT-Updated-At': '2026-12-06T00:00:00Z' }) })
      .mockImplementationOnce((_d, _v, init) => {
        return new Promise((_res, rej) => {
          rejectFirst = rej
          init?.signal?.addEventListener('abort', () => {
            firstSignalStates.push(true)
            rej(new DOMException('Aborted', 'AbortError'))
          })
        })
      })
      .mockResolvedValueOnce({ data: [], headers: forcedHeaders })

    const { result } = renderHook(() => useArrivals('1234'), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    const p1 = result.current.forceRefresh()
    await waitFor(() => expect(vi.mocked(api.stops.arrivals)).toHaveBeenCalledTimes(2))
    const p2 = result.current.forceRefresh()
    await Promise.all([p1, p2])

    expect(firstSignalStates).toEqual([true])
    expect(vi.mocked(api.stops.arrivals)).toHaveBeenCalledTimes(3)
    await waitFor(() => expect(result.current.iettUpdatedAt).toBe('2026-12-06T00:00:30Z'))
    expect(rejectFirst).toBeDefined()
  })

  it('surfaces error/stale state on forceRefresh failure without firing a second request', async () => {
    vi.mocked(api.stops.arrivals)
      .mockResolvedValueOnce({ data: [], headers: new Headers({ 'X-IETT-Updated-At': '2026-12-06T00:00:00Z' }) })
      .mockRejectedValueOnce(new Error('Upstream 502'))

    const { result } = renderHook(() => useArrivals('1234'), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))

    await result.current.forceRefresh()

    await waitFor(() => {
      expect(result.current.error).toContain('Upstream 502')
      expect(result.current.stale).toBe(true)
    })
    expect(vi.mocked(api.stops.arrivals)).toHaveBeenCalledTimes(2)
  })
})
