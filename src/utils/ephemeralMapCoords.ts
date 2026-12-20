import {
  getConsentGeneration,
  getResetGeneration,
  subscribeAppReset,
} from '@/utils/appResetBus'

export type EphemeralCoordsSource = 'gps' | 'manual'

interface EphemeralCoordsEntry {
  lat: number
  lon: number
  resetGen: number
  consentGen: number
  source: EphemeralCoordsSource
}

const MAX_ENTRIES = 16
const coordsRegistry = new Map<string, EphemeralCoordsEntry>()
let unsubReset: (() => void) | null = null
let tokenSeq = 0

function ensureResetSubscription(): void {
  if (unsubReset) return
  unsubReset = subscribeAppReset(() => {
    clearEphemeralMapCoords()
  })
}

function detachResetSubscriptionIfEmpty(): void {
  if (coordsRegistry.size > 0 || !unsubReset) return
  unsubReset()
  unsubReset = null
}

/**
 * Store transient map-to-nearby coordinates in JS heap memory ONLY and return an
 * opaque token safe to place in React Router history state.
 * Preserves GPS vs manual provenance so GPS-centered handoffs expire on consent
 * revocation as well as factory reset and document reload.
 */
export function registerEphemeralMapCoords(
  lat: number,
  lon: number,
  source: EphemeralCoordsSource = 'manual',
): string {
  ensureResetSubscription()
  tokenSeq += 1
  const rand = Math.random().toString(36).slice(2, 10)
  const token = `mc-${Date.now().toString(36)}-${tokenSeq.toString(36)}-${rand}`
  coordsRegistry.set(token, {
    lat,
    lon,
    resetGen: getResetGeneration(),
    consentGen: getConsentGeneration(),
    source,
  })
  while (coordsRegistry.size > MAX_ENTRIES) {
    const oldestKey = coordsRegistry.keys().next().value
    if (oldestKey === undefined) break
    coordsRegistry.delete(oldestKey)
  }
  return token
}

/**
 * Resolve an opaque history token back to coordinates and provenance if and only if
 * it still exists in the current document's in-memory registry and matches current
 * reset/consent generations.
 */
export function readEphemeralMapCoords(
  token: string | null | undefined,
): { lat: number; lon: number; source: EphemeralCoordsSource; consentGen: number } | null {
  if (!token || typeof token !== 'string') return null
  const entry = coordsRegistry.get(token)
  if (!entry) return null
  if (
    entry.resetGen !== getResetGeneration() ||
    (entry.source === 'gps' && entry.consentGen !== getConsentGeneration()) ||
    !Number.isFinite(entry.lat) ||
    !Number.isFinite(entry.lon) ||
    (entry.lat === 0 && entry.lon === 0)
  ) {
    coordsRegistry.delete(token)
    detachResetSubscriptionIfEmpty()
    return null
  }
  return {
    lat: entry.lat,
    lon: entry.lon,
    source: entry.source,
    consentGen: entry.consentGen,
  }
}

/**
 * Clear the in-memory coordinate registry (also simulates a fresh document reload in tests).
 */
export function clearEphemeralMapCoords(): void {
  coordsRegistry.clear()
  detachResetSubscriptionIfEmpty()
}
