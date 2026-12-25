import { useQuery } from '@tanstack/react-query'
import {
  BUNDLED_ROUTE_RULES,
  mergeRouteRules,
  type RouteRulesConfig,
} from '@/utils/routeRulesEngine'

export const REMOTE_ROUTE_RULES_URL =
  'https://raw.githubusercontent.com/pcislocked/iett-pwa/master/public/route-rules.json'

export const ROUTE_RULES_STALE_TIME_MS = 30 * 60_000

export async function fetchRemoteRouteRules(signal?: AbortSignal): Promise<RouteRulesConfig> {
  if (typeof fetch !== 'function') return BUNDLED_ROUTE_RULES
  try {
    const res = await fetch(`${REMOTE_ROUTE_RULES_URL}?t=${Date.now()}`, {
      signal,
      cache: 'no-cache',
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const raw: unknown = await res.json()
    return mergeRouteRules(BUNDLED_ROUTE_RULES, raw)
  } catch {
    return BUNDLED_ROUTE_RULES
  }
}

/**
 * Fetches zero-build OOB route rules from GitHub and merges them with the bundled
 * fallback silently on error/offline.
 *
 * Mount ONLY on `RoutePage` and `StopPage` (NEVER on `Home.tsx` or entry bundle).
 */
export function useRouteRules() {
  const { data, isFetching, refetch } = useQuery<RouteRulesConfig>({
    queryKey: ['pwaRouteRules'],
    queryFn: ({ signal }) => fetchRemoteRouteRules(signal),
    staleTime: ROUTE_RULES_STALE_TIME_MS,
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
    placeholderData: BUNDLED_ROUTE_RULES,
  })

  return {
    rules: data ?? BUNDLED_ROUTE_RULES,
    isFetching,
    refetch,
  }
}
