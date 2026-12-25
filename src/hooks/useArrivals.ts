import { useCallback, useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { LIVE_DATA_STALE_TIME_MS } from '@/utils/queryCache'

function isAbortErr(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === 'AbortError'
  )
}

export function useArrivals(dcode: string, via?: string, refetchIntervalMs: number = 30_000) {
  const queryClient = useQueryClient()
  const forceAbortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      forceAbortRef.current?.abort()
    }
  }, [dcode, via])

  const query = useQuery({
    queryKey: ['arrivals', dcode, via],
    queryFn: ({ signal }) => api.stops.arrivals(dcode, via, { signal }),
    staleTime: LIVE_DATA_STALE_TIME_MS,
    refetchInterval: refetchIntervalMs,
    enabled: !!dcode,
  })

  const forceRefresh = useCallback(async () => {
    if (!dcode) return
    forceAbortRef.current?.abort()
    const controller = new AbortController()
    forceAbortRef.current = controller
    const key = ['arrivals', dcode, via] as const

    await queryClient.cancelQueries({ queryKey: key })
    if (!mountedRef.current || controller.signal.aborted) return

    try {
      await queryClient.fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => {
          const onQueryAbort = () => controller.abort(signal.reason)
          if (signal.aborted) {
            controller.abort(signal.reason)
          } else {
            signal.addEventListener('abort', onQueryAbort, { once: true })
          }
          return api.stops
            .arrivals(dcode, via, { signal: controller.signal }, { force: true })
            .finally(() => {
              signal.removeEventListener('abort', onQueryAbort)
            })
        },
        staleTime: 0,
        retry: false,
      })
    } catch (err) {
      if (controller.signal.aborted || !mountedRef.current || isAbortErr(err)) return
      // queryClient.fetchQuery already recorded error/stale state on the query
    }
  }, [dcode, via, queryClient])

  return {
    data: query.data?.data ?? null,
    loading: query.isLoading || (query.isFetching && !query.data),
    error: query.error ? String(query.error) : null,
    refresh: query.refetch,
    forceRefresh,
    stale: query.isError && !!query.data, // Stale if previous data exists but latest fetch failed
    lastUpdated: query.dataUpdatedAt ? new Date(query.dataUpdatedAt) : null,
    iettUpdatedAt: query.data?.headers?.get?.('X-IETT-Updated-At') ?? null,
  }
}
