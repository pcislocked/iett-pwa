import { useState, useEffect, useCallback, useRef } from 'react'
import { applyTheme, type Theme } from '@/hooks/useTheme'
import i18n from '@/i18n'
import {
  SETTINGS_KEY,
  clampRefreshInterval,
  isValidApiBaseInput,
  isValidRefreshInterval,
  loadSettings,
  sanitizeApiBase,
  type Settings,
} from '@/utils/settings'
import { getRecent, type RecentSearch } from '@/hooks/useRecentSearches'
import { DISMISSED_STORAGE_KEY, SEEN_SINGLE_STORAGE_KEY } from '@/hooks/usePwaAnnouncements'
import { LAST_SEEN_VERSION_KEY } from '@/hooks/useVersionBanner'
import {
  bumpConsentGeneration,
  getConsentGeneration,
  getResetGeneration,
  subscribeAppReset,
  subscribeStorageChange,
} from '@/utils/appResetBus'
import {
  hadPreBootstrapThemeOrLang,
  isOnboardingPendingFlagSet,
  setOnboardingPendingFlag,
} from '@/utils/startupFootprint'
import type { Favorite } from '@/hooks/useFavorites'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PinnedStop {
  dcode: string
  nick: string
  order: number
}

export interface FavStop {
  dcode: string
  name: string
  nick?: string
}

export type StopMapSplitMode = 'auto' | 'always-split' | 'list-first'
export type ArrivalListDensity = 'comfortable' | 'compact'

export interface UserPrefs {
  pinnedStops: PinnedStop[]
  favStops: FavStop[]
  favRoutes: string[]              // hat_kodu[]
  nicknames: Record<string, string> // dcode → nick
  nearbyRadius: number
  nearbyMax: number
  mockLocation: [number, number] | null
  gpsConsent: 'pending' | 'granted' | 'denied'
  timestampMode: 'relative' | 'absolute' | 'both'
  timebarFormat: 'standard' | 'compact' | 'emoji'
  showTimebar: boolean
  showRouteRibbon: boolean
  showCurrentTime: boolean
  keepScreenAwake: boolean
  showUpdateBanner: boolean
  hapticFeedback: boolean
  hideBottomBar: boolean
  stopMapSplitMode: StopMapSplitMode
  arrivalListDensity: ArrivalListDensity
  homeCompactMode: boolean
  onboardingCompleted: boolean
  pageTransitions: boolean
  mapColorFilter: boolean
  exportedAt?: string
}

export function applyMapColorFilter(enabled: boolean): void {
  if (typeof document === 'undefined') return
  document.documentElement.setAttribute('data-map-filter', enabled ? 'on' : 'off')
}

export function prefersReducedMotionFromBrowser(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export const PINNED_STOPS_MAX = 7

export const DEFAULT_PREFS: UserPrefs = {
  pinnedStops: [],
  favStops: [],
  favRoutes: [],
  nicknames: {},
  nearbyRadius: 2000,
  nearbyMax: 10,
  mockLocation: null,
  gpsConsent: 'pending',
  timestampMode: 'both',
  timebarFormat: 'standard',
  showTimebar: false,
  showRouteRibbon: false,
  showCurrentTime: false,
  keepScreenAwake: false,
  showUpdateBanner: true,
  hapticFeedback: true,
  hideBottomBar: false,
  stopMapSplitMode: 'auto',
  arrivalListDensity: 'comfortable',
  homeCompactMode: false,
  onboardingCompleted: false,
  pageTransitions: true,
  mapColorFilter: true,
}

export interface BackupAnnouncementsData {
  dismissedIds: number[]
  seenSingleIds: number[]
  lastSeenVersion?: string | null
}

export interface BackupDataV2 {
  _schemaVersion: 2
  _app: 'iett-pwa'
  metadata: {
    exportedAt: string
    appVersion: string
    backendVersion?: string | null
  }
  preferences: UserPrefs
  searchHistory: RecentSearch[]
  favorites?: Favorite[]
  announcements?: BackupAnnouncementsData
  ui: {
    theme: string | null
    language: string | null
    satellite?: boolean
  }
  settings: Settings
}

export interface ImportResult {
  success: boolean
  cancelled?: boolean
  versionNotice?: string
  error?: string
  counts?: {
    pinned: number
    favStops: number
    favRoutes: number
    recents: number
  }
}

export interface ImportOptions {
  signal?: AbortSignal
}

function createDefaultPrefs(): UserPrefs {
  return {
    ...DEFAULT_PREFS,
    pageTransitions: !prefersReducedMotionFromBrowser(),
  }
}

const KEY = 'iett-prefs'

// Deliberately excludes `iett_seen_single_pwa_announcements` (auto-written silently on mount)
// and runtime-bootstrapped `iett-pwa-theme`/`iett-pwa-lang` (captured pre-bootstrap instead).
const EXISTING_USER_STORAGE_KEYS = [
  'iett_favorites',
  'iett_recent',
  'iett_settings',
  'iett_dismissed_pwa_announcements',
  'iett-install-dismissed',
  'map-satellite',
  'iett_satellite',
  'iett:previous-version',
  'iett:update-reloaded-version',
] as const

/**
 * Detect returning/upgrading users who already have saved app data before v0.5.1,
 * even if they never wrote `iett-prefs` or answered `gpsConsent`.
 * Respects `iett-onboarding-pending` so interrupted first-run onboarding is never skipped.
 */
export function hasExistingUserFootprint(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false
    if (isOnboardingPendingFlagSet()) return false
    if (hadPreBootstrapThemeOrLang()) return true
    for (const k of EXISTING_USER_STORAGE_KEYS) {
      if (localStorage.getItem(k) !== null) return true
    }
    const lastSeen = localStorage.getItem(LAST_SEEN_VERSION_KEY)?.trim()
    const currentVer = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__.trim() : ''
    if (lastSeen && currentVer && lastSeen !== currentVer) {
      return true
    }
  } catch {
    // Ignore storage access errors
  }
  return false
}

