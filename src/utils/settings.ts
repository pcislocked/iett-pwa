export const SETTINGS_KEY = 'iett_settings'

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
  refreshInterval: 30,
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

export function clampRefreshInterval(val: unknown): number {
  const num = typeof val === 'number' ? val : Number(val)
  if (!Number.isFinite(num)) return DEFAULT_SETTINGS.refreshInterval
  return Math.min(300, Math.max(5, Math.round(num)))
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
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Settings>
      const retired = typeof parsed.apiBase === 'string' && isRetiredApiBase(parsed.apiBase)
      const resolved: Settings = {
        ...DEFAULT_SETTINGS,
        ...parsed,
        apiBase: sanitizeApiBase(parsed.apiBase ?? ''),
        refreshInterval: clampRefreshInterval(parsed.refreshInterval),
        autoLocate: Boolean(parsed.autoLocate),
      }
      if (retired) {
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(resolved))
        } catch {
          /* ignore write failures */
        }
      }
      return resolved
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS }
}

export function sanitizeApiBase(url: string): string {
  if (typeof url !== 'string') return ''
  const trimmed = url.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed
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

export function saveSettings(settings: Settings): void {
  try {
    const sanitized: Settings = {
      ...settings,
      apiBase: sanitizeApiBase(settings.apiBase),
      refreshInterval: clampRefreshInterval(settings.refreshInterval),
      autoLocate: Boolean(settings.autoLocate),
    }
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(sanitized))
  } catch {
    /* ignore QuotaExceededError / SecurityError (private mode, storage disabled) */
  }
}
