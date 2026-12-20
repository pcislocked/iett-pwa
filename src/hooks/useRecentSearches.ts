import { useState, useEffect } from 'react'
import {
  getResetGeneration,
  subscribeAppReset,
  subscribeStorageChange,
  triggerAppResetSync,
} from '@/utils/appResetBus'
import {
  getPersistedPrefsKeyState,
  hasActivePersistedPrefsKey,
  reconcileRemoteResetState,
} from '@/hooks/useUserPrefs'

const KEY = 'iett_recent'
const MAX = 25

export interface RecentSearch {
  kind: 'stop' | 'route'
  code: string
  name: string
  direction?: string | null
}

function isValidRecent(item: unknown): item is RecentSearch {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false
  const rec = item as Record<string, unknown>
  return (
    (rec.kind === 'stop' || rec.kind === 'route') &&
    typeof rec.code === 'string' &&
    rec.code.length > 0 &&
    typeof rec.name === 'string' &&
    (rec.direction === undefined || rec.direction === null || typeof rec.direction === 'string')
  )
}

export function getRecent(): RecentSearch[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter(isValidRecent) : []
  } catch {
    return []
  }
}

let pendingRecentTimer: ReturnType<typeof setTimeout> | null = null
let pendingRecentUnsubReset: (() => void) | null = null
const recentListeners = new Set<(items: RecentSearch[]) => void>()

function cancelPendingRecentTimer(): void {
  if (pendingRecentTimer !== null) {
    clearTimeout(pendingRecentTimer)
    pendingRecentTimer = null
  }
  if (pendingRecentUnsubReset !== null) {
    pendingRecentUnsubReset()
    pendingRecentUnsubReset = null
  }
}

function broadcastRecents(items: RecentSearch[]): void {
  recentListeners.forEach((listener) => {
    try {
      listener(items)
    } catch {
      // ignore
    }
  })
}

function readRecentStrict():
  | { status: 'missing'; items: RecentSearch[] }
  | { status: 'ok'; items: RecentSearch[] }
  | { status: 'error' } {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    return { status: 'error' }
  }
  if (raw === null) return { status: 'missing', items: [] }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.every(isValidRecent)) {
      return { status: 'error' }
    }
    return { status: 'ok', items: parsed }
  } catch {
    return { status: 'error' }
  }
}

function getRecentKeyState(): 'present' | 'missing' | 'error' {
  try {
    return localStorage.getItem(KEY) !== null ? 'present' : 'missing'
  } catch {
    return 'error'
  }
}

export function addRecent(item: RecentSearch) {
  cancelPendingRecentTimer()
  if (reconcileRemoteResetState() !== 'ok') return
  const live = readRecentStrict()
  // Never overwrite existing history when storage cannot be read or parsed reliably.
  if (live.status === 'error') return
  try {
    const prev = live.items.filter((r) => !(r.kind === item.kind && r.code === item.code))
    const next = [item, ...prev].slice(0, MAX)
    localStorage.setItem(KEY, JSON.stringify(next))
    broadcastRecents(next)
  } catch {
    // Ignore storage quota or security errors
  }
}

/**
 * Defer recent-search persistence past exit animation so exiting view never jumps 1 frame.
 * Guarded by reset generation, live storage reset reconciliation, and independent reset
 * subscription so an unnotified cross-tab reset or storage clear cancels the deferred write
 * even if notifications have not yet arrived or the originating page has unmounted.
 */
export function scheduleAddRecent(item: RecentSearch, delayMs: number) {
  cancelPendingRecentTimer()
  if (delayMs <= 0) {
    addRecent(item)
    return
  }
  const scheduledResetGen = getResetGeneration()
  const hadPrefsAtSchedule = hasActivePersistedPrefsKey()
  const hadRecentsAtSchedule = getRecentKeyState() === 'present'
  pendingRecentUnsubReset = subscribeAppReset(() => {
    cancelPendingRecentTimer()
  })
  pendingRecentTimer = setTimeout(() => {
    cancelPendingRecentTimer()
    if (getResetGeneration() !== scheduledResetGen) return
    if (reconcileRemoteResetState() !== 'ok') return
    const prefsState = getPersistedPrefsKeyState()
    if (prefsState === 'error') return
    if (hadPrefsAtSchedule && prefsState === 'missing') {
      triggerAppResetSync()
      return
    }
    const recState = getRecentKeyState()
    if (recState === 'error') return
    if (hadRecentsAtSchedule && recState === 'missing') {
      broadcastRecents([])
      return
    }
    addRecent(item)
  }, delayMs)
}

export function clearRecent() {
  cancelPendingRecentTimer()
  try {
    localStorage.removeItem(KEY)
    broadcastRecents([])
  } catch {
    // Ignore storage security errors
  }
}

/**
 * Reactive recent searches hook that synchronizes across same-tab updates,
 * cross-tab storage changes, and factory reset events.
 */
export function useRecentSearches(): [RecentSearch[], React.Dispatch<React.SetStateAction<RecentSearch[]>>] {
  const [recents, setRecents] = useState<RecentSearch[]>(() => getRecent())

  useEffect(() => {
    const sync = (next: RecentSearch[]) => setRecents(next)
    recentListeners.add(sync)

    const unsubReset = subscribeAppReset(() => {
      cancelPendingRecentTimer()
      setRecents([])
    })

    const unsubStorage = subscribeStorageChange((e) => {
      if (e.key === null || e.key === KEY) {
        if (!e.newValue) {
          cancelPendingRecentTimer()
          setRecents([])
        } else {
          try {
            const parsed: unknown = JSON.parse(e.newValue)
            setRecents(Array.isArray(parsed) ? parsed.filter(isValidRecent) : [])
          } catch {
            setRecents([])
          }
        }
      }
    })

    return () => {
      recentListeners.delete(sync)
      unsubReset()
      unsubStorage()
    }
  }, [])

  return [recents, setRecents]
}
