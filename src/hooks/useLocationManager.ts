import { useState, useEffect, useRef, useCallback } from 'react'
import { useUserPrefs } from '@/hooks/useUserPrefs'

export const DEFAULT_MOCK_LOCATION: [number, number] = [41.019553, 29.00823] // Üsküdar (Salacak / Polat Alemdar'ın Bankı)

export function useLocationManager() {
  const { prefs, setGpsConsent } = useUserPrefs()
  const [location, setLocation] = useState<[number, number] | null>(() => {
    return prefs.gpsConsent === 'denied' ? (prefs.mockLocation ?? DEFAULT_MOCK_LOCATION) : null
  })
  // loading is true while we don't have a location AND we are either pending consent or actively requesting GPS
  const [loading, setLoading] = useState(() => prefs.gpsConsent !== 'denied')
  const isRequesting = useRef(false)
  const requestSeqRef = useRef(0)
  const watchdogRef = useRef<number | null>(null)
  const isMountedRef = useRef(true)
  const consentRef = useRef(prefs.gpsConsent)
  const mockLocationRef = useRef(prefs.mockLocation)

  useEffect(() => {
    consentRef.current = prefs.gpsConsent
    mockLocationRef.current = prefs.mockLocation
  }, [prefs.gpsConsent, prefs.mockLocation])

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current)
      watchdogRef.current = null
    }
  }, [])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      requestSeqRef.current += 1
      isRequesting.current = false
      clearWatchdog()
    }
  }, [clearWatchdog])

  // Centrally resolve legacy returning users who completed onboarding (inferred from footprint)
  // with gpsConsent still 'pending', so direct /nearby or /map visits never stall indefinitely.
  useEffect(() => {
    if (!prefs.onboardingCompleted || prefs.gpsConsent !== 'pending') return
    let cancelled = false
    const resolveLegacyConsent = async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
          const status = await navigator.permissions.query({
            name: 'geolocation' as PermissionName,
          })
          if (cancelled || !isMountedRef.current) return
          if (status.state === 'granted') {
            setGpsConsent('granted')
            return
          }
        }
      } catch {
        // Permissions API unsupported (e.g. Safari)
      }
      if (!cancelled && isMountedRef.current && consentRef.current === 'pending') {
        setGpsConsent('denied')
      }
    }
    void resolveLegacyConsent()
    return () => {
      cancelled = true
    }
  }, [prefs.onboardingCompleted, prefs.gpsConsent, setGpsConsent])

  const requestLocation = useCallback(() => {
    const currentConsent = consentRef.current

    // Invalidate any in-flight geolocation callback whenever consent transitions away from 'granted'
    if (currentConsent === 'pending') {
      requestSeqRef.current += 1
      isRequesting.current = false
      clearWatchdog()
      setLocation(null)
      setLoading(true)
      return
    }

    if (currentConsent === 'denied') {
      requestSeqRef.current += 1
      isRequesting.current = false
      clearWatchdog()
      setLocation(mockLocationRef.current ?? DEFAULT_MOCK_LOCATION)
      setLoading(false)
      return
    }

    if (isRequesting.current) return
    const seq = ++requestSeqRef.current
    isRequesting.current = true
    setLoading(true)

    const fallbackToMock = (explicitDenied = false) => {
      if (!isMountedRef.current || requestSeqRef.current !== seq) return
      clearWatchdog()
      setLocation(mockLocationRef.current ?? DEFAULT_MOCK_LOCATION)
      setLoading(false)
      isRequesting.current = false
      if (explicitDenied && consentRef.current !== 'denied') setGpsConsent('denied')
    }

    if (!navigator.geolocation) {
      fallbackToMock()
      return
    }

    clearWatchdog()

    // PWA bug workaround: Native callbacks might never fire on some devices.
    watchdogRef.current = window.setTimeout(() => {
      fallbackToMock()
    }, 12000)

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        // Drop late coordinates if unmounted, superseded, or consent was revoked/reset mid-flight
        if (!isMountedRef.current || requestSeqRef.current !== seq || consentRef.current !== 'granted') {
          return
        }
        clearWatchdog()
        setLocation([pos.coords.latitude, pos.coords.longitude])
        setLoading(false)
        isRequesting.current = false
      },
      (err) => {
        if (!isMountedRef.current || requestSeqRef.current !== seq) return
        clearWatchdog()
        fallbackToMock(err.code === err.PERMISSION_DENIED)
      },
      {
        enableHighAccuracy: false,
        timeout: 10000,
        maximumAge: 60000,
      },
    )
  }, [clearWatchdog, setGpsConsent])

  useEffect(() => {
    requestLocation()
  }, [prefs.gpsConsent, prefs.mockLocation, requestLocation])

  return { location, loading, requestLocation }
}
