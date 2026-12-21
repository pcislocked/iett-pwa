import { useState, useEffect, useCallback } from 'react'
import { getCurrentAppVersion } from '../utils/appUpdate'

export const LAST_SEEN_VERSION_KEY = 'iett:last-seen-version'
export const PREVIOUS_VERSION_KEY = 'iett:previous-version'

export type VersionTransitionDirection = 'upgrade' | 'rollback'

export interface VersionTransition {
  oldVersion: string
  newVersion: string
  direction: VersionTransitionDirection
}

function comparePrerelease(a: string, b: string): number {
  const segsA = a.split(/[.-]/)
  const segsB = b.split(/[.-]/)
  const len = Math.max(segsA.length, segsB.length)
  for (let i = 0; i < len; i += 1) {
    const sa = segsA[i]
    const sb = segsB[i]
    if (sa === undefined) return -1
    if (sb === undefined) return 1
    if (sa === sb) continue
    const numA = /^\d+$/.test(sa)
    const numB = /^\d+$/.test(sb)
    if (numA && numB) {
      const diff = Number.parseInt(sa, 10) - Number.parseInt(sb, 10)
      if (diff !== 0) return diff > 0 ? 1 : -1
    } else if (numA !== numB) {
      return numA ? -1 : 1
    } else {
      return sa > sb ? 1 : -1
    }
  }
  return 0
}

/**
 * Compares two dot-separated version strings (3- or 4-part, optional -prerelease).
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareVersions(a: string, b: string): number {
  const normA = normalizeVersion(a)
  const normB = normalizeVersion(b)
  if (normA === normB) return 0

  const dashA = normA.indexOf('-')
  const dashB = normB.indexOf('-')
  const coreA = dashA >= 0 ? normA.slice(0, dashA) : normA
  const preA = dashA >= 0 ? normA.slice(dashA + 1) : ''
  const coreB = dashB >= 0 ? normB.slice(0, dashB) : normB
  const preB = dashB >= 0 ? normB.slice(dashB + 1) : ''
  const partsA = coreA.split('.').map((p) => Number.parseInt(p, 10) || 0)
  const partsB = coreB.split('.').map((p) => Number.parseInt(p, 10) || 0)
  const len = Math.max(partsA.length, partsB.length)

  for (let i = 0; i < len; i += 1) {
    const numA = partsA[i] ?? 0
    const numB = partsB[i] ?? 0
    if (numA !== numB) return numA > numB ? 1 : -1
  }

  if (preA === preB) return 0
  if (!preA) return 1
  if (!preB) return -1
  return comparePrerelease(preA, preB)
}

/**
 * Normalizes version strings by stripping a leading 'v' or 'V' and trimming whitespace.
 */
export function normalizeVersion(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return ''
  return raw.trim().replace(/^[vV]/, '')
}

/**
 * Safely reads the stored version from localStorage.
 * Returns { ok: false, value: null } if storage throws an exception.
 */
export function readStoredVersionSafe(): { ok: boolean; value: string | null } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ok: false, value: null }
    }
    const raw = window.localStorage.getItem(LAST_SEEN_VERSION_KEY)
    const cleaned = normalizeVersion(raw)
    return { ok: true, value: cleaned.length > 0 ? cleaned : null }
  } catch {
    return { ok: false, value: null }
  }
}

/**
 * Safely writes the given version to localStorage.
 * Returns true if persisted, false if storage threw an error.
 */
export function writeStoredVersionSafe(version: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return false
    }
    const cleaned = normalizeVersion(version)
    if (!cleaned) return false
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, cleaned)
    return true
  } catch {
    return false
  }
}

export function resetVersionBannerStorage(): void {
  if (typeof window === 'undefined') return
  try {
    const current = normalizeVersion(getCurrentAppVersion())
    const prev = window.localStorage.getItem(PREVIOUS_VERSION_KEY)
    if (prev && prev !== current) {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, prev)
      window.dispatchEvent(new CustomEvent('iett:version-banner-reset'))
    }
  } catch {
    // ignore
  }
}

/**
 * Ensures current version is stored in localStorage if not already present.
 * Never throws; safe to call from SettingsPage or App initialization.
 */
export function ensureCurrentVersionStored(): void {
  const current = normalizeVersion(getCurrentAppVersion())
  if (!current) return
  const { ok, value } = readStoredVersionSafe()
  if (ok && value === null) {
    writeStoredVersionSafe(current)
  }
}

export function useVersionBanner(showUpdateBannerPref: boolean) {
  const [transition, setTransition] = useState<VersionTransition | null>(null)

  const checkVersion = useCallback(() => {
    const currentVersion = normalizeVersion(getCurrentAppVersion())
    if (!currentVersion || currentVersion === '0.0.0') {
      return
    }

    const { ok, value: storedVersion } = readStoredVersionSafe()

    // 1) If localStorage is inaccessible/throws -> never show banner
    if (!ok) {
      setTransition(null)
      return
    }

    // 2) First visit (no version stored yet) -> store current version silently & do NOT show banner
    if (storedVersion === null) {
      writeStoredVersionSafe(currentVersion)
      setTransition(null)
      return
    }

    // 3) Version changed (vOLD !== vNEW)
    if (storedVersion !== currentVersion) {
      if (storedVersion) {
        try {
          window.localStorage.setItem(PREVIOUS_VERSION_KEY, storedVersion)
        } catch {
          // ignore
        }
      }
      if (!showUpdateBannerPref) {
        // User disabled update banners in settings: silently advance stored version
        writeStoredVersionSafe(currentVersion)
        setTransition(null)
        return
      }
      const direction: VersionTransitionDirection =
        compareVersions(currentVersion, storedVersion) < 0 ? 'rollback' : 'upgrade'
      setTransition({
        oldVersion: storedVersion,
        newVersion: currentVersion,
        direction,
      })
    } else {
      setTransition(null)
    }
  }, [showUpdateBannerPref])

  useEffect(() => {
    checkVersion()
  }, [checkVersion])

  useEffect(() => {
    const handleReset = () => {
      checkVersion()
    }
    window.addEventListener('iett:version-banner-reset', handleReset)
    return () => window.removeEventListener('iett:version-banner-reset', handleReset)
  }, [checkVersion])

  const dismissBanner = useCallback(() => {
    const currentVersion = normalizeVersion(getCurrentAppVersion())
    if (currentVersion) {
      writeStoredVersionSafe(currentVersion)
    }
    setTransition(null)
  }, [])

  return {
    transition,
    isVisible: Boolean(transition && showUpdateBannerPref),
    dismissBanner,
  }
}
