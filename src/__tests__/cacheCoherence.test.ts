import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { api } from '@/api/client'
import RouteInfoModal from '@/components/RouteInfoModal'
import StopInfoModal from '@/components/StopInfoModal'
import {
  LIVE_DATA_STALE_TIME_MS,
  STATIC_ENTITY_STALE_TIME_MS,
  routeEntityQueryKeys,
  stopEntityQueryKeys,
} from '@/utils/queryCache'
import { purgeSwApiCacheForEntity, SW_API_CACHE_NAME } from '@/utils/swCachePurge'
import { hydrateCachedHomeBundleSnapshot } from '@/hooks/useHomeBundle'
import { buildCanonicalHomeBundleKey } from '@/utils/earlyHomeBundle'

vi.mock('@/api/client', async () => {
  const actual = await vi.importActual<typeof import('@/api/client')>('@/api/client')
  return {
    ...actual,
    api: {
      ...actual.api,
      routes: {
        ...actual.api.routes,
        info: vi.fn(),
        refreshCache: vi.fn(),
      },
      stops: {
        ...actual.api.stops,
        info: vi.fn(),
        refreshCache: vi.fn(),
      },
    },
  }
})

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, opts?: Record<string, unknown>) =>
      (typeof opts?.defaultValue === 'string' ? opts.defaultValue : _key),
  }),
}))

function createMockCacheStorage(initialUrls: string[]) {
  const entries = new Map<string, Request>(
    initialUrls.map((u) => [u, { url: u } as Request]),
  )
  const mockCache = {
    keys: vi.fn(async () => Array.from(entries.values())),
    delete: vi.fn(async (req: Request) => entries.delete(req.url)),
  }
  const storage = {
    open: vi.fn(async (name: string) => {
      expect(name).toBe(SW_API_CACHE_NAME)
      return mockCache
    }),
  }
  return { storage, mockCache, entries }
}

