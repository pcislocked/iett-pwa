/**
 * Strict schema validation for iett-pwa JSON backup imports (v2 and legacy v1).
 * Rejects malformed types, invalid enums, oversized arrays, and unsafe URLs before
 * writing anything to localStorage.
 */

import { isValidFavorite } from '@/hooks/useFavorites'
import { isValidRecent } from '@/hooks/useRecentSearches'
import { sanitizeApiBase } from '@/utils/settings'

const VALID_THEMES = new Set(['dark', 'amoled', 'light'])
const VALID_LANGS = new Set(['tr', 'en', 'ku'])
const VALID_GPS_CONSENT = new Set(['pending', 'granted', 'denied'])
const VALID_TIMESTAMP_MODES = new Set(['relative', 'absolute', 'both'])
const VALID_TIMEBAR_FORMATS = new Set(['standard', 'compact', 'emoji'])
const VALID_SPLIT_MODES = new Set(['auto', 'always-split', 'list-first'])
const VALID_DENSITIES = new Set(['cozy', 'comfortable', 'compact'])

const MAX_PINNED = 20
const MAX_FAVORITES = 200
const MAX_RECENTS = 100

export interface BackupValidationResult {
  valid: boolean
  schemaVersion?: 1 | 2
  error?: string
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function isFiniteCoordPair(v: unknown): boolean {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1]) &&
    v[0] >= -90 &&
    v[0] <= 90 &&
    v[1] >= -180 &&
    v[1] <= 180
  )
}

function validatePreferencesObject(prefs: Record<string, unknown>, legacy = false): string | null {
  if ('pinnedStops' in prefs) {
    if (!Array.isArray(prefs.pinnedStops)) return 'pinnedStops geçerli bir liste değil.'
    if (prefs.pinnedStops.length > MAX_PINNED) return 'pinnedStops sınırı aşıldı.'
    for (const s of prefs.pinnedStops) {
      if (!isPlainObject(s) || typeof s.dcode !== 'string' || !s.dcode || typeof s.nick !== 'string') {
        return 'pinnedStops içinde bozuk kayıt bulundu.'
      }
    }
  }

  if ('favStops' in prefs) {
    if (!Array.isArray(prefs.favStops)) return 'favStops geçerli bir liste değil.'
    if (prefs.favStops.length > MAX_FAVORITES) return 'favStops sınırı aşıldı.'
    if (!prefs.favStops.every(s => legacy && typeof s === 'string' && s.length > 0 ||
      isPlainObject(s) && typeof s.dcode === 'string' && s.dcode && typeof s.name === 'string')) {
      return 'favStops içinde bozuk kayıt bulundu.'
    }
  }

  if ('favRoutes' in prefs) {
    if (!Array.isArray(prefs.favRoutes)) return 'favRoutes geçerli bir liste değil.'
    if (prefs.favRoutes.length > MAX_FAVORITES) return 'favRoutes sınırı aşıldı.'
    if (!prefs.favRoutes.every(r => typeof r === 'string' && r.length > 0)) {
      return 'favRoutes içinde bozuk kayıt bulundu.'
    }
  }

  if ('nearbyRadius' in prefs) {
    if (typeof prefs.nearbyRadius !== 'number' || !Number.isFinite(prefs.nearbyRadius) || prefs.nearbyRadius < 50 || prefs.nearbyRadius > 10_000) {
      return 'nearbyRadius geçersiz aralıkta.'
    }
  }

  if ('nearbyMax' in prefs) {
    if (typeof prefs.nearbyMax !== 'number' || !Number.isFinite(prefs.nearbyMax) || prefs.nearbyMax < 1 || prefs.nearbyMax > 100) {
      return 'nearbyMax geçersiz aralıkta.'
    }
  }

  if ('mockLocation' in prefs && prefs.mockLocation !== null && !isFiniteCoordPair(prefs.mockLocation)) {
    return 'mockLocation koordinatları geçersiz.'
  }

  if ('gpsConsent' in prefs && prefs.gpsConsent !== null && prefs.gpsConsent !== undefined && (typeof prefs.gpsConsent !== 'string' || !VALID_GPS_CONSENT.has(prefs.gpsConsent))) {
    return 'gpsConsent değeri geçersiz.'
  }

  if ('timestampMode' in prefs && (typeof prefs.timestampMode !== 'string' || !VALID_TIMESTAMP_MODES.has(prefs.timestampMode))) {
    return 'timestampMode değeri geçersiz.'
  }

  if ('timebarFormat' in prefs && (typeof prefs.timebarFormat !== 'string' || !VALID_TIMEBAR_FORMATS.has(prefs.timebarFormat))) {
    return 'timebarFormat değeri geçersiz.'
  }

  if ('stopMapSplitMode' in prefs && (typeof prefs.stopMapSplitMode !== 'string' || !VALID_SPLIT_MODES.has(prefs.stopMapSplitMode))) {
    return 'stopMapSplitMode değeri geçersiz.'
  }

  if ('arrivalListDensity' in prefs && (typeof prefs.arrivalListDensity !== 'string' || !VALID_DENSITIES.has(prefs.arrivalListDensity))) {
    return 'arrivalListDensity değeri geçersiz.'
  }

  return null
}

