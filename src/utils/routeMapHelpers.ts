import type { BusPosition, RouteMetadata } from '@/api/client'

const EARTH_RADIUS_M = 6_371_000
export const MIN_HEADING_DISPLACEMENT_M = 15

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const rLat1 = toRad(lat1)
  const rLat2 = toRad(lat2)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/**
 * Compute compass heading in degrees (0 = North, 90 = East, 180 = South, 270 = West)
 * from consecutive trail coordinates when displacement is >= 15 meters.
 */
export function computeTrailHeadingDeg(
  bus: Pick<BusPosition, 'latitude' | 'longitude' | 'trail'>,
  minDisplacementM: number = MIN_HEADING_DISPLACEMENT_M,
): number | null {
  const rawPts: Array<{ lat: number; lon: number }> = []
  if (Array.isArray(bus.trail)) {
    for (const pt of bus.trail) {
      if (Number.isFinite(pt.lat) && Number.isFinite(pt.lon)) {
        rawPts.push({ lat: pt.lat, lon: pt.lon })
      }
    }
  }
  if (Number.isFinite(bus.latitude) && Number.isFinite(bus.longitude)) {
    const last = rawPts[rawPts.length - 1]
    if (!last || last.lat !== bus.latitude || last.lon !== bus.longitude) {
      rawPts.push({ lat: bus.latitude, lon: bus.longitude })
    }
  }

  if (rawPts.length < 2) return null

  const p2 = rawPts[rawPts.length - 1]
  const p1 = rawPts[rawPts.length - 2]
  const distM = haversineMeters(p1.lat, p1.lon, p2.lat, p2.lon)
  if (distM < minDisplacementM) return null

  const toRad = (deg: number) => (deg * Math.PI) / 180
  const toDeg = (rad: number) => (rad * 180) / Math.PI
  const dLon = toRad(p2.lon - p1.lon)
  const lat1 = toRad(p1.lat)
  const lat2 = toRad(p2.lat)
  const y = Math.sin(dLon) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon)
  return Math.round(((toDeg(Math.atan2(y, x)) + 360) % 360))
}

/**
 * Compute active bus counts keyed by variant_code.
 * Uses `b.route_variant` when present; otherwise falls back via `b.direction_letter`
 * ('G'/'D') to that direction's canonical `_G0`/`_D0` or primary variant.
 */
export function computeVariantBusCounts(
  buses: BusPosition[] | null | undefined,
  metadata: RouteMetadata[] | null | undefined,
  stopsDirections: string[] = [],
  primaryVariantByDirection?: Record<string, string>,
): Record<string, number> {
  const counts: Record<string, number> = {}
  if (!buses || buses.length === 0) return counts

  const primaryByDir: Record<string, string> = {}
  for (const dirLetter of ['G', 'D'] as const) {
    const dirNum = dirLetter === 'G' ? 0 : 1
    const dirVariants = (metadata ?? []).filter((m) => m.direction === dirNum)
    const rulePrimaryCode = primaryVariantByDirection?.[dirLetter]?.toUpperCase()
    const rulePrimary = rulePrimaryCode
      ? dirVariants.find((m) => m.variant_code.toUpperCase() === rulePrimaryCode)
      : undefined
    const canonical =
      rulePrimary ??
      dirVariants.find((m) => m.variant_code.endsWith('_G0') || m.variant_code.endsWith('_D0')) ??
      dirVariants[0]
    if (canonical) {
      primaryByDir[dirLetter] = canonical.variant_code
    } else if (rulePrimaryCode) {
      primaryByDir[dirLetter] = primaryVariantByDirection![dirLetter]
    } else if (stopsDirections.includes(dirLetter)) {
      primaryByDir[dirLetter] = `UNKNOWN_${dirLetter}`
    }
  }

  for (const b of buses) {
    const explicitVariant = b.route_variant?.trim()
    if (explicitVariant) {
      counts[explicitVariant] = (counts[explicitVariant] ?? 0) + 1
      continue
    }
    const dirLetter = b.direction_letter?.trim().toUpperCase()
    if (dirLetter && primaryByDir[dirLetter]) {
      const target = primaryByDir[dirLetter]
      counts[target] = (counts[target] ?? 0) + 1
    }
  }

  return counts
}
