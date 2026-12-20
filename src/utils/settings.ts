export const SETTINGS_KEY = 'iett_settings'
export const REFRESH_INTERVAL_MIN = 5
export const REFRESH_INTERVAL_MAX = 300

/** Public API hosts that have been retired in favor of same-origin `/v1/` proxying. */
export const RETIRED_API_HOSTS: ReadonlySet<string> = new Set([
  'iettapi.pcislocked.net',
])

export interface Settings {
  apiBase: string
  refreshInterval: number
  autoLocate: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  apiBase: '',
  refreshInterval: 20,
  autoLocate: false,
}

export function isRetiredApiBase(url: string): boolean {
  if (typeof url !== 'string') return false
  const trimmed = url.trim()
  if (!trimmed || trimmed.startsWith('/')) return false
  try {
    const parsed = new URL(trimmed)
    return RETIRED_API_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

export function isValidRefreshInterval(val: unknown): val is number {
  return (
    typeof val === 'number' &&
    Number.isFinite(val) &&
    Math.round(val) >= REFRESH_INTERVAL_MIN &&
    Math.round(val) <= REFRESH_INTERVAL_MAX
  )
}

export function isValidApiBaseInput(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  if (raw.trim() === '') return true
  if (isRetiredApiBase(raw)) return true
  return sanitizeApiBase(raw) !== ''
}

export function clampRefreshInterval(val: unknown): number {
  const num = typeof val === 'number' ? val : Number(val)
  if (!Number.isFinite(num)) return DEFAULT_SETTINGS.refreshInterval
  return Math.min(REFRESH_INTERVAL_MAX, Math.max(REFRESH_INTERVAL_MIN, Math.round(num)))
}

export type SettingsReadResult =
  | { status: 'missing'; settings: Settings }
  | { status: 'ok'; settings: Settings }
  | { status: 'invalid_api_base'; settings: Settings; rawApiBase: string }
  | { status: 'error' }

/**
 * Strictly read persisted settings for read-modify-write paths (partial saves & partial imports).
 * Distinguishes missing, valid, invalid-endpoint content, and unreadable/corrupt storage so:
 * - transient read failures never overwrite existing settings with defaults,
 * - malformed explicit apiBase values fail closed for strict dispatch yet remain repairable
 *   through Settings while preserving other readable settings.
 */
export function loadSettingsStrict(): SettingsReadResult {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(SETTINGS_KEY)
  } catch {
    return { status: 'error' }
  }
  if (raw === null) {
    return { status: 'missing', settings: { ...DEFAULT_SETTINGS } }
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'error' }
    }
    const rec = parsed as Partial<Settings>
    const baseSettings: Settings = {
      ...DEFAULT_SETTINGS,
      ...rec,
      apiBase: '',
      refreshInterval: clampRefreshInterval(rec.refreshInterval),
      autoLocate: Boolean(rec.autoLocate),
    }
    // Distinguish malformed explicit apiBase from storage access failures so strict dispatch
    // still fails closed while Settings can surface and explicitly replace the bad endpoint.
    if (rec.apiBase !== undefined && !isValidApiBaseInput(rec.apiBase)) {
      return {
        status: 'invalid_api_base',
        settings: baseSettings,
        rawApiBase: typeof rec.apiBase === 'string' ? rec.apiBase : String(rec.apiBase),
      }
    }
    return {
      status: 'ok',
      settings: {
        ...baseSettings,
        apiBase: sanitizeApiBase(rec.apiBase ?? ''),
      },
    }
  } catch {
    return { status: 'error' }
  }
}

/**
 * Automatically clears any retired public API host (e.g. `https://iettapi.pcislocked.net`)
 * from persisted `iett_settings` so existing clients transparently switch to same-origin `/v1/`.
 */
export function migrateRetiredApiBase(): boolean {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return false
    const parsed = JSON.parse(raw) as Partial<Settings>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
    if (typeof parsed.apiBase === 'string' && isRetiredApiBase(parsed.apiBase)) {
      const migrated: Settings = {
        ...DEFAULT_SETTINGS,
        ...parsed,
        apiBase: '',
        refreshInterval: clampRefreshInterval(parsed.refreshInterval),
        autoLocate: Boolean(parsed.autoLocate),
      }
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(migrated))
      return true
    }
  } catch {
    /* ignore storage errors */
  }
  return false
}

