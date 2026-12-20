import type { Arrival, BusPosition, RouteMetadata, RouteStop, ScheduledDeparture } from '@/api/client'

export type UkTripKind = 'full_ring' | 'uzuncayir_to_kadikoy' | 'kadikoy_to_uzuncayir'

export const UK_TRIP_LABELS: Record<UkTripKind, string> = {
  full_ring: 'Kadıköy > Uzunçayır > Kadıköy',
  uzuncayir_to_kadikoy: 'Uzunçayır → Kadıköy',
  kadikoy_to_uzuncayir: 'Kadıköy → Uzunçayır',
}

export const UK_TRIP_SHORT_LABELS: Record<UkTripKind, string> = {
  full_ring: '🔄 Tam Ring',
  uzuncayir_to_kadikoy: 'Uzunçayır → Kadıköy',
  kadikoy_to_uzuncayir: 'Kadıköy → Uzunçayır',
}

export const UK_TRIP_BADGE_CLASSES: Record<UkTripKind, string> = {
  full_ring:
    'bg-brand-500/15 text-brand-800 border-brand-600/35 dark:bg-brand-500/20 dark:text-brand-300 dark:border-brand-500/40',
  uzuncayir_to_kadikoy:
    'bg-amber-500/15 text-amber-900 border-amber-600/35 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40',
  kadikoy_to_uzuncayir:
    'bg-emerald-500/15 text-emerald-900 border-emerald-600/35 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40',
}

/**
 * Fold Turkish characters to plain ASCII uppercase for robust place matching.
 */
function foldTr(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw
    .replace(/İ/g, 'I')
    .replace(/ı/g, 'I')
    .replace(/Ş/g, 'S')
    .replace(/ş/g, 'S')
    .replace(/Ğ/g, 'G')
    .replace(/ğ/g, 'G')
    .replace(/Ü/g, 'U')
    .replace(/ü/g, 'U')
    .replace(/Ö/g, 'O')
    .replace(/ö/g, 'O')
    .replace(/Ç/g, 'C')
    .replace(/ç/g, 'C')
    .toUpperCase()
    .trim()
}

export function isUkRoute(routeCode: string | null | undefined): boolean {
  if (!routeCode) return false
  return routeCode.trim().toUpperCase() === 'UK'
}

function mentionsKadikoy(text: string): boolean {
  return text.includes('KADIKOY')
}

function mentionsUzuncayir(text: string): boolean {
  return text.includes('UZUNCAYIR')
}

/**
 * Classify a UK route variant / direction / stop sequence into one of the 3
 * canonical UK trip kinds:
 *   1. `full_ring`: Kadıköy > Uzunçayır > Kadıköy
 *   2. `uzuncayir_to_kadikoy`: Uzunçayır → Kadıköy
 *   3. `kadikoy_to_uzuncayir`: Kadıköy → Uzunçayır
 */
