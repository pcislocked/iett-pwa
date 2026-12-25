import type { Arrival, BusPosition, RouteMetadata, RouteStop, ScheduledDeparture } from '@/api/client'
import type { DirectionTabLabel } from '@/utils/routeDirectionLabels'
import { extractDeparCode } from '@/utils/etaFormat'

export type RouteRuleMode = 'unified_ring' | 'standard'
export type TripKindTone = 'emerald' | 'amber' | 'sky'

export interface RouteTripKindRule {
  id: string
  label: string
  shortBadge: string
  isPrimaryRing?: boolean
  tone?: TripKindTone
  matchVariants?: string[]
  matchVariantSubstrings?: string[]
  matchDirections?: string[]
}

export interface RouteDirectionTabOverride {
  stopName: string
  tagKind?: 'departure' | 'direction' | null
}

export interface RouteArrivalDestinationRule {
  matchVariants?: string[]
  matchVariantSubstrings?: string[]
  includesAll?: string[]
  includesAny?: string[]
  excludesAny?: string[]
  label: string
}

export interface RouteRingLegsConfig {
  toLabelKey?: string
  toLabel?: string
  fromLabelKey?: string
  fromLabel?: string
  toColor?: string
  fromColor?: string
}

export interface RouteRule {
  mode: RouteRuleMode
  disabled?: boolean
  primaryRingVariant?: string
  primaryVariantByDirection?: Record<string, string>
  hideDirections?: string[]
  ghostVariants?: string[]
  turnaroundStopCodes?: string[]
  returnStartStopCode?: string
  defaultMapCenter?: [number, number]
  defaultTimetableView?: 'frequency' | 'raw'
  routeNameOverride?: string
  ringLegs?: RouteRingLegsConfig
  tripKinds?: RouteTripKindRule[]
  directionTabOverrides?: Record<string, RouteDirectionTabOverride>
  arrivalDestinationRules?: RouteArrivalDestinationRule[]
  defaultArrivalDestination?: string
}

export interface RouteRulesConfig {
  version: number
  routes: Record<string, RouteRule>
}

export interface ClassifiedRouteDeparture extends ScheduledDeparture {
  tripKindId: string
  tripKind: RouteTripKindRule
}

/**
 * Bundled default rules kept 1:1 in sync with `public/route-rules.json`
 * for synchronous zero-latency fallback when offline or before OOB fetch completes.
 */
