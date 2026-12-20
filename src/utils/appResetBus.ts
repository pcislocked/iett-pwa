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
let confirmedPrefsErasedGeneration = 0
let failedPrefsResetFloorErasedGen: number | null = null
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

function isPersistedPrefsConfirmedMissing(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('iett-prefs') === null
  } catch {
    return false
  }
}

function hydrateCoreStorageListenersFromLive(confirmedPrefsErased: boolean): boolean {
  let sawAnyPersisted = false
  const liveEntries: Array<[string, string | null]> = []
  for (const key of CORE_PERSISTED_KEYS) {
    try {
      const val = localStorage.getItem(key)
      if (val !== null) {
        sawAnyPersisted = true
      }
      liveEntries.push([key, val])
    } catch {
      // Do not emit synthetic null when storage read throws
    }
  }
  if (!sawAnyPersisted) return false

  // Separate pre-reset transient invalidation from persisted-state hydration:
  // 1) Invalidate all pre-reset tokens, pending timers, session storage, URL coords, and generations.
  notifyReset(confirmedPrefsErased)

  // 2) Reconcile ALL core persisted keys from live storage, including explicit null for absent keys.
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

function notifyReset(confirmedPrefsErased: boolean, explicitFailedPrefsReset = false): void {
  resetGeneration += 1
  consentGeneration += 1
  if (confirmedPrefsErased) {
    confirmedPrefsErasedGeneration += 1
    failedPrefsResetFloorErasedGen = null
  } else if (explicitFailedPrefsReset) {
    // An explicit factory reset failed to erase iett-prefs: enforce an immediate
    // in-memory GPS revocation floor across all tabs and hook mounts until either
    // preferences are confirmed erased or the user explicitly re-grants consent.
    failedPrefsResetFloorErasedGen = confirmedPrefsErasedGeneration
  }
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
  notifyReset(isPersistedPrefsConfirmedMissing())
}

function handleWindowStorage(e: StorageEvent): void {
  // Ignore unrelated storage areas (e.g. sessionStorage.clear() must never release a localStorage denial floor).
  if (e.storageArea && typeof localStorage !== 'undefined' && e.storageArea !== localStorage) {
    return
  }
  // Full clear or deletion of core preference storage always invalidates pre-reset transient state.
  // Confirm actual preference erasure before advancing confirmedPrefsErasedGeneration.
  if (e.key === null || (e.key === 'iett-prefs' && e.newValue === null)) {
    const confirmedErased = isPersistedPrefsConfirmedMissing()
    if (hydrateCoreStorageListenersFromLive(confirmedErased)) {
      return
    }
    for (const listener of Array.from(storageListeners)) {
      try {
        listener(e)
      } catch {
        // ignore subscriber errors
      }
    }
    notifyReset(confirmedErased)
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
  const detail = (
    e as CustomEvent<{ id?: string; prefsErased?: boolean; resetIncomplete?: boolean }> | undefined
  )?.detail
  const detailId = detail?.id
  if (typeof detailId === 'string' && detailId) {
    markLocalResetBroadcastId(detailId)
  }
  const explicitFailedPrefsReset =
    detail?.prefsErased === false || detail?.resetIncomplete === true
  const confirmedPrefsErased = explicitFailedPrefsReset ? false : isPersistedPrefsConfirmedMissing()
  notifyReset(confirmedPrefsErased, explicitFailedPrefsReset)
}

function ensureChannelAttached(): void {
  if (channel || typeof BroadcastChannel === 'undefined') return
  try {
    channel = new BroadcastChannel(APP_RESET_CHANNEL)
    channel.onmessage = (ev) => {
      if (ev.data?.type === 'reset') {
        const resetId = typeof ev.data?.id === 'string' ? ev.data.id : ''
        if (resetId) {
          if (seenBroadcastResetIds.has(resetId)) return
          markLocalResetBroadcastId(resetId)
        }
        const prefsErasedFlag = ev.data?.prefsErased
        const resetIncompleteFlag = ev.data?.resetIncomplete
        if (prefsErasedFlag === false || resetIncompleteFlag === true) {
          notifyReset(false, true)
          return
        }
        // Only treat erasure as confirmed when explicitly verified by the sender (prefsErased === true)
        // OR when localStorage confirms 'iett-prefs' is missing. Legacy/unconfirmed broadcasts still
        // cancel active work without releasing an unsaved in-memory GPS denial floor.
        const confirmedErased = prefsErasedFlag === true || isPersistedPrefsConfirmedMissing()
        if (hydrateCoreStorageListenersFromLive(confirmedErased)) {
          return
        }
        notifyReset(confirmedErased)
      }
    }
  } catch {
    channel = null
  }
}

function ensureAttached(): void {
  if (typeof window === 'undefined') return
  if (!initialized) {
    initialized = true
    window.addEventListener('storage', handleWindowStorage)
    window.addEventListener(APP_RESET_EVENT, handleWindowReset)
  }
  ensureChannelAttached()
}

// Eagerly attach module-level listeners so reset/erasure generations stay accurate
// even when factory reset runs while zero preference hooks are currently mounted.
ensureAttached()

function detachIfUnused(): void {
  if (resetListeners.size > 0 || storageListeners.size > 0) return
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

export function getConfirmedPrefsErasedGeneration(): number {
  return confirmedPrefsErasedGeneration
}

export function hasFailedPrefsResetRevocationFloor(): boolean {
  return (
    failedPrefsResetFloorErasedGen !== null &&
    failedPrefsResetFloorErasedGen === confirmedPrefsErasedGeneration
  )
}

export function clearFailedPrefsResetRevocationFloor(): void {
  failedPrefsResetFloorErasedGen = null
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