export function classifyUkTrip(params: {
  direction?: string | number | null
  variantCode?: string | null
  directionName?: string | null
  destination?: string | null
  stops?: RouteStop[] | null
}): UkTripKind {
  const { direction, variantCode, directionName, destination, stops } = params

  // 1. Stop sequence is the highest-confidence signal when available (always sort by sequence first)
  if (stops && stops.length >= 2) {
    const ordered = [...stops].sort((a, b) => a.sequence - b.sequence)
    const first = foldTr(ordered[0]?.stop_name)
    const last = foldTr(ordered[ordered.length - 1]?.stop_name)
    const hasUzuncayir = ordered.some((s) => mentionsUzuncayir(foldTr(s.stop_name)))
    if (mentionsKadikoy(first) && mentionsKadikoy(last)) {
      return 'full_ring'
    }
    if (mentionsUzuncayir(first) && mentionsKadikoy(last)) {
      return 'uzuncayir_to_kadikoy'
    }
    if (mentionsKadikoy(first) && mentionsUzuncayir(last)) {
      return 'kadikoy_to_uzuncayir'
    }
    if (first === last && hasUzuncayir) {
      return 'full_ring'
    }
  }

  // 2. Parse metadata direction_name or arrival destination text
  for (const rawText of [directionName, destination]) {
    const combinedText = foldTr(rawText)
    if (!combinedText) continue
    // Explicit ring phrasing or 3-part Kadıköy - Uzunçayır - Kadıköy
    if (combinedText.includes('RING')) {
      return 'full_ring'
    }
    const parts = combinedText
      .split(/\s*(?:->|→|>|-)\s*/)
      .map((p) => p.trim())
      .filter(Boolean)
    if (parts.length >= 2) {
      const start = parts[0]
      const end = parts[parts.length - 1]
      if (mentionsKadikoy(start) && mentionsKadikoy(end)) {
        return 'full_ring'
      }
      if (mentionsUzuncayir(start) && mentionsKadikoy(end)) {
        return 'uzuncayir_to_kadikoy'
      }
      if (mentionsKadikoy(start) && mentionsUzuncayir(end)) {
        return 'kadikoy_to_uzuncayir'
      }
    }
    if (mentionsUzuncayir(combinedText) && !mentionsKadikoy(combinedText)) {
      return 'kadikoy_to_uzuncayir'
    }
    if (mentionsKadikoy(combinedText) && !mentionsUzuncayir(combinedText)) {
      return 'uzuncayir_to_kadikoy'
    }
  }

  // 3. Variant code & direction fallback
  const vc = foldTr(variantCode)
  const dirUpper =
    direction === 0 || direction === '0'
      ? 'G'
      : direction === 1 || direction === '1'
        ? 'D'
        : foldTr(typeof direction === 'string' ? direction : '')

  if (vc.includes('_D_') || dirUpper === 'D') {
    return 'uzuncayir_to_kadikoy'
  }
  if (vc.includes('_') && !vc.endsWith('_D0') && !vc.endsWith('_G0')) {
    return 'kadikoy_to_uzuncayir'
  }

  return 'full_ring'
}

/**
 * Classify a scheduled departure of the UK line using metadata & stops when present.
 */
export function classifyUkDeparture(
  dep: ScheduledDeparture,
  metadata?: RouteMetadata[] | null,
  stops?: RouteStop[] | null,
): UkTripKind {
  const variantCode = dep.route_variant?.trim()
  const meta = variantCode
    ? metadata?.find((m) => m.variant_code === variantCode)
    : metadata?.find((m) => (m.direction === 0 ? 'G' : 'D') === dep.direction)
  const variantStops = variantCode
    ? stops?.filter((s) => s.route_code === variantCode)
    : stops?.filter((s) => s.direction === dep.direction)

  return classifyUkTrip({
    direction: dep.direction,
    variantCode,
    directionName: meta?.direction_name ?? dep.route_name,
    stops: variantStops && variantStops.length >= 2 ? variantStops : undefined,
  })
}

/**
 * Build unified UK ring stop list preserving the closing Kadıköy terminal stop
 * while avoiding unintended duplicate stops in the middle of the loop.
 */
