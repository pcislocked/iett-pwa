import type { QueryClient } from '@tanstack/react-query'

const APP_LOCAL_STORAGE_KEYS = new Set<string>([
  'iett-prefs',
  'iett_settings',
  'iett_favorites',
  'iett_recent',
  'iett-pwa-theme',
  'iett-pwa-lang',
  'iett-install-dismissed',
  'iett_dismissed_pwa_announcements',
  'iett_seen_single_pwa_announcements',
  'iett:last-seen-version',
  'iett:previous-version',
  'iett:update-reloaded-version',
  'iett:update-reloaded-timestamp',
  'map-satellite',
  'iett_satellite',
])

const APP_LOCAL_STORAGE_PREFIXES = ['iett-', 'iett_', 'iett:'] as const

const APP_SESSION_STORAGE_KEYS = new Set<string>([
  'iett_orientation_guard_dismissed',
  'iett:chunk-reload-attempted',
  'iett:update-reloaded-version',
  'iett:github-releases-cache',
])

const APP_SESSION_STORAGE_PREFIXES = ['iett-', 'iett_', 'iett:', 'arac-session-'] as const

const APP_RUNTIME_CACHE_NAMES = new Set<string>([
  'iett-api',
  'map-tiles-v2',
  'map-tiles',
  'map-tiles-v1',
])

const APP_RUNTIME_CACHE_PREFIXES = ['iett-', 'iett_'] as const

export function isAppOwnedLocalStorageKey(key: string): boolean {
  return (
    APP_LOCAL_STORAGE_KEYS.has(key) ||
    APP_LOCAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))
  )
}

export function isAppOwnedSessionStorageKey(key: string): boolean {
  return (
    APP_SESSION_STORAGE_KEYS.has(key) ||
    APP_SESSION_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))
  )
}

export function isAppOwnedRuntimeCache(cacheName: string): boolean {
  if (cacheName.startsWith('workbox-precache')) return false
  return (
    APP_RUNTIME_CACHE_NAMES.has(cacheName) ||
    APP_RUNTIME_CACHE_PREFIXES.some((prefix) => cacheName.startsWith(prefix))
  )
}

function collectStorageKeys(storage: Storage): string[] {
  const keys = new Set<string>()
  for (let i = 0; i < storage.length; i += 1) {
    const k = storage.key(i)
    if (k !== null) keys.add(k)
  }
  for (const k of Object.keys(storage)) {
    keys.add(k)
  }
  return Array.from(keys)
}

async function clearAppOwnedRuntimeCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return
  try {
    const cacheNames = await window.caches.keys()
    await Promise.all(
      cacheNames
        .filter((name) => isAppOwnedRuntimeCache(name))
        .map((name) => window.caches.delete(name)),
    )
  } catch {
    // Ignore cache storage errors in restricted contexts
  }
}

/**
 * Wipe ONLY iett-pwa-owned local state (localStorage keys, sessionStorage keys,
 * React Query cache, and named runtime Cache Storage entries) so unrelated apps
 * hosted on the same origin remain untouched.
 */
export async function nukeAllAppData(queryClient?: QueryClient): Promise<void> {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const ownedLocalKeys = collectStorageKeys(window.localStorage).filter(
        isAppOwnedLocalStorageKey,
      )
      for (const key of ownedLocalKeys) {
        window.localStorage.removeItem(key)
      }
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const ownedSessionKeys = collectStorageKeys(window.sessionStorage).filter(
        isAppOwnedSessionStorageKey,
      )
      for (const key of ownedSessionKeys) {
        window.sessionStorage.removeItem(key)
      }
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }

  try {
    queryClient?.clear()
  } catch {
    // Ignore query cache errors
  }

  try {
    await clearAppOwnedRuntimeCaches()
  } catch {
    // Ignore cache storage errors
  }
}
