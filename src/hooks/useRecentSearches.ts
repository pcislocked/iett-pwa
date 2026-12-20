const KEY = 'iett_recent'
const MAX = 25

export interface RecentSearch {
  kind: 'stop' | 'route'
  code: string
  name: string
  direction?: string | null
}

export function isValidRecent(item: unknown): item is RecentSearch {
  if (!item || typeof item !== 'object') return false
  const rec = item as Record<string, unknown>
  return (
    (rec.kind === 'stop' || rec.kind === 'route') &&
    typeof rec.code === 'string' &&
    rec.code.length > 0 &&
    typeof rec.name === 'string'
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

export function addRecent(item: RecentSearch) {
  if (pendingRecentTimer !== null) {
    clearTimeout(pendingRecentTimer)
    pendingRecentTimer = null
  }
  try {
    const prev = getRecent().filter((r) => !(r.kind === item.kind && r.code === item.code))
    const next = [item, ...prev].slice(0, MAX)
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota or security errors
  }
}

/** Defer recent-search persistence past exit animation so exiting view never jumps 1 frame; cancelled by clearRecent(). */
export function scheduleAddRecent(item: RecentSearch, delayMs: number) {
  if (pendingRecentTimer !== null) {
    clearTimeout(pendingRecentTimer)
    pendingRecentTimer = null
  }
  if (delayMs <= 0) {
    addRecent(item)
    return
  }
  pendingRecentTimer = setTimeout(() => {
    pendingRecentTimer = null
    addRecent(item)
  }, delayMs)
}

export function clearRecent() {
  if (pendingRecentTimer !== null) {
    clearTimeout(pendingRecentTimer)
    pendingRecentTimer = null
  }
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Ignore storage security errors
  }
}
