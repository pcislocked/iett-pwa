import { useCallback, useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'

export function useArrivals(dcode: string, via?: string) {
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
    refetchInterval: 20_000,
    enabled: !!dcode,
  })

  const forceRefresh = useCallback(async () => {
    if (!dcode) return
    forceAbortRef.current?.abort()
    const controller = new AbortController()
    forceAbortRef.current = controller
    try {
      const fresh = await api.stops.arrivals(dcode, via, { signal: controller.signal }, { force: true })
      if (!mountedRef.current || controller.signal.aborted) return
      queryClient.setQueryData(['arrivals', dcode, via], fresh)
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      // Fall back to normal refetch error state if force fetch fails
      if (mountedRef.current) {
        await query.refetch()
      }
    }
  }, [dcode, via, queryClient, query])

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