export function buildUnifiedUkStops(
  stops: RouteStop[],
  tripFilter: 'all' | UkTripKind,
  metadata?: RouteMetadata[] | null,
): RouteStop[] {
  if (!stops || stops.length === 0) return []

  // Group by variant (route_code) or direction
  const groups = new Map<string, RouteStop[]>()
  for (const s of stops) {
    const key = s.route_code && s.route_code.includes('_') ? s.route_code : `${s.route_code}_${s.direction}`
    const arr = groups.get(key) ?? []
    arr.push(s)
    groups.set(key, arr)
  }

  const classified: Array<{ key: string; kind: UkTripKind; list: RouteStop[]; isCanonical: boolean }> = []
  for (const [key, list] of groups.entries()) {
    const sorted = [...list].sort((a, b) => a.sequence - b.sequence)
    const meta = metadata?.find((m) => m.variant_code === key)
    const kind = classifyUkTrip({
      direction: sorted[0]?.direction,
      variantCode: key,
      directionName: meta?.direction_name,
      stops: sorted,
    })
    const isCanonical = key.endsWith('_D0') || key.endsWith('_G0')
    classified.push({ key, kind, list: sorted, isCanonical })
  }

  const stitchRing = (): RouteStop[] | null => {
    const outbound =
      classified.find((c) => c.kind === 'kadikoy_to_uzuncayir' && c.isCanonical) ??
      classified.find((c) => c.kind === 'kadikoy_to_uzuncayir')
    const inbound =
      classified.find((c) => c.kind === 'uzuncayir_to_kadikoy' && c.isCanonical) ??
      classified.find((c) => c.kind === 'uzuncayir_to_kadikoy')
    if (!outbound || !inbound) return null
    const stitched = [...outbound.list]
    const lastOutCode = stitched[stitched.length - 1]?.stop_code
    for (let i = 0; i < inbound.list.length; i += 1) {
      const s = inbound.list[i]
      if (i === 0 && s.stop_code === lastOutCode) continue
      stitched.push(s)
    }
    return stitched
  }

  if (tripFilter === 'uzuncayir_to_kadikoy' || tripFilter === 'kadikoy_to_uzuncayir') {
    const match =
      classified.find((c) => c.kind === tripFilter && c.isCanonical) ??
      classified.find((c) => c.kind === tripFilter)
    // Never silently fall through to full ring or opposite leg when a one-way variant is unavailable
    return match ? match.list : []
  }

  // Prefer canonical full ring if available
  const fullRing =
    classified.find((c) => c.kind === 'full_ring' && c.isCanonical) ??
    classified.find((c) => c.kind === 'full_ring')
  if (fullRing) return fullRing.list

  // Otherwise stitch Kadıköy → Uzunçayır followed by Uzunçayır → Kadıköy into a single ring
  const stitched = stitchRing()
  if (stitched) return stitched

  if (tripFilter === 'full_ring') return []

  return classified[0]?.list ?? []
}

function classifyUkTextOnly(rawText: string | null | undefined): UkTripKind | null {
  const combinedText = foldTr(rawText)
  if (!combinedText) return null
  if (combinedText.includes('RING')) return 'full_ring'
  const parts = combinedText
    .split(/\s*(?:->|→|>|-)\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length >= 2) {
    const start = parts[0]
    const end = parts[parts.length - 1]
    if (mentionsKadikoy(start) && mentionsKadikoy(end)) return 'full_ring'
    if (mentionsUzuncayir(start) && mentionsKadikoy(end)) return 'uzuncayir_to_kadikoy'
    if (mentionsKadikoy(start) && mentionsUzuncayir(end)) return 'kadikoy_to_uzuncayir'
  }
  if (mentionsUzuncayir(combinedText) && !mentionsKadikoy(combinedText)) return 'kadikoy_to_uzuncayir'
  if (mentionsKadikoy(combinedText) && !mentionsUzuncayir(combinedText)) return 'uzuncayir_to_kadikoy'
  return null
}

/**
 * Classify a live UK vehicle into one of the 3 canonical UK trip kinds,
 * using explicit variant metadata/stops first, then explicit text, then
 * uniquely matching direction metadata/stop groups when YBS returns bare `UK` + `G`/`D`.
 */