export function coercePrefs(raw: unknown): UserPrefs {
  if (!raw || typeof raw !== 'object') return createDefaultPrefs()
  const r = raw as Partial<UserPrefs>

  return {
    pinnedStops: (() => {
      if (!Array.isArray(r.pinnedStops)) return []
      const valid = r.pinnedStops
        .filter((s): s is PinnedStop =>
          s != null && typeof s === 'object' &&
          typeof s.dcode === 'string' && typeof s.nick === 'string'
        )
        .map((s, i) => ({ dcode: s.dcode, nick: s.nick, order: typeof s.order === 'number' ? s.order : i }))
      const seen = new Set<string>()
      const deduped: PinnedStop[] = []
      for (const stop of [...valid].sort((a, b) => a.order - b.order)) {
        if (!seen.has(stop.dcode)) { seen.add(stop.dcode); deduped.push(stop) }
      }
      return deduped.slice(0, PINNED_STOPS_MAX).map((s, i) => ({ ...s, order: i }))
    })(),
    favStops: Array.isArray(r.favStops)
      ? r.favStops.filter((s): s is FavStop =>
          s != null && typeof s === 'object' &&
          typeof s.dcode === 'string' && typeof s.name === 'string'
        )
      : [],
    favRoutes: Array.isArray(r.favRoutes)
      ? r.favRoutes.filter((item): item is string => typeof item === 'string')
      : [],
    nicknames: r.nicknames && typeof r.nicknames === 'object' && !Array.isArray(r.nicknames)
      ? Object.fromEntries(
          Object.entries(r.nicknames as Record<string, unknown>)
            .filter(([, v]) => typeof v === 'string')
        ) as Record<string, string>
      : {},
    nearbyRadius: typeof r.nearbyRadius === 'number' ? r.nearbyRadius : 2000,
    nearbyMax: typeof r.nearbyMax === 'number' ? r.nearbyMax : 10,
    mockLocation: Array.isArray(r.mockLocation) && r.mockLocation.length === 2 && typeof r.mockLocation[0] === 'number' && typeof r.mockLocation[1] === 'number'
      ? [r.mockLocation[0], r.mockLocation[1]] as [number, number]
      : null,
    gpsConsent: r.gpsConsent === 'granted' || r.gpsConsent === 'denied' ? r.gpsConsent : 'pending',
    timestampMode: (r.timestampMode === 'relative' || r.timestampMode === 'absolute' || r.timestampMode === 'both')
      ? r.timestampMode
      : 'both',
    timebarFormat: (r.timebarFormat === 'compact' || r.timebarFormat === 'emoji' || r.timebarFormat === 'standard')
      ? r.timebarFormat
      : 'standard',
    // Global fresh-install default is false; existing configs upgrading without this key preserve true.
    showTimebar: typeof r.showTimebar === 'boolean' ? r.showTimebar : true,
    showRouteRibbon: typeof r.showRouteRibbon === 'boolean' ? r.showRouteRibbon : true,
    showCurrentTime: typeof r.showCurrentTime === 'boolean' ? r.showCurrentTime : false,
    keepScreenAwake: typeof r.keepScreenAwake === 'boolean' ? r.keepScreenAwake : false,
    showUpdateBanner: typeof r.showUpdateBanner === 'boolean' ? r.showUpdateBanner : true,
    hapticFeedback: typeof r.hapticFeedback === 'boolean' ? r.hapticFeedback : true,
    hideBottomBar: typeof r.hideBottomBar === 'boolean' ? r.hideBottomBar : false,
    stopMapSplitMode:
      r.stopMapSplitMode === 'always-split' || r.stopMapSplitMode === 'list-first' || r.stopMapSplitMode === 'auto'
        ? r.stopMapSplitMode
        : 'auto',
    arrivalListDensity:
      r.arrivalListDensity === 'compact' || r.arrivalListDensity === 'comfortable'
        ? r.arrivalListDensity
        : 'comfortable',
    homeCompactMode: typeof r.homeCompactMode === 'boolean' ? r.homeCompactMode : false,
    // Any pre-v0.5.1 saved `iett-prefs` object belongs to an existing user, so skip onboarding unless explicitly false.
    onboardingCompleted:
      typeof r.onboardingCompleted === 'boolean' ? r.onboardingCompleted : true,
    pageTransitions:
      typeof r.pageTransitions === 'boolean'
        ? r.pageTransitions
        : !prefersReducedMotionFromBrowser(),
    mapColorFilter: typeof r.mapColorFilter === 'boolean' ? r.mapColorFilter : true,
    exportedAt: typeof r.exportedAt === 'string' ? r.exportedAt : undefined,
  }
}

function load(): UserPrefs {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) {
      const defaults = createDefaultPrefs()
      return hasExistingUserFootprint() ? { ...defaults, onboardingCompleted: true } : defaults
    }
    return coercePrefs(JSON.parse(raw))
  } catch {
    const defaults = createDefaultPrefs()
    return hasExistingUserFootprint() ? { ...defaults, onboardingCompleted: true } : defaults
  }
}

function persist(p: UserPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p))
  } catch { /* quota / private mode */ }
}

// ---------------------------------------------------------------------------
// Centralized cross-hook & cross-tab sync
// ---------------------------------------------------------------------------

interface PrefsSnapshot {
  prefs: UserPrefs
  resetGeneration: number
  consentGeneration: number
}

const prefsListeners = new Set<(snap: PrefsSnapshot) => void>()
let unsubGlobalReset: (() => void) | null = null
let unsubGlobalStorage: (() => void) | null = null
let lastKnownConsent: UserPrefs['gpsConsent'] | null = null

export function getPrefsResetGeneration(): number {
  return getResetGeneration()
}

function broadcastSnapshot(snap: PrefsSnapshot) {
  lastKnownConsent = snap.prefs.gpsConsent
  prefsListeners.forEach((listener) => {
    try {
      listener(snap)
    } catch {
      // ignore
    }
  })
}

function ensureGlobalPrefsSubscriptions(): void {
  if (unsubGlobalReset || unsubGlobalStorage) return

  unsubGlobalReset = subscribeAppReset(() => {
    const fresh = createDefaultPrefs()
    lastKnownConsent = fresh.gpsConsent
    broadcastSnapshot({
      prefs: fresh,
      resetGeneration: getResetGeneration(),
      consentGeneration: getConsentGeneration(),
    })
  })

  unsubGlobalStorage = subscribeStorageChange((e) => {
    if (e.key === KEY && e.newValue !== null) {
      try {
        const loaded = coercePrefs(JSON.parse(e.newValue))
        // Only bump consent generation when gpsConsent actually changed so unrelated
        // cross-tab preference edits (e.g. homeCompactMode) never abort pending geolocation.
        if (lastKnownConsent !== null && loaded.gpsConsent !== lastKnownConsent) {
          bumpConsentGeneration()
        }
        lastKnownConsent = loaded.gpsConsent
        broadcastSnapshot({
          prefs: loaded,
          resetGeneration: getResetGeneration(),
          consentGeneration: getConsentGeneration(),
        })
      } catch {
        // storage format mismatch
      }
    }
  })
}

