import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  api,
  createDispatchGuardError,
  isAbortError,
  isDispatchGuardError,
  type ApiRequestInit,
} from '@/api/client'
import type { GpsAuthorizationRecord } from '@/hooks/useUserPrefs'
import {
  buildGpsRequestOptions,
  isGpsAuthorizationStillValid,
  isGpsAuthorizationStillValidPure,
} from '@/utils/geolocationGuard'

export function useArrivals(
  dcode: string,
  via?: string,
  refetchIntervalMs = 20_000,
  gpsAuth?: GpsAuthorizationRecord | null,
) {
  const queryClient = useQueryClient()
  const forceAbortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  const gpsAuthKey = gpsAuth
    ? `${gpsAuth.origin}:${gpsAuth.consentRev}:${gpsAuth.grantId}:${gpsAuth.resetGen}:${gpsAuth.consentGen}`
    : null

  const queryKey = useMemo(
    () =>
      gpsAuth
        ? (['arrivals', 'gps', dcode, via, gpsAuth.origin, gpsAuth.consentRev, gpsAuth.grantId] as const)
        : (['arrivals', dcode, via] as const),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dcode, via, gpsAuthKey],
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      forceAbortRef.current?.abort()
      if (gpsAuth) {
        void queryClient.cancelQueries({ queryKey })
        queryClient.removeQueries({ queryKey })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dcode, via, gpsAuthKey, queryClient])

  const gpsAuthorizedAtRender = !gpsAuth || isGpsAuthorizationStillValidPure(gpsAuth, true)

  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const reqInit: ApiRequestInit = {
        signal,
        ...(gpsAuth ? buildGpsRequestOptions(gpsAuth, true) : {}),
      }
      const res = await api.stops.arrivals(dcode, via, reqInit)
      if (gpsAuth && !isGpsAuthorizationStillValid(gpsAuth, true)) {
        throw createDispatchGuardError()
      }
      return res
    },
    refetchInterval: gpsAuth
      ? () => (isGpsAuthorizationStillValidPure(gpsAuth, true) ? refetchIntervalMs : false)
      : refetchIntervalMs,
    enabled: !!dcode && gpsAuthorizedAtRender,
    ...(gpsAuth
      ? {
          retry: (failureCount: number, err: unknown) =>
            !isDispatchGuardError(err) &&
            isGpsAuthorizationStillValidPure(gpsAuth, true) &&
            failureCount < 2,
        }
      : {}),
  })

  const forceRefresh = useCallback(async () => {
    if (!dcode) return
    if (gpsAuth && !isGpsAuthorizationStillValid(gpsAuth, true)) {
      await queryClient.cancelQueries({ queryKey })
      queryClient.removeQueries({ queryKey })
      return
    }
    forceAbortRef.current?.abort()
    const controller = new AbortController()
    forceAbortRef.current = controller

    await queryClient.cancelQueries({ queryKey })
    if (!mountedRef.current || controller.signal.aborted) return

    try {
      await queryClient.fetchQuery({
        queryKey,
        queryFn: async ({ signal }) => {
          const onQueryAbort = () => controller.abort(signal.reason)
          if (signal.aborted) {
            controller.abort(signal.reason)
          } else {
            signal.addEventListener('abort', onQueryAbort, { once: true })
          }
          try {
            const reqInit: ApiRequestInit = {
              signal: controller.signal,
              ...(gpsAuth ? buildGpsRequestOptions(gpsAuth, true) : {}),
            }
            const res = await api.stops.arrivals(dcode, via, reqInit, { force: true })
            if (gpsAuth && !isGpsAuthorizationStillValid(gpsAuth, true)) {
              throw createDispatchGuardError()
            }
            return res
          } finally {
            signal.removeEventListener('abort', onQueryAbort)
          }
        },
        staleTime: 0,
        retry: false,
      })
    } catch (err) {
      if (controller.signal.aborted || !mountedRef.current || isAbortError(err)) return
      // queryClient.fetchQuery already recorded error/stale state on the query
    }
  }, [dcode, via, gpsAuth, queryKey, queryClient])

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