export const BUNDLED_ROUTE_RULES: RouteRulesConfig = {
  version: 1,
  routes: {
    UK: {
      mode: 'unified_ring',
      primaryRingVariant: 'UK_G_D0',
      primaryVariantByDirection: {
        G: 'UK_G_D0',
      },
      turnaroundStopCodes: ['292212', '266891'],
      returnStartStopCode: '266891',
      ghostVariants: ['UK_G_D7178'],
      defaultMapCenter: [41.0, 29.04],
      defaultTimetableView: 'frequency',
      ringLegs: {
        toLabelKey: 'routes.ukToUzuncayir',
        fromLabelKey: 'routes.ukFromUzuncayir',
        toColor: '#2563eb',
        fromColor: '#f59e0b',
      },
      tripKinds: [
        {
          id: 'full_ring',
          label: 'Kadıköy > Uzunçayır > Kadıköy',
          shortBadge: 'Ring',
          isPrimaryRing: true,
          matchVariants: ['UK_G_D0'],
        },
        {
          id: 'uzuncayir_to_kadikoy',
          label: 'Uzunçayır → Kadıköy',
          shortBadge: 'U→K',
          tone: 'emerald',
          matchVariants: ['UK_D_D7105'],
          matchVariantSubstrings: ['_D7105'],
          matchDirections: ['D'],
        },
        {
          id: 'kadikoy_to_uzuncayir',
          label: 'Kadıköy → Uzunçayır',
          shortBadge: 'K→U',
          tone: 'amber',
          matchVariants: ['UK_G_D7104'],
          matchVariantSubstrings: ['_D7104'],
        },
      ],
      arrivalDestinationRules: [
        {
          matchVariants: ['UK_G_D7104'],
          matchVariantSubstrings: ['_D7104'],
          label: 'Kadıköy → Uzunçayır',
        },
        {
          matchVariants: ['UK_D_D7105'],
          matchVariantSubstrings: ['_D7105'],
          label: 'Uzunçayır → Kadıköy',
        },
        {
          includesAll: ['UZUNÇAYIR'],
          excludesAny: ['KADIKÖY'],
          label: 'Kadıköy → Uzunçayır',
        },
        {
          includesAll: ['KADIKÖY'],
          excludesAny: ['UZUNÇAYIR'],
          label: 'Uzunçayır → Kadıköy',
        },
      ],
      defaultArrivalDestination: 'Ring · Kadıköy > Uzunçayır > Kadıköy',
    },
    '98D': {
      mode: 'unified_ring',
      primaryRingVariant: '98D_G_D7754',
      primaryVariantByDirection: {
        G: '98D_G_D7754',
      },
      ghostVariants: ['98D_G_D8217', '98D_G_D8958', '98D_D_D8218', '98D_D_D8959'],
      defaultTimetableView: 'raw',
      tripKinds: [
        {
          id: 'full_ring',
          label: 'Yeni Mahalle > Bakırköy > Yeni Mahalle',
          shortBadge: 'Ring',
          isPrimaryRing: true,
          matchVariants: ['98D_G_D7754'],
          matchVariantSubstrings: ['_D7754'],
        },
        {
          id: 'short_ziraat',
          label: 'Yeni Mahalle → Ziraat Odası',
          shortBadge: 'YM→ZO',
          tone: 'amber',
          matchVariants: ['98D_G_D0'],
        },
        {
          id: 'short_bakirkoy',
          label: 'Bakırköy → Yeni Mahalle',
          shortBadge: 'B→YM',
          tone: 'emerald',
          matchVariants: ['98D_D_D0'],
          matchDirections: ['D'],
        },
      ],
      arrivalDestinationRules: [
        {
          matchVariants: ['98D_G_D0'],
          label: 'Yeni Mahalle → Ziraat Odası',
        },
        {
          matchVariants: ['98D_D_D0'],
          label: 'Bakırköy → Yeni Mahalle',
        },
        {
          matchVariants: ['98D_G_D7754'],
          matchVariantSubstrings: ['_D7754'],
          label: 'Ring · Yeni Mahalle > Bakırköy > Yeni Mahalle',
        },
        {
          includesAll: ['ZİRAAT'],
          label: 'Yeni Mahalle → Ziraat Odası',
        },
        {
          includesAll: ['YENİ MAHALLE'],
          excludesAny: ['BAKIRKÖY'],
          label: 'Bakırköy → Yeni Mahalle',
        },
      ],
      defaultArrivalDestination: 'Ring · Yeni Mahalle > Bakırköy > Yeni Mahalle',
    },
    UM13: {
      mode: 'unified_ring',
      primaryRingVariant: 'UM13_G_D3186',
      primaryVariantByDirection: {
        G: 'UM13_G_D3186',
      },
      hideDirections: ['D'],
      ghostVariants: ['UM13_D_D0'],
      defaultTimetableView: 'raw',
      tripKinds: [
        {
          id: 'full_ring',
          label: 'Küçüksu Kasrı > Ümraniye > Küçüksu Kasrı',
          shortBadge: 'Ring',
          isPrimaryRing: true,
          matchVariants: ['UM13_G_D3186'],
          matchVariantSubstrings: ['_D3186'],
        },
        {
          id: 'short_eah',
          label: 'Küçüksu Kasrı → Ümraniye E.A.H.',
          shortBadge: 'K→EAH',
          tone: 'amber',
          matchVariants: ['UM13_G_D0'],
        },
      ],
      arrivalDestinationRules: [
        {
          matchVariants: ['UM13_G_D0'],
          label: 'Küçüksu Kasrı → Ümraniye E.A.H.',
        },
        {
          matchVariants: ['UM13_G_D3186'],
          matchVariantSubstrings: ['_D3186'],
          label: 'Ring · Küçüksu Kasrı > Ümraniye > Küçüksu Kasrı',
        },
        {
          includesAny: ['E.A.H', 'EĞİTİM', 'HASTANE'],
          excludesAny: ['KÜÇÜKSU'],
          label: 'Küçüksu Kasrı → Ümraniye E.A.H.',
        },
      ],
      defaultArrivalDestination: 'Ring · Küçüksu Kasrı > Ümraniye > Küçüksu Kasrı',
    },
  },
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanStringArray(value: unknown, uppercase = false): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out = value
    .filter((item): item is string => typeof item === 'string')
    .map((s) => (uppercase ? s.trim().toUpperCase() : s.trim()))
    .filter(Boolean)
  return out.length > 0 ? out : undefined
}

