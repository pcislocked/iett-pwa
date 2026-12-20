import { getConsentGeneration, getResetGeneration } from '@/utils/appResetBus'
import {
  hasActivePersistedPrefsKey,
  readPersistedPrefsStrict,
  reconcileLiveConsentForGeolocation,
  type ConsentMutationGuard,
  type UserPrefs,
} from '@/hooks/useUserPrefs'
import { resolveStrictApiDestination } from '@/utils/settings'

export interface GuardedGeolocationOptions {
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
}

const DEFAULT_POSITION_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 10000,
  maximumAge: 60000,
}

/**
 * Starts a one-shot geolocation request bound to the current app reset & consent
 * generations, effective API origin, AND live persisted GPS consent. Late success/error
 * callbacks are silently dropped (and subscribers reconciled) if cancelled, unmounted,
 * dismissed, or if another tab revoked consent, changed endpoint, or reset storage
 * before delivering its StorageEvent.
 */
export function startGuardedGeolocation(
  options: GuardedGeolocationOptions,
): GuardedGeolocationHandle {
  const resetGen = getResetGeneration()
  const consentGen = getConsentGeneration()
  const startRead = readPersistedPrefsStrict()
  const startDest = resolveStrictApiDestination()
  const startPersistedConsent: UserPrefs['gpsConsent'] =
    startRead.status === 'ok'
      ? startRead.prefs.gpsConsent
      : startRead.status === 'missing'
        ? 'pending'
        : 'denied'
  const startOrigin = startDest.ok ? startDest.origin : null
  const startConsentRev =
    startRead.status === 'ok' ? (startRead.prefs.gpsConsentRev ?? 0) : 0
  const startHadPersistedKey = hasActivePersistedPrefsKey()
  const guard: ConsentMutationGuard = {
    expectedResetGen: resetGen,
    expectedConsentGen: consentGen,
    expectedPersistedConsent: startPersistedConsent,
    expectedConsentRev: startConsentRev,
    ...(startOrigin !== null ? { expectedOrigin: startOrigin } : {}),
  }
  let cancelled = false

  if (startRead.status === 'error' || !startDest.ok) {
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
    }
  }

  const isValid = (): boolean => {
    if (
      cancelled ||
      getResetGeneration() !== resetGen ||
      getConsentGeneration() !== consentGen
    ) {
      return false
    }
    if (
      !reconcileLiveConsentForGeolocation(
        startPersistedConsent,
        startHadPersistedKey,
        startDest.origin,
        startConsentRev,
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
  }
}
