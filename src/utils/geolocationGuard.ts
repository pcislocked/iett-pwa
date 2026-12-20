import { getConsentGeneration, getResetGeneration } from '@/utils/appResetBus'

export interface GuardedGeolocationOptions {
  onSuccess: (pos: GeolocationPosition) => void
  onError: (err: GeolocationPositionError | null) => void
  isStillValid?: () => boolean
  positionOptions?: PositionOptions
}

export interface GuardedGeolocationHandle {
  cancel: () => void
  resetGen: number
  consentGen: number
}

const DEFAULT_POSITION_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 10000,
  maximumAge: 60000,
}

/**
 * Starts a one-shot geolocation request bound to the current app reset & consent
 * generations. Late success/error callbacks are silently dropped if cancelled,
 * unmounted, dismissed, or if consent/app state changed in-flight.
 */
export function startGuardedGeolocation(
  options: GuardedGeolocationOptions,
): GuardedGeolocationHandle {
  const resetGen = getResetGeneration()
  const consentGen = getConsentGeneration()
  let cancelled = false

  const isValid = (): boolean =>
    !cancelled &&
    getResetGeneration() === resetGen &&
    getConsentGeneration() === consentGen &&
    (options.isStillValid ? options.isStillValid() : true)

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    queueMicrotask(() => {
      if (isValid()) {
        options.onError(null)
      }
    })
    return {
      cancel: () => {
        cancelled = true
      },
      resetGen,
      consentGen,
    }
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (!isValid()) return
      options.onSuccess(pos)
    },
    (err) => {
      if (!isValid()) return
      options.onError(err)
    },
    options.positionOptions ?? DEFAULT_POSITION_OPTIONS,
  )

  return {
    cancel: () => {
      cancelled = true
    },
    resetGen,
    consentGen,
  }
}
