import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useLocationManager, DEFAULT_MOCK_LOCATION } from '../useLocationManager'
import { useUserPrefs } from '../useUserPrefs'

describe('useLocationManager Hook', () => {
  let originalGeolocation: PropertyDescriptor | undefined

  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers()
    originalGeolocation = Object.getOwnPropertyDescriptor(global.navigator, 'geolocation')
  })

  afterEach(() => {
    if (originalGeolocation) {
      Object.defineProperty(global.navigator, 'geolocation', originalGeolocation)
    } else {
      Reflect.deleteProperty(global.navigator, 'geolocation')
    }
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('respects gpsConsent="denied" without querying navigator.geolocation', () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ gpsConsent: 'denied', mockLocation: [41.05, 29.0] })
    )

    const getCurrentPositionMock = vi.fn()
    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: getCurrentPositionMock },
      configurable: true,
      writable: true,
    })

    const { result } = renderHook(() => useLocationManager())

    act(() => {
      result.current.requestLocation()
    })

    expect(getCurrentPositionMock).not.toHaveBeenCalled()
    expect(result.current.location).toEqual([41.05, 29.0])
    expect(result.current.loading).toBe(false)
  })

  it('updates location with coordinates when geolocation succeeds', () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ gpsConsent: 'granted' })
    )

    const getCurrentPositionMock = vi.fn((success) => {
      success({
        coords: {
          latitude: 41.1,
          longitude: 29.1,
        },
      })
    })

    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: getCurrentPositionMock },
      configurable: true,
      writable: true,
    })

    const { result } = renderHook(() => useLocationManager())

    act(() => {
      result.current.requestLocation()
    })

    expect(getCurrentPositionMock).toHaveBeenCalled()
    expect(result.current.location).toEqual([41.1, 29.1])
    expect(result.current.loading).toBe(false)
  })

  it('falls back to mock location after 12-second watchdog timeout', () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ gpsConsent: 'granted' })
    )

    // Unresolved geolocation request
    const getCurrentPositionMock = vi.fn(() => {})

    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: getCurrentPositionMock },
      configurable: true,
      writable: true,
    })

    const { result } = renderHook(() => useLocationManager())

    act(() => {
      result.current.requestLocation()
    })

    expect(result.current.loading).toBe(true)

    act(() => {
      vi.advanceTimersByTime(12000)
    })

    expect(result.current.location).toEqual(DEFAULT_MOCK_LOCATION)
    expect(result.current.loading).toBe(false)
  })

  it('falls back to mock location when geolocation errors', () => {
    localStorage.setItem(
      'iett-prefs',
      JSON.stringify({ gpsConsent: 'granted' })
    )

    const getCurrentPositionMock = vi.fn((_success, error) => {
      error({ code: 1, message: 'User denied geolocation' })
    })

    Object.defineProperty(global.navigator, 'geolocation', {
      value: { getCurrentPosition: getCurrentPositionMock },
      configurable: true,
      writable: true,
    })

    const { result } = renderHook(() => useLocationManager())

    act(() => {
      result.current.requestLocation()
    })

    expect(result.current.location).toEqual(DEFAULT_MOCK_LOCATION)
    expect(result.current.loading).toBe(false)
  })

  it('uses the welcome GPS fix without requesting a second position', () => {
    const getCurrentPosition = vi.fn()
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } })
    const prefsHook = renderHook(() => useUserPrefs())
    const { result } = renderHook(() => useLocationManager())
    act(() => {
      prefsHook.result.current.completeOnboarding('granted')
      result.current.acceptPosition({ coords: { latitude: 41.1, longitude: 29.1 } } as GeolocationPosition)
    })
    expect(result.current.location).toEqual([41.1, 29.1])
    expect(result.current.loading).toBe(false)
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it.each(['denied', 'pending'])('ignores a late fix after a cross-tab change to %s', (gpsConsent) => {
    localStorage.setItem('iett-prefs', JSON.stringify({ gpsConsent: 'granted' }))
    const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>()
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } })
    const { result } = renderHook(() => useLocationManager())
    expect(getCurrentPosition).toHaveBeenCalledOnce()

    const mockLocation = [41.05, 29]
    const newValue = JSON.stringify({ gpsConsent, mockLocation })
    act(() => {
      localStorage.setItem('iett-prefs', newValue)
      window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue }))
    })
    const expected = gpsConsent === 'denied' ? mockLocation : null
    expect(result.current.location).toEqual(expected)
    act(() => {
      getCurrentPosition.mock.calls[0][0]({ coords: { latitude: 41.1, longitude: 29.1 } } as GeolocationPosition)
      vi.advanceTimersByTime(12000)
    })
    expect(result.current.location).toEqual(expected)
    expect(result.current.loading).toBe(gpsConsent === 'pending')
    expect(localStorage.getItem('iett-prefs')).toBe(newValue)
  })

  it('transitions immediately to DEFAULT_MOCK_LOCATION when gpsConsent is set to denied', () => {
    const prefsHook = renderHook(() => useUserPrefs())
    const locHook = renderHook(() => useLocationManager())

    expect(locHook.result.current.location).toBeNull()
    expect(locHook.result.current.loading).toBe(true)

    act(() => {
      prefsHook.result.current.setGpsConsent('denied')
    })

    expect(locHook.result.current.location).toEqual(DEFAULT_MOCK_LOCATION)
    expect(locHook.result.current.loading).toBe(false)
  })
})
