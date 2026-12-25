const ARAC_RETURN_BUS_KEY = 'iett:arac-return-bus'

interface AracReturnBusRecord {
  pathname: string
  kapino: string
}

/**
 * Stores a one-shot return token in sessionStorage right before navigating from
 * StopPage or MapPage into `/arac/bus/:kapino` via "Daha Fazla Detay".
 */
export function saveAracReturnBus(pathname: string, kapino: string): void {
  const trimmed = kapino.trim()
  if (!pathname || !trimmed) return
  try {
    const record: AracReturnBusRecord = { pathname, kapino: trimmed }
    sessionStorage.setItem(ARAC_RETURN_BUS_KEY, JSON.stringify(record))
  } catch {
    // ignore sessionStorage errors
  }
}

/**
 * Consumes and immediately removes the one-shot return token when returning to
 * the matching `pathname`. Returns `null` if missing or for a different route.
 */
export function consumeAracReturnBus(pathname: string): string | null {
  if (!pathname) return null
  try {
    const raw = sessionStorage.getItem(ARAC_RETURN_BUS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AracReturnBusRecord>
    if (parsed?.pathname !== pathname) return null
    sessionStorage.removeItem(ARAC_RETURN_BUS_KEY)
    return typeof parsed.kapino === 'string' && parsed.kapino.trim() ? parsed.kapino.trim() : null
  } catch {
    try {
      sessionStorage.removeItem(ARAC_RETURN_BUS_KEY)
    } catch {
      // ignore sessionStorage errors
    }
    return null
  }
}
