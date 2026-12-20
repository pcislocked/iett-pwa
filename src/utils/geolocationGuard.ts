import { getConsentGeneration, getResetGeneration } from '@/utils/appResetBus'
import {
  authorizeGpsDispatch,
  hasActivePersistedPrefsKey,
  inspectLiveGpsAuthorization,
  isGpsDispatchAuthorizedPure,
  reconcileLiveConsentForGeolocation,
  reconcileLiveConsentForReconsent,
  reconcileLiveConsentStatus,
  type ConsentMutationGuard,
  type GpsAuthorizationRecord,
  type ReconsentSnapshot,
  type UserPrefs,
} from '@/hooks/useUserPrefs'

export type LiveGpsAuthorizationCheckStatus = 'authorized' | 'revoked' | 'storage_error'

export interface GpsRequestGuardOptions {
  expectedOrigin: string
  skipOriginFallback: true
  beforeDispatch: (targetOrigin: string) => boolean
}

/**
 * Pure side-effect-free validation that a GPS authorization tuple is still live.
 * Safe to invoke during render or inside React Query `enabled`/`refetchInterval` checks.
 */
export function isGpsAuthorizationStillValidPure(
  auth: GpsAuthorizationRecord | null | undefined,
  startedWithStoredKey: boolean = hasActivePersistedPrefsKey(),
): boolean {
  if (
    !auth ||
    !auth.origin ||
    !auth.grantId ||
    getResetGeneration() !== auth.resetGen ||
    getConsentGeneration() !== auth.consentGen
  ) {
    return false
  }
  return isGpsDispatchAuthorizedPure(
    startedWithStoredKey,
    auth.origin,
    auth.consentRev,
    auth.grantId,
  )
}

/**
 * Reconciling live authorization check preserving the distinction between an authorized grant,
 * a revoked/changed/reset grant (`'revoked'`), and a transient storage read failure (`'storage_error'`).
 */
export function checkLiveGpsAuthorizationStatus(
  auth: GpsAuthorizationRecord | null | undefined,
  startedWithStoredKey: boolean = hasActivePersistedPrefsKey(),
  targetOrigin?: string,
): LiveGpsAuthorizationCheckStatus {
  if (
    !auth ||
    !auth.origin ||
    !auth.grantId ||
    getResetGeneration() !== auth.resetGen ||
    getConsentGeneration() !== auth.consentGen
  ) {
    return 'revoked'
  }
  if (targetOrigin !== undefined && targetOrigin !== auth.origin) {
    return 'revoked'
  }
  const status = reconcileLiveConsentStatus(
    'granted',
    startedWithStoredKey,
    auth.origin,
    auth.consentRev,
    auth.grantId,
  )
  if (status === 'authorized') return 'authorized'
  if (status === 'storage_error') return 'storage_error'
  return 'revoked'
}

/**
 * Synchronous dispatch guard validating a GPS authorization record against live persisted storage.
 */
export function isGpsAuthorizationStillValid(
  auth: GpsAuthorizationRecord | null | undefined,
  startedWithStoredKey: boolean = hasActivePersistedPrefsKey(),
  targetOrigin?: string,
): boolean {
  if (
    !auth ||
    !auth.origin ||
    !auth.grantId ||
    getResetGeneration() !== auth.resetGen ||
    getConsentGeneration() !== auth.consentGen
  ) {
    return false
  }
  if (targetOrigin !== undefined && targetOrigin !== auth.origin) {
    return false
  }
  return authorizeGpsDispatch(startedWithStoredKey, auth.origin, auth.consentRev, auth.grantId)
}

/**
 * Build consistent strict-origin, no-fallback, live-guarded request options for any
 * GPS-coordinate or GPS-derived-stop network request.
 */
export function buildGpsRequestOptions(
  auth: GpsAuthorizationRecord,
  startedWithStoredKey: boolean = hasActivePersistedPrefsKey(),
): GpsRequestGuardOptions {
  return {
    expectedOrigin: auth.origin,
    skipOriginFallback: true,
    beforeDispatch: (targetOrigin: string) =>
      isGpsAuthorizationStillValid(auth, startedWithStoredKey, targetOrigin),
  }
}

export type GeolocationGuardMode = 'dispatch' | 'reconsent'

export interface GuardedGeolocationOptions {
  /**
   * - `'dispatch'` (default): ordinary GPS acquisition requiring an active, strictly
   *   authorized origin-bound + grantId-bound grant.
   * - `'reconsent'`: explicit user permission prompt (LocationConsentModal / Onboarding)
   *   validating unchanged raw persisted snapshot + destination so upgrading users with
   *   legacy unbound grants or post-incomplete-reset remnants can establish fresh consent.
   */
  mode?: GeolocationGuardMode
  onSuccess: (pos: GeolocationPosition, guard: ConsentMutationGuard) => void
  onError: (err: GeolocationPositionError | null, guard: ConsentMutationGuard) => void
  onRejected?: () => void
  isStillValid?: () => boolean
  positionOptions?: PositionOptions
}

