import { useState, useEffect, useCallback } from 'react'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { useGeolocationRequest } from '@/hooks/useGeolocationRequest'

export const DEFAULT_MOCK_LOCATION: [number, number] = [41.019553, 29.00823] // Üsküdar (Salacak / Polat Alemdar'ın Bankı)

export function useLocationManager() {
  const { prefs, setGpsConsent } = useUserPrefs()
  const { request, cancel, isLocating } = useGeolocationRequest()
  const [fix, setFix] = useState<[number, number] | null>(null)
  const mockLocation = prefs.mockLocation ?? DEFAULT_MOCK_LOCATION
  const granted = prefs.gpsConsent === 'granted'

  // The welcome screen has already obtained a fix when the user grants access.
  const acceptPosition = useCallback((pos: GeolocationPosition) => {
    setFix([pos.coords.latitude, pos.coords.longitude])
  }, [])

  const requestLocation = useCallback(() => {
    if (!granted) return
    request(acceptPosition, (reason) => {
      setFix(mockLocation)
      if (reason === 'denied') setGpsConsent('denied')
    })
  }, [granted, request, acceptPosition, mockLocation, setGpsConsent])

  useEffect(() => {
    if (!granted) {
      cancel()
      setFix(null)
    } else if (!fix) {
      requestLocation()
    }
  }, [granted, fix, cancel, requestLocation])

  // Never expose a previous GPS fix while the effect processes a consent change.
  const location = granted ? fix : prefs.gpsConsent === 'denied' ? mockLocation : null
  const loading = location === null || (granted && isLocating)
  return { location, loading, requestLocation, acceptPosition }
}