export function loadSettings(): Settings {
  migrateRetiredApiBase()
  const res = loadSettingsStrict()
  return res.status === 'error' ? { ...DEFAULT_SETTINGS } : res.settings
}

export function sanitizeApiBase(url: string): string {
  if (typeof url !== 'string') return ''
  const trimmed = url.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  // Reject protocol-relative ("//host") and backslash-ambiguous ("/\host", "\/host") inputs
  if (trimmed.startsWith('//') || trimmed.includes('\\')) return ''
  if (trimmed.startsWith('/')) {
    const pageOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://same-origin.invalid'
    try {
      const resolved = new URL(trimmed, pageOrigin)
      if (resolved.origin !== pageOrigin) return ''
      return `${resolved.pathname}`.replace(/\/+$/, '') || ''
    } catch {
      return ''
    }
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.username || parsed.password) return ''
    if (RETIRED_API_HOSTS.has(parsed.hostname.toLowerCase())) return ''
    const isLocalhost =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]'
    const isHttpsPage =
      typeof window !== 'undefined' && window.location?.protocol === 'https:'
    // Block insecure http:// on https:// pages unless targeting localhost
    if (isHttpsPage && parsed.protocol === 'http:' && !isLocalhost) {
      return ''
    }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '')
    }
  } catch { /* invalid URL */ }
  return ''
}

export function normalizeApiBaseForDispatch(base: string | null | undefined): string {
  if (typeof base !== 'string') return ''
  return sanitizeApiBase(base)
}

export function getPageOrigin(): string {
  return typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'https://same-origin.invalid'
}

export function getBuildConfiguredApiBase(): string {
  return normalizeApiBaseForDispatch(import.meta.env.VITE_API_BASE_URL ?? '')
}

export function resolveEffectiveApiBase(
  runtimeApiBase: string | null | undefined,
  buildApiBase: string = getBuildConfiguredApiBase(),
): string {
  return normalizeApiBaseForDispatch(runtimeApiBase) || normalizeApiBaseForDispatch(buildApiBase)
}

export function resolveEffectiveApiOrigin(
  runtimeApiBase: string | null | undefined,
  buildApiBase: string = getBuildConfiguredApiBase(),
  pageOrigin?: string,
): string {
  const effective = resolveEffectiveApiBase(runtimeApiBase, buildApiBase)
  const fallbackOrigin = pageOrigin ?? getPageOrigin()
  if (!effective) {
    return fallbackOrigin
  }
  try {
    return new URL(effective, fallbackOrigin).origin
  } catch {
    return effective
  }
}

export type StrictApiDestination =
  | { ok: true; base: string; origin: string }
  | { ok: false }

/**
 * Strictly resolve the effective API base and origin from persisted runtime settings
 * and build defaults. Fails closed when `iett_settings` is unreadable or contains an
 * explicit malformed `apiBase`, or when no runtime override exists and `VITE_API_BASE_URL`
 * is explicitly set to an invalid value.
 */
export function resolveStrictApiDestination(pageOrigin?: string): StrictApiDestination {
  const res = loadSettingsStrict()
  if (res.status === 'error' || res.status === 'invalid_api_base') {
    return { ok: false }
  }
  const runtimeBase = res.settings.apiBase
  const rawBuildBase = import.meta.env.VITE_API_BASE_URL
  if (
    !runtimeBase &&
    typeof rawBuildBase === 'string' &&
    rawBuildBase.trim() !== '' &&
    !isValidApiBaseInput(rawBuildBase)
  ) {
    return { ok: false }
  }
  const base = resolveEffectiveApiBase(runtimeBase)
  const origin = resolveEffectiveApiOrigin(runtimeBase, undefined, pageOrigin)
  return { ok: true, base, origin }
}

export function saveSettings(settings: Settings): boolean {
  try {
    const sanitized: Settings = {
      ...settings,
      apiBase: sanitizeApiBase(settings.apiBase),
      refreshInterval: clampRefreshInterval(settings.refreshInterval),
      autoLocate: Boolean(settings.autoLocate),
    }
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(sanitized))
    return true
  } catch {
    return false
  }
}