export interface GuardedGeolocationHandle {
  cancel: () => void
  resetGen: number
  consentGen: number
  startPersistedConsent: UserPrefs['gpsConsent']
  startOrigin: string | null
  startConsentRev: number
  startGrantId: string | undefined
}

const DEFAULT_POSITION_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 10000,
  maximumAge: 60000,
}

/**
 * Starts a one-shot geolocation request bound to the current app reset & consent
 * generations, effective API origin, persisted revision, AND persisted unique grant ID.
 * Late success/error callbacks are dropped if cancelled, unmounted, dismissed, or if
 * another tab revoked consent, changed endpoint, or reset + regranted storage before
 * delivering its StorageEvent.
 */
export function startGuardedGeolocation(
  options: GuardedGeolocationOptions,
): GuardedGeolocationHandle {
  const mode: GeolocationGuardMode = options.mode ?? 'dispatch'
  const resetGen = getResetGeneration()
  const consentGen = getConsentGeneration()
  const startInfo = inspectLiveGpsAuthorization()
  const startPersistedConsent: UserPrefs['gpsConsent'] =
    mode === 'reconsent' ? startInfo.rawConsent : startInfo.effectiveConsent
  const startOrigin = startInfo.destOrigin
  const startConsentRev = startInfo.rawRev
  const startGrantId = startInfo.rawGrantId
  const startHadPersistedKey =
    startInfo.rawStatus === 'ok' || hasActivePersistedPrefsKey()
  const guard: ConsentMutationGuard = {
    expectedResetGen: resetGen,
    expectedConsentGen: consentGen,
    expectedPersistedConsent: startPersistedConsent,
    expectedConsentRev: startConsentRev,
    ...(startOrigin !== null ? { expectedOrigin: startOrigin } : {}),
    ...(startGrantId !== undefined ? { expectedGrantId: startGrantId } : {}),
    ...(mode === 'reconsent'
      ? {
          isReconsent: true,
          ...(startInfo.rawStatus !== 'error' ? { expectedRawStatus: startInfo.rawStatus } : {}),
          expectedRawOrigin: startInfo.rawOrigin,
          expectedResetIncomplete: startInfo.resetIncomplete,
        }
      : {}),
  }
  let cancelled = false

  const startBlocked =
    startInfo.rawStatus === 'error' ||
    !startInfo.destOk ||
    !startInfo.destOrigin ||
    (mode === 'dispatch' && !startInfo.dispatchAuthorized)

  if (startBlocked) {
    queueMicrotask(() => {
      if (!cancelled) {
        options.onRejected?.()
      }
    })
    return {
      cancel: () => {
        cancelled = true
      },
      resetGen,
      consentGen,
      startPersistedConsent,
      startOrigin,
      startConsentRev,
      startGrantId,
    }
  }

  const reconsentSnapshot: ReconsentSnapshot | null =
    mode === 'reconsent' && startInfo.destOrigin !== null && startInfo.rawStatus !== 'error'
      ? {
          rawStatus: startInfo.rawStatus,
          rawConsent: startInfo.rawConsent,
          rawOrigin: startInfo.rawOrigin,
          rawRev: startInfo.rawRev,
          rawGrantId: startInfo.rawGrantId,
          resetIncomplete: startInfo.resetIncomplete,
          destOrigin: startInfo.destOrigin,
        }
      : null

  const isValid = (): boolean => {
    if (
      cancelled ||
      getResetGeneration() !== resetGen ||
      getConsentGeneration() !== consentGen
    ) {
      return false
    }
    if (mode === 'reconsent') {
      if (
        !reconsentSnapshot ||
        reconcileLiveConsentForReconsent(reconsentSnapshot) !== 'authorized'
      ) {
        return false
      }
    } else if (
      !startOrigin ||
      !startGrantId ||
      !reconcileLiveConsentForGeolocation(
        'granted',
        startHadPersistedKey,
        startOrigin,
        startConsentRev,
        startGrantId,
      )
    ) {
      return false
    }
    if (getResetGeneration() !== resetGen || getConsentGeneration() !== consentGen) {
      return false
    }
    return options.isStillValid ? options.isStillValid() : true
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    queueMicrotask(() => {
      if (cancelled) return
      if (isValid()) {
        options.onError(null, guard)
      } else {
        options.onRejected?.()
      }
    })
    return {
      cancel: () => {
        cancelled = true
      },
      resetGen,
      consentGen,
      startPersistedConsent,
      startOrigin,
      startConsentRev,
      startGrantId,
    }
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (cancelled) return
      if (!isValid()) {
        options.onRejected?.()
        return
      }
      options.onSuccess(pos, guard)
    },
    (err) => {
      if (cancelled) return
      if (!isValid()) {
        options.onRejected?.()
        return
      }
      options.onError(err, guard)
    },
    options.positionOptions ?? DEFAULT_POSITION_OPTIONS,
  )

  return {
    cancel: () => {
      cancelled = true
    },
    resetGen,
    consentGen,
    startPersistedConsent,
    startOrigin,
    startConsentRev,
    startGrantId,
  }
}
