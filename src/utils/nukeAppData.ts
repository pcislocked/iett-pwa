import type { QueryClient } from '@tanstack/react-query'
import {
  ONBOARDING_PENDING_KEY,
  RESET_INCOMPLETE_KEY,
  resetPreBootstrapFootprint,
} from '@/utils/startupFootprint'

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
  'iett-reset-incomplete',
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

async function clearAppOwnedRuntimeCaches(): Promise<string[]> {
  if (typeof window === 'undefined' || !('caches' in window)) return []
  const failed: string[] = []
  try {
    const cacheStorage = window.caches
    const cacheNames = await cacheStorage.keys()
    const ownedNames = cacheNames.filter((name) => isAppOwnedRuntimeCache(name))
    await Promise.all(
      ownedNames.map(async (name) => {
        try {
          const deleted = await cacheStorage.delete(name)
          if (!deleted) {
            failed.push(`cache:${name}`)
          }
        } catch {
          failed.push(`cache:${name}`)
        }
      }),
    )
  } catch {
    failed.push('cacheStorage')
  }
  return failed
}

/**
 * Surgically purge ONLY app-owned cache entries from Workbox's `workbox-expiration`
 * IndexedDB store (which retains full request URLs including historical coordinates),
 * leaving unrelated same-origin cache entries untouched.
 */
export async function clearAppOwnedWorkboxExpirationMetadata(): Promise<string[]> {
  if (typeof indexedDB === 'undefined') return []
  try {
    // Avoid creating an empty DB when indexedDB.databases() tells us it doesn't exist
    if (typeof indexedDB.databases === 'function') {
      const existing = await indexedDB.databases()
      if (!existing.some((info) => info.name === WORKBOX_EXPIRATION_DB)) {
        return []
      }
    }

    const ok = await new Promise<boolean>((resolve) => {
      let settled = false
      const done = (success: boolean) => {
        if (!settled) {
          settled = true
          resolve(success)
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
        req.onerror = () => done(abortedEmptyCreate)
        req.onblocked = () => done(false)
        req.onsuccess = () => {
          const db = req.result
          if (abortedEmptyCreate) {
            try {
              db.close()
            } catch {
              // ignore
            }
            done(true)
            return
          }
          try {
            if (!db.objectStoreNames.contains(WORKBOX_EXPIRATION_STORE)) {
              db.close()
              done(true)
              return
            }
            let cursorHadError = false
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
              cursorHadError = true
            }
            tx.oncomplete = () => {
              db.close()
              done(!cursorHadError)
            }
            tx.onerror = () => {
              db.close()
              done(false)
            }
            tx.onabort = () => {
              db.close()
              done(false)
            }
          } catch {
            try {
              db.close()
            } catch {
              // ignore
            }
            done(false)
          }
        }
      } catch {
        done(false)
      }
    })
    return ok ? [] : ['workbox-expiration']
  } catch {
    return ['workbox-expiration']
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

function broadcastAppReset(
  resetId: string,
  options?: { prefsErased?: boolean; resetIncomplete?: boolean },
): void {
  const prefsErased = options?.prefsErased ?? true
  const resetIncomplete = options?.resetIncomplete ?? false
  resetPreBootstrapFootprint()
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent(APP_RESET_EVENT, { detail: { id: resetId, prefsErased, resetIncomplete } }),
      )
    } catch {
      // ignore
    }
  }
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(APP_RESET_CHANNEL)
      channel.postMessage({
        type: 'reset',
        id: resetId,
        prefsErased,
        resetIncomplete,
        ts: Date.now(),
      })
      channel.close()
    } catch {
      // ignore
    }
  }
}

