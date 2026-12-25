import type { RouteMetadata, RouteStop } from '@/api/client'
import i18n from '@/i18n'
import { formatStopName } from '@/utils/variantUtils'

export interface DirectionTabLabel {
  stopName: string
  tagKind: 'departure' | 'direction' | null
}

function normalizeTerminalKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR')
}

function isCanonicalVariantCode(variantCode: string, dirCode?: string): boolean {
  if (dirCode) {
    return (
      variantCode.endsWith(`_${dirCode}0`) ||
      variantCode.endsWith('_G0') ||
      variantCode.endsWith('_D0')
    )
  }
  return variantCode.endsWith('_G0') || variantCode.endsWith('_D0')
}

interface DirCandidates {
  primary: DirectionTabLabel
  altOrigins: string[]
  altDests: string[]
}

/**
 * Resolve structured direction tab labels (`{ stopName, tagKind }`) for timetable tabs.
 * Prefers canonical `_G0`/`_D0` (or `metadata.direction_name`) origins (`KALKIŞ`),
 * and enforces disjoint terminal stop names across G and D tabs so routes like 85C
 * never display the same terminal stop on both tabs.
 */
export function resolveDirectionTabLabels(
  directions: string[],
  metadata: RouteMetadata[] | null,
  stops?: RouteStop[] | null,
): Record<string, DirectionTabLabel> {
  const hasMetadata = !!metadata?.length
  const candidatesByDir: Record<string, DirCandidates> = {}

  for (const code of directions) {
    const dirStops = (stops ?? []).filter((s) => s.direction === code)
    const variantsInDir = Array.from(new Set(dirStops.map((s) => s.route_code)))
    const dirNum = code === 'G' ? 0 : code === 'D' ? 1 : -1

    const dirMeta = (metadata ?? []).filter(
      (m) => (m.direction === 0 ? 'G' : m.direction === 1 ? 'D' : '') === code ||
        (dirNum >= 0 && m.direction === dirNum),
    )
    const canonicalMeta =
      dirMeta.find((m) => isCanonicalVariantCode(m.variant_code, code)) ?? dirMeta[0] ?? null

    let metaOrigin: string | null = null
    let metaDest: string | null = null
    if (canonicalMeta?.direction_name) {
      const parts = canonicalMeta.direction_name
        .split(' - ')
        .map((p) => formatStopName(p.trim()))
        .filter(Boolean)
      if (parts.length >= 1) metaOrigin = parts[0]
      if (parts.length >= 2) metaDest = parts[parts.length - 1]
    }

    let canonicalOrigin: string | null = null
    let canonicalDest: string | null = null
    const firstStopsList: string[] = []
    const lastStopsList: string[] = []
    const firstStopsSet = new Set<string>()
    const lastStopsSet = new Set<string>()

    if (dirStops.length > 0) {
      const canonicalCode =
        variantsInDir.find((v) => isCanonicalVariantCode(v, code)) ??
        (canonicalMeta && variantsInDir.includes(canonicalMeta.variant_code)
          ? canonicalMeta.variant_code
          : undefined)

      for (const v of variantsInDir) {
        const vStops = dirStops
          .filter((s) => s.route_code === v)
          .slice()
          .sort((a, b) => a.sequence - b.sequence)
        if (vStops.length > 0) {
          const first = formatStopName(vStops[0].stop_name)
          const last = formatStopName(vStops[vStops.length - 1].stop_name)
          if (first && !firstStopsSet.has(first)) {
            firstStopsSet.add(first)
            firstStopsList.push(first)
          }
          if (last && !lastStopsSet.has(last)) {
            lastStopsSet.add(last)
            lastStopsList.push(last)
          }
          if (v === canonicalCode) {
            canonicalOrigin = first
            canonicalDest = last
          }
        }
      }
    }

    const altOrigins = [
      canonicalOrigin,
      metaOrigin,
      ...firstStopsList,
    ].filter((s): s is string => Boolean(s))
    const altDests = [
      canonicalDest,
      metaDest,
      ...lastStopsList,
    ].filter((s): s is string => Boolean(s))

    let primary: DirectionTabLabel
    if (canonicalOrigin) {
      primary = { stopName: canonicalOrigin, tagKind: 'departure' }
    } else if (firstStopsSet.size === 1) {
      primary = { stopName: firstStopsList[0], tagKind: 'departure' }
    } else if (metaOrigin) {
      primary = { stopName: metaOrigin, tagKind: 'departure' }
    } else if (lastStopsSet.size === 1) {
      primary = { stopName: lastStopsList[0], tagKind: 'direction' }
    } else if (firstStopsList.length > 0) {
      primary = { stopName: firstStopsList[0], tagKind: 'departure' }
    } else {
      const baseLabel = getDirectionLabel(code, metadata, hasMetadata)
      const isGeneric =
        baseLabel === code ||
        baseLabel === 'Gidiş' ||
        baseLabel === 'Dönüş' ||
        baseLabel === i18n.t('route.dirG', { defaultValue: 'Gidiş' }) ||
        baseLabel === i18n.t('route.dirD', { defaultValue: 'Dönüş' })
      if (!isGeneric) {
        primary = { stopName: baseLabel, tagKind: 'departure' }
      } else {
        primary = {
          stopName:
            code === 'G'
              ? i18n.t('routes.directionG', { defaultValue: 'Gidiş' })
              : code === 'D'
                ? i18n.t('routes.directionD', { defaultValue: 'Dönüş' })
                : code,
          tagKind: null,
        }
      }
    }

    candidatesByDir[code] = { primary, altOrigins, altDests }
  }

  const result: Record<string, DirectionTabLabel> = {}
  for (const code of directions) {
    result[code] = { ...candidatesByDir[code].primary }
  }

  // Enforce disjoint terminal stop names when two directions collide (e.g. 85C or null-tag fallbacks)
  if (directions.length === 2) {
    const [d1, d2] = directions
    const r1 = result[d1]
    const r2 = result[d2]
    if (
      r1?.stopName &&
      r2?.stopName &&
      normalizeTerminalKey(r1.stopName) === normalizeTerminalKey(r2.stopName)
    ) {
      const sharedKey = normalizeTerminalKey(r1.stopName)
      const pickContrast = (targetCode: string, otherCode: string): DirectionTabLabel | null => {
        const targetCand = candidatesByDir[targetCode]
        const otherCand = candidatesByDir[otherCode]

        // 1. Contrasting origin from target direction's own variants/metadata
        const ownOrigin = targetCand.altOrigins.find((s) => normalizeTerminalKey(s) !== sharedKey)
        if (ownOrigin) return { stopName: ownOrigin, tagKind: 'departure' }

        // 2. Contrasting destination of the opposite direction (which is target's canonical departure terminal)
        const oppositeDest = otherCand.altDests.find((s) => normalizeTerminalKey(s) !== sharedKey)
        if (oppositeDest) return { stopName: oppositeDest, tagKind: 'departure' }

        // 3. Contrasting destination of target direction itself
        const ownDest = targetCand.altDests.find((s) => normalizeTerminalKey(s) !== sharedKey)
        if (ownDest) return { stopName: ownDest, tagKind: 'direction' }

        return null
      }

      // Prefer switching whichever tab fell back to null/'direction', else switch the second tab
      const preferFirst =
        (r1.tagKind === null && r2.tagKind !== null) ||
        (r1.tagKind === 'direction' && r2.tagKind === 'departure')
      if (preferFirst) {
        const replacement = pickContrast(d1, d2)
        if (replacement) result[d1] = replacement
        else {
          const alt = pickContrast(d2, d1)
          if (alt) result[d2] = alt
        }
      } else {
        const replacement = pickContrast(d2, d1)
        if (replacement) result[d2] = replacement
        else {
          const alt = pickContrast(d1, d2)
          if (alt) result[d1] = alt
        }
      }
    }
  }

  return result
}

