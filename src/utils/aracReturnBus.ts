const ARAC_RETURN_BUS_KEY = 'iett:arac-return-bus'
const DEFAULT_MAX_AGE_MS = 30 * 60 * 1000

interface AracReturnBusRecord {
  pathname: string
  kapino: string
  ts: number
}

/**
 * Stores a one-shot return token in sessionStorage right before navigating from
 * StopPage or MapPage into `/arac/bus/:kapino` via "Daha Fazla Detay".
 */
export function saveAracReturnBus(pathname: string, kapino: string): void {
  const trimmed = kapino.trim()
  if (!pathname || !trimmed) return
  try {
    const record: AracReturnBusRecord = { pathname, kapino: trimmed, ts: Date.now() }
    sessionStorage.setItem(ARAC_RETURN_BUS_KEY, JSON.stringify(record))
  } catch {
    // ignore sessionStorage errors
  }
}

/**
 * Pure read (zero storage side effects — safe inside React render / StrictMode
 * `useState` initializers). Returns the saved `kapino` only when `pathname`
 * matches and the token has not expired (`Date.now() - ts <= maxAgeMs`).
 */
export function peekAracReturnBus(
  expectedPathname: string,
  maxAgeMs: number = DEFAULT_MAX_AGE_MS,
): string | null {
  if (!expectedPathname) return null
  try {
    const raw = sessionStorage.getItem(ARAC_RETURN_BUS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AracReturnBusRecord>
    if (parsed?.pathname !== expectedPathname) return null
    if (typeof parsed.ts !== 'number' || !Number.isFinite(parsed.ts)) return null
    if (Date.now() - parsed.ts > maxAgeMs) return null
    return typeof parsed.kapino === 'string' && parsed.kapino.trim() ? parsed.kapino.trim() : null
  } catch {
    return null
  }
}

/**
 * Unconditionally deletes `'iett:arac-return-bus'` from sessionStorage.
 * Intended to be called from committed mount/pathname `useEffect`s.
 */
export function clearAracReturnBus(): void {
  try {
    sessionStorage.removeItem(ARAC_RETURN_BUS_KEY)
  } catch {
    // ignore sessionStorage errors
  }
}

/**
 * Reads via `peekAracReturnBus` and unconditionally removes the stored token
 * (even when the pathname did not match or the token expired).
 */
export function consumeAracReturnBus(
  expectedPathname: string,
  maxAgeMs: number = DEFAULT_MAX_AGE_MS,
): string | null {
  const kapino = peekAracReturnBus(expectedPathname, maxAgeMs)
  clearAracReturnBus()
  return kapino
}