describe('Cache coherence (SW, React Query tiered staleTime, Home hydration)', () => {
  const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches')

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    if (originalCaches) {
      Object.defineProperty(globalThis, 'caches', originalCaches)
    } else {
      Reflect.deleteProperty(globalThis, 'caches')
    }
  })

  it('exports tiered staleTime constants (5m static, 10s live)', () => {
    expect(STATIC_ENTITY_STALE_TIME_MS).toBe(300_000)
    expect(LIVE_DATA_STALE_TIME_MS).toBe(10_000)
  })

  it('purgeSwApiCacheForEntity is safe when Cache Storage API is unavailable', async () => {
    Object.defineProperty(globalThis, 'caches', {
      value: undefined,
      configurable: true,
      writable: true,
    })
    expect(await purgeSwApiCacheForEntity('route', '500T')).toBe(0)
    expect(await purgeSwApiCacheForEntity('stop', '100123')).toBe(0)
  })

  it('purgeSwApiCacheForEntity deletes only matching route entries including encoded and query variants', async () => {
    const { storage, entries } = createMockCacheStorage([
      'https://iett.pcislocked.net/v1/routes/15K%C3%87',
      'https://iett.pcislocked.net/v1/routes/15K%C3%87/info',
      'https://iett.pcislocked.net/v1/routes/15K%C3%87/stops',
      'https://iett.pcislocked.net/v1/routes/15K%C3%87/schedule?lite=1',
      'https://iett.pcislocked.net/v1/routes/15K%C3%87/announcements',
      'https://iett.pcislocked.net/v1/routes/14M/stops',
      'https://iett.pcislocked.net/v1/stops/100123/info',
    ])
    Object.defineProperty(globalThis, 'caches', {
      value: storage,
      configurable: true,
      writable: true,
    })

    const deleted = await purgeSwApiCacheForEntity('route', '15KÇ')
    expect(deleted).toBe(5)
    expect(Array.from(entries.keys())).toEqual([
      'https://iett.pcislocked.net/v1/routes/14M/stops',
      'https://iett.pcislocked.net/v1/stops/100123/info',
    ])
  })

  it('purgeSwApiCacheForEntity deletes only matching stop entries including envelope query', async () => {
    const { storage, entries } = createMockCacheStorage([
      'https://iett.pcislocked.net/v1/stops/260211',
      'https://iett.pcislocked.net/v1/stops/260211/info',
      'https://iett.pcislocked.net/v1/stops/260211/routes',
      'https://iett.pcislocked.net/v1/stops/260211/announcements?envelope=true',
      'https://iett.pcislocked.net/v1/stops/301341/info',
    ])
    Object.defineProperty(globalThis, 'caches', {
      value: storage,
      configurable: true,
      writable: true,
    })

    const deleted = await purgeSwApiCacheForEntity('stop', '260211')
    expect(deleted).toBe(4)
    expect(Array.from(entries.keys())).toEqual([
      'https://iett.pcislocked.net/v1/stops/301341/info',
    ])
  })

  it('RouteInfoModal force-refresh purges SW iett-api cache and invalidates all route React Query keys', async () => {
    const { storage, entries } = createMockCacheStorage([
      'https://iett.pcislocked.net/v1/routes/500T',
      'https://iett.pcislocked.net/v1/routes/500T/info',
      'https://iett.pcislocked.net/v1/routes/500T/stops',
      'https://iett.pcislocked.net/v1/routes/500T/schedule',
      'https://iett.pcislocked.net/v1/routes/500T/announcements',
      'https://iett.pcislocked.net/v1/routes/14M/stops',
    ])
    Object.defineProperty(globalThis, 'caches', {
      value: storage,
      configurable: true,
      writable: true,
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(['home-bundle-v2-state'], {
      routes: { '500T': { metadata: [], schedule: [] }, '14M': { metadata: [], schedule: [] } },
      stops: { '260211': { detail: null, arrivals: [] } },
      _meta: {
        routeHydratedAt: { '500T': 12345, '14M': 12345 },
        routeHydratedDay: { '500T': '2026-12-25', '14M': '2026-12-25' },
        stopHydratedAt: { '260211': 12345 },
      },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    vi.mocked(api.routes.info)
      .mockResolvedValueOnce({
        hat_kodu: '500T',
        trip_duration_min: 120,
        hat_tipi: 'Normal',
        tarife: 'Tam',
        cache_info: {
          cached_at: '2026-12-25T10:00:00Z',
          age_seconds: 600,
          source: 'disk',
          refresh_cooldown_remaining_s: 0,
        },
      })
      .mockResolvedValueOnce({
        hat_kodu: '500T',
        trip_duration_min: 118,
        hat_tipi: 'Normal',
        tarife: 'Tam',
        cache_info: {
          cached_at: '2026-12-25T10:10:00Z',
          age_seconds: 0,
          source: 'live',
          refresh_cooldown_remaining_s: 3600,
        },
      })
    vi.mocked(api.routes.refreshCache).mockResolvedValueOnce({
      status: 'refreshed',
      cache_info: {
        cached_at: '2026-12-25T10:10:00Z',
        age_seconds: 0,
        source: 'live',
        refresh_cooldown_remaining_s: 3600,
      },
    })

    render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(RouteInfoModal, {
          hatKodu: '500T',
          isOpen: true,
          onClose: vi.fn(),
        }),
      ),
    )

    const refreshBtn = await screen.findByRole('button', { name: 'Zorla Yenile' })
    fireEvent.click(refreshBtn)

    await waitFor(() => {
      expect(api.routes.refreshCache).toHaveBeenCalledWith('500T', expect.objectContaining({ signal: expect.any(AbortSignal) }))
      expect(entries.size).toBe(1)
    })

    for (const key of routeEntityQueryKeys('500T')) {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [...key] })
    }
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['home-bundle-v2-state'] })
    const homeSnap = queryClient.getQueryData<Record<string, Record<string, unknown>>>(['home-bundle-v2-state'])!
    expect(homeSnap.routes['500T']).toBeUndefined()
    expect(homeSnap.routes['14M']).toBeDefined()
    expect((homeSnap._meta.routeHydratedAt as Record<string, unknown>)['500T']).toBeUndefined()
    expect((homeSnap._meta.routeHydratedDay as Record<string, unknown>)['500T']).toBeUndefined()
    expect((homeSnap._meta.routeHydratedAt as Record<string, unknown>)['14M']).toBe(12345)
  })

  it('StopInfoModal force-refresh purges SW iett-api cache and invalidates all stop React Query keys', async () => {
    const { storage, entries } = createMockCacheStorage([
      'https://iett.pcislocked.net/v1/stops/100123',
      'https://iett.pcislocked.net/v1/stops/100123/info',
      'https://iett.pcislocked.net/v1/stops/100123/routes',
      'https://iett.pcislocked.net/v1/stops/100123/announcements?envelope=true',
      'https://iett.pcislocked.net/v1/stops/999999/info',
    ])
    Object.defineProperty(globalThis, 'caches', {
      value: storage,
      configurable: true,
      writable: true,
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(['home-bundle-v2-state'], {
      routes: { '500T': { metadata: [], schedule: [] }, '14M': { metadata: [], schedule: [] } },
      stops: { '260211': { detail: null, arrivals: [] } },
      _meta: {
        routeHydratedAt: { '500T': 12345, '14M': 12345 },
        routeHydratedDay: { '500T': '2026-12-25', '14M': '2026-12-25' },
        stopHydratedAt: { '260211': 12345 },
      },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    vi.mocked(api.stops.info)
      .mockResolvedValueOnce({
        dcode: '100123',
        ilce: 'Kadıköy',
        fiziki_durum: 'Açık',
        akilli_durak: false,
        cache_info: {
          cached_at: '2026-12-25T10:00:00Z',
          age_seconds: 300,
          source: 'disk',
          refresh_cooldown_remaining_s: 0,
        },
      })
      .mockResolvedValueOnce({
        dcode: '100123',
        ilce: 'Kadıköy',
        fiziki_durum: 'Kapalı',
        akilli_durak: true,
        cache_info: {
          cached_at: '2026-12-25T10:05:00Z',
          age_seconds: 0,
          source: 'live',
          refresh_cooldown_remaining_s: 3600,
        },
      })
    vi.mocked(api.stops.refreshCache).mockResolvedValueOnce({
      status: 'refreshed',
      cache_info: {
        cached_at: '2026-12-25T10:05:00Z',
        age_seconds: 0,
        source: 'live',
        refresh_cooldown_remaining_s: 3600,
      },
    })

    render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(StopInfoModal, {
          dcode: '100123',
          isOpen: true,
          onClose: vi.fn(),
        }),
      ),
    )

    const refreshBtn = await screen.findByRole('button', { name: 'Zorla Yenile' })
    fireEvent.click(refreshBtn)

    await waitFor(() => {
      expect(api.stops.refreshCache).toHaveBeenCalledWith('100123', expect.objectContaining({ signal: expect.any(AbortSignal) }))
      expect(entries.size).toBe(1)
    })

    for (const key of stopEntityQueryKeys('100123')) {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [...key] })
    }
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['home-bundle-v2-state'] })
  })

  it('vite.config.ts enforces cacheableResponse statuses [200] on iett-api and trailing-slash/subpath-safe NetworkOnly on /v1/fleet/meta & /cache/refresh', () => {
    const viteConfigPath = path.resolve(__dirname, '../../vite.config.ts')
    const src = readFileSync(viteConfigPath, 'utf-8')
    expect(src).toContain("cacheName: 'iett-api'")
    expect(src).toContain('cacheableResponse:')
    expect(src).toContain('statuses: [200]')
    expect(src).toContain("const p = url.pathname.replace(/\\/+$/, '')")
    expect(src).toContain("p === '/v1/fleet/meta' || p.endsWith('/v1/fleet/meta') || p.endsWith('/cache/refresh')")
    expect(src).toContain("handler: 'NetworkOnly'")
  })

  it('RoutePage and StopPage wire STATIC_ENTITY_STALE_TIME_MS on static entity queries', () => {
    const routePageSrc = readFileSync(path.resolve(__dirname, '../pages/RoutePage.tsx'), 'utf-8')
    const stopPageSrc = readFileSync(path.resolve(__dirname, '../pages/StopPage.tsx'), 'utf-8')
    expect(routePageSrc).toContain('STATIC_ENTITY_STALE_TIME_MS')
    expect(stopPageSrc).toContain('STATIC_ENTITY_STALE_TIME_MS')
  })

  it('hydrates both v0.5.2.3 (legacy) and v0.5.3 Home bundle snapshots safely with zero runtime errors', () => {
    // v0.5.2.3 snapshot: no route_variant, prediction_type, stop_order, or amenities.bicycle
    const legacyV0523Snapshot = {
      server_time: { status: 'ok', iso: '2026-12-20T10:00:00Z', time: '13:00:00', timestamp: 1, timezone: 'Europe/Istanbul' },
      stops: {
        '260211': {
          detail: { dcode: '260211', name: 'KAVACIK', latitude: 41.089, longitude: 29.088 },
          arrivals: [
            {
              route_code: '15F',
              destination: 'KADIKÖY',
              eta_minutes: 4,
              eta_raw: '4 dk',
              plate: null,
              kapino: 'C-101',
              lat: 41.08,
              lon: 29.08,
              speed_kmh: 32,
              last_seen_ts: '12:59:50',
              amenities: { usb: true, wifi: false, ac: true, accessible: true },
            },
          ],
        },
      },
      nearby: [],
      nearbyLoaded: true,
      routes: {
        '15F': { metadata: [], schedule: [] },
      },
      global_notices: [],
      official_announcements: null,
    }

    const hydratedLegacy = hydrateCachedHomeBundleSnapshot(legacyV0523Snapshot, true)
    expect(hydratedLegacy.stops['260211'].arrivals).toHaveLength(1)
    expect(hydratedLegacy.stops['260211'].arrivals[0].route_code).toBe('15F')
    expect(hydratedLegacy.stops['260211'].arrivals[0].route_variant).toBeUndefined()
    expect(hydratedLegacy.stops['260211'].arrivals[0].prediction_type).toBeUndefined()
    expect(hydratedLegacy.stops['260211'].arrivals[0].amenities?.bicycle).toBeUndefined()

    // v0.5.3 snapshot: includes route_variant, prediction_type, stop_order, amenities.bicycle
    const v053Snapshot = {
      ...legacyV0523Snapshot,
      stops: {
        '260211': {
          detail: { dcode: '260211', name: 'KAVACIK', latitude: 41.089, longitude: 29.088 },
          arrivals: [
            {
              route_code: '15TY',
              destination: 'TOKATKÖY',
              eta_minutes: 2,
              eta_raw: '2 dk',
              plate: '34 HO 1000',
              kapino: 'C-202',
              lat: 41.09,
              lon: 29.09,
              speed_kmh: 25,
              last_seen_ts: '13:00:00',
              route_variant: '15TY_D_D2886',
              prediction_type: 'live',
              stop_order: 14,
              amenities: { usb: true, wifi: true, ac: true, accessible: true, bicycle: true },
            },
          ],
        },
      },
    }

    const hydratedNew = hydrateCachedHomeBundleSnapshot(v053Snapshot, true)
    const arr = hydratedNew.stops['260211'].arrivals[0]
    expect(arr.route_variant).toBe('15TY_D_D2886')
    expect(arr.prediction_type).toBe('live')
    expect(arr.stop_order).toBe(14)
    expect(arr.amenities?.bicycle).toBe(true)

    // Corrupt/partial snapshots never throw, and empty/malformed amenities normalize to null
    const hydratedCorrupt = hydrateCachedHomeBundleSnapshot(
      {
        stops: {
          '1': {
            detail: null,
            arrivals: [
              null,
              { bad: true },
              { route_code: '14M', destination: 'KADIKÖY', eta_raw: '3 dk', amenities: {} },
            ],
          },
        },
        nearby: 'oops',
      },
      true,
    )
    expect(hydratedCorrupt.stops['1'].arrivals).toHaveLength(1)
    expect(hydratedCorrupt.stops['1'].arrivals[0].amenities).toBeNull()
    expect(hydratedCorrupt.nearby).toEqual([])

    // Canonical earlyHomeBundle payload key stays deterministic
    expect(
      buildCanonicalHomeBundleKey({
        stop_codes: ['260211'],
        route_codes: ['15F'],
        include_global_notices: true,
        include_official_announcements: true,
      }),
    ).toContain('"stop_codes":["260211"]')
  })
})
