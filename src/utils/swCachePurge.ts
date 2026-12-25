/**
 * Workbox Cache Storage purge helper for entity-scoped API responses (`iett-api`).
 * Called immediately after `POST /v1/{routes,stops}/{code}/cache/refresh` succeeds so
 * subsequent fetches cannot receive stale SW fallback entries.
 */

export const SW_API_CACHE_NAME = 'iett-api'

const ROUTE_SUFFIXES = ['', '/info', '/stops', '/schedule', '/announcements', '/buses', '/metadata'] as const
const STOP_SUFFIXES = ['', '/info', '/routes', '/announcements', '/arrivals', '/detail'] as const

function normalizePathname(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl, 'http://localhost')
    return parsed.pathname.replace(/\/+$/, '')
  } catch {
    return null
  }
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function buildTargetPaths(kind: 'route' | 'stop', code: string): Set<string> {
  const trimmed = code.trim()
  const out = new Set<string>()
  if (!trimmed) return out

  const prefix = kind === 'route' ? '/v1/routes/' : '/v1/stops/'
  const suffixes = kind === 'route' ? ROUTE_SUFFIXES : STOP_SUFFIXES
  const candidates =
    kind === 'route'
      ? Array.from(new Set([trimmed, trimmed.toUpperCase(), trimmed.toLocaleUpperCase('tr-TR')]))
      : [trimmed]

  for (const candidate of candidates) {
    const encoded = encodeURIComponent(candidate)
    for (const suffix of suffixes) {
      out.add(`${prefix}${encoded}${suffix}`.toLowerCase())
      out.add(`${prefix}${candidate}${suffix}`.toLowerCase())
    }
  }
  return out
}

export async function purgeSwApiCacheForEntity(
  kind: 'route' | 'stop',
  code: string,
): Promise<number> {
  const trimmed = code.trim()
  if (!trimmed) return 0
  if (typeof caches === 'undefined' || typeof caches.open !== 'function') {
    return 0
  }

  const targets = buildTargetPaths(kind, trimmed)
  if (targets.size === 0) return 0

  try {
    const cache = await caches.open(SW_API_CACHE_NAME)
    const requests = await cache.keys()
    let deleted = 0

    for (const req of requests) {
      const pathname = normalizePathname(req.url)
      if (!pathname) continue
      const lowerRaw = pathname.toLowerCase()
      const lowerDecoded = safeDecode(pathname).toLowerCase()
      if (targets.has(lowerRaw) || targets.has(lowerDecoded)) {
        if (await cache.delete(req)) {
          deleted += 1
        }
      }
    }
    return deleted
  } catch {
    return 0
  }
}
