import { useState, useEffect, useRef, useCallback } from 'react'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { startGuardedGeolocation, type GuardedGeolocationHandle } from '@/utils/geolocationGuard'

export const DEFAULT_MOCK_LOCATION: [number, number] = [41.019553, 29.00823] // Üsküdar (Salacak / Polat Alemdar'ın Bankı)

interface GpsFixState {
  coords: [number, number]
  resetGen: number
  consentGen: number
}

export function useLocationManager() {
  const { prefs, resetGeneration, consentGeneration, setGpsConsent } = useUserPrefs()
  const [gpsFix, setGpsFix] = useState<GpsFixState | null>(null)
  const [gpsFallbackUsed, setGpsFallbackUsed] = useState<{
    resetGen: number
    consentGen: number
  } | null>(null)
  const isRequesting = useRef(false)
  const requestSeqRef = useRef(0)
  const activeGeoRef = useRef<GuardedGeolocationHandle | null>(null)
  const watchdogRef = useRef<number | null>(null)
  const isMountedRef = useRef(true)
  const consentRef = useRef(prefs.gpsConsent)
  const resetGenRef = useRef(resetGeneration)
  const consentGenRef = useRef(consentGeneration)

  useEffect(() => {
    consentRef.current = prefs.gpsConsent
    resetGenRef.current = resetGeneration
    consentGenRef.current = consentGeneration
  }, [prefs.gpsConsent, resetGeneration, consentGeneration])

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current)
      watchdogRef.current = null
    }
  }, [])

  const cancelActiveRequest = useCallback(() => {
    requestSeqRef.current += 1
    activeGeoRef.current?.cancel()
    activeGeoRef.current = null
    isRequesting.current = false
    clearWatchdog()
  }, [clearWatchdog])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      cancelActiveRequest()
    }
  }, [cancelActiveRequest])

  // Centrally resolve legacy returning users who completed onboarding (inferred from footprint)
  // with gpsConsent still 'pending', so direct /nearby or /map visits never stall indefinitely.
  useEffect(() => {
    if (!prefs.onboardingCompleted || prefs.gpsConsent !== 'pending') return
    let cancelled = false
    const startResetGen = resetGeneration
    const startConsentGen = consentGeneration
    const resolveLegacyConsent = async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
          const status = await navigator.permissions.query({
            name: 'geolocation' as PermissionName,
          })
          if (
            cancelled ||
            !isMountedRef.current ||
            resetGenRef.current !== startResetGen ||
            consentGenRef.current !== startConsentGen
          ) {
            return
          }
          if (status.state === 'granted') {
            setGpsConsent('granted')
            return
          }
        }
      } catch {
        // Permissions API unsupported (e.g. Safari)
      }
      if (
        !cancelled &&
        isMountedRef.current &&
        resetGenRef.current === startResetGen &&
        consentGenRef.current === startConsentGen &&
        consentRef.current === 'pending'
      ) {
        setGpsConsent('denied')
      }
    }
    void resolveLegacyConsent()
    return () => {
      cancelled = true
    }
  }, [prefs.onboardingCompleted, prefs.gpsConsent, resetGeneration, consentGeneration, setGpsConsent])

  const requestLocation = useCallback(() => {
    const currentConsent = consentRef.current

    // Invalidate any in-flight geolocation callback whenever consent transitions away from 'granted'
    if (currentConsent === 'pending') {
      cancelActiveRequest()
      setGpsFix(null)
      setGpsFallbackUsed(null)
      return
    }

    if (currentConsent === 'denied') {
      cancelActiveRequest()
      setGpsFix(null)
      setGpsFallbackUsed(null)
      return
    }

    if (isRequesting.current) return
    const seq = ++requestSeqRef.current
    const startResetGen = resetGenRef.current
    const startConsentGen = consentGenRef.current
    isRequesting.current = true

    const fallbackToMock = (explicitDenied = false) => {
      if (
        !isMountedRef.current ||
        requestSeqRef.current !== seq ||
        resetGenRef.current !== startResetGen ||
        consentGenRef.current !== startConsentGen
      ) {
        return
      }
      clearWatchdog()
      activeGeoRef.current = null
      isRequesting.current = false
      setGpsFallbackUsed({ resetGen: startResetGen, consentGen: startConsentGen })
      if (explicitDenied && consentRef.current !== 'denied') {
        setGpsConsent('denied')
      }
    }

    clearWatchdog()

    // PWA bug workaround: Native callbacks might never fire on some devices.
    watchdogRef.current = window.setTimeout(() => {
      fallbackToMock(false)
    }, 12000)

    activeGeoRef.current = startGuardedGeolocation({
      isStillValid: () =>
        isMountedRef.current &&
        requestSeqRef.current === seq &&
        consentRef.current === 'granted',
      onSuccess: (pos) => {
        clearWatchdog()
        activeGeoRef.current = null
        isRequesting.current = false
        setGpsFallbackUsed(null)
        setGpsFix({
          coords: [pos.coords.latitude, pos.coords.longitude],
          resetGen: startResetGen,
          consentGen: startConsentGen,
        })
      },
      onError: (err) => {
        clearWatchdog()
        fallbackToMock(err?.code === 1)
      },
    })
  }, [cancelActiveRequest, clearWatchdog, setGpsConsent])

  useEffect(() => {
    requestLocation()
  }, [prefs.gpsConsent, prefs.mockLocation, resetGeneration, consentGeneration, requestLocation])

  // Derive exposed location SYNCHRONOUSLY from current consent & reset/consent generations
  // so a reset/revocation render NEVER leaks the previous real GPS fix into downstream effects.
  const currentMock = prefs.mockLocation ?? DEFAULT_MOCK_LOCATION
  const hasCurrentGpsFix =
    prefs.gpsConsent === 'granted' &&
    gpsFix !== null &&
    gpsFix.resetGen === resetGeneration &&
    gpsFix.consentGen === consentGeneration
  const hasCurrentFallback =
    prefs.gpsConsent === 'granted' &&
    gpsFallbackUsed !== null &&
    gpsFallbackUsed.resetGen === resetGeneration &&
    gpsFallbackUsed.consentGen === consentGeneration

  const location: [number, number] | null =
    prefs.gpsConsent === 'pending'
      ? null
      : prefs.gpsConsent === 'denied'
        ? currentMock
        : hasCurrentGpsFix
          ? gpsFix.coords
          : hasCurrentFallback
            ? currentMock
            : null

  const loading =
    prefs.gpsConsent === 'pending'
      ? true
      : prefs.gpsConsent === 'denied'
        ? false
        : !hasCurrentGpsFix && !hasCurrentFallback

  return { location, loading, requestLocation }
}
