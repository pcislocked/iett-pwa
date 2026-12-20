import { useState, useEffect, useRef, useCallback } from 'react'
import {
  hasActivePersistedPrefsKey,
  readPersistedPrefsStrict,
  reconcileLiveConsentForGeolocation,
  useUserPrefs,
} from '@/hooks/useUserPrefs'
import { getConsentGeneration, getResetGeneration } from '@/utils/appResetBus'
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
  const [legacyMigrationFailed, setLegacyMigrationFailed] = useState<{
    resetGen: number
    consentGen: number
  } | null>(null)
  const [fixRevision, setFixRevision] = useState(0)
  const legacyAttemptedKeyRef = useRef<string | null>(null)
  const isRequesting = useRef(false)
  const activeReqMetaRef = useRef<{ resetGen: number; consentGen: number } | null>(null)
  const requestSeqRef = useRef(0)
  const activeGeoRef = useRef<GuardedGeolocationHandle | null>(null)
  const watchdogRef = useRef<number | null>(null)
  const isMountedRef = useRef(true)
  const consentRef = useRef(prefs.gpsConsent)

  useEffect(() => {
    consentRef.current = prefs.gpsConsent
  }, [prefs.gpsConsent])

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
    activeReqMetaRef.current = null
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
  // with gpsConsent still 'pending'. Reads synchronous reset/consent generations from appResetBus
  // (never passive refs), refuses to auto-grant when persisted prefs are unreadable/corrupt, and
  // settles safely without retry loops if persisting the migrated grant fails (e.g. quota error).
  useEffect(() => {
    if (!prefs.onboardingCompleted || prefs.gpsConsent !== 'pending') return
    const attemptKey = `${resetGeneration}:${consentGeneration}`
    if (legacyAttemptedKeyRef.current === attemptKey) return

    const startResetGen = getResetGeneration()
    const startConsentGen = getConsentGeneration()
    const strictRead = readPersistedPrefsStrict()
    if (strictRead.status === 'error') {
      legacyAttemptedKeyRef.current = attemptKey
      setLegacyMigrationFailed({ resetGen: startResetGen, consentGen: startConsentGen })
      return
    }
    const startPersistedConsent =
      strictRead.status === 'ok' ? strictRead.prefs.gpsConsent : 'pending'
    if (startPersistedConsent !== 'pending') {
      return
    }

    legacyAttemptedKeyRef.current = attemptKey
    let cancelled = false
    const startHadPersistedKey = hasActivePersistedPrefsKey()

    const isStillCurrent = () =>
      !cancelled &&
      isMountedRef.current &&
      getResetGeneration() === startResetGen &&
      getConsentGeneration() === startConsentGen &&
      reconcileLiveConsentForGeolocation(startPersistedConsent, startHadPersistedKey)

    const resolveLegacyConsent = async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
          const status = await navigator.permissions.query({
            name: 'geolocation' as PermissionName,
          })
          if (!isStillCurrent()) return
          if (status.state === 'granted') {
            const ok = setGpsConsent('granted', {
              expectedResetGen: startResetGen,
              expectedConsentGen: startConsentGen,
              expectedPersistedConsent: startPersistedConsent,
            })
            if (!ok && isMountedRef.current) {
              // Persistence rejected the grant (e.g. QuotaExceededError): settle out of loading
              // into a safe mock-location state without repeating the migration effect automatically.
              setLegacyMigrationFailed({ resetGen: startResetGen, consentGen: startConsentGen })
            }
            return
          }
        }
      } catch {
        // Permissions API unsupported (e.g. Safari)
      }
      if (isStillCurrent() && consentRef.current === 'pending') {
        const ok = setGpsConsent('denied', {
          expectedResetGen: startResetGen,
          expectedConsentGen: startConsentGen,
          expectedPersistedConsent: startPersistedConsent,
        })
        if (!ok && isMountedRef.current) {
          setLegacyMigrationFailed({ resetGen: startResetGen, consentGen: startConsentGen })
        }
      }
    }
    void resolveLegacyConsent()
    return () => {
      cancelled = true
    }
  }, [prefs.onboardingCompleted, prefs.gpsConsent, resetGeneration, consentGeneration, setGpsConsent])

  const requestLocation = useCallback(() => {
    const currentConsent = consentRef.current
    const liveResetGen = getResetGeneration()
    const liveConsentGen = getConsentGeneration()

    // Invalidate any in-flight geolocation callback whenever consent transitions away from 'granted'
    if (currentConsent === 'pending' || currentConsent === 'denied') {
      cancelActiveRequest()
      setGpsFix(null)
      setGpsFallbackUsed(null)
      return
    }

    // Reconcile against live persisted storage BEFORE invoking native geolocation so an
    // unnotified cross-tab revocation or factory reset stops acquisition immediately.
    if (!reconcileLiveConsentForGeolocation('granted', hasActivePersistedPrefsKey())) {
      cancelActiveRequest()
      setGpsFix(null)
      setGpsFallbackUsed(null)
      return
    }

    // If an in-flight request belongs to an obsolete generation, release it before starting a replacement
    if (isRequesting.current) {
      const meta = activeReqMetaRef.current
      if (meta && meta.resetGen === liveResetGen && meta.consentGen === liveConsentGen) {
        return
      }
      cancelActiveRequest()
    }

    const seq = ++requestSeqRef.current
    const startResetGen = getResetGeneration()
    const startConsentGen = getConsentGeneration()
    isRequesting.current = true
    activeReqMetaRef.current = { resetGen: startResetGen, consentGen: startConsentGen }

    const releaseIfCurrent = () => {
      if (requestSeqRef.current === seq) {
        clearWatchdog()
        activeGeoRef.current = null
        activeReqMetaRef.current = null
        isRequesting.current = false
      }
    }

    const fallbackToMock = (explicitDenied = false) => {
      releaseIfCurrent()
      if (
        !isMountedRef.current ||
        requestSeqRef.current !== seq ||
        getResetGeneration() !== startResetGen ||
        getConsentGeneration() !== startConsentGen
      ) {
        return
      }
      // Invalidate any previous real GPS fix so mock fallback cleanly takes effect
      setGpsFix(null)
      setGpsFallbackUsed({ resetGen: startResetGen, consentGen: startConsentGen })
      setFixRevision((n) => n + 1)
      if (explicitDenied && consentRef.current !== 'denied') {
        setGpsConsent('denied', {
          expectedResetGen: startResetGen,
          expectedConsentGen: startConsentGen,
        })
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
      onRejected: () => {
        if (!isMountedRef.current || requestSeqRef.current !== seq) return
        releaseIfCurrent()
        setGpsFix(null)
      },
      onSuccess: (pos) => {
        releaseIfCurrent()
        setGpsFallbackUsed(null)
        setGpsFix({
          coords: [pos.coords.latitude, pos.coords.longitude],
          resetGen: startResetGen,
          consentGen: startConsentGen,
        })
        setFixRevision((n) => n + 1)
      },
      onError: (err) => {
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
  const hasCurrentLegacyFailure =
    prefs.gpsConsent === 'pending' &&
    legacyMigrationFailed !== null &&
    legacyMigrationFailed.resetGen === resetGeneration &&
    legacyMigrationFailed.consentGen === consentGeneration

  const location: [number, number] | null =
    prefs.gpsConsent === 'pending'
      ? hasCurrentLegacyFailure
        ? currentMock
        : null
      : prefs.gpsConsent === 'denied'
        ? currentMock
        : hasCurrentGpsFix
          ? gpsFix.coords
          : hasCurrentFallback
            ? currentMock
            : null

  const loading =
    prefs.gpsConsent === 'pending'
      ? !hasCurrentLegacyFailure
      : prefs.gpsConsent === 'denied'
        ? false
        : !hasCurrentGpsFix && !hasCurrentFallback

  return { location, loading, fixRevision, requestLocation }
}
