import type { ScheduledDeparture, RouteStop, Arrival, BusPosition } from '@/api/client'

/**
 * Special unified ring rules for Istanbul route UK (Kadıköy > Uzunçayır > Kadıköy).
 *
 * Live IETT data contains 4 variants:
 * - UK_G_D0    (G, ~265–313 trips/day, 15 stops): Full ring Kadıköy > Uzunçayır > Kadıköy
 * - UK_D_D7105 (D, ~3–13 trips/day, 7 stops):    Short trip Uzunçayır → Kadıköy
 * - UK_G_D7104 (G, ~2–23 trips/day, 8 stops):    Short trip Kadıköy → Uzunçayır
 * - UK_G_D7178 (G, 0 trips):                      Unused duplicate ghost variant
 */

export type UkTripKind = 'full_ring' | 'uzuncayir_to_kadikoy' | 'kadikoy_to_uzuncayir' | 'ghost'
export type UkFilterKind = 'all' | 'full_ring' | 'uzuncayir_to_kadikoy' | 'kadikoy_to_uzuncayir'

export const UK_GHOST_VARIANTS = new Set(['UK_G_D7178'])
export const UK_FULL_RING_VARIANT = 'UK_G_D0'
const UK_RETURN_PLATFORM = '266891'
export const UK_TURNAROUND_STOP_CODES = new Set(['292212', UK_RETURN_PLATFORM])

export function isUkRoute(hatKodu: string | null | undefined): boolean {
  return (hatKodu ?? '').trim().toUpperCase() === 'UK'
}

export function isUkRingBus(bus: Pick<BusPosition, 'route_variant' | 'route_code' | 'direction_letter'>): boolean {
  const variant = bus.route_variant?.trim() || (bus.route_code?.includes('_') ? bus.route_code : null)
  // Older providers supply only the line code. UK's only D variant is a short turn.
  return variant ? variant.toUpperCase() === UK_FULL_RING_VARIANT : bus.direction_letter !== 'D'
}

/** YBS gives a 1-based position. RouteStop.sequence can repeat, and both legs report G. */
export function getUkRingLeg(position: number | null, loop: readonly RouteStop[]): 'to' | 'from' | null {
  if (position == null || !Number.isInteger(position) || position < 1 || position > loop.length) return null
  const firstReturnIndex = loop.findIndex((s) => s.stop_code === UK_RETURN_PLATFORM)
  if (firstReturnIndex <= 0) return null
  return position - 1 < firstReturnIndex ? 'to' : 'from'
}

export function classifyUkVariant(
  variantCode: string | null | undefined,
  direction?: string | null,
): UkTripKind {
  const v = (variantCode ?? '').trim().toUpperCase()
  if (UK_GHOST_VARIANTS.has(v)) return 'ghost'
  if (v === 'UK_D_D7105' || v.includes('_D7105') || (direction ?? '').toUpperCase() === 'D') {
    return 'uzuncayir_to_kadikoy'
  }
  if (v === 'UK_G_D7104' || v.includes('_D7104')) {
    return 'kadikoy_to_uzuncayir'
  }
  return 'full_ring'
}

export function getUkTripLabel(kind: Exclude<UkTripKind, 'ghost'>): string {
  switch (kind) {
    case 'full_ring':
      return 'Kadıköy > Uzunçayır > Kadıköy'
    case 'uzuncayir_to_kadikoy':
      return 'Uzunçayır → Kadıköy'
    case 'kadikoy_to_uzuncayir':
      return 'Kadıköy → Uzunçayır'
  }
}

export function getUkShortBadge(kind: Exclude<UkTripKind, 'ghost'>): string {
  switch (kind) {
    case 'full_ring':
      return 'Ring'
    case 'uzuncayir_to_kadikoy':
      return 'U→K'
    case 'kadikoy_to_uzuncayir':
      return 'K→U'
  }
}

export interface UkClassifiedDeparture extends ScheduledDeparture {
  ukKind: Exclude<UkTripKind, 'ghost'>
}

export function classifyUkSchedule(
  schedule: readonly ScheduledDeparture[],
  dayType: string,
  filter: UkFilterKind = 'all',
): UkClassifiedDeparture[] {
  const result: UkClassifiedDeparture[] = []
  for (const dep of schedule) {
    if (dep.day_type !== dayType) continue
    const kind = classifyUkVariant(dep.route_variant, dep.direction)
    if (kind === 'ghost') continue
    if (filter !== 'all' && kind !== filter) continue
    result.push({ ...dep, ukKind: kind })
  }
  return result.sort((a, b) => a.departure_time.localeCompare(b.departure_time))
}

/**
 * Extracts the clean 15-stop full ring loop (UK_G_D0) without hiding the terminal return stop.
 */
export function selectUkLoopStops(stops: readonly RouteStop[]): RouteStop[] {
  const fullRing = stops
    .filter((s) => s.route_code.toUpperCase() === UK_FULL_RING_VARIANT)
    .sort((a, b) => a.sequence - b.sequence)
  if (fullRing.length > 0) return fullRing

  // SOAP and HTML may report only UK. Never substitute a short turn for a missing loop.
  const plain = stops.filter((s) => isUkRoute(s.route_code) && s.direction !== 'D')
  const fallback = plain.find((s) => s.direction === 'G') ?? plain[0]
  if (!fallback) return []
  return plain
    .filter((s) => s.direction === fallback.direction)
    .sort((a, b) => a.sequence - b.sequence)
}

/**
 * Formats an Arrival row for route UK on StopPage so riders see clear ring semantics
 * instead of ambiguous bi-directional IETT destination strings.
 */
export function formatUkArrivalDestination(arrival: Pick<Arrival, 'route_code' | 'destination'>): string {
  if (!isUkRoute(arrival.route_code)) return arrival.destination
  const dest = (arrival.destination ?? '').toLocaleUpperCase('tr-TR')
  if (dest.includes('UZUNÇAYIR') && !dest.includes('KADIKÖY')) {
    return 'Kadıköy → Uzunçayır'
  }
  if (dest.includes('KADIKÖY') && !dest.includes('UZUNÇAYIR')) {
    return 'Uzunçayır → Kadıköy'
  }
  return 'Ring · Kadıköy > Uzunçayır > Kadıköy'
}
