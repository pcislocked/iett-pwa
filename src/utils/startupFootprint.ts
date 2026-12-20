/**
 * Captures pre-bootstrap localStorage state BEFORE `./i18n` or `applyTheme`
 * writes default `iett-pwa-lang` / `iett-pwa-theme` keys on first load.
 *
 * This distinguishes:
 *  - Legacy returning users whose ONLY stored keys were theme/language
 *  - Brand-new installations whose onboarding was interrupted before completion
 */

export const ONBOARDING_PENDING_KEY = 'iett-onboarding-pending'
export const RESET_INCOMPLETE_KEY = 'iett-reset-incomplete'

const PRE_BOOTSTRAP_THEME_OR_LANG_KEYS = ['iett-pwa-theme', 'iett-pwa-lang'] as const

let preBootstrapThemeOrLangFound = false
let bootstrapCaptured = false

function snapshotStorage(): void {
  if (bootstrapCaptured) return
  bootstrapCaptured = true
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    if (window.localStorage.getItem(ONBOARDING_PENDING_KEY) === '1') {
      preBootstrapThemeOrLangFound = false
      return
    }
    if (window.localStorage.getItem('iett-prefs') !== null) {
      return
    }
    for (const k of PRE_BOOTSTRAP_THEME_OR_LANG_KEYS) {
      if (window.localStorage.getItem(k) !== null) {
        preBootstrapThemeOrLangFound = true
        return
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

// Capture immediately on module evaluation (imported first in main.tsx)
snapshotStorage()

export function hadPreBootstrapThemeOrLang(): boolean {
  return preBootstrapThemeOrLangFound
}

/** Explicit test/reset helper to re-capture pre-bootstrap state from current localStorage. */
export function capturePreBootstrapFootprintForTest(): void {
  bootstrapCaptured = false
  preBootstrapThemeOrLangFound = false
  snapshotStorage()
}

/** Clear captured pre-bootstrap flag (called on factory reset / nuke). */
export function resetPreBootstrapFootprint(): void {
  preBootstrapThemeOrLangFound = false
}

export function isOnboardingPendingFlagSet(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      Boolean(window.localStorage) &&
      window.localStorage.getItem(ONBOARDING_PENDING_KEY) === '1'
    )
  } catch {
    return false
  }
}

export function setOnboardingPendingFlag(pending: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    if (pending) {
      window.localStorage.setItem(ONBOARDING_PENDING_KEY, '1')
    } else {
      window.localStorage.removeItem(ONBOARDING_PENDING_KEY)
    }
  } catch {
    // Ignore storage access errors
  }
}

export function isResetIncompleteFlagSet(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false
    return window.localStorage.getItem(RESET_INCOMPLETE_KEY) === '1'
  } catch {
    // Fail closed if the incomplete-reset marker cannot be read safely
    return true
  }
}

export function setResetIncompleteFlag(incomplete: boolean): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false
    if (incomplete) {
      window.localStorage.setItem(RESET_INCOMPLETE_KEY, '1')
      return window.localStorage.getItem(RESET_INCOMPLETE_KEY) === '1'
    }
    window.localStorage.removeItem(RESET_INCOMPLETE_KEY)
    return window.localStorage.getItem(RESET_INCOMPLETE_KEY) === null
  } catch {
    return false
  }
}
