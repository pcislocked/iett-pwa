/**
 * ETA text localization and arrival/route telemetry formatting helpers.
 */

export type EtaTranslateFn = (
  key: string,
  opts: { defaultValue: string; [key: string]: unknown },
) => string

const MINUTES_RAW_RE = /\b(\d+)\s*dk\b\.?/gi
const APPROACHING_RAW_RE = /yakla[şsŞS][ıiİI]yor/gi

/**
 * Localizes Turkish raw ETA text returned by IETT (e.g. "4 dk", "(00:10) 4 dk",
 * "Yaklaşıyor") into the active i18n language while leaving other strings intact.
 */
export function formatLocalizedEtaRaw(
  raw: string | null | undefined,
  t: EtaTranslateFn,
): string {
  if (!raw) return ''
  const minUnit = t('common.min', { defaultValue: 'dk' })
  const approaching = t('stops.approaching', { defaultValue: 'Yaklaşıyor' })
  return raw
    .replace(MINUTES_RAW_RE, `$1 ${minUnit}`)
    .replace(APPROACHING_RAW_RE, approaching)
}

/**
 * Extracts a non-canonical branch ("Depar") code from an IETT route variant string.
 * Returns null when empty or when ending in canonical "_D0" / "_G0".
 * Example: "15TY_D_D2886" -> "D2886", "15KB_G_D0" -> null.
 */
export function extractDeparCode(routeVariant?: string | null): string | null {
  if (!routeVariant) return null
  const trimmed = routeVariant.trim()
  if (!trimmed) return null
  const parts = trimmed.split('_').filter(Boolean)
  if (parts.length < 2) return null
  const last = parts[parts.length - 1]
  if (/^[DG]0$/i.test(last)) return null
  return last
}

/**
 * Extracts the direction letter ('G' or 'D') from an IETT route variant string.
 * Example: "15TY_D_D2886" -> "D", "15KB_G_D0" -> "G".
 */
export function extractVariantDirectionLetter(routeVariant?: string | null): 'G' | 'D' | null {
  if (!routeVariant) return null
  const match = routeVariant.trim().toUpperCase().match(/_([GD])(?:_|$)/)
  return match ? (match[1] as 'G' | 'D') : null
}

/**
 * Extracts "HH:MM" from a timestamp string like "09:30:12" or "2026-12-24 09:30:12".
 */
export function extractHHMM(ts?: string | null): string | null {
  if (!ts) return null
  const match = ts.match(/\b(\d{2}:\d{2})(?::\d{2})?\b/)
  return match ? match[1] : null
}

/**
 * Formats an age in seconds into a localized relative string including "ago" / "önce"
 * (e.g. "45 sn önce", "12 dk önce", "3 sa 57 dk önce" / "45s ago", "12m ago", "3 hr 57 min ago").
 */
export function formatRelativeAgeSeconds(ageSeconds: number, t: EtaTranslateFn): string {
  const safeSec = Math.max(0, Math.round(ageSeconds))
  if (safeSec < 60) {
    const secs = Math.max(1, safeSec)
    return t('map.secondsAgo', { seconds: secs, defaultValue: `${secs} sn önce` })
  }
  if (safeSec < 3600) {
    const mins = Math.floor(safeSec / 60)
    return t('map.minutesAgo', { minutes: mins, defaultValue: `${mins} dk önce` })
  }
  const hours = Math.floor(safeSec / 3600)
  const remMins = Math.floor((safeSec % 3600) / 60)
  if (remMins === 0) {
    return t('map.hoursAgo', { hours, defaultValue: `${hours} sa önce` })
  }
  const hourUnit = t('arac.hour', { defaultValue: 'sa' })
  const minUnit = t('common.min', { defaultValue: 'dk' })
  const value = `${hours} ${hourUnit} ${remMins} ${minUnit}`
  return t('arac.relativeAgo', { value, defaultValue: `${value} önce` })
}

/**
 * Normalizes a door code ("kapino") for hyphen/whitespace-insensitive matching.
 * Example: "M-4742" -> "M4742".
 */
export function normalizeKapino(kapino?: string | null): string {
  return (kapino ?? '').replace(/[\s-]+/g, '').toUpperCase()
}

/**
 * Builds the RoutePage URL targeting the Stops tab pre-selected to a specific
 * Depar route variant and direction (e.g. `/routes/15TY?tab=stops&variant=15TY_D_D2886&dir=D`).
 */
export function buildDeparStopsUrl(
  routeCode: string,
  routeVariant?: string | null,
  directionLetter?: string | null,
): string {
  const params = new URLSearchParams({ tab: 'stops' })
  const trimmedVariant = routeVariant?.trim()
  if (trimmedVariant) {
    params.set('variant', trimmedVariant)
  }
  const rawDir = directionLetter?.trim().toUpperCase()
  const dir =
    rawDir === 'G' || rawDir === 'D'
      ? rawDir
      : extractVariantDirectionLetter(trimmedVariant)
  if (dir) {
    params.set('dir', dir)
  }
  return `/routes/${encodeURIComponent(routeCode)}?${params.toString()}`
}
