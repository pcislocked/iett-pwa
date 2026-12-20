import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { recordBundleTime } from '@/utils/timeSync'
import { api, ApiHttpError, type HomeBundleRequest, type HomeBundleResponse } from '@/api/client'

export interface UseHomeBundleOptions {
  stopCodes: string[]
  routeCodes: string[]
  location: [number, number] | null
  enabled?: boolean
}

const STOP_CODE_RE = /^\d{4,10}$/

/**
 * Fetches the consolidated POST /v1/home/bundle payload in a single round-trip.
 * Automatically degrades to legacy per-row fetching if an older backend returns 404/405.
 */
export function useHomeBundle({
  stopCodes,
  routeCodes,
  location,
  enabled = true,
}: UseHomeBundleOptions) {
  const [unsupported, setUnsupported] = useState(false)

  const dedupedStops = useMemo(() => {
    const set = new Set<string>()
    for (const c of stopCodes) {
      if (typeof c !== 'string') continue
      const clean = c.trim()
      if (STOP_CODE_RE.test(clean)) set.add(clean)
      if (set.size >= 20) break
    }
    return Array.from(set).sort()
  }, [stopCodes])

  const dedupedRoutes = useMemo(() => {
    const set = new Set<string>()
    for (const r of routeCodes) {
      if (typeof r !== 'string') continue
      const clean = r.trim().toUpperCase()
      if (clean) set.add(clean)
      if (set.size >= 10) break
    }
    return Array.from(set).sort()
  }, [routeCodes])

  const locKey = location ? `${location[0].toFixed(4)},${location[1].toFixed(4)}` : 'none'
  const active = enabled && !unsupported && typeof api.home?.bundle === 'function'

  const query = useQuery<HomeBundleResponse>({
    queryKey: ['home-bundle', dedupedStops.join(','), dedupedRoutes.join(','), locKey],
    queryFn: async ({ signal }) => {
      const payload: HomeBundleRequest = {
        stop_codes: dedupedStops,
        route_codes: dedupedRoutes,
        lat: location ? location[0] : null,
        lon: location ? location[1] : null,
        radius_m: 500,
        nearby_limit: 5,
        include_nearby_arrivals: true,
        include_global_notices: true,
        include_official_announcements: true,
      }
      try {
        const sent = Date.now()
        const result = await api.home.bundle(payload, { signal })
        if (!signal.aborted) recordBundleTime(result.server_time?.timestamp_ms, sent, Date.now())
        return result
      } catch (err) {
        if (err instanceof ApiHttpError && (err.status === 404 || err.status === 405 || err.status === 501)) {
          setUnsupported(true)
        }
        throw err
      }
    },
    enabled: active,
    refetchInterval: active ? 20_000 : false,
    retry: false,
  })

  return {
    bundle: unsupported ? null : (query.data ?? null),
    // Transient failures and rate limits must not start a second request per row.
    bundleActive: active,
    bundleLoading: active && query.isLoading,
    bundleError: query.error,
    unsupported,
    requestedStopCodes: dedupedStops,
    requestedRouteCodes: dedupedRoutes,
    refetch: query.refetch,
  }
}