function cleanString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function parseTripKinds(value: unknown): RouteTripKindRule[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: RouteTripKindRule[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    const id = cleanString(item.id)
    const label = cleanString(item.label)
    const shortBadge = cleanString(item.shortBadge)
    if (!id || !label || !shortBadge) continue
    const tone =
      item.tone === 'emerald' || item.tone === 'amber' || item.tone === 'sky'
        ? item.tone
        : undefined
    out.push({
      id,
      label,
      shortBadge,
      ...(item.isPrimaryRing === true ? { isPrimaryRing: true } : {}),
      ...(tone ? { tone } : {}),
      ...(cleanStringArray(item.matchVariants, true)
        ? { matchVariants: cleanStringArray(item.matchVariants, true) }
        : {}),
      ...(cleanStringArray(item.matchVariantSubstrings, true)
        ? { matchVariantSubstrings: cleanStringArray(item.matchVariantSubstrings, true) }
        : {}),
      ...(cleanStringArray(item.matchDirections, true)
        ? { matchDirections: cleanStringArray(item.matchDirections, true) }
        : {}),
    })
  }
  return out.length > 0 ? out : undefined
}

function parseDirectionTabOverrides(
  value: unknown,
): Record<string, RouteDirectionTabOverride> | undefined {
  if (!isRecord(value)) return undefined
  const out: Record<string, RouteDirectionTabOverride> = {}
  for (const [dirKey, rawOverride] of Object.entries(value)) {
    const dir = dirKey.trim().toUpperCase()
    if (!dir || !isRecord(rawOverride)) continue
    const stopName = cleanString(rawOverride.stopName)
    if (!stopName) continue
    const tagKind =
      rawOverride.tagKind === 'departure' ||
      rawOverride.tagKind === 'direction' ||
      rawOverride.tagKind === null
        ? rawOverride.tagKind
        : undefined
    out[dir] = tagKind !== undefined ? { stopName, tagKind } : { stopName }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function parseArrivalDestinationRules(value: unknown): RouteArrivalDestinationRule[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: RouteArrivalDestinationRule[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    const label = cleanString(item.label)
    if (!label) continue
    const matchVariants = cleanStringArray(item.matchVariants, true)
    const matchVariantSubstrings = cleanStringArray(item.matchVariantSubstrings, true)
    const includesAll = cleanStringArray(item.includesAll)
    const includesAny = cleanStringArray(item.includesAny)
    const excludesAny = cleanStringArray(item.excludesAny)
    if (!matchVariants && !matchVariantSubstrings && !includesAll && !includesAny && !excludesAny) {
      continue
    }
    out.push({
      label,
      ...(matchVariants ? { matchVariants } : {}),
      ...(matchVariantSubstrings ? { matchVariantSubstrings } : {}),
      ...(includesAll ? { includesAll } : {}),
      ...(includesAny ? { includesAny } : {}),
      ...(excludesAny ? { excludesAny } : {}),
    })
  }
  return out.length > 0 ? out : undefined
}

function parsePrimaryVariantByDirection(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined
  const out: Record<string, string> = {}
  for (const [dirKey, variantVal] of Object.entries(value)) {
    const dir = dirKey.trim().toUpperCase()
    const variant = cleanString(variantVal)?.toUpperCase()
    if (dir && variant) out[dir] = variant
  }
  return Object.keys(out).length > 0 ? out : undefined
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/

export const SUPPORTED_ROUTE_RULES_VERSION = 1

function sanitizeHexColor(value: unknown): string | undefined {
  const s = cleanString(value)
  return s && HEX_COLOR_RE.test(s) ? s : undefined
}

function parseRingLegs(value: unknown): RouteRingLegsConfig | undefined {
  if (!isRecord(value)) return undefined
  const toColor = sanitizeHexColor(value.toColor)
  const fromColor = sanitizeHexColor(value.fromColor)
  const cfg: RouteRingLegsConfig = {
    ...(cleanString(value.toLabelKey) ? { toLabelKey: cleanString(value.toLabelKey) } : {}),
    ...(cleanString(value.toLabel) ? { toLabel: cleanString(value.toLabel) } : {}),
    ...(cleanString(value.fromLabelKey) ? { fromLabelKey: cleanString(value.fromLabelKey) } : {}),
    ...(cleanString(value.fromLabel) ? { fromLabel: cleanString(value.fromLabel) } : {}),
    ...(toColor ? { toColor } : {}),
    ...(fromColor ? { fromColor } : {}),
  }
  return Object.keys(cfg).length > 0 ? cfg : undefined
}

function parseRouteRule(raw: unknown): RouteRule | null {
  if (!isRecord(raw)) return null
  const mode: RouteRuleMode = raw.mode === 'unified_ring' ? 'unified_ring' : 'standard'
  if (raw.mode !== undefined && raw.mode !== 'unified_ring' && raw.mode !== 'standard') {
    return null
  }

  let defaultMapCenter: [number, number] | undefined
  if (
    Array.isArray(raw.defaultMapCenter) &&
    raw.defaultMapCenter.length === 2 &&
    typeof raw.defaultMapCenter[0] === 'number' &&
    typeof raw.defaultMapCenter[1] === 'number' &&
    Number.isFinite(raw.defaultMapCenter[0]) &&
    Number.isFinite(raw.defaultMapCenter[1])
  ) {
    defaultMapCenter = [raw.defaultMapCenter[0], raw.defaultMapCenter[1]]
  }

  const defaultTimetableView =
    raw.defaultTimetableView === 'frequency' || raw.defaultTimetableView === 'raw'
      ? raw.defaultTimetableView
      : undefined

  const primaryRingVariant = cleanString(raw.primaryRingVariant)?.toUpperCase()
  const primaryVariantByDirection = parsePrimaryVariantByDirection(raw.primaryVariantByDirection)
  const hideDirections = cleanStringArray(raw.hideDirections, true)
  const ghostVariants = cleanStringArray(raw.ghostVariants, true)
  const turnaroundStopCodes = cleanStringArray(raw.turnaroundStopCodes)
  const returnStartStopCode = cleanString(raw.returnStartStopCode)
  const routeNameOverride = cleanString(raw.routeNameOverride)
  const ringLegs = parseRingLegs(raw.ringLegs)
  const tripKinds = parseTripKinds(raw.tripKinds)
  const directionTabOverrides = parseDirectionTabOverrides(raw.directionTabOverrides)
  const arrivalDestinationRules = parseArrivalDestinationRules(raw.arrivalDestinationRules)
  const defaultArrivalDestination = cleanString(raw.defaultArrivalDestination)

  return {
    mode,
    ...(raw.disabled === true ? { disabled: true } : {}),
    ...(primaryRingVariant ? { primaryRingVariant } : {}),
    ...(primaryVariantByDirection ? { primaryVariantByDirection } : {}),
    ...(hideDirections ? { hideDirections } : {}),
    ...(ghostVariants ? { ghostVariants } : {}),
    ...(turnaroundStopCodes ? { turnaroundStopCodes } : {}),
    ...(returnStartStopCode ? { returnStartStopCode } : {}),
    ...(defaultMapCenter ? { defaultMapCenter } : {}),
    ...(defaultTimetableView ? { defaultTimetableView } : {}),
    ...(routeNameOverride ? { routeNameOverride } : {}),
    ...(ringLegs ? { ringLegs } : {}),
    ...(tripKinds ? { tripKinds } : {}),
    ...(directionTabOverrides ? { directionTabOverrides } : {}),
    ...(arrivalDestinationRules ? { arrivalDestinationRules } : {}),
    ...(defaultArrivalDestination ? { defaultArrivalDestination } : {}),
  }
}

/**
 * Schema-validates an untrusted JSON payload (e.g. from GitHub OOB fetch).
 * Returns `null` when the payload structure is invalid.
 */
export function validateRouteRulesConfig(raw: unknown): RouteRulesConfig | null {
  if (!isRecord(raw)) return null
  if (
    typeof raw.version !== 'number' ||
    !Number.isInteger(raw.version) ||
    raw.version !== SUPPORTED_ROUTE_RULES_VERSION
  ) {
    return null
  }
  if (!isRecord(raw.routes)) return null

  const routes: Record<string, RouteRule> = {}
  for (const [rawCode, rawRule] of Object.entries(raw.routes)) {
    const code = rawCode.trim().toUpperCase()
    if (!code) continue
    const parsed = parseRouteRule(rawRule)
    if (!parsed) continue
    routes[code] = parsed
  }

  return { version: raw.version, routes }
}

/**
 * Merges a validated OOB config onto the bundled fallback rules.
 * Invalid remote payloads silently keep `base` intact.
 * Remote routes with `disabled: true` remove a bundled route override cleanly.
 */
export function mergeRouteRules(
  base: RouteRulesConfig,
  remoteRaw: unknown,
): RouteRulesConfig {
  const remote = validateRouteRulesConfig(remoteRaw)
  if (!remote) return base

  const mergedRoutes: Record<string, RouteRule> = { ...base.routes }
  for (const [code, rule] of Object.entries(remote.routes)) {
    if (rule.disabled) {
      delete mergedRoutes[code]
    } else {
      mergedRoutes[code] = rule
    }
  }

  return {
    version: Math.max(base.version, remote.version),
    routes: mergedRoutes,
  }
}

export function normalizeRouteCode(hatKodu: string | null | undefined): string {
  return (hatKodu ?? '').trim().toUpperCase()
}

export function getRouteRule(
  hatKodu: string | null | undefined,
  config: RouteRulesConfig = BUNDLED_ROUTE_RULES,
): RouteRule | null {
  const code = normalizeRouteCode(hatKodu)
  if (!code) return null
  const rule = config.routes[code]
  if (!rule || rule.disabled) return null
  return rule
}

export function isUnifiedRingRule(
  rule: RouteRule | null | undefined,
): rule is RouteRule & { mode: 'unified_ring' } {
  return Boolean(rule && rule.mode === 'unified_ring')
}

export function isPrimaryRuleVariant(
  rule: RouteRule | null | undefined,
  routeVariant?: string | null,
): boolean {
  if (!rule || rule.disabled || !routeVariant) return false
  const normalized = routeVariant.trim().toUpperCase()
  if (!normalized) return false
  if (rule.primaryRingVariant && rule.primaryRingVariant.toUpperCase() === normalized) {
    return true
  }
  if (rule.primaryVariantByDirection) {
    for (const primary of Object.values(rule.primaryVariantByDirection)) {
      if (primary && primary.toUpperCase() === normalized) return true
    }
  }
  if (rule.mode === 'unified_ring' && rule.tripKinds?.length) {
    for (const kind of rule.tripKinds) {
      if (kind.isPrimaryRing || rule.ringLegs) {
        if (kind.matchVariants?.some((v) => v.toUpperCase() === normalized)) return true
        if (kind.matchVariantSubstrings?.some((sub) => normalized.includes(sub.toUpperCase()))) return true
      }
    }
  }
  return false
}

/**
 * Returns true if a non-canonical variant (`_Dxxxx`) has the exact same ordered
 * `stop_code` sequence as the canonical `_D0`/`_G0` variant for its direction.
 */
export function isVariantStopListIdenticalToCanonical(
  variantCode: string | null | undefined,
  stops: RouteStop[] | null | undefined,
): boolean {
  if (!variantCode || !stops?.length) return false
  const trimmed = variantCode.trim()
  if (!trimmed || /_[DG]0$/i.test(trimmed)) return false
  const upperTarget = trimmed.toUpperCase()

  const targetStops = stops.filter((s) => s.route_code?.trim().toUpperCase() === upperTarget)
  if (targetStops.length === 0) return false

  const dir = targetStops[0].direction
  const canonicalStopsByVariant = new Map<string, RouteStop[]>()
  for (const s of stops) {
    if (s.direction !== dir || !s.route_code) continue
    const code = s.route_code.trim()
    if (!/_[DG]0$/i.test(code)) continue
    const upperCode = code.toUpperCase()
    const list = canonicalStopsByVariant.get(upperCode) ?? []
    list.push(s)
    canonicalStopsByVariant.set(upperCode, list)
  }
  if (canonicalStopsByVariant.size === 0) return false

  const toSig = (list: RouteStop[]): string =>
    [...list]
      .sort((a, b) => a.sequence - b.sequence)
      .map((s) => s.stop_code)
      .join('|')

  const targetSig = toSig(targetStops)
  for (const canonStops of canonicalStopsByVariant.values()) {
    if (canonStops.length > 0 && toSig(canonStops) === targetSig) {
      return true
    }
  }
  return false
}

export interface HeaderVariantBadge {
  kind: 'depar' | 'main'
  code: string
}

export function resolveHeaderVariantBadge(opts: {
  routeVariant?: string | null
  isTrueDepar?: boolean | null
  rule?: RouteRule | null
  devMode?: boolean
}): HeaderVariantBadge | null {
  const code = extractDeparCode(opts.routeVariant)
  if (!code) return null
  const isCanonicalEquivalent =
    opts.isTrueDepar === false || isPrimaryRuleVariant(opts.rule, opts.routeVariant)
  if (isCanonicalEquivalent) {
    return opts.devMode ? { kind: 'main', code } : null
  }
  return { kind: 'depar', code }
}

export function resolveVisibleDeparCode(opts: {
  routeVariant?: string | null
  isTrueDepar?: boolean | null
  rule?: RouteRule | null
  devMode?: boolean
  allowDevRaw?: boolean
}): string | null {
  const code = extractDeparCode(opts.routeVariant)
  if (!code) return null
  const suppressed =
    opts.isTrueDepar === false || isPrimaryRuleVariant(opts.rule, opts.routeVariant)
  if (suppressed) {
    return opts.devMode && opts.allowDevRaw ? code : null
  }
  return code
}

export function isGhostVariant(
  rule: RouteRule | null | undefined,
  variantCode: string | null | undefined,
): boolean {
  if (!rule?.ghostVariants?.length || !variantCode) return false
  const upper = variantCode.trim().toUpperCase()
  return rule.ghostVariants.some((g) => g.toUpperCase() === upper)
}

export function isHiddenDirection(
  rule: RouteRule | null | undefined,
  direction: string | null | undefined,
): boolean {
  if (!rule?.hideDirections?.length || !direction) return false
  const upper = direction.trim().toUpperCase()
  return rule.hideDirections.some((d) => d.toUpperCase() === upper)
}

export function isRuleTurnaroundStop(
  rule: RouteRule | null | undefined,
  stopCode: string | null | undefined,
): boolean {
  if (!rule?.turnaroundStopCodes?.length || !stopCode) return false
  return rule.turnaroundStopCodes.includes(stopCode.trim())
}

export function getPrimaryTripKind(rule: RouteRule | null | undefined): RouteTripKindRule | null {
  if (!rule?.tripKinds?.length) return null
  return (
    rule.tripKinds.find((k) => k.isPrimaryRing) ??
    rule.tripKinds.find((k) => k.id === 'full_ring') ??
    rule.tripKinds[0] ??
    null
  )
}

export function getRuleRouteTitle(rule: RouteRule | null | undefined): string | null {
  if (!rule) return null
  if (rule.routeNameOverride) return rule.routeNameOverride
  return getPrimaryTripKind(rule)?.label ?? null
}

export function getPreferredVariantForDirection(
  rule: RouteRule | null | undefined,
  direction: string | null | undefined,
  availableVariants: readonly string[],
): string | null {
  if (!rule || availableVariants.length === 0) return null
  const dir = (direction ?? '').trim().toUpperCase()
  const byDir = dir ? rule.primaryVariantByDirection?.[dir] : undefined
  if (byDir) {
    const found = availableVariants.find((v) => v.toUpperCase() === byDir.toUpperCase())
    if (found) return found
  }
  if (rule.primaryRingVariant) {
    const found = availableVariants.find(
      (v) => v.toUpperCase() === rule.primaryRingVariant!.toUpperCase(),
    )
    if (found) return found
  }
  return null
}

/**
 * Classifies a schedule departure's variant/direction into a trip kind or `'ghost'`.
 */
export function classifyRouteVariant(
  rule: RouteRule | null | undefined,
  variantCode: string | null | undefined,
  direction?: string | null,
): RouteTripKindRule | 'ghost' | null {
  if (!rule) return null
  const v = (variantCode ?? '').trim().toUpperCase()
  const dir = (direction ?? '').trim().toUpperCase()

  if (v && isGhostVariant(rule, v)) return 'ghost'

  const kinds = rule.tripKinds ?? []
  if (kinds.length === 0) {
    return dir && isHiddenDirection(rule, dir) ? 'ghost' : null
  }

  // 1. Exact variant match
  if (v) {
    const exact = kinds.find((k) => k.matchVariants?.some((mv) => mv.toUpperCase() === v))
    if (exact) return exact

    // 2. Substring variant match
    const sub = kinds.find((k) =>
      k.matchVariantSubstrings?.some((ms) => v.includes(ms.toUpperCase())),
    )
    if (sub) return sub
  }

  // 3. Hidden direction with no explicit non-ghost variant match
  if (dir && isHiddenDirection(rule, dir)) return 'ghost'

  // 4. Direction match
  if (dir) {
    const byDir = kinds.find((k) => k.matchDirections?.some((md) => md.toUpperCase() === dir))
    if (byDir) return byDir
  }

  // 5. Primary ring fallback
  return getPrimaryTripKind(rule)
}

export function classifyRouteSchedule(
  rule: RouteRule,
  schedule: readonly ScheduledDeparture[],
  dayType: string,
  filterKindId: string = 'all',
): ClassifiedRouteDeparture[] {
  const result: ClassifiedRouteDeparture[] = []
  for (const dep of schedule) {
    if (dep.day_type !== dayType) continue
    const classified = classifyRouteVariant(rule, dep.route_variant, dep.direction)
    if (!classified || classified === 'ghost') continue
    if (filterKindId !== 'all' && classified.id !== filterKindId) continue
    result.push({
      ...dep,
      tripKindId: classified.id,
      tripKind: classified,
    })
  }
  return result.sort((a, b) => a.departure_time.localeCompare(b.departure_time))
}

/**
 * Checks whether a live bus belongs to the unified ring primary loop
 * (or, for standard routes, is not a ghost variant / hidden direction).
 */
export function isRuleRingBus(
  rule: RouteRule | null | undefined,
  bus: Pick<BusPosition, 'route_variant' | 'route_code' | 'direction_letter'>,
): boolean {
  if (!rule) return true
  const variant = (
    bus.route_variant?.trim() || (bus.route_code?.includes('_') ? bus.route_code.trim() : '')
  ).toUpperCase()
  const dir = (bus.direction_letter ?? '').trim().toUpperCase()

  if (variant && isGhostVariant(rule, variant)) return false
  if (dir && isHiddenDirection(rule, dir)) return false

  if (rule.mode !== 'unified_ring') return true

  if (variant) {
    if (rule.primaryRingVariant) {
      return variant === rule.primaryRingVariant.toUpperCase()
    }
    const kind = classifyRouteVariant(rule, variant, dir)
    return Boolean(kind && kind !== 'ghost' && kind.isPrimaryRing)
  }

  // Older providers supply only the line code and direction_letter.
  if (dir) {
    const nonPrimaryDirMatch = (rule.tripKinds ?? []).some(
      (k) => !k.isPrimaryRing && k.matchDirections?.some((md) => md.toUpperCase() === dir),
    )
    if (nonPrimaryDirMatch) return false
  }
  return true
}

/**
 * YBS gives a 1-based stop position along the loop.
 * Uses `rule.returnStartStopCode` to separate outbound (`'to'`) vs return (`'from'`) legs.
 */
export function getRuleRingLeg(
  rule: RouteRule | null | undefined,
  position: number | null,
  loop: readonly RouteStop[],
): 'to' | 'from' | null {
  const returnStart = rule?.returnStartStopCode
  if (!returnStart) return null
  if (position == null || !Number.isInteger(position) || position < 1 || position > loop.length) {
    return null
  }
  const firstReturnIndex = loop.findIndex((s) => s.stop_code === returnStart)
  if (firstReturnIndex <= 0) return null
  return position - 1 < firstReturnIndex ? 'to' : 'from'
}

/**
 * Extracts the ordered primary ring loop stops without deduplicating the terminal return stop.
 * Never substitutes a short-turn variant when the ring variant is missing.
 */
export function selectRuleLoopStops(
  rule: RouteRule,
  routeCode: string,
  stops: readonly RouteStop[],
): RouteStop[] {
  const primaryVariant = rule.primaryRingVariant?.toUpperCase()
  if (primaryVariant) {
    const fullRing = stops
      .filter((s) => s.route_code.trim().toUpperCase() === primaryVariant)
      .sort((a, b) => a.sequence - b.sequence)
    if (fullRing.length > 0) return fullRing
  }

  // SOAP and HTML feeds may report only the plain line code (e.g. "UK" or "98D").
  const normalizedCode = normalizeRouteCode(routeCode)
  const nonPrimaryDirs = new Set(
    (rule.tripKinds ?? [])
      .filter((k) => !k.isPrimaryRing)
      .flatMap((k) => k.matchDirections ?? [])
      .map((d) => d.toUpperCase()),
  )
  const plain = stops.filter((s) => {
    if (s.route_code.trim().toUpperCase() !== normalizedCode) return false
    const dir = s.direction.trim().toUpperCase()
    if (isHiddenDirection(rule, dir)) return false
    if (nonPrimaryDirs.has(dir)) return false
    return true
  })
  const fallback = plain.find((s) => s.direction.trim().toUpperCase() === 'G') ?? plain[0]
  if (!fallback) return []
  return plain
    .filter((s) => s.direction === fallback.direction)
    .sort((a, b) => a.sequence - b.sequence)
}

export function filterMetadataByRule(
  metadata: RouteMetadata[] | null | undefined,
  rule: RouteRule | null | undefined,
): RouteMetadata[] | null {
  if (!metadata) return metadata ?? null
  if (!rule) return metadata
  return metadata.filter((m) => {
    if (isGhostVariant(rule, m.variant_code)) return false
    const dirLetter = m.direction === 0 ? 'G' : m.direction === 1 ? 'D' : ''
    if (dirLetter && isHiddenDirection(rule, dirLetter)) return false
    return true
  })
}

export function filterDirectionsByRule(
  directions: readonly string[],
  rule: RouteRule | null | undefined,
): string[] {
  if (!rule?.hideDirections?.length) return [...directions]
  return directions.filter((d) => !isHiddenDirection(rule, d))
}

export function filterStopsByRule(
  stops: RouteStop[] | null | undefined,
  rule: RouteRule | null | undefined,
): RouteStop[] | null {
  if (!stops) return stops ?? null
  if (!rule) return stops
  return stops.filter((s) => {
    if (isGhostVariant(rule, s.route_code)) return false
    if (isHiddenDirection(rule, s.direction)) return false
    return true
  })
}

export function filterScheduleByRule(
  schedule: ScheduledDeparture[] | null | undefined,
  rule: RouteRule | null | undefined,
): ScheduledDeparture[] | null {
  if (!schedule) return schedule ?? null
  if (!rule) return schedule
  return schedule.filter((d) => {
    if (isGhostVariant(rule, d.route_variant)) return false
    if (isHiddenDirection(rule, d.direction)) return false
    return true
  })
}

export function applyDirectionTabOverrides(
  rule: RouteRule | null | undefined,
  labels: Record<string, DirectionTabLabel>,
): Record<string, DirectionTabLabel> {
  if (!rule?.directionTabOverrides) return labels
  const next: Record<string, DirectionTabLabel> = { ...labels }
  const overriddenDirs = new Set<string>()
  for (const [dir, override] of Object.entries(rule.directionTabOverrides)) {
    const existing = next[dir]
    if (!existing) continue
    overriddenDirs.add(dir)
    next[dir] = {
      stopName: override.stopName,
      tagKind: override.tagKind !== undefined ? override.tagKind : existing.tagKind,
    }
  }
  const keys = Object.keys(next)
  if (keys.length === 2 && overriddenDirs.size > 0) {
    const [d1, d2] = keys
    const norm1 = next[d1].stopName.trim().toLocaleUpperCase('tr-TR')
    const norm2 = next[d2].stopName.trim().toLocaleUpperCase('tr-TR')
    if (norm1 && norm1 === norm2) {
      return labels
    }
  }
  return next
}

function applyDirectionalSeparator(
  destination: string,
  arrival: { route_variant?: string | null; destination_is_directional?: boolean | null },
): string {
  const isDirectional =
    arrival.destination_is_directional === true ||
    (arrival.destination_is_directional !== false && Boolean(arrival.route_variant?.trim()))
  if (!isDirectional) return destination
  return destination.replace(/\s+-\s+/g, ' > ')
}

/**
 * Formats an Arrival destination using declarative `arrivalDestinationRules`
 * (matching optional `route_variant` first, then Turkish-locale destination tokens,
 * then `defaultArrivalDestination`). When no declarative rule applies and the
 * direction is confirmed, replaces `" - "` with `" > "`.
 */
export function formatRuleArrivalDestination(
  arrival: Pick<Arrival, 'route_code' | 'destination'> & {
    route_variant?: string | null
    destination_is_directional?: boolean | null
  },
  config: RouteRulesConfig = BUNDLED_ROUTE_RULES,
): string {
  const rule = getRouteRule(arrival.route_code, config)
  if (!rule) return applyDirectionalSeparator(arrival.destination, arrival)

  const variant = (arrival.route_variant ?? '').trim().toUpperCase()
  const destUpper = (arrival.destination ?? '').toLocaleUpperCase('tr-TR')
  const rules = rule.arrivalDestinationRules ?? []

  // First pass: rules specifying route_variant matchers (when variant is available)
  if (variant) {
    for (const r of rules) {
      const hasVariantMatcher =
        Boolean(r.matchVariants?.length) || Boolean(r.matchVariantSubstrings?.length)
      if (!hasVariantMatcher) continue
      const exactHit = r.matchVariants?.some((mv) => mv.toUpperCase() === variant) ?? false
      const subHit =
        r.matchVariantSubstrings?.some((ms) => variant.includes(ms.toUpperCase())) ?? false
      if (exactHit || subHit) return r.label
    }
  }

  // Second pass: destination string matchers
  for (const r of rules) {
    const hasTextMatcher =
      Boolean(r.includesAll?.length) ||
      Boolean(r.includesAny?.length) ||
      Boolean(r.excludesAny?.length)
    if (!hasTextMatcher) continue

    const allOk =
      !r.includesAll?.length ||
      r.includesAll.every((tok) => destUpper.includes(tok.toLocaleUpperCase('tr-TR')))
    const anyOk =
      !r.includesAny?.length ||
      r.includesAny.some((tok) => destUpper.includes(tok.toLocaleUpperCase('tr-TR')))
    const exclOk =
      !r.excludesAny?.length ||
      r.excludesAny.every((tok) => !destUpper.includes(tok.toLocaleUpperCase('tr-TR')))

    if (allOk && anyOk && exclOk) return r.label
  }

  if (rule.defaultArrivalDestination) return rule.defaultArrivalDestination
  return applyDirectionalSeparator(arrival.destination, arrival)
}
