/**
 * Platform detection utilities for progressive enhancements and device-specific quirks.
 */

export function isIPadOSDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return /iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export function isIPhoneDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return /iPhone|iPod/i.test(ua) && !isIPadOSDevice()
}

export function isIOSDevice(): boolean {
  return isIPhoneDevice() || isIPadOSDevice()
}