/**
 * Extract direction labels (D/G) from route metadata.
 * Handles cases where only one direction has metadata by deriving the other
 * terminal name from the full "A - B" direction_name string.
 * Returns an empty map when metadata is absent; Turkish fallback labels are
 * applied by `getDirectionLabel()`.
 */
export function getDirectionLabelMap(metadata: RouteMetadata[] | null): Record<string, string> {
  const map: Record<string, string> = {}
  const fullNameByDir: Record<string, string> = {}
  if (!metadata) return map

  for (const m of metadata) {
    if (!m.variant_code || !m.direction_name) continue
    const dir = m.variant_code.includes('_D_') ? 'D'
      : m.variant_code.includes('_G_') ? 'G'
        : null
    if (!dir) continue
    const parts = m.direction_name.split(' - ')
    map[dir] = parts[0].trim()
    fullNameByDir[dir] = m.direction_name
  }

  if (map.D && !map.G) {
    const parts = fullNameByDir.D?.split(' - ') ?? []
    if (parts.length >= 2) map.G = parts[parts.length - 1].trim()
  } else if (map.G && !map.D) {
    const parts = fullNameByDir.G?.split(' - ') ?? []
    if (parts.length >= 2) map.D = parts[parts.length - 1].trim()
  }

  return map
}

/**
 * Get a label for a direction code, with optional Turkish fallback.
 */
export function getDirectionLabel(code: string, metadata: RouteMetadata[] | null, hasMetadata: boolean = !!metadata?.length): string {
  const map = getDirectionLabelMap(metadata)
  return map[code] ?? (hasMetadata ? code : code === 'G' ? i18n.t('route.dirG', { defaultValue: 'Gidiş' }) : code === 'D' ? i18n.t('route.dirD', { defaultValue: 'Dönüş' }) : code)
}
