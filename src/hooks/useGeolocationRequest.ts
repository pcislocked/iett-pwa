import { useCallback, useEffect, useRef, useState } from 'react'

export type GpsErrorKind = 'denied' | 'unavailable'

/** Discard native callbacks after navigation, consent changes or a missing GPS response. */
export function useGeolocationRequest() {
  const [isLocating, setIsLocating] = useState(false)
  const pending = useRef<AbortController | null>(null)

  const cancel = useCallback(() => {
    pending.current?.abort()
    pending.current = null
    setIsLocating(false)
  }, [])

  useEffect(() => () => {
    pending.current?.abort()
    pending.current = null
  }, [])

  const request = useCallback((onSuccess: PositionCallback, onError: (reason: GpsErrorKind) => void) => {
    if (pending.current) return
    if (!navigator.geolocation) {
      onError('unavailable')
      return
    }

    const controller = new AbortController()
    pending.current = controller
    setIsLocating(true)
    const finish = (result: GeolocationPosition | GpsErrorKind) => {
      if (controller.signal.aborted) return
      cancel()
      if (typeof result === 'string') onError(result)
      else onSuccess(result)
    }

    // Some mobile browsers never invoke either callback, even with a native timeout.
    const timer = window.setTimeout(() => finish('unavailable'), 12000)
    controller.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    try {
      navigator.geolocation.getCurrentPosition(
        finish,
        (err) => finish(err.code === 1 ? 'denied' : 'unavailable'),
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
      )
    } catch {
      finish('unavailable')
    }
  }, [cancel])

  return { request, cancel, isLocating }
}