export function validateBackupPayload(parsed: unknown): BackupValidationResult {
  if (!isPlainObject(parsed)) {
    return { valid: false, error: 'Yedek dosyası geçerli bir JSON nesnesi değil.' }
  }

  // Schema v2
  if (parsed._schemaVersion === 2 && parsed._app === 'iett-pwa') {
    if (!isPlainObject(parsed.preferences)) {
      return { valid: false, error: 'Yedek dosyasında preferences bölümü eksik veya bozuk.' }
    }
    const prefErr = validatePreferencesObject(parsed.preferences)
    if (prefErr) return { valid: false, error: prefErr }

    if ('searchHistory' in parsed && parsed.searchHistory !== undefined) {
      if (!Array.isArray(parsed.searchHistory) || parsed.searchHistory.length > MAX_RECENTS || !parsed.searchHistory.every(isValidRecent)) {
        return { valid: false, error: 'searchHistory geçersiz veya limit üstünde.' }
      }
    }

    if ('favorites' in parsed && parsed.favorites !== undefined) {
      if (!Array.isArray(parsed.favorites) || parsed.favorites.length > MAX_FAVORITES || !parsed.favorites.every(isValidFavorite)) {
        return { valid: false, error: 'favorites geçersiz veya limit üstünde.' }
      }
    }

    if ('ui' in parsed && parsed.ui !== undefined) {
      if (!isPlainObject(parsed.ui)) return { valid: false, error: 'ui bölümü bozuk.' }
      if (parsed.ui.theme != null && (typeof parsed.ui.theme !== 'string' || !VALID_THEMES.has(parsed.ui.theme))) {
        return { valid: false, error: 'Desteklenmeyen tema değeri.' }
      }
      if (parsed.ui.language != null && (typeof parsed.ui.language !== 'string' || !VALID_LANGS.has(parsed.ui.language))) {
        return { valid: false, error: 'Desteklenmeyen dil kodu.' }
      }
    }

    if ('settings' in parsed && parsed.settings !== undefined) {
      if (!isPlainObject(parsed.settings)) return { valid: false, error: 'settings bölümü bozuk.' }
      if (
        'apiBase' in parsed.settings &&
        parsed.settings.apiBase !== '' &&
        (typeof parsed.settings.apiBase !== 'string' || !sanitizeApiBase(parsed.settings.apiBase))
      ) {
        return { valid: false, error: 'settings.apiBase geçersiz.' }
      }
    }

    return { valid: true, schemaVersion: 2 }
  }

  // Legacy Schema v1
  if ('pinnedStops' in parsed || 'favStops' in parsed || 'favRoutes' in parsed) {
    const prefErr = validatePreferencesObject(parsed, true)
    if (prefErr) return { valid: false, error: prefErr }
    return { valid: true, schemaVersion: 1 }
  }

  return { valid: false, error: 'Bilinmeyen veya desteklenmeyen yedek formatı.' }
}
