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

let resetGeneration = 0
let consentGeneration = 0
let initialized = false
let channel: BroadcastChannel | null = null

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
  for (const listener of Array.from(storageListeners)) {
    try {
      listener(e)
    } catch {
      // ignore subscriber errors
    }
  }
  // Full clear or deletion of core preference storage triggers an app-wide reset signal
  if (e.key === null || (e.key === 'iett-prefs' && e.newValue === null)) {
    notifyReset()
  }
}

function handleWindowReset(): void {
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
