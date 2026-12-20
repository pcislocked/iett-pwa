import type { QueryClient } from '@tanstack/react-query'
import { resetPreBootstrapFootprint } from '@/utils/startupFootprint'

export const APP_RESET_EVENT = 'iett:app-reset'
export const APP_RESET_CHANNEL = 'iett-pwa-reset'

const APP_LOCAL_STORAGE_KEYS = new Set<string>([
  'iett-prefs',
  'iett_settings',
  'iett_favorites',
  'iett_recent',
  'iett-pwa-theme',
  'iett-pwa-lang',
  'iett-onboarding-pending',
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

const WORKBOX_EXPIRATION_DB = 'workbox-expiration'
const WORKBOX_EXPIRATION_STORE = 'cache-entries'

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
 * Surgically purge ONLY app-owned cache entries from Workbox's `workbox-expiration`
 * IndexedDB store (which retains full request URLs including historical coordinates),
 * leaving unrelated same-origin cache entries untouched.
 */
export async function clearAppOwnedWorkboxExpirationMetadata(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    // Avoid creating an empty DB when indexedDB.databases() tells us it doesn't exist
    if (typeof indexedDB.databases === 'function') {
      const existing = await indexedDB.databases()
      if (!existing.some((info) => info.name === WORKBOX_EXPIRATION_DB)) {
        return
      }
    }

    await new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (!settled) {
          settled = true
          resolve()
        }
      }
      try {
        let abortedEmptyCreate = false
        const req = indexedDB.open(WORKBOX_EXPIRATION_DB)
        // If `indexedDB.databases()` was unavailable and the DB did not exist yet,
        // abort creation during onupgradeneeded (oldVersion === 0) so we never leave
        // an empty v1 database that would prevent Workbox from creating `cache-entries`.
        req.onupgradeneeded = (event) => {
          if (event.oldVersion === 0) {
            abortedEmptyCreate = true
            try {
              req.transaction?.abort()
            } catch {
              // ignore
            }
          }
        }
        req.onerror = () => done()
        req.onblocked = () => done()
        req.onsuccess = () => {
          const db = req.result
          if (abortedEmptyCreate) {
            try {
              db.close()
            } catch {
              // ignore
            }
            done()
            return
          }
          try {
            if (!db.objectStoreNames.contains(WORKBOX_EXPIRATION_STORE)) {
              db.close()
              done()
              return
            }
            const tx = db.transaction(WORKBOX_EXPIRATION_STORE, 'readwrite')
            const store = tx.objectStore(WORKBOX_EXPIRATION_STORE)
            const cursorReq = store.openCursor()
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result
              if (!cursor) return
              const val = cursor.value as { cacheName?: unknown } | undefined
              if (typeof val?.cacheName === 'string' && isAppOwnedRuntimeCache(val.cacheName)) {
                cursor.delete()
              }
              cursor.continue()
            }
            cursorReq.onerror = () => {
              // Ignore cursor errors; tx.oncomplete/onerror will settle
            }
            tx.oncomplete = () => {
              db.close()
              done()
            }
            tx.onerror = () => {
              db.close()
              done()
            }
            tx.onabort = () => {
              db.close()
              done()
            }
          } catch {
            try {
              db.close()
            } catch {
              // ignore
            }
            done()
          }
        }
      } catch {
        done()
      }
    })
  } catch {
    // Ignore IndexedDB errors in restricted contexts
  }
}

export interface NukeAppDataResult {
  ok: boolean
  remainingKeys: string[]
}

const CRITICAL_NUKE_KEYS = [
  'iett-prefs',
  'iett_favorites',
  'iett_settings',
  'iett_recent',
  'iett_dismissed_pwa_announcements',
  'iett_seen_single_pwa_announcements',
  'iett-onboarding-pending',
] as const

function broadcastAppReset(resetId: string): void {
  resetPreBootstrapFootprint()
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(APP_RESET_EVENT, { detail: { id: resetId } }))
    } catch {
      // ignore
    }
  }
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(APP_RESET_CHANNEL)
      channel.postMessage({ type: 'reset', id: resetId, ts: Date.now() })
      channel.close()
    } catch {
      // ignore
    }
  }
}

export function clearAppOwnedSessionStorage(): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const ownedSessionKeys = collectStorageKeys(window.sessionStorage).filter(
        isAppOwnedSessionStorageKey,
      )
      for (const key of ownedSessionKeys) {
        try {
          window.sessionStorage.removeItem(key)
        } catch {
          // continue attempting remaining session keys
        }
      }
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

/**
 * Wipe ONLY iett-pwa-owned local state (localStorage keys, sessionStorage keys,
 * React Query cache, named runtime Cache Storage entries, and app-owned Workbox
 * IndexedDB expiration metadata) so unrelated apps hosted on the same origin
 * remain untouched, verify critical deletions succeeded, and notify all open tabs/hooks.
 */
export async function nukeAllAppData(queryClient?: QueryClient): Promise<NukeAppDataResult> {
  const keysToVerify = new Set<string>(CRITICAL_NUKE_KEYS)
  const failedKeys = new Set<string>()

  if (typeof window !== 'undefined' && window.localStorage) {
    let ownedLocalKeys: string[] = []
    try {
      ownedLocalKeys = collectStorageKeys(window.localStorage).filter(isAppOwnedLocalStorageKey)
    } catch {
      ownedLocalKeys = [...CRITICAL_NUKE_KEYS]
    }
    for (const key of ownedLocalKeys) {
      keysToVerify.add(key)
    }
    for (const key of keysToVerify) {
      try {
        window.localStorage.removeItem(key)
      } catch {
        failedKeys.add(key)
      }
    }
    for (const key of keysToVerify) {
      try {
        if (window.localStorage.getItem(key) !== null) {
          failedKeys.add(key)
        }
      } catch {
        failedKeys.add(key)
      }
    }
  }

  clearAppOwnedSessionStorage()

  const resetId = `rst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  // Notify in-memory hooks in this tab and other tabs immediately after storage wipe
  broadcastAppReset(resetId)

  try {
    queryClient?.clear()
  } catch {
    // Ignore query cache errors
  }

  try {
    await Promise.all([
      clearAppOwnedRuntimeCaches(),
      clearAppOwnedWorkboxExpirationMetadata(),
    ])
  } catch {
    // Ignore cache storage errors
  }

  const remainingKeys = Array.from(failedKeys)
  return {
    ok: remainingKeys.length === 0,
    remainingKeys,
  }
}