export function classifyUkBus(
  bus: BusPosition,
  metadata?: RouteMetadata[] | null,
  stops?: RouteStop[] | null,
): UkTripKind {
  const variantCode = bus.route_code?.trim()
  const hasExplicitVariant = Boolean(variantCode && variantCode.includes('_'))
  if (hasExplicitVariant) {
    const meta = metadata?.find((m) => m.variant_code === variantCode)
    const variantStops = stops?.filter((s) => s.route_code === variantCode)
    return classifyUkTrip({
      direction: bus.direction_letter,
      variantCode,
      directionName: meta?.direction_name ?? bus.route_name,
      destination: bus.direction,
      stops: variantStops && variantStops.length >= 2 ? variantStops : undefined,
    })
  }

  // If the bus's own route_name / direction text already names a specific UK leg or ring, honor it
  const fromBusText = classifyUkTextOnly(bus.route_name) ?? classifyUkTextOnly(bus.direction)
  if (fromBusText) return fromBusText

  // When YBS returns bare `UK` with direction_letter (`G` or `D`), infer from supplied
  // route metadata or stop groups ONLY when they unambiguously yield a single UK trip kind.
  const dirUpper = foldTr(bus.direction_letter)
  if (dirUpper === 'G' || dirUpper === 'D') {
    const dirNum = dirUpper === 'G' ? 0 : 1
    if (metadata && metadata.length > 0) {
      const matchingMeta = metadata.filter((m) => m.direction === dirNum)
      if (matchingMeta.length > 0) {
        const kinds = new Set<UkTripKind>()
        for (const m of matchingMeta) {
          const mStops = stops?.filter((s) => s.route_code === m.variant_code)
          kinds.add(
            classifyUkTrip({
              direction: m.direction,
              variantCode: m.variant_code,
              directionName: m.direction_name,
              stops: mStops && mStops.length >= 2 ? mStops : undefined,
            }),
          )
        }
        if (kinds.size === 1) {
          return Array.from(kinds)[0]
        }
      }
    }

    if (stops && stops.length >= 2) {
      const matchingStops = stops.filter((s) => foldTr(s.direction) === dirUpper)
      if (matchingStops.length >= 2) {
        const groups = new Map<string, RouteStop[]>()
        for (const s of matchingStops) {
          const key = s.route_code && s.route_code.includes('_') ? s.route_code : `${s.route_code}_${dirUpper}`
          const arr = groups.get(key) ?? []
          arr.push(s)
          groups.set(key, arr)
        }
        const kinds = new Set<UkTripKind>()
        for (const [key, list] of groups.entries()) {
          if (list.length < 2) continue
          const meta = metadata?.find((m) => m.variant_code === key)
          kinds.add(
            classifyUkTrip({
              direction: dirUpper,
              variantCode: key,
              directionName: meta?.direction_name,
              stops: list,
            }),
          )
        }
        if (kinds.size === 1) {
          return Array.from(kinds)[0]
        }
      }
    }
  }

  return classifyUkTrip({
    direction: bus.direction_letter,
    directionName: bus.route_name,
    destination: bus.direction,
  })
}

/**
 * Check whether a live UK bus belongs to the currently selected UK trip filter.
 */
export function matchesUkBusFilter(
  bus: BusPosition,
  tripFilter: 'all' | UkTripKind,
  metadata?: RouteMetadata[] | null,
  stops?: RouteStop[] | null,
): boolean {
  if (tripFilter === 'all') return true
  return classifyUkBus(bus, metadata, stops) === tripFilter
}

/**
 * Determine whether a live bus matches a specific stop row without mixing
 * identical stop_sequence numbers across different directions or variants.
 */
export function doesBusMatchStop(
  bus: BusPosition,
  stop: RouteStop,
  displayedStops?: RouteStop[],
): boolean {
  if (bus.stop_sequence == null || bus.stop_sequence !== stop.sequence) return false

  if (bus.direction_letter && stop.direction) {
    if (bus.direction_letter.trim().toUpperCase() !== stop.direction.trim().toUpperCase()) {
      return false
    }
  }

  const busVariant = bus.route_code?.trim()
  const stopVariant = stop.route_code?.trim()
  if (busVariant && busVariant.includes('_') && stopVariant && stopVariant.includes('_')) {
    if (busVariant !== stopVariant) return false
  }

  // If direction_letter and explicit variant are both missing, avoid lighting up
  // multiple stops that share the same sequence number across stitched legs.
  if (!bus.direction_letter && (!busVariant || !busVariant.includes('_'))) {
    if (bus.nearest_stop) {
      const nearest = foldTr(bus.nearest_stop)
      return nearest === foldTr(stop.stop_code) || nearest === foldTr(stop.stop_name)
    }
    if (displayedStops) {
      const sameSeqCount = displayedStops.filter((s) => s.sequence === stop.sequence).length
      if (sameSeqCount > 1) return false
    }
  }

  return true
}

/**
 * Format a UK arrival destination on StopPage into one of the 3 clean UK trip labels.
 */
export function formatUkArrivalLabel(arrival: Arrival): string {
  const kind = classifyUkTrip({
    destination: arrival.destination,
  })
  return UK_TRIP_LABELS[kind]
}

/**
 * Determine whether a stop view should lock its direction presentation to the UK ring rule
 * (when the active route filter is UK or all observed routes at the stop are exclusively UK).
 */
export function shouldLockStopForUk(
  activeRoutes: Set<string>,
  allRouteCodes: string[],
): boolean {
  if (activeRoutes.size === 1 && activeRoutes.has('UK')) return true
  if (allRouteCodes.length > 0 && allRouteCodes.every((rc) => isUkRoute(rc))) return true
  return false
}
