import { useQuery, UseQueryResult } from '@tanstack/react-query'
import { api, BusPosition } from '@/api/client'
import { LIVE_DATA_STALE_TIME_MS } from '@/utils/queryCache'

function mapQuery<T>(query: UseQueryResult<T, Error>): { data: T | null; loading: boolean; error: string | null; refresh: () => void; stale: boolean; lastUpdated: Date | null } {
  return {
    data: query.data ?? null,
    loading: query.isLoading || (query.isFetching && !query.data),
    error: query.error ? String(query.error) : null,
    refresh: query.refetch,
    stale: query.isError && !!query.data,
    lastUpdated: query.dataUpdatedAt ? new Date(query.dataUpdatedAt) : null,
  }
}

export function useFleet(options?: { enabled?: boolean }) {
  const query = useQuery<BusPosition[]>({
    queryKey: ['fleet'],
    queryFn: ({ signal }) => api.fleet.all({ signal }),
    staleTime: 15_000,
    refetchInterval: 30_000,
    enabled: options?.enabled ?? true,
  })
  return mapQuery(query)
}

export function useRouteBuses(hatKodu: string, refreshMs = 15_000) {
  const query = useQuery<BusPosition[]>({
    queryKey: ['route_buses', hatKodu],
    queryFn: ({ signal }) => api.routes.buses(hatKodu, { signal }),
    staleTime: LIVE_DATA_STALE_TIME_MS,
    refetchInterval: refreshMs,
    enabled: !!hatKodu,
  })
  return mapQuery(query)
}