export function clearAppOwnedSessionStorage(): string[] {
  const failed: string[] = []
  let ss: Storage | null = null
  try {
    ss = typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return ['sessionStorage']
  }
  if (!ss) return failed

  let ownedSessionKeys: string[] = []
  try {
    ownedSessionKeys = collectStorageKeys(ss).filter(isAppOwnedSessionStorageKey)
  } catch {
    return ['sessionStorage']
  }

  for (const key of ownedSessionKeys) {
    try {
      ss.removeItem(key)
      if (ss.getItem(key) !== null) {
        failed.push(`sessionStorage:${key}`)
      }
    } catch {
      failed.push(`sessionStorage:${key}`)
    }
  }
  return failed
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

  let ls: Storage | null = null
  try {
    ls = typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    failedKeys.add('localStorage')
  }

  let localIncomplete = false

  if (ls) {
    let ownedLocalKeys: string[] = []
    try {
      ownedLocalKeys = collectStorageKeys(ls).filter(isAppOwnedLocalStorageKey)
    } catch {
      ownedLocalKeys = [...CRITICAL_NUKE_KEYS]
      failedKeys.add('localStorage')
    }
    for (const key of ownedLocalKeys) {
      keysToVerify.add(key)
    }

    // Persist BOTH onboarding-pending AND incomplete-reset markers BEFORE clearing preferences:
    // - `iett-onboarding-pending` suppresses legacy footprint detection when non-pref keys survive.
    // - `iett-reset-incomplete` enforces fail-closed GPS denial across full document reloads even
    //   when `iett-prefs` itself survived removal with a valid origin-bound grant or pending state.
    let onboardingMarkerPersisted = false
    let incompleteMarkerPersisted = false
    try {
      ls.setItem(ONBOARDING_PENDING_KEY, '1')
      onboardingMarkerPersisted = ls.getItem(ONBOARDING_PENDING_KEY) === '1'
    } catch {
      onboardingMarkerPersisted = false
    }
    try {
      ls.setItem(RESET_INCOMPLETE_KEY, '1')
      incompleteMarkerPersisted = ls.getItem(RESET_INCOMPLETE_KEY) === '1'
    } catch {
      incompleteMarkerPersisted = false
    }

    // Remove and verify `iett-prefs` FIRST before touching `iett_settings`.
    // If preference erasure fails during a partial reset, preserve `iett_settings` so
    // an un-erased GPS grant can never silently switch to a different build-configured endpoint.
    let prefsRemovalBlocked = false
    try {
      ls.removeItem('iett-prefs')
      if (ls.getItem('iett-prefs') !== null) {
        failedKeys.add('iett-prefs')
        prefsRemovalBlocked = true
      }
    } catch {
      failedKeys.add('iett-prefs')
      prefsRemovalBlocked = true
    }

    for (const key of keysToVerify) {
      if (
        key === 'iett-prefs' ||
        key === ONBOARDING_PENDING_KEY ||
        key === RESET_INCOMPLETE_KEY
      ) {
        continue
      }
      if (prefsRemovalBlocked && key === 'iett_settings') continue
      try {
        ls.removeItem(key)
      } catch {
        failedKeys.add(key)
      }
    }
    for (const key of keysToVerify) {
      if (key === ONBOARDING_PENDING_KEY || key === RESET_INCOMPLETE_KEY) continue
      try {
        if (ls.getItem(key) !== null) {
          failedKeys.add(key)
        }
      } catch {
        failedKeys.add(key)
      }
    }

    localIncomplete = failedKeys.size > 0
    if (!localIncomplete) {
      // Every other localStorage key is confirmed erased; safe to remove both reset markers now.
      for (const markerKey of [RESET_INCOMPLETE_KEY, ONBOARDING_PENDING_KEY]) {
        try {
          ls.removeItem(markerKey)
          if (ls.getItem(markerKey) !== null) {
            failedKeys.add(markerKey)
            localIncomplete = true
          }
        } catch {
          failedKeys.add(markerKey)
          localIncomplete = true
        }
      }
    } else {
      // Retry persisting both incomplete-reset markers now that other keys may have freed quota.
      if (!onboardingMarkerPersisted) {
        try {
          ls.setItem(ONBOARDING_PENDING_KEY, '1')
        } catch {
          // Handled via resetIncomplete in-memory floor below
        }
      }
      if (!incompleteMarkerPersisted) {
        try {
          ls.setItem(RESET_INCOMPLETE_KEY, '1')
        } catch {
          // Handled via resetIncomplete in-memory floor below
        }
      }
    }
  } else {
    localIncomplete = true
  }

  for (const sessionFailure of clearAppOwnedSessionStorage()) {
    failedKeys.add(sessionFailure)
  }

  const resetId = `rst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const prefsErased = !failedKeys.has('iett-prefs') && !failedKeys.has('localStorage')
  // Notify in-memory hooks in this tab and other tabs immediately after storage wipe.
  // Report both whether persisted preferences were erased AND whether any localStorage
  // keys survived an incomplete reset so legacy GPS auto-grant stays blocked.
  broadcastAppReset(resetId, { prefsErased, resetIncomplete: localIncomplete })

  try {
    queryClient?.clear()
  } catch {
    // Ignore query cache errors
  }

  try {
    const [cacheFailures, idbFailures] = await Promise.all([
      clearAppOwnedRuntimeCaches(),
      clearAppOwnedWorkboxExpirationMetadata(),
    ])
    for (const failure of cacheFailures) {
      failedKeys.add(failure)
    }
    for (const failure of idbFailures) {
      failedKeys.add(failure)
    }
  } catch {
    failedKeys.add('cacheStorage')
  }

  const remainingKeys = Array.from(failedKeys)
  return {
    ok: remainingKeys.length === 0,
    remainingKeys,
  }
}
