import type { ScheduledDeparture, RouteStop, Arrival, BusPosition } from '@/api/client'
import {
  BUNDLED_ROUTE_RULES,
  classifyRouteSchedule,
  classifyRouteVariant,
  formatRuleArrivalDestination,
  getRouteRule,
  getRuleRingLeg,
  isRuleRingBus,
  selectRuleLoopStops,
} from '@/utils/routeRulesEngine'

/**
 * Backward-compatible wrapper around the declarative Route Rules Engine for route UK.
 *
 * Live IETT data contains 4 variants:
 * - UK_G_D0    (G, ~265–313 trips/day, 15 stops): Full ring Kadıköy > Uzunçayır > Kadıköy
 * - UK_D_D7105 (D, ~3–13 trips/day, 7 stops):    Short trip Uzunçayır → Kadıköy
 * - UK_G_D7104 (G, ~2–23 trips/day, 8 stops):    Short trip Kadıköy → Uzunçayır
 * - UK_G_D7178 (G, 0 trips):                      Unused duplicate ghost variant
 */

export type UkTripKind = 'full_ring' | 'uzuncayir_to_kadikoy' | 'kadikoy_to_uzuncayir' | 'ghost'
export type UkFilterKind = 'all' | 'full_ring' | 'uzuncayir_to_kadikoy' | 'kadikoy_to_uzuncayir'

const UK_RULE = getRouteRule('UK', BUNDLED_ROUTE_RULES)!

export const UK_GHOST_VARIANTS = new Set(UK_RULE.ghostVariants ?? ['UK_G_D7178'])
export const UK_FULL_RING_VARIANT = UK_RULE.primaryRingVariant ?? 'UK_G_D0'
export const UK_TURNAROUND_STOP_CODES = new Set(UK_RULE.turnaroundStopCodes ?? ['292212', '266891'])

export function isUkRoute(hatKodu: string | null | undefined): boolean {
  return (hatKodu ?? '').trim().toUpperCase() === 'UK'
}

export function isUkRingBus(
  bus: Pick<BusPosition, 'route_variant' | 'route_code' | 'direction_letter'>,
): boolean {
  return isRuleRingBus(UK_RULE, bus)
}

/** YBS gives a 1-based position. RouteStop.sequence can repeat, and both legs report G. */
export function getUkRingLeg(
  position: number | null,
  loop: readonly RouteStop[],
): 'to' | 'from' | null {
  return getRuleRingLeg(UK_RULE, position, loop)
}

export function classifyUkVariant(
  variantCode: string | null | undefined,
  direction?: string | null,
): UkTripKind {
  const result = classifyRouteVariant(UK_RULE, variantCode, direction)
  if (result === 'ghost') return 'ghost'
  if (
    result &&
    (result.id === 'full_ring' ||
      result.id === 'uzuncayir_to_kadikoy' ||
      result.id === 'kadikoy_to_uzuncayir')
  ) {
    return result.id
  }
  return 'full_ring'
}

export function getUkTripLabel(kind: Exclude<UkTripKind, 'ghost'>): string {
  const found = UK_RULE.tripKinds?.find((k) => k.id === kind)
  if (found) return found.label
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
  const found = UK_RULE.tripKinds?.find((k) => k.id === kind)
  if (found) return found.shortBadge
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
  return classifyRouteSchedule(UK_RULE, schedule, dayType, filter).map((dep) => ({
    route_code: dep.route_code,
    route_name: dep.route_name,
    route_variant: dep.route_variant,
    direction: dep.direction,
    day_type: dep.day_type,
    service_type: dep.service_type,
    departure_time: dep.departure_time,
    ...(dep.official_note_id !== undefined ? { official_note_id: dep.official_note_id } : {}),
    ukKind: dep.tripKindId as Exclude<UkTripKind, 'ghost'>,
  }))
}

/**
 * Extracts the clean 15-stop full ring loop (UK_G_D0) without hiding the terminal return stop.
 */
export function selectUkLoopStops(stops: readonly RouteStop[]): RouteStop[] {
  return selectRuleLoopStops(UK_RULE, 'UK', stops)
}

/**
 * Formats an Arrival row for route UK on StopPage so riders see clear ring semantics
 * instead of ambiguous bi-directional IETT destination strings.
 */
export function formatUkArrivalDestination(
  arrival: Pick<Arrival, 'route_code' | 'destination'> & { route_variant?: string | null },
): string {
  if (!isUkRoute(arrival.route_code)) return arrival.destination
  return formatRuleArrivalDestination(arrival, BUNDLED_ROUTE_RULES)
}