function detachGlobalPrefsSubscriptionsIfUnused(): void {
  if (prefsListeners.size > 0) return
  unsubGlobalReset?.()
  unsubGlobalReset = null
  unsubGlobalStorage?.()
  unsubGlobalStorage = null
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

const KNOWN_PREF_KEYS = new Set<string>([
  'pinnedStops',
  'favStops',
  'favRoutes',
  'nicknames',
  'nearbyRadius',
  'nearbyMax',
  'mockLocation',
  'gpsConsent',
  'timestampMode',
  'timebarFormat',
  'showTimebar',
  'showRouteRibbon',
  'showCurrentTime',
  'keepScreenAwake',
  'showUpdateBanner',
  'hapticFeedback',
  'hideBottomBar',
  'stopMapSplitMode',
  'arrivalListDensity',
  'homeCompactMode',
  'onboardingCompleted',
  'pageTransitions',
  'mapColorFilter',
  'exportedAt',
])

const BOOLEAN_PREF_KEYS = [
  'showTimebar',
  'showRouteRibbon',
  'showCurrentTime',
  'keepScreenAwake',
  'showUpdateBanner',
  'hapticFeedback',
  'hideBottomBar',
  'homeCompactMode',
  'onboardingCompleted',
  'pageTransitions',
  'mapColorFilter',
] as const

function validateV2BackupPayload(
  parsed: Record<string, unknown>,
  currentPrefs: UserPrefs,
):
  | {
      ok: true
      coerced: UserPrefs
      validRecents: RecentSearch[] | null
      nextTheme: Theme | null
      nextLang: string | null
      nextSatellite: boolean | null
      nextFavorites: Favorite[] | null
      nextSettings: Settings | null
      announcements: BackupAnnouncementsData | null
      appVersion: string | null
    }
  | { ok: false } {
  const rawPrefs = parsed.preferences
  if (!isPlainObject(rawPrefs)) return { ok: false }

  const rawPrefKeys = Object.keys(rawPrefs)
  const knownPresentKeys = rawPrefKeys.filter((k) => KNOWN_PREF_KEYS.has(k))
  // Reject unknown-only preference payloads
  if (rawPrefKeys.length > 0 && knownPresentKeys.length === 0) {
    return { ok: false }
  }

  // Validate ALL recognized preference fields strictly before any mutation
  if (rawPrefs.pinnedStops !== undefined) {
    if (!Array.isArray(rawPrefs.pinnedStops)) return { ok: false }
    for (const s of rawPrefs.pinnedStops) {
      if (
        !isPlainObject(s) ||
        typeof s.dcode !== 'string' ||
        s.dcode.trim().length === 0 ||
        typeof s.nick !== 'string' ||
        (s.order !== undefined && (typeof s.order !== 'number' || !Number.isFinite(s.order)))
      ) {
        return { ok: false }
      }
    }
  }

  if (rawPrefs.favStops !== undefined) {
    if (!Array.isArray(rawPrefs.favStops)) return { ok: false }
    for (const s of rawPrefs.favStops) {
      if (
        !isPlainObject(s) ||
        typeof s.dcode !== 'string' ||
        s.dcode.trim().length === 0 ||
        typeof s.name !== 'string' ||
        (s.nick !== undefined && typeof s.nick !== 'string')
      ) {
        return { ok: false }
      }
    }
  }

  if (rawPrefs.favRoutes !== undefined) {
    if (!Array.isArray(rawPrefs.favRoutes)) return { ok: false }
    for (const r of rawPrefs.favRoutes) {
      if (typeof r !== 'string' || r.trim().length === 0) return { ok: false }
    }
  }

  if (rawPrefs.nicknames !== undefined) {
    if (!isPlainObject(rawPrefs.nicknames)) return { ok: false }
    for (const val of Object.values(rawPrefs.nicknames)) {
      if (typeof val !== 'string') return { ok: false }
    }
  }

  if (rawPrefs.nearbyRadius !== undefined) {
    if (
      typeof rawPrefs.nearbyRadius !== 'number' ||
      !Number.isFinite(rawPrefs.nearbyRadius) ||
      !Number.isInteger(rawPrefs.nearbyRadius) ||
      rawPrefs.nearbyRadius < 100 ||
      rawPrefs.nearbyRadius > 3000
    ) {
      return { ok: false }
    }
  }

  if (rawPrefs.nearbyMax !== undefined) {
    if (
      typeof rawPrefs.nearbyMax !== 'number' ||
      !Number.isFinite(rawPrefs.nearbyMax) ||
      !Number.isInteger(rawPrefs.nearbyMax) ||
      rawPrefs.nearbyMax < 5 ||
      rawPrefs.nearbyMax > 50
    ) {
      return { ok: false }
    }
  }

  if (rawPrefs.mockLocation !== undefined && rawPrefs.mockLocation !== null) {
    if (
      !Array.isArray(rawPrefs.mockLocation) ||
      rawPrefs.mockLocation.length !== 2 ||
      typeof rawPrefs.mockLocation[0] !== 'number' ||
      !Number.isFinite(rawPrefs.mockLocation[0]) ||
      typeof rawPrefs.mockLocation[1] !== 'number' ||
      !Number.isFinite(rawPrefs.mockLocation[1]) ||
      rawPrefs.mockLocation[0] < -90 ||
      rawPrefs.mockLocation[0] > 90 ||
      rawPrefs.mockLocation[1] < -180 ||
      rawPrefs.mockLocation[1] > 180 ||
      (rawPrefs.mockLocation[0] === 0 && rawPrefs.mockLocation[1] === 0)
    ) {
      return { ok: false }
    }
  }

  if (
    rawPrefs.gpsConsent !== undefined &&
    rawPrefs.gpsConsent !== null &&
    rawPrefs.gpsConsent !== 'pending' &&
    rawPrefs.gpsConsent !== 'granted' &&
    rawPrefs.gpsConsent !== 'denied'
  ) {
    return { ok: false }
  }

  if (
    rawPrefs.timestampMode !== undefined &&
    rawPrefs.timestampMode !== 'relative' &&
    rawPrefs.timestampMode !== 'absolute' &&
    rawPrefs.timestampMode !== 'both'
  ) {
    return { ok: false }
  }

  if (
    rawPrefs.timebarFormat !== undefined &&
    rawPrefs.timebarFormat !== 'standard' &&
    rawPrefs.timebarFormat !== 'compact' &&
    rawPrefs.timebarFormat !== 'emoji'
  ) {
    return { ok: false }
  }

  if (
    rawPrefs.stopMapSplitMode !== undefined &&
    rawPrefs.stopMapSplitMode !== 'auto' &&
    rawPrefs.stopMapSplitMode !== 'always-split' &&
    rawPrefs.stopMapSplitMode !== 'list-first'
  ) {
    return { ok: false }
  }

  if (
    rawPrefs.arrivalListDensity !== undefined &&
    rawPrefs.arrivalListDensity !== 'comfortable' &&
    rawPrefs.arrivalListDensity !== 'compact'
  ) {
    return { ok: false }
  }

  for (const boolKey of BOOLEAN_PREF_KEYS) {
    if (rawPrefs[boolKey] !== undefined && typeof rawPrefs[boolKey] !== 'boolean') {
      return { ok: false }
    }
  }

  if (rawPrefs.exportedAt !== undefined && typeof rawPrefs.exportedAt !== 'string') {
    return { ok: false }
  }

  // Merge ONLY explicitly supplied preference fields onto currentPrefs so partial backups
  // never wipe omitted fields like pinnedStops or reverse explicit gpsConsent denial.
  const mergedRaw: Record<string, unknown> = { ...currentPrefs }
  for (const k of knownPresentKeys) {
    if (k === 'gpsConsent' && rawPrefs.gpsConsent === null) {
      // Legacy v2 exports wrote gpsConsent: null; preserve existing explicit consent if already set
      mergedRaw.gpsConsent = currentPrefs.gpsConsent !== 'pending' ? currentPrefs.gpsConsent : 'pending'
    } else {
      mergedRaw[k] = rawPrefs[k]
    }
  }
  const coercedFromMerged = coercePrefs(mergedRaw)
  const hasFullProfileFields =
    rawPrefs.pinnedStops !== undefined &&
    rawPrefs.favStops !== undefined &&
    rawPrefs.favRoutes !== undefined
  const resolvedOnboardingCompleted =
    typeof rawPrefs.onboardingCompleted === 'boolean'
      ? rawPrefs.onboardingCompleted
      : hasFullProfileFields
        ? true
        : currentPrefs.onboardingCompleted
  const coerced: UserPrefs = {
    ...coercedFromMerged,
    onboardingCompleted: resolvedOnboardingCompleted,
  }

  let validRecents: RecentSearch[] | null = null
  if (parsed.searchHistory !== undefined) {
    if (!Array.isArray(parsed.searchHistory)) return { ok: false }
    const checked: RecentSearch[] = []
    for (const r of parsed.searchHistory) {
      if (
        !isPlainObject(r) ||
        (r.kind !== 'stop' && r.kind !== 'route') ||
        typeof r.code !== 'string' ||
        r.code.trim().length === 0 ||
        typeof r.name !== 'string' ||
        (r.direction !== undefined && r.direction !== null && typeof r.direction !== 'string')
      ) {
        return { ok: false }
      }
      checked.push({
        kind: r.kind,
        code: r.code,
        name: r.name,
        ...(r.direction !== undefined ? { direction: r.direction as string | null } : {}),
      })
    }
    validRecents = checked.slice(0, 25)
  }

  let nextTheme: Theme | null = null
  let nextLang: string | null = null
  let nextSatellite: boolean | null = null
  if (parsed.ui !== undefined) {
    if (!isPlainObject(parsed.ui)) return { ok: false }
    const ui = parsed.ui
    if (ui.theme !== undefined && ui.theme !== null) {
      if (ui.theme !== 'dark' && ui.theme !== 'amoled' && ui.theme !== 'light') {
        return { ok: false }
      }
      nextTheme = ui.theme
    }
    if (ui.language !== undefined && ui.language !== null) {
      if (ui.language !== 'tr' && ui.language !== 'en' && ui.language !== 'ku') {
        return { ok: false }
      }
      nextLang = ui.language
    }
    if (ui.satellite !== undefined) {
      if (typeof ui.satellite !== 'boolean') return { ok: false }
      nextSatellite = ui.satellite
    }
  }

  let nextFavorites: Favorite[] | null = null
  if (parsed.favorites !== undefined) {
    if (!Array.isArray(parsed.favorites)) return { ok: false }
    const checkedFavs: Favorite[] = []
    for (const f of parsed.favorites) {
      if (!isPlainObject(f) || typeof f.name !== 'string') return { ok: false }
      if (f.kind === 'stop') {
        if (typeof f.dcode !== 'string' || f.dcode.trim().length === 0) return { ok: false }
        checkedFavs.push({ kind: 'stop', dcode: f.dcode, name: f.name })
      } else if (f.kind === 'route') {
        if (typeof f.hat_kodu !== 'string' || f.hat_kodu.trim().length === 0) return { ok: false }
        checkedFavs.push({ kind: 'route', hat_kodu: f.hat_kodu, name: f.name })
      } else {
        return { ok: false }
      }
    }
    nextFavorites = checkedFavs
  } else if (
    (rawPrefs.favStops !== undefined || rawPrefs.favRoutes !== undefined) &&
    (coerced.favStops.length > 0 || coerced.favRoutes.length > 0)
  ) {
    nextFavorites = [
      ...coerced.favStops.map((s) => ({ kind: 'stop' as const, dcode: s.dcode, name: s.name })),
      ...coerced.favRoutes.map((r) => ({ kind: 'route' as const, hat_kodu: r, name: r })),
    ]
  }

  let nextSettings: Settings | null = null
  if (parsed.settings !== undefined) {
    if (!isPlainObject(parsed.settings)) return { ok: false }
    const s = parsed.settings
    if (s.apiBase !== undefined && !isValidApiBaseInput(s.apiBase)) {
      return { ok: false }
    }
    if (s.refreshInterval !== undefined && !isValidRefreshInterval(s.refreshInterval)) {
      return { ok: false }
    }
    if (s.autoLocate !== undefined && typeof s.autoLocate !== 'boolean') {
      return { ok: false }
    }
    const existingSettings = loadSettings()
    nextSettings = {
      apiBase: typeof s.apiBase === 'string' ? sanitizeApiBase(s.apiBase) : existingSettings.apiBase,
      refreshInterval:
        s.refreshInterval !== undefined
          ? clampRefreshInterval(s.refreshInterval)
          : existingSettings.refreshInterval,
      autoLocate: typeof s.autoLocate === 'boolean' ? s.autoLocate : existingSettings.autoLocate,
    }
  }

  let announcements: BackupAnnouncementsData | null = null
  if (parsed.announcements !== undefined) {
    if (!isPlainObject(parsed.announcements)) return { ok: false }
    const a = parsed.announcements
    if (
      a.dismissedIds !== undefined &&
      (!Array.isArray(a.dismissedIds) ||
        a.dismissedIds.some((x) => typeof x !== 'number' || !Number.isFinite(x)))
    ) {
      return { ok: false }
    }
    if (
      a.seenSingleIds !== undefined &&
      (!Array.isArray(a.seenSingleIds) ||
        a.seenSingleIds.some((x) => typeof x !== 'number' || !Number.isFinite(x)))
    ) {
      return { ok: false }
    }
    if (
      a.lastSeenVersion !== undefined &&
      a.lastSeenVersion !== null &&
      typeof a.lastSeenVersion !== 'string'
    ) {
      return { ok: false }
    }
    announcements = {
      dismissedIds: Array.isArray(a.dismissedIds) ? (a.dismissedIds as number[]) : [],
      seenSingleIds: Array.isArray(a.seenSingleIds) ? (a.seenSingleIds as number[]) : [],
      lastSeenVersion: typeof a.lastSeenVersion === 'string' ? a.lastSeenVersion : null,
    }
  }

  const hasEffectiveAuxiliary =
    validRecents !== null ||
    nextTheme !== null ||
    nextLang !== null ||
    nextSatellite !== null ||
    nextFavorites !== null ||
    nextSettings !== null ||
    announcements !== null

  if (knownPresentKeys.length === 0 && !hasEffectiveAuxiliary) {
    return { ok: false }
  }

  const appVersion =
    isPlainObject(parsed.metadata) && typeof parsed.metadata.appVersion === 'string'
      ? parsed.metadata.appVersion
      : null

  return {
    ok: true,
    coerced,
    validRecents,
    nextTheme,
    nextLang,
    nextSatellite,
    nextFavorites,
    nextSettings,
    announcements,
    appVersion,
  }
}

export function useUserPrefs() {
  const [snapshot, setSnapshot] = useState<PrefsSnapshot>(() => {
    const initial = load()
    lastKnownConsent = initial.gpsConsent
    return {
      prefs: initial,
      resetGeneration: getResetGeneration(),
      consentGeneration: getConsentGeneration(),
    }
  })
  const prefs = snapshot.prefs
  const prefsRef = useRef<UserPrefs>(prefs)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    prefsRef.current = prefs
  }, [prefs])

  useEffect(() => {
    applyMapColorFilter(prefs.mapColorFilter)
  }, [prefs.mapColorFilter])

  useEffect(() => {
    const syncListener = (nextSnap: PrefsSnapshot) => {
      prefsRef.current = nextSnap.prefs
      setSnapshot(nextSnap)
    }
    prefsListeners.add(syncListener)
    ensureGlobalPrefsSubscriptions()
    return () => {
      prefsListeners.delete(syncListener)
      detachGlobalPrefsSubscriptionsIfUnused()
    }
  }, [])

  const patch = useCallback(
    (
      fn: (p: UserPrefs) => UserPrefs,
      guard?: { expectedResetGen?: number; expectedConsentGen?: number },
    ): boolean => {
      if (
        guard?.expectedResetGen !== undefined &&
        getResetGeneration() !== guard.expectedResetGen
      ) {
        return false
      }
      if (
        guard?.expectedConsentGen !== undefined &&
        getConsentGeneration() !== guard.expectedConsentGen
      ) {
        return false
      }
      const prev = prefsRef.current
      const next = fn(prev)
      if (next.gpsConsent !== prev.gpsConsent) {
        bumpConsentGeneration()
      }
      const nextSnap: PrefsSnapshot = {
        prefs: next,
        resetGeneration: getResetGeneration(),
        consentGeneration: getConsentGeneration(),
      }
      prefsRef.current = next
      setSnapshot(nextSnap)
      persist(next)
      if (next.onboardingCompleted) {
        setOnboardingPendingFlag(false)
      }
      broadcastSnapshot(nextSnap)
      return true
    },
    [],
  )

  // ── Pinned stops ──────────────────────────────────────────────────────────

  const pinStop = useCallback((dcode: string, nick: string) => {
    patch((p) => {
      if (p.pinnedStops.length >= PINNED_STOPS_MAX) return p
      if (p.pinnedStops.some((s) => s.dcode === dcode)) return p
      return {
        ...p,
        pinnedStops: [...p.pinnedStops, { dcode, nick, order: p.pinnedStops.length }],
      }
    })
  }, [patch])

  const unpinStop = useCallback((dcode: string) => {
    patch((p) => {
      const remaining = p.pinnedStops
        .filter((s) => s.dcode !== dcode)
        .map((s, idx) => ({ ...s, order: idx }))
      return { ...p, pinnedStops: remaining }
    })
  }, [patch])

  const isPinned = useCallback(
    (dcode: string) => prefs.pinnedStops.some((s) => s.dcode === dcode),
    [prefs.pinnedStops],
  )

  const reorderPinnedStops = useCallback((fromIndex: number, toIndex: number) => {
    patch((p) => {
      const list = [...p.pinnedStops]
      const [moved] = list.splice(fromIndex, 1)
      if (!moved) return p
      list.splice(toIndex, 0, moved)
      return { ...p, pinnedStops: list.map((s, i) => ({ ...s, order: i })) }
    })
  }, [patch])

  // ── Nicknames ─────────────────────────────────────────────────────────────

  const setNick = useCallback((dcode: string, nick: string) => {
    patch((p) => {
      const trimmed = nick.trim()
      const nicknames = { ...p.nicknames }
      if (trimmed) {
        nicknames[dcode] = trimmed
      } else {
        delete nicknames[dcode]
      }
      const pinnedStops = p.pinnedStops.map((s) =>
        s.dcode === dcode ? { ...s, nick: trimmed || s.nick } : s
      )
      return { ...p, nicknames, pinnedStops }
    })
  }, [patch])

  const setNearbySettings = useCallback((radius: number, max: number) => {
    patch((p) => ({ ...p, nearbyRadius: radius, nearbyMax: max }))
  }, [patch])

  const getNick = useCallback(
    (dcode: string) => prefs.nicknames[dcode] ?? null,
    [prefs.nicknames],
  )

  // ── Mock Location & Consent ───────────────────────────────────────────────

  const setMockLocation = useCallback((lat: number, lng: number) => {
    patch((p) => ({ ...p, mockLocation: [lat, lng] }))
  }, [patch])

  const setGpsConsent = useCallback(
    (
      status: 'pending' | 'granted' | 'denied',
      guard?: { expectedResetGen?: number; expectedConsentGen?: number },
    ) => {
      patch((p) => ({ ...p, gpsConsent: status }), guard)
    },
    [patch],
  )

  const setTimestampMode = useCallback((mode: 'relative' | 'absolute' | 'both') => {
    patch((p) => ({ ...p, timestampMode: mode }))
  }, [patch])

  const setTimebarFormat = useCallback((format: 'standard' | 'compact' | 'emoji') => {
    patch((p) => ({ ...p, timebarFormat: format }))
  }, [patch])

  const setShowCurrentTime = useCallback((show: boolean) => {
    patch((p) => ({ ...p, showCurrentTime: show }))
  }, [patch])

  const setKeepScreenAwake = useCallback((awake: boolean) => {
    patch((p) => ({ ...p, keepScreenAwake: awake }))
  }, [patch])

  const setShowUpdateBanner = useCallback((show: boolean) => {
    patch((p) => ({ ...p, showUpdateBanner: show }))
  }, [patch])

  const setHapticFeedback = useCallback((enabled: boolean) => {
    patch((p) => ({ ...p, hapticFeedback: enabled }))
  }, [patch])

  const setHideBottomBar = useCallback((hide: boolean) => {
    patch((p) => ({ ...p, hideBottomBar: hide }))
  }, [patch])

  const setShowTimebar = useCallback((show: boolean) => {
    patch((p) => ({ ...p, showTimebar: show }))
  }, [patch])

  const setShowRouteRibbon = useCallback((show: boolean) => {
    patch((p) => ({ ...p, showRouteRibbon: show }))
  }, [patch])

  const setStopMapSplitMode = useCallback((mode: StopMapSplitMode) => {
    patch((p) => ({ ...p, stopMapSplitMode: mode }))
  }, [patch])

  const setArrivalListDensity = useCallback((density: ArrivalListDensity) => {
    patch((p) => ({ ...p, arrivalListDensity: density }))
  }, [patch])

  const setHomeCompactMode = useCallback((enabled: boolean) => {
    patch((p) => ({ ...p, homeCompactMode: enabled }))
  }, [patch])

  const setOnboardingCompleted = useCallback((completed: boolean) => {
    patch((p) => ({ ...p, onboardingCompleted: completed }))
  }, [patch])

  const setPageTransitions = useCallback((enabled: boolean) => {
    patch((p) => ({ ...p, pageTransitions: enabled }))
  }, [patch])

  const setMapColorFilter = useCallback((enabled: boolean) => {
    patch((p) => ({ ...p, mapColorFilter: enabled }))
  }, [patch])

  const resetConsent = useCallback(() => {
    patch((p) => ({ ...p, gpsConsent: 'pending', mockLocation: null }))
  }, [patch])

  // ── Favourite stops ───────────────────────────────────────────────────────

  const toggleFavStop = useCallback((dcode: string, name: string) => {
    patch((p) => {
      const exists = p.favStops.some((s) => s.dcode === dcode)
      return {
        ...p,
        favStops: exists
          ? p.favStops.filter((s) => s.dcode !== dcode)
          : [...p.favStops, { dcode, name }],
      }
    })
  }, [patch])

  const isFavStop = useCallback(
    (dcode: string) => prefs.favStops.some((s) => s.dcode === dcode),
    [prefs.favStops],
  )

  // ── Favourite routes ──────────────────────────────────────────────────────

  const toggleFavRoute = useCallback((hat_kodu: string) => {
    patch((p) => ({
      ...p,
      favRoutes: p.favRoutes.includes(hat_kodu)
        ? p.favRoutes.filter((r) => r !== hat_kodu)
        : [...p.favRoutes, hat_kodu],
    }))
  }, [patch])

  const isFavRoute = useCallback(
    (hat_kodu: string) => prefs.favRoutes.includes(hat_kodu),
    [prefs.favRoutes],
  )

  // ── Unified Export / Import (Schema v2 with v1 Backward Compatibility) ───

  const exportAllData = useCallback((backendVersion?: string | null) => {
    const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.4.10.4'
    const recents = getRecent()
    const theme = (typeof localStorage !== 'undefined' && localStorage.getItem('iett-pwa-theme')) || 'amoled'
    const language = (typeof localStorage !== 'undefined' && localStorage.getItem('iett-pwa-lang')) || i18n.language || 'tr'
    const satellite = typeof localStorage !== 'undefined' && (localStorage.getItem('map-satellite') === '1' || localStorage.getItem('iett_satellite') === 'true')
    const settings = loadSettings()

    let favorites: Favorite[] = []
    let dismissedIds: number[] = []
    let seenSingleIds: number[] = []
    let lastSeenVersion: string | null = null

    if (typeof localStorage !== 'undefined') {
      try {
        const rawFavs = localStorage.getItem('iett_favorites')
        if (rawFavs) {
          const parsed = JSON.parse(rawFavs)
          if (Array.isArray(parsed)) favorites = parsed
        }
      } catch { /* ignore */ }

      try {
        const rawDismissed = localStorage.getItem(DISMISSED_STORAGE_KEY)
        if (rawDismissed) {
          const parsed = JSON.parse(rawDismissed)
          if (Array.isArray(parsed)) {
            dismissedIds = parsed.filter((x): x is number => typeof x === 'number')
          }
        }
      } catch { /* ignore */ }

      try {
        const rawSeen = localStorage.getItem(SEEN_SINGLE_STORAGE_KEY)
        if (rawSeen) {
          const parsed = JSON.parse(rawSeen)
          if (Array.isArray(parsed)) {
            seenSingleIds = parsed.filter((x): x is number => typeof x === 'number')
          }
        }
      } catch { /* ignore */ }

      try {
        lastSeenVersion = localStorage.getItem(LAST_SEEN_VERSION_KEY)
      } catch { /* ignore */ }
    }

    const backup: BackupDataV2 = {
      _schemaVersion: 2,
      _app: 'iett-pwa',
      metadata: {
        exportedAt: new Date().toISOString(),
        appVersion,
        backendVersion: backendVersion ?? null,
      },
      preferences: { ...prefs, exportedAt: new Date().toISOString() },
      searchHistory: recents,
      favorites,
      announcements: {
        dismissedIds,
        seenSingleIds,
        lastSeenVersion,
      },
      ui: {
        theme,
        language,
        satellite,
      },
      settings,
    }

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof document !== 'undefined') {
      const data = JSON.stringify(backup, null, 2)
      const blob = new Blob([data], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `iett-backup-v${appVersion}-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      setTimeout(() => {
        a.parentNode?.removeChild(a)
        URL.revokeObjectURL(url)
      }, 3000)
    }

    return backup
  }, [prefs])

  const importAllData = useCallback(
    async (fileOrJson: File | string, options?: ImportOptions): Promise<ImportResult> => {
      const startResetGen = getResetGeneration()
      const isCancelled = () =>
        Boolean(options?.signal?.aborted) ||
        !isMountedRef.current ||
        startResetGen !== getResetGeneration()

      try {
        // Phase 1: pure read + parse + strict validation (ZERO side effects)
        let rawText = ''
        if (typeof fileOrJson === 'string') {
          rawText = fileOrJson
        } else {
          // Enforce 2MB maximum file size limit
          if (fileOrJson.size > 2 * 1024 * 1024) {
            return {
              success: false,
              error: i18n.t('settings.importFileTooLarge', {
                defaultValue: 'Dosya boyutu çok büyük (Maksimum 2 MB)',
              }),
            }
          }
          rawText = await fileOrJson.text()
        }

        if (isCancelled()) {
          return { success: false, cancelled: true }
        }

        const parsed = JSON.parse(rawText) as Record<string, unknown>
        if (!isPlainObject(parsed)) {
          return {
            success: false,
            error: i18n.t('settings.importInvalidJson', {
              defaultValue: 'Dosya içeriği geçerli bir JSON değil.',
            }),
          }
        }

        const currentAppVersion =
          typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.4.10.4'

        // Detect Schema v2
        if (parsed._schemaVersion === 2 && parsed._app === 'iett-pwa') {
          const validated = validateV2BackupPayload(parsed, prefsRef.current)
          if (!validated.ok) {
            return {
              success: false,
              error: i18n.t('settings.importUnknownFormat', {
                defaultValue: 'Bilinmeyen veya desteklenmeyen yedek formatı.',
              }),
            }
          }

          const {
            coerced,
            validRecents,
            nextTheme,
            nextLang,
            nextSatellite,
            nextFavorites,
            nextSettings,
            announcements,
            appVersion,
          } = validated

          // Phase 2: final cancellation/reset guard right before ANY mutation
          if (isCancelled()) {
            return { success: false, cancelled: true }
          }

          // Phase 3: atomic storage writes with rollback on QuotaExceededError / storage failure
          const writes: Array<[string, string]> = [[KEY, JSON.stringify(coerced)]]
          if (validRecents !== null) {
            writes.push(['iett_recent', JSON.stringify(validRecents)])
          }
          if (nextTheme) {
            writes.push(['iett-pwa-theme', nextTheme])
          }
          if (nextLang) {
            writes.push(['iett-pwa-lang', nextLang])
          }
          if (nextSatellite !== null) {
            writes.push(['map-satellite', nextSatellite ? '1' : '0'])
            writes.push(['iett_satellite', String(nextSatellite)])
          }
          if (nextFavorites !== null) {
            writes.push(['iett_favorites', JSON.stringify(nextFavorites)])
          }
          if (announcements) {
            writes.push([DISMISSED_STORAGE_KEY, JSON.stringify(announcements.dismissedIds)])
            writes.push([SEEN_SINGLE_STORAGE_KEY, JSON.stringify(announcements.seenSingleIds)])
            if (announcements.lastSeenVersion !== null && announcements.lastSeenVersion !== undefined) {
              writes.push([LAST_SEEN_VERSION_KEY, announcements.lastSeenVersion])
            }
          }
          if (nextSettings) {
            writes.push([SETTINGS_KEY, JSON.stringify(nextSettings)])
          }

          const previousValues = new Map<string, string | null>()
          for (const [k] of writes) {
            try {
              previousValues.set(k, localStorage.getItem(k))
            } catch {
              previousValues.set(k, null)
            }
          }

          const writtenKeys: string[] = []
          try {
            for (const [k, v] of writes) {
              localStorage.setItem(k, v)
              writtenKeys.push(k)
            }
          } catch {
            // Roll back all partially written keys so storage stays consistent
            for (let i = writtenKeys.length - 1; i >= 0; i -= 1) {
              const k = writtenKeys[i]
              const prevVal = previousValues.get(k)
              try {
                if (prevVal === null || prevVal === undefined) {
                  localStorage.removeItem(k)
                } else {
                  localStorage.setItem(k, prevVal)
                }
              } catch {
                // ignore rollback failure
              }
            }
            return {
              success: false,
              error: i18n.t('settings.importFailed', {
                defaultValue: 'Depolama hatası nedeniyle yedek geri yüklenemedi.',
              }),
            }
          }

          // Phase 4: commit in-memory state & side effects ONLY after all storage writes succeeded
          const prevConsent = prefsRef.current.gpsConsent
          if (coerced.gpsConsent !== prevConsent) {
            bumpConsentGeneration()
          }
          const nextSnap: PrefsSnapshot = {
            prefs: coerced,
            resetGeneration: getResetGeneration(),
            consentGeneration: getConsentGeneration(),
          }
          prefsRef.current = coerced
          setSnapshot(nextSnap)
          if (coerced.onboardingCompleted) {
            setOnboardingPendingFlag(false)
          }
          broadcastSnapshot(nextSnap)

          if (nextTheme) {
            applyTheme(nextTheme)
          }

          if (nextLang) {
            try {
              void i18n.changeLanguage(nextLang)
            } catch { /* ignore */ }
          }

          if (announcements) {
            try {
              window.dispatchEvent(new CustomEvent('iett:announcements-reset'))
              window.dispatchEvent(new CustomEvent('iett:version-banner-reset'))
            } catch { /* ignore */ }
          }

          let versionNotice: string | undefined
          if (appVersion && appVersion !== currentAppVersion) {
            versionNotice = i18n.t('settings.importVersionMigrated', {
              fromVersion: appVersion,
              toVersion: currentAppVersion,
              defaultValue:
                'v{{fromVersion}} sürümünden alınan yedek başarıyla v{{toVersion}} sürümüne uyarlandı.',
            })
          }

          return {
            success: true,
            versionNotice,
            counts: {
              pinned: coerced.pinnedStops.length,
              favStops: coerced.favStops.length,
              favRoutes: coerced.favRoutes.length,
              recents: validRecents ? validRecents.length : 0,
            },
          }
        }

        // Backward Compatibility: Schema v1 (only when no incompatible _schemaVersion is specified)
        if (
          (parsed._schemaVersion === undefined || parsed._schemaVersion === 1) &&
          ('pinnedStops' in parsed || 'favStops' in parsed || 'favRoutes' in parsed)
        ) {
          if (
            (parsed.pinnedStops !== undefined && !Array.isArray(parsed.pinnedStops)) ||
            (parsed.favStops !== undefined && !Array.isArray(parsed.favStops)) ||
            (parsed.favRoutes !== undefined && !Array.isArray(parsed.favRoutes))
          ) {
            return {
              success: false,
              error: i18n.t('settings.importUnknownFormat', {
                defaultValue: 'Bilinmeyen veya desteklenmeyen yedek formatı.',
              }),
            }
          }
          const coerced: UserPrefs = { ...coercePrefs(parsed), onboardingCompleted: true }
          if (isCancelled()) {
            return { success: false, cancelled: true }
          }

          const v1Writes: Array<[string, string]> = [[KEY, JSON.stringify(coerced)]]
          if (coerced.favStops.length > 0 || coerced.favRoutes.length > 0) {
            const converted: Favorite[] = [
              ...coerced.favStops.map((s) => ({ kind: 'stop' as const, dcode: s.dcode, name: s.name })),
              ...coerced.favRoutes.map((r) => ({ kind: 'route' as const, hat_kodu: r, name: r })),
            ]
            v1Writes.push(['iett_favorites', JSON.stringify(converted)])
          }

          const prevV1 = new Map<string, string | null>()
          for (const [k] of v1Writes) {
            try {
              prevV1.set(k, localStorage.getItem(k))
            } catch {
              prevV1.set(k, null)
            }
          }
          const writtenV1: string[] = []
          try {
            for (const [k, v] of v1Writes) {
              localStorage.setItem(k, v)
              writtenV1.push(k)
            }
          } catch {
            for (let i = writtenV1.length - 1; i >= 0; i -= 1) {
              const k = writtenV1[i]
              const prevVal = prevV1.get(k)
              try {
                if (prevVal === null || prevVal === undefined) {
                  localStorage.removeItem(k)
                } else {
                  localStorage.setItem(k, prevVal)
                }
              } catch { /* ignore */ }
            }
            return {
              success: false,
              error: i18n.t('settings.importFailed', {
                defaultValue: 'Depolama hatası nedeniyle yedek geri yüklenemedi.',
              }),
            }
          }

          const prevConsent = prefsRef.current.gpsConsent
          if (coerced.gpsConsent !== prevConsent) {
            bumpConsentGeneration()
          }
          const nextSnap: PrefsSnapshot = {
            prefs: coerced,
            resetGeneration: getResetGeneration(),
            consentGeneration: getConsentGeneration(),
          }
          prefsRef.current = coerced
          setSnapshot(nextSnap)
          setOnboardingPendingFlag(false)
          broadcastSnapshot(nextSnap)

          return {
            success: true,
            versionNotice: i18n.t('settings.importV1Migrated', {
              defaultValue:
                'Eski sürüm (v1) yedeği başarıyla içe aktarıldı. Arama geçmişi ve tema tercihleri korundu.',
            }),
            counts: {
              pinned: coerced.pinnedStops.length,
              favStops: coerced.favStops.length,
              favRoutes: coerced.favRoutes.length,
              recents: getRecent().length,
            },
          }
        }

        return {
          success: false,
          error: i18n.t('settings.importUnknownFormat', {
            defaultValue: 'Bilinmeyen veya desteklenmeyen yedek formatı.',
          }),
        }
      } catch {
        if (isCancelled()) {
          return { success: false, cancelled: true }
        }
        return {
          success: false,
          error: i18n.t('settings.importInvalidJson', {
            defaultValue: 'Dosya içeriği geçerli bir JSON değil.',
          }),
        }
      }
    },
    [],
  )

  // Backward-compatible wrappers for exportPrefs and importPrefs
  const exportPrefs = useCallback(() => {
    exportAllData()
  }, [exportAllData])

  const importPrefs = useCallback(async (file: File): Promise<void> => {
    const res = await importAllData(file)
    if (!res.success) {
      throw new Error(
        res.error ||
          i18n.t('settings.importFailed', { defaultValue: 'İçe aktarma başarısız oldu' }),
      )
    }
  }, [importAllData])

  return {
    prefs,
    resetGeneration: snapshot.resetGeneration,
    consentGeneration: snapshot.consentGeneration,
    // pinned
    pinStop, unpinStop, isPinned, reorderPinnedStops,
    // nicknames
    setNick, getNick,
    // favourites
    toggleFavStop, isFavStop,
    toggleFavRoute, isFavRoute,
    // export/import
    exportPrefs, importPrefs,
    exportAllData, importAllData,
    // nearby
    setNearbySettings,
    // mock location
    setMockLocation,
    setGpsConsent,
    setTimestampMode,
    setTimebarFormat,
    setShowTimebar,
    setShowRouteRibbon,
    setShowCurrentTime,
    setKeepScreenAwake,
    setShowUpdateBanner,
    setHapticFeedback,
    setHideBottomBar,
    setStopMapSplitMode,
    setArrivalListDensity,
    setHomeCompactMode,
    setOnboardingCompleted,
    setPageTransitions,
    setMapColorFilter,
    resetConsent,
  }
}
