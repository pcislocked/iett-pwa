import {
  getConsentGeneration,
  getResetGeneration,
  subscribeAppReset,
} from '@/utils/appResetBus'
import {
  hasActivePersistedPrefsKey,
  inspectLiveGpsAuthorization,
  isGpsDispatchAuthorizedPure,
  type GpsAuthorizationRecord,
} from '@/hooks/useUserPrefs'

export type EphemeralCoordsSource = 'gps' | 'manual'

interface EphemeralCoordsEntry {
  lat: number
  lon: number
  resetGen: number
  consentGen: number
  source: EphemeralCoordsSource
  origin?: string
  consentRev?: number
  grantId?: string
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
 * For GPS-derived handoffs, binds the entry to the original authorization record
 * (origin, persisted consentRev, persisted unique grantId, resetGen, consentGen) so
 * revocation, origin switch, queued deny->regrant, or reset + same-origin regrant
 * invalidates the token synchronously.
 */
export function registerEphemeralMapCoords(
  lat: number,
  lon: number,
  source: EphemeralCoordsSource = 'manual',
  gpsAuth?: GpsAuthorizationRecord,
): string {
  ensureResetSubscription()
  tokenSeq += 1
  const rand = Math.random().toString(36).slice(2, 10)
  const token = `mc-${Date.now().toString(36)}-${tokenSeq.toString(36)}-${rand}`
  let resolvedGpsAuth = gpsAuth
  if (source === 'gps' && !resolvedGpsAuth) {
    const info = inspectLiveGpsAuthorization()
    if (info.dispatchAuthorized && info.destOrigin && info.rawGrantId) {
      resolvedGpsAuth = {
        origin: info.destOrigin,
        consentRev: info.rawRev,
        grantId: info.rawGrantId,
        resetGen: getResetGeneration(),
        consentGen: getConsentGeneration(),
      }
    }
  }
  coordsRegistry.set(token, {
    lat,
    lon,
    resetGen: resolvedGpsAuth?.resetGen ?? getResetGeneration(),
    consentGen: resolvedGpsAuth?.consentGen ?? getConsentGeneration(),
    source,
    ...(source === 'gps' && resolvedGpsAuth
      ? {
          origin: resolvedGpsAuth.origin,
          consentRev: resolvedGpsAuth.consentRev,
          grantId: resolvedGpsAuth.grantId,
        }
      : {}),
  })
  while (coordsRegistry.size > MAX_ENTRIES) {
    const oldestKey = coordsRegistry.keys().next().value
    if (oldestKey === undefined) break
    coordsRegistry.delete(oldestKey)
  }
  return token
}

/**
 * Pure, side-effect-free resolution of an opaque history token back to coordinates and
 * original authorization metadata iff it exists in heap memory, matches current reset/consent
 * generations, AND (for GPS tokens) passes synchronous live persisted origin + revision +
 * unique grantId verification without broadcasting preference snapshots during render.
 */
export function readEphemeralMapCoords(
  token: string | null | undefined,
): {
  lat: number
  lon: number
  source: EphemeralCoordsSource
  consentGen: number
  origin?: string
  consentRev?: number
  grantId?: string
} | null {
  if (!token || typeof token !== 'string') return null
  const entry = coordsRegistry.get(token)
  if (!entry) return null
  const invalidCoords =
    !Number.isFinite(entry.lat) ||
    !Number.isFinite(entry.lon) ||
    (entry.lat === 0 && entry.lon === 0)
  if (entry.resetGen !== getResetGeneration() || invalidCoords) {
    coordsRegistry.delete(token)
    detachResetSubscriptionIfEmpty()
    return null
  }
  if (entry.source === 'gps') {
    if (
      entry.consentGen !== getConsentGeneration() ||
      !entry.origin ||
      entry.consentRev === undefined ||
      !entry.grantId ||
      !isGpsDispatchAuthorizedPure(
        hasActivePersistedPrefsKey(),
        entry.origin,
        entry.consentRev,
        entry.grantId,
      )
    ) {
      coordsRegistry.delete(token)
      detachResetSubscriptionIfEmpty()
      return null
    }
  }
  return {
    lat: entry.lat,
    lon: entry.lon,
    source: entry.source,
    consentGen: entry.consentGen,
    origin: entry.origin,
    consentRev: entry.consentRev,
    grantId: entry.grantId,
  }
}

/**
 * Clear the in-memory coordinate registry (also simulates a fresh document reload in tests).
 */
export function clearEphemeralMapCoords(): void {
  coordsRegistry.clear()
  detachResetSubscriptionIfEmpty()
}
