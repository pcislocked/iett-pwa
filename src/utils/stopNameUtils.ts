/**
 * Utilities for detecting placeholder stop names (e.g. "Durak #114071", "Stop #114071",
 * bare numeric stop codes, or blank labels) and backfilling them with the canonical
 * stop name once fetched from /v1/stops/{dcode} or /v1/home/bundle.
 *
 * Strictly preserves custom user-chosen nicknames (e.g. "Ev Durağı").
 */

const BRAILLE_BLANK_RE = /^[\s\u2800]*$/

export function isPlaceholderStopName(label: string | null | undefined, dcode: string): boolean {
  if (!label) return true
  const trimmed = label.trim()
  if (!trimmed || BRAILLE_BLANK_RE.test(trimmed)) return true

  const cleanCode = typeof dcode === 'string' ? dcode.trim() : ''
  if (!cleanCode) return false

  if (trimmed === cleanCode || trimmed === `#${cleanCode}`) return true

  // Match "Durak #114071", "Durak 114071", "Stop #114071", "Stop 114071"
  const escaped = cleanCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const placeholderRe = new RegExp(`^(?:durak|stop)\\s*#?\\s*${escaped}$`, 'i')
  return placeholderRe.test(trimmed)
}

export function resolveDisplayStopName(
  storedLabel: string | null | undefined,
  fetchedName: string | null | undefined,
  dcode: string,
): string {
  if (!isPlaceholderStopName(storedLabel, dcode)) {
    return (storedLabel ?? '').trim()
  }
  if (fetchedName && !isPlaceholderStopName(fetchedName, dcode)) {
    return fetchedName.trim()
  }
  return (storedLabel ?? '').trim() || `#${dcode}`
}

export const STOP_NAME_BACKFILLED_EVENT = 'iett:stop-name-backfilled'

/**
 * Replaces placeholder stop names in localStorage (`iett_recent`, `iett_favorites`,
 * `iett-prefs.pinnedStops`, `iett-prefs.favStops`) with the canonical fetched name.
 * Returns true if any storage entry was updated.
 */
export function backfillStopNameInStorage(dcode: string, realName: string): boolean {
  if (typeof localStorage === 'undefined') return false
  const cleanCode = typeof dcode === 'string' ? dcode.trim() : ''
  const cleanName = typeof realName === 'string' ? realName.trim() : ''
  if (!cleanCode || !cleanName || isPlaceholderStopName(cleanName, cleanCode)) return false

  let changed = false

  // 1. Recent searches (`iett_recent`)
  try {
    const raw = localStorage.getItem('iett_recent')
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        let localChanged = false
        const updated = parsed.map((item: unknown) => {
          if (
            item &&
            typeof item === 'object' &&
            (item as { kind?: unknown }).kind === 'stop' &&
            (item as { code?: unknown }).code === cleanCode &&
            isPlaceholderStopName((item as { name?: string }).name, cleanCode)
          ) {
            localChanged = true
            return { ...(item as Record<string, unknown>), name: cleanName }
          }
          return item
        })
        if (localChanged) {
          localStorage.setItem('iett_recent', JSON.stringify(updated))
          changed = true
        }
      }
    }
  } catch { /* ignore storage errors */ }

  // 2. Favorites (`iett_favorites`)
  try {
    const raw = localStorage.getItem('iett_favorites')
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        let localChanged = false
        const updated = parsed.map((item: unknown) => {
          if (
            item &&
            typeof item === 'object' &&
            (item as { kind?: unknown }).kind === 'stop' &&
            (item as { dcode?: unknown }).dcode === cleanCode &&
            isPlaceholderStopName((item as { name?: string }).name, cleanCode)
          ) {
            localChanged = true
            return { ...(item as Record<string, unknown>), name: cleanName }
          }
          return item
        })
        if (localChanged) {
          localStorage.setItem('iett_favorites', JSON.stringify(updated))
          changed = true
        }
      }
    }
  } catch { /* ignore storage errors */ }

  // 3. User prefs (`iett-prefs`: pinnedStops + favStops, strictly skipping explicit custom nicknames)
  try {
    const raw = localStorage.getItem('iett-prefs')
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      if (parsed && typeof parsed === 'object') {
        const nicknames =
          parsed.nicknames && typeof parsed.nicknames === 'object'
            ? (parsed.nicknames as Record<string, string>)
            : {}
        const hasCustomNick =
          typeof nicknames[cleanCode] === 'string' &&
          !isPlaceholderStopName(nicknames[cleanCode], cleanCode)

        let localChanged = false
        if (!hasCustomNick && Array.isArray(parsed.pinnedStops)) {
          parsed.pinnedStops = parsed.pinnedStops.map((s: unknown) => {
            if (
              s &&
              typeof s === 'object' &&
              (s as { dcode?: unknown }).dcode === cleanCode &&
              isPlaceholderStopName((s as { nick?: string }).nick, cleanCode)
            ) {
              localChanged = true
              return { ...(s as Record<string, unknown>), nick: cleanName }
            }
            return s
          })
        }
        if (Array.isArray(parsed.favStops)) {
          parsed.favStops = parsed.favStops.map((s: unknown) => {
            if (
              s &&
              typeof s === 'object' &&
              (s as { dcode?: unknown }).dcode === cleanCode &&
              isPlaceholderStopName((s as { name?: string }).name, cleanCode)
            ) {
              localChanged = true
              return { ...(s as Record<string, unknown>), name: cleanName }
            }
            return s
          })
        }
        if (localChanged) {
          localStorage.setItem('iett-prefs', JSON.stringify(parsed))
          changed = true
        }
      }
    }
  } catch { /* ignore storage errors */ }

  if (changed && typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(STOP_NAME_BACKFILLED_EVENT, {
        detail: { dcode: cleanCode, name: cleanName },
      }),
    )
  }

  return changed
}
