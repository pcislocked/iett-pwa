import { getResetGeneration, subscribeAppReset } from '@/utils/appResetBus'

interface EphemeralCoordsEntry {
  lat: number
  lon: number
  resetGen: number
}

const MAX_ENTRIES = 16
const coordsRegistry = new Map<string, EphemeralCoordsEntry>()
let resetSubscribed = false
let tokenSeq = 0

function ensureResetSubscription(): void {
  if (resetSubscribed) return
  resetSubscribed = true
  subscribeAppReset(() => {
    coordsRegistry.clear()
  })
}

/**
 * Store transient map-to-nearby coordinates in JS heap memory ONLY and return an
 * opaque token safe to place in React Router history state.
 * Because coordinates never enter browser history or web storage, both factory
 * reset and full document reload automatically invalidate all previous tokens.
 */
export function registerEphemeralMapCoords(lat: number, lon: number): string {
  ensureResetSubscription()
  tokenSeq += 1
  const rand = Math.random().toString(36).slice(2, 10)
  const token = `mc-${Date.now().toString(36)}-${tokenSeq.toString(36)}-${rand}`
  coordsRegistry.set(token, {
    lat,
    lon,
    resetGen: getResetGeneration(),
  })
  while (coordsRegistry.size > MAX_ENTRIES) {
    const oldestKey = coordsRegistry.keys().next().value
    if (oldestKey === undefined) break
    coordsRegistry.delete(oldestKey)
  }
  return token
}

/**
 * Resolve an opaque history token back to coordinates if and only if it still
 * exists in the current document's in-memory registry and matches the current
 * app reset generation.
 */
export function readEphemeralMapCoords(
  token: string | null | undefined,
): { lat: number; lon: number } | null {
  if (!token || typeof token !== 'string') return null
  const entry = coordsRegistry.get(token)
  if (!entry) return null
  if (
    entry.resetGen !== getResetGeneration() ||
    !Number.isFinite(entry.lat) ||
    !Number.isFinite(entry.lon) ||
    (entry.lat === 0 && entry.lon === 0)
  ) {
    coordsRegistry.delete(token)
    return null
  }
  return { lat: entry.lat, lon: entry.lon }
}

/**
 * Clear the in-memory coordinate registry (also simulates a fresh document reload in tests).
 */
export function clearEphemeralMapCoords(): void {
  coordsRegistry.clear()
}
