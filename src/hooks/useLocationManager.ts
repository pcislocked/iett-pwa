import { useState, useEffect, useRef, useCallback } from 'react'
import {
  hasActivePersistedPrefsKey,
  isGpsGrantAuthorizedForOrigin,
  readPersistedPrefsStrict,
  reconcileLiveConsentForGeolocation,
  reconcileLiveConsentStatus,
  useUserPrefs,
} from '@/hooks/useUserPrefs'
import { getConsentGeneration, getResetGeneration } from '@/utils/appResetBus'
import { startGuardedGeolocation, type GuardedGeolocationHandle } from '@/utils/geolocationGuard'
import { resolveStrictApiDestination } from '@/utils/settings'

export const DEFAULT_MOCK_LOCATION: [number, number] = [41.019553, 29.00823] // Üsküdar (Salacak / Polat Alemdar'ın Bankı)

interface GpsFixState {
  coords: [number, number]
  resetGen: number
  consentGen: number
  origin: string
  consentRev: number
  grantId: string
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
  // (never passive refs), refuses to auto-grant when persisted prefs are unreadable/corrupt or
  // under an active in-memory revocation floor, releases cancelled StrictMode runs cleanly, and
  // settles storage failures into a safe, non-loading fallback without retry loops.
  useEffect(() => {
    if (!prefs.onboardingCompleted || prefs.gpsConsent !== 'pending') return
    const attemptKey = `${resetGeneration}:${consentGeneration}`
    if (legacyAttemptedKeyRef.current === attemptKey) return

    const startResetGen = getResetGeneration()
    const startConsentGen = getConsentGeneration()
    const strictRead = readPersistedPrefsStrict()
    const startDest = resolveStrictApiDestination()
    if (strictRead.status === 'error' || !startDest.ok) {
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
    let migrationSettled = false
    const startHadPersistedKey = hasActivePersistedPrefsKey()

    const isLifecycleCurrent = () =>
      !cancelled &&
      isMountedRef.current &&
      getResetGeneration() === startResetGen &&
      getConsentGeneration() === startConsentGen

    const resolveLegacyConsent = async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
          const status = await navigator.permissions.query({
            name: 'geolocation' as PermissionName,
          })
          if (!isLifecycleCurrent()) return
          const reconcile = reconcileLiveConsentStatus(
            startPersistedConsent,
            startHadPersistedKey,
            startDest.origin,
          )
          if (reconcile === 'storage_error') {
            migrationSettled = true
            setLegacyMigrationFailed({ resetGen: startResetGen, consentGen: startConsentGen })
            return
          }
          if (reconcile === 'stale') {
            migrationSettled = true
            if (isLifecycleCurrent() && consentRef.current === 'pending') {
              setLegacyMigrationFailed({ resetGen: startResetGen, consentGen: startConsentGen })
            }
            return
          }
          if (status.state === 'granted') {
            migrationSettled = true
            const ok = setGpsConsent('granted', {
              expectedResetGen: startResetGen,
              expectedConsentGen: startConsentGen,
              expectedPersistedConsent: startPersistedConsent,
              expectedOrigin: startDest.origin,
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
      if (!isLifecycleCurrent()) return
      const reconcile = reconcileLiveConsentStatus(startPersistedConsent, startHadPersistedKey)
      if (reconcile === 'storage_error') {
        migrationSettled = true
        setLegacyMigrationFailed({ resetGen: startResetGen, consentGen: startConsentGen })
        return
      }
      if (reconcile === 'authorized' && consentRef.current === 'pending') {
        migrationSettled = true
        const ok = setGpsConsent('denied', {
          expectedResetGen: startResetGen,
          expectedConsentGen: startConsentGen,
          expectedPersistedConsent: startPersistedConsent,
        })
        if (!ok && isMountedRef.current) {
          setLegacyMigrationFailed({ resetGen: startResetGen, consentGen: startConsentGen })
        }
      } else if (isLifecycleCurrent() && consentRef.current === 'pending') {
        migrationSettled = true
        setLegacyMigrationFailed({ resetGen: startResetGen, consentGen: startConsentGen })
      }
    }
    void resolveLegacyConsent()
    return () => {
      cancelled = true
      // Release cancelled (e.g. React StrictMode) attempt so the replacement mount can run.
      if (!migrationSettled && legacyAttemptedKeyRef.current === attemptKey) {
        legacyAttemptedKeyRef.current = null
      }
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

    // Reconcile against live persisted storage and effective API destination BEFORE invoking
    // native geolocation so unnotified revocation, origin change, reset, or invalid endpoint
    // configuration stops acquisition immediately.
    const startRead = readPersistedPrefsStrict()
    const startDest = resolveStrictApiDestination()
    const startConsentRev =
      startRead.status === 'ok' ? (startRead.prefs.gpsConsentRev ?? 0) : 0
    const startGrantId =
      startRead.status === 'ok' ? startRead.prefs.gpsConsentGrantId : undefined
    if (
      startRead.status !== 'ok' ||
      !startDest.ok ||
      !startGrantId ||
      !reconcileLiveConsentForGeolocation(
        'granted',
        hasActivePersistedPrefsKey(),
        startDest.origin,
        startConsentRev,
        startGrantId,
      )
    ) {
      cancelActiveRequest()
      setGpsFix(null)
      if (
        consentRef.current === 'granted' &&
        getResetGeneration() === liveResetGen &&
        getConsentGeneration() === liveConsentGen
      ) {
        // Storage/endpoint failure left consent='granted' unchanged; settle into safe mock fallback.
        setGpsFallbackUsed({ resetGen: liveResetGen, consentGen: liveConsentGen })
      } else {
        setGpsFallbackUsed(null)
      }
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
        // If rejected due to a storage read exception while still on the same granted
        // generation, settle into safe mock fallback so loading never hangs indefinitely.
        if (
          consentRef.current === 'granted' &&
          getResetGeneration() === startResetGen &&
          getConsentGeneration() === startConsentGen
        ) {
          setGpsFallbackUsed({ resetGen: startResetGen, consentGen: startConsentGen })
        }
      },
      onSuccess: (pos, guard) => {
        releaseIfCurrent()
        setGpsFallbackUsed(null)
        setGpsFix({
          coords: [pos.coords.latitude, pos.coords.longitude],
          resetGen: startResetGen,
          consentGen: startConsentGen,
          origin: guard.expectedOrigin ?? startDest.origin,
          consentRev: guard.expectedConsentRev ?? startConsentRev,
          grantId: guard.expectedGrantId ?? startGrantId,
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
  const currentDest = resolveStrictApiDestination()
  const currentMock = prefs.mockLocation ?? DEFAULT_MOCK_LOCATION
  const hasCurrentGpsFix =
    currentDest.ok &&
    isGpsGrantAuthorizedForOrigin(prefs, currentDest.origin) &&
    gpsFix !== null &&
    gpsFix.resetGen === resetGeneration &&
    gpsFix.consentGen === consentGeneration &&
    gpsFix.origin === currentDest.origin &&
    gpsFix.consentRev === (prefs.gpsConsentRev ?? 0) &&
    gpsFix.grantId === prefs.gpsConsentGrantId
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

  const locationSource: 'gps' | 'mock' | null = hasCurrentGpsFix
    ? 'gps'
    : location !== null
      ? 'mock'
      : null

  const loading =
    prefs.gpsConsent === 'pending'
      ? !hasCurrentLegacyFailure
      : prefs.gpsConsent === 'denied'
        ? false
        : !hasCurrentGpsFix && !hasCurrentFallback

  return {
    location,
    locationSource,
    isGpsLocation: hasCurrentGpsFix,
    locationOrigin: hasCurrentGpsFix ? gpsFix.origin : null,
    locationConsentRev: hasCurrentGpsFix ? gpsFix.consentRev : null,
    locationGrantId: hasCurrentGpsFix ? gpsFix.grantId : null,
    locationResetGen: hasCurrentGpsFix ? gpsFix.resetGen : resetGeneration,
    locationConsentGen: hasCurrentGpsFix ? gpsFix.consentGen : consentGeneration,
    loading,
    fixRevision,
    requestLocation,
  }
}
