import {
  APP_RESET_CHANNEL,
  APP_RESET_EVENT,
  clearAppOwnedSessionStorage,
} from '@/utils/nukeAppData'
import { resetPreBootstrapFootprint } from '@/utils/startupFootprint'

type ResetListener = () => void
type StorageListener = (e: StorageEvent) => void

const resetListeners = new Set<ResetListener>()
const storageListeners = new Set<StorageListener>()
const seenBroadcastResetIds = new Set<string>()
const MAX_SEEN_RESET_IDS = 32

let resetGeneration = 0
let consentGeneration = 0
let initialized = false
let channel: BroadcastChannel | null = null

const CORE_PERSISTED_KEYS = ['iett-prefs', 'iett_favorites', 'iett_settings', 'iett_recent'] as const

export function markLocalResetBroadcastId(resetId: string): void {
  if (!resetId) return
  seenBroadcastResetIds.add(resetId)
  while (seenBroadcastResetIds.size > MAX_SEEN_RESET_IDS) {
    const oldest = seenBroadcastResetIds.values().next().value
    if (oldest === undefined) break
    seenBroadcastResetIds.delete(oldest)
  }
}

function reconcileStorageListenersFromLive(): boolean {
  let sawAnyPersisted = false
  const liveEntries: Array<[string, string]> = []
  for (const key of CORE_PERSISTED_KEYS) {
    try {
      const val = localStorage.getItem(key)
      if (val !== null) {
        sawAnyPersisted = true
        liveEntries.push([key, val])
      }
    } catch {
      // ignore storage read error
    }
  }
  if (!sawAnyPersisted) return false

  // Delayed BroadcastChannel reset arrived after newer persisted writes were committed.
  // Clear obsolete tab-local session data without discarding newer persisted hook state,
  // and reconcile subscribers directly from live localStorage.
  clearAppOwnedSessionStorage()
  stripUrlLocationParams()
  for (const [key, val] of liveEntries) {
    const ev = new StorageEvent('storage', { key, newValue: val })
    for (const listener of Array.from(storageListeners)) {
      try {
        listener(ev)
      } catch {
        // ignore subscriber errors
      }
    }
  }
  return true
}

function stripUrlLocationParams(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return
  try {
    const url = new URL(window.location.href)
    if (url.searchParams.has('lat') || url.searchParams.has('lon')) {
      url.searchParams.delete('lat')
      url.searchParams.delete('lon')
      const nextUrl = `${url.pathname}${url.search}${url.hash}`
      window.history.replaceState(window.history.state, '', nextUrl)
    }
  } catch {
    // ignore malformed URLs in non-browser test environments
  }
}

function notifyReset(): void {
  resetGeneration += 1
  consentGeneration += 1
  // Every receiving tab must clear its own tab-local app sessionStorage (e.g. arac-session-*)
  clearAppOwnedSessionStorage()
  resetPreBootstrapFootprint()
  stripUrlLocationParams()
  for (const listener of Array.from(resetListeners)) {
    try {
      listener()
    } catch {
      // ignore subscriber errors
    }
  }
}

export function triggerAppResetSync(): void {
  notifyReset()
}

function handleWindowStorage(e: StorageEvent): void {
  // Full clear or deletion of core preference storage triggers an app-wide reset signal,
  // unless live localStorage already holds a newer `iett-prefs` write (superseded deletion event).
  if (e.key === null || (e.key === 'iett-prefs' && e.newValue === null)) {
    let livePrefsRaw: string | null = null
    try {
      livePrefsRaw = localStorage.getItem('iett-prefs')
    } catch {
      livePrefsRaw = null
    }

    if (livePrefsRaw === null) {
      for (const listener of Array.from(storageListeners)) {
        try {
          listener(e)
        } catch {
          // ignore subscriber errors
        }
      }
      notifyReset()
      return
    }

    // Superseded deletion event: live localStorage already holds a newer `iett-prefs` value.
    // Re-sync listeners from live storage instead of wiping memory while storage stays populated.
    const reconciledEvent = new StorageEvent('storage', {
      key: 'iett-prefs',
      newValue: livePrefsRaw,
      oldValue: e.oldValue,
    })
    for (const listener of Array.from(storageListeners)) {
      try {
        listener(reconciledEvent)
      } catch {
        // ignore subscriber errors
      }
    }
    return
  }

  for (const listener of Array.from(storageListeners)) {
    try {
      listener(e)
    } catch {
      // ignore subscriber errors
    }
  }
}

function handleWindowReset(e?: Event): void {
  const detailId = (e as CustomEvent<{ id?: string }> | undefined)?.detail?.id
  if (typeof detailId === 'string' && detailId) {
    markLocalResetBroadcastId(detailId)
  }
  notifyReset()
}

function ensureAttached(): void {
  if (initialized || typeof window === 'undefined') return
  initialized = true
  window.addEventListener('storage', handleWindowStorage)
  window.addEventListener(APP_RESET_EVENT, handleWindowReset)

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(APP_RESET_CHANNEL)
      channel.onmessage = (ev) => {
        if (ev.data?.type === 'reset') {
          const resetId = typeof ev.data?.id === 'string' ? ev.data.id : ''
          if (resetId) {
            if (seenBroadcastResetIds.has(resetId)) return
            markLocalResetBroadcastId(resetId)
          }
          if (reconcileStorageListenersFromLive()) {
            return
          }
          notifyReset()
        }
      }
    } catch {
      channel = null
    }
  }
}

function detachIfUnused(): void {
  if (!initialized || resetListeners.size > 0 || storageListeners.size > 0) return
  initialized = false
  if (typeof window !== 'undefined') {
    window.removeEventListener('storage', handleWindowStorage)
    window.removeEventListener(APP_RESET_EVENT, handleWindowReset)
  }
  try {
    channel?.close()
  } catch {
    // ignore
  }
  channel = null
}

export function getResetGeneration(): number {
  return resetGeneration
}

export function getConsentGeneration(): number {
  return consentGeneration
}

export function bumpConsentGeneration(): number {
  consentGeneration += 1
  return consentGeneration
}

export function subscribeAppReset(listener: ResetListener): () => void {
  ensureAttached()
  resetListeners.add(listener)
  return () => {
    resetListeners.delete(listener)
    detachIfUnused()
  }
}

export function subscribeStorageChange(listener: StorageListener): () => void {
  ensureAttached()
  storageListeners.add(listener)
  return () => {
    storageListeners.delete(listener)
    detachIfUnused()
  }
}
