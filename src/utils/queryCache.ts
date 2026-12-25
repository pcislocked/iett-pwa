import type { QueryClient } from '@tanstack/react-query'

/** Tier 1 (live telemetry: arrivals, route buses, fleet, fleet meta, traffic). */
export const LIVE_DATA_STALE_TIME_MS = 10_000

/** Tier 2 (static/semi-static route & stop metadata, stops, schedules, info, announcements). */
export const STATIC_ENTITY_STALE_TIME_MS = 5 * 60_000

/** Home bundle snapshot cache key shared with `useHomeBundle`. */
export const HOME_BUNDLE_QUERY_KEY = ['home-bundle-v2-state'] as const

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

function pruneRecordByKey(
  record: unknown,
  norm: string,
  uppercase: boolean,
): { next: Record<string, unknown>; changed: boolean } {
  if (!record || typeof record !== 'object') {
    return { next: {}, changed: false }
  }
  const next = { ...(record as Record<string, unknown>) }
  let changed = false
  for (const k of Object.keys(next)) {
    if ((uppercase ? k.toUpperCase() : k) === norm) {
      delete next[k]
      changed = true
    }
  }
  return { next, changed }
}

function pruneHomeSnapshotEntity(
  queryClient: QueryClient,
  field: 'routes' | 'stops',
  code: string,
): void {
  const uppercase = field === 'routes'
  const norm = uppercase ? code.trim().toUpperCase() : code.trim()
  if (!norm) return
  queryClient.setQueryData<Record<string, unknown> | undefined>(
    [...HOME_BUNDLE_QUERY_KEY],
    (prev) => {
      if (!prev || typeof prev !== 'object') return prev
      const prunedBucket = pruneRecordByKey(prev[field], norm, uppercase)
      let metaChanged = false
      let nextMeta = prev._meta
      if (prev._meta && typeof prev._meta === 'object') {
        const metaObj = prev._meta as Record<string, unknown>
        if (field === 'routes') {
          const prunedAt = pruneRecordByKey(metaObj.routeHydratedAt, norm, true)
          const prunedDay = pruneRecordByKey(metaObj.routeHydratedDay, norm, true)
          if (prunedAt.changed || prunedDay.changed) {
            metaChanged = true
            nextMeta = {
              ...metaObj,
              ...(prunedAt.changed ? { routeHydratedAt: prunedAt.next } : {}),
              ...(prunedDay.changed ? { routeHydratedDay: prunedDay.next } : {}),
            }
          }
        } else {
          const prunedAt = pruneRecordByKey(metaObj.stopHydratedAt, norm, false)
          if (prunedAt.changed) {
            metaChanged = true
            nextMeta = {
              ...metaObj,
              stopHydratedAt: prunedAt.next,
            }
          }
        }
      }
      if (!prunedBucket.changed && !metaChanged) return prev
      return {
        ...prev,
        ...(prunedBucket.changed ? { [field]: prunedBucket.next } : {}),
        ...(metaChanged ? { _meta: nextMeta } : {}),
      }
    },
  )
}

export async function invalidateRouteQueries(
  queryClient: QueryClient,
  hatKodu: string,
): Promise<void> {
  pruneHomeSnapshotEntity(queryClient, 'routes', hatKodu)
  await Promise.all([
    ...routeEntityQueryKeys(hatKodu).map((queryKey) =>
      queryClient.invalidateQueries({ queryKey: [...queryKey] }),
    ),
    queryClient.invalidateQueries({ queryKey: [...HOME_BUNDLE_QUERY_KEY] }),
  ])
}

export async function invalidateStopQueries(
  queryClient: QueryClient,
  dcode: string,
): Promise<void> {
  pruneHomeSnapshotEntity(queryClient, 'stops', dcode)
  await Promise.all([
    ...stopEntityQueryKeys(dcode).map((queryKey) =>
      queryClient.invalidateQueries({ queryKey: [...queryKey] }),
    ),
    queryClient.invalidateQueries({ queryKey: [...HOME_BUNDLE_QUERY_KEY] }),
  ])
}
