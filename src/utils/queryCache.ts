import type { QueryClient } from '@tanstack/react-query'

/** Tier 1 (live telemetry: arrivals, route buses, fleet, fleet meta, traffic). */
export const LIVE_DATA_STALE_TIME_MS = 10_000

/** Tier 2 (static/semi-static route & stop metadata, stops, schedules, info, announcements). */
export const STATIC_ENTITY_STALE_TIME_MS = 5 * 60_000

export function routeEntityQueryKeys(hatKodu: string): ReadonlyArray<readonly [string, string]> {
  return [
    ['stops', hatKodu],
    ['schedule', hatKodu],
    ['metadata', hatKodu],
    ['announcements', hatKodu],
    ['route_buses', hatKodu],
    ['route_ticker', hatKodu],
    ['routeInfo', hatKodu],
  ]
}

export function stopEntityQueryKeys(dcode: string): ReadonlyArray<readonly [string, string]> {
  return [
    ['stopDetail', dcode],
    ['routesAtStop', dcode],
    ['stopAnnouncements', dcode],
    ['arrivals', dcode],
    ['stopInfo', dcode],
  ]
}

export async function invalidateRouteQueries(
  queryClient: QueryClient,
  hatKodu: string,
): Promise<void> {
  await Promise.all(
    routeEntityQueryKeys(hatKodu).map((queryKey) =>
      queryClient.invalidateQueries({ queryKey: [...queryKey] }),
    ),
  )
}

export async function invalidateStopQueries(
  queryClient: QueryClient,
  dcode: string,
): Promise<void> {
  await Promise.all(
    stopEntityQueryKeys(dcode).map((queryKey) =>
      queryClient.invalidateQueries({ queryKey: [...queryKey] }),
    ),
  )
}
