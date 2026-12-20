import { useState, useEffect, useCallback, useRef } from 'react'
import { applyTheme } from '@/hooks/useTheme'
import i18n from '@/i18n'
import { SETTINGS_KEY, loadSettings, resolveStrictApiDestination, type Settings } from '@/utils/settings'
import { clearAracSession } from '@/api/aracSession'
import { getRecent, type RecentSearch } from '@/hooks/useRecentSearches'
import { DISMISSED_STORAGE_KEY, SEEN_SINGLE_STORAGE_KEY } from '@/hooks/usePwaAnnouncements'
import { LAST_SEEN_VERSION_KEY } from '@/hooks/useVersionBanner'
import {
  bumpConsentGeneration,
  clearFailedPrefsResetRevocationFloor,
  getConfirmedPrefsErasedGeneration,
  getConsentGeneration,
  getResetGeneration,
  hasFailedPrefsResetRevocationFloor,
  subscribeAppReset,
  subscribeStorageChange,
  triggerAppResetSync,
} from '@/utils/appResetBus'
import {
  RESET_INCOMPLETE_KEY,
  hadPreBootstrapThemeOrLang,
  isOnboardingPendingFlagSet,
  isResetIncompleteFlagSet,
  setOnboardingPendingFlag,
  setResetIncompleteFlag,
} from '@/utils/startupFootprint'
import {
  commitStorageTransaction,
  isPlainObject,
  validateV1BackupPayload,
  validateV2BackupPayload,
} from '@/utils/backupStorage'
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
  gpsConsentOrigin?: string
  gpsConsentRev?: number
  gpsConsentGrantId?: string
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

export interface GpsAuthorizationRecord {
  origin: string
  consentRev: number
  grantId: string
  resetGen: number
  consentGen: number
}

export interface ConsentMutationGuard {
  expectedResetGen?: number
  expectedConsentGen?: number
  expectedPersistedConsent?: UserPrefs['gpsConsent']
  expectedOrigin?: string
  expectedConsentRev?: number
  expectedGrantId?: string
  /** True when explicitly re-consenting via modal/onboarding (compares against raw persisted snapshot). */
  isReconsent?: boolean
  /** Explicit raw persisted key presence captured when re-consent began (`'ok'` vs `'missing'`). */
  expectedRawStatus?: 'ok' | 'missing'
  /** Raw persisted consent origin captured when re-consent began (may be undefined for legacy/missing). */
  expectedRawOrigin?: string
  /** Whether the incomplete-reset flag was set when re-consent began. */
  expectedResetIncomplete?: boolean
}

export interface LiveGpsAuthorizationInspection {
  rawStatus: 'ok' | 'missing' | 'error'
  rawPrefs: UserPrefs | null
  rawConsent: UserPrefs['gpsConsent']
  rawOrigin: string | undefined
  rawRev: number
  rawGrantId: string | undefined
  effectiveConsent: UserPrefs['gpsConsent']
  destOk: boolean
  destOrigin: string | null
  resetIncomplete: boolean
  revocationFloorActive: boolean
  dispatchAuthorized: boolean
}

export interface ReconsentSnapshot {
  rawStatus: 'ok' | 'missing'
  rawConsent: UserPrefs['gpsConsent']
  rawOrigin: string | undefined
  rawRev: number
  rawGrantId: string | undefined
  resetIncomplete: boolean
  destOrigin: string
}

function generateGpsConsentGrantId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `gps-${crypto.randomUUID()}`
  }
  return `gps-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

/**
 * Return true iff a persisted GPS grant is explicitly bound to the supplied destination origin
 * AND carries a non-empty persisted unique grant identifier.
 * Unbound legacy grants (missing `gpsConsentOrigin` or `gpsConsentGrantId`) and cross-origin
 * grants fail closed and require explicit user consent for the current destination.
 */
export function isGpsGrantAuthorizedForOrigin(
  prefs: Pick<UserPrefs, 'gpsConsent' | 'gpsConsentOrigin' | 'gpsConsentGrantId'>,
  origin: string | null | undefined,
): boolean {
  return (
    prefs.gpsConsent === 'granted' &&
    typeof prefs.gpsConsentOrigin === 'string' &&
    prefs.gpsConsentOrigin.trim() !== '' &&
    typeof prefs.gpsConsentGrantId === 'string' &&
    prefs.gpsConsentGrantId.trim() !== '' &&
    typeof origin === 'string' &&
    origin.trim() !== '' &&
    prefs.gpsConsentOrigin === origin
  )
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
    gpsConsentOrigin:
      r.gpsConsent === 'granted' && typeof r.gpsConsentOrigin === 'string' && r.gpsConsentOrigin.trim() !== ''
        ? r.gpsConsentOrigin.trim()
        : undefined,
    gpsConsentRev:
      typeof r.gpsConsentRev === 'number' && Number.isFinite(r.gpsConsentRev) && r.gpsConsentRev >= 0
        ? Math.floor(r.gpsConsentRev)
        : undefined,
    gpsConsentGrantId:
      r.gpsConsent === 'granted' && typeof r.gpsConsentGrantId === 'string' && r.gpsConsentGrantId.trim() !== ''
        ? r.gpsConsentGrantId.trim()
        : undefined,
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

// Module-level revocation floor: if persisting gpsConsent='denied' fails (e.g. quota exceeded),
// keep effective denial enforced across ALL hook mounts and ALL persisted consent states
// ('granted', 'pending', or missing) until either an explicit non-denied write succeeds or
// persisted preferences are confirmed erased (a failed factory reset does NOT clear it).
let inMemoryRevocationFloorErasedGen: number | null = null

function isInMemoryRevocationFloorActive(): boolean {
  return (
    (inMemoryRevocationFloorErasedGen !== null &&
      inMemoryRevocationFloorErasedGen === getConfirmedPrefsErasedGeneration()) ||
    hasFailedPrefsResetRevocationFloor() ||
    isResetIncompleteFlagSet()
  )
}

function applyInMemoryRevocationFloor(p: UserPrefs): UserPrefs {
  if (isInMemoryRevocationFloorActive() && p.gpsConsent !== 'denied') {
    return {
      ...p,
      gpsConsent: 'denied',
      gpsConsentOrigin: undefined,
      gpsConsentGrantId: undefined,
    }
  }
  return p
}

/**
 * Enforce origin-bound + grant-ID-bound authorization for in-memory UI/hook state without
 * mutating disk storage: unbound legacy grants, cross-origin grants, or incomplete-reset
 * remnants expose effective `'denied'` until the user explicitly grants fresh location consent.
 */
function enforceEffectiveConsentOrigin(p: UserPrefs): UserPrefs {
  const floored = applyInMemoryRevocationFloor(p)
  if (floored.gpsConsent !== 'granted') {
    return floored
  }
  const dest = resolveStrictApiDestination()
  if (!dest.ok || !isGpsGrantAuthorizedForOrigin(floored, dest.origin)) {
    return {
      ...floored,
      gpsConsent: 'denied',
      gpsConsentOrigin: undefined,
      gpsConsentGrantId: undefined,
    }
  }
  return floored
}

export type PersistedKeyState = 'present' | 'missing' | 'error'

export type PersistedPrefsReadResult =
  | { status: 'missing' }
  | { status: 'ok'; prefs: UserPrefs }
  | { status: 'error' }

/**
 * Strictly distinguish missing, valid, and unreadable/corrupt persisted preferences.
 * Validates present consent/onboarding fields before coercion so malformed enum values
 * (e.g. gpsConsent: 'invalid') never enter legacy auto-grant migration.
 */
export function readPersistedPrefsStrict(): PersistedPrefsReadResult {
  const rawRes = readRawPersistedPrefsStrict()
  if (rawRes.status !== 'ok') {
    return rawRes
  }
  return {
    status: 'ok',
    prefs: applyInMemoryRevocationFloor(rawRes.prefs),
  }
}

/**
 * Inspect raw persisted `iett-prefs` WITHOUT applying in-memory revocation floors,
 * so callers like Settings origin changes can verify whether `gpsConsent: 'denied'`
 * is actually durably stored on disk before mutating `iett_settings`.
 */
export function readRawPersistedPrefsStrict(): PersistedPrefsReadResult {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    return { status: 'error' }
  }
  if (raw === null) {
    return { status: 'missing' }
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isPlainObject(parsed)) {
      return { status: 'error' }
    }
    if (
      parsed.gpsConsent !== undefined &&
      parsed.gpsConsent !== 'pending' &&
      parsed.gpsConsent !== 'granted' &&
      parsed.gpsConsent !== 'denied'
    ) {
      return { status: 'error' }
    }
    if (
      parsed.onboardingCompleted !== undefined &&
      typeof parsed.onboardingCompleted !== 'boolean'
    ) {
      return { status: 'error' }
    }
    if (
      parsed.gpsConsentOrigin !== undefined &&
      typeof parsed.gpsConsentOrigin !== 'string'
    ) {
      return { status: 'error' }
    }
    if (
      parsed.gpsConsentGrantId !== undefined &&
      typeof parsed.gpsConsentGrantId !== 'string'
    ) {
      return { status: 'error' }
    }
    if (
      parsed.gpsConsentRev !== undefined &&
      (typeof parsed.gpsConsentRev !== 'number' ||
        !Number.isFinite(parsed.gpsConsentRev) ||
        parsed.gpsConsentRev < 0)
    ) {
      return { status: 'error' }
    }
    const coerced = coercePrefs(parsed)
    return {
      status: 'ok',
      prefs: coerced,
    }
  } catch {
    return { status: 'error' }
  }
}

/**
 * Pure, side-effect-free inspection of raw, effective, and dispatch-authorized GPS state.
 * Safe to invoke inside React state initializers or render paths without broadcasting snapshots.
 */
export function inspectLiveGpsAuthorization(): LiveGpsAuthorizationInspection {
  const rawRes = readRawPersistedPrefsStrict()
  const dest = resolveStrictApiDestination()
  const resetIncomplete = isResetIncompleteFlagSet()
  const revocationFloorActive = isInMemoryRevocationFloorActive()
  if (rawRes.status === 'error') {
    return {
      rawStatus: 'error',
      rawPrefs: null,
      rawConsent: 'denied',
      rawOrigin: undefined,
      rawRev: 0,
      rawGrantId: undefined,
      effectiveConsent: 'denied',
      destOk: dest.ok,
      destOrigin: dest.ok ? dest.origin : null,
      resetIncomplete,
      revocationFloorActive,
      dispatchAuthorized: false,
    }
  }
  if (rawRes.status === 'missing') {
    const effectiveConsent: UserPrefs['gpsConsent'] = revocationFloorActive ? 'denied' : 'pending'
    return {
      rawStatus: 'missing',
      rawPrefs: null,
      rawConsent: 'pending',
      rawOrigin: undefined,
      rawRev: 0,
      rawGrantId: undefined,
      effectiveConsent,
      destOk: dest.ok,
      destOrigin: dest.ok ? dest.origin : null,
      resetIncomplete,
      revocationFloorActive,
      dispatchAuthorized: false,
    }
  }
  const rawPrefs = rawRes.prefs
  const effectivePrefs = enforceEffectiveConsentOrigin(rawPrefs)
  const dispatchAuthorized =
    dest.ok &&
    !revocationFloorActive &&
    isGpsGrantAuthorizedForOrigin(rawPrefs, dest.origin)
  return {
    rawStatus: 'ok',
    rawPrefs,
    rawConsent: rawPrefs.gpsConsent,
    rawOrigin: rawPrefs.gpsConsentOrigin,
    rawRev: rawPrefs.gpsConsentRev ?? 0,
    rawGrantId: rawPrefs.gpsConsentGrantId,
    effectiveConsent: effectivePrefs.gpsConsent,
    destOk: dest.ok,
    destOrigin: dest.ok ? dest.origin : null,
    resetIncomplete,
    revocationFloorActive,
    dispatchAuthorized,
  }
}

/**
 * Pure side-effect-free check verifying whether a GPS-derived token/dispatch is authorized
 * for the exact (origin, consentRev, grantId) tuple against live persisted storage.
 */
export function isGpsDispatchAuthorizedPure(
  startedWithStoredKey: boolean = hasActivePersistedPrefsKey(),
  expectedOrigin?: string,
  expectedConsentRev?: number,
  expectedGrantId?: string,
): boolean {
  const info = inspectLiveGpsAuthorization()
  if (info.rawStatus !== 'ok' || !info.dispatchAuthorized || !info.destOk || !info.destOrigin) {
    return false
  }
  if (!startedWithStoredKey && !activePersistedKeyKnown && !safeHasStoredPrefsKey()) {
    return false
  }
  if (expectedOrigin !== undefined && info.destOrigin !== expectedOrigin) {
    return false
  }
  if (expectedConsentRev !== undefined && info.rawRev !== expectedConsentRev) {
    return false
  }
  if (expectedGrantId !== undefined && info.rawGrantId !== expectedGrantId) {
    return false
  }
  return true
}

/**
 * Validate explicit user re-consent callbacks (LocationConsentModal / WelcomeOnboardingModal)
 * against the unchanged raw persisted snapshot, destination origin, and incomplete-reset flag,
 * allowing upgrading users with unbound legacy grants or post-incomplete-reset users to
 * explicitly establish a fresh origin-bound + grantId-bound authorization.
 */
export function reconcileLiveConsentForReconsent(
  snapshot: ReconsentSnapshot,
): ConsentReconciliationStatus {
  const info = inspectLiveGpsAuthorization()
  if (info.rawStatus === 'error' || !info.destOk || !info.destOrigin) {
    return 'storage_error'
  }
  if (info.destOrigin !== snapshot.destOrigin) {
    bumpConsentGeneration()
    return 'stale'
  }
  if (info.rawStatus !== snapshot.rawStatus) {
    if (snapshot.rawStatus === 'ok' && info.rawStatus === 'missing') {
      activePersistedKeyKnown = false
      triggerAppResetSync()
    } else {
      bumpConsentGeneration()
    }
    return 'stale'
  }
  if (
    info.resetIncomplete !== snapshot.resetIncomplete ||
    info.rawConsent !== snapshot.rawConsent ||
    info.rawRev !== snapshot.rawRev ||
    info.rawOrigin !== snapshot.rawOrigin ||
    info.rawGrantId !== snapshot.rawGrantId
  ) {
    bumpConsentGeneration()
    if (info.rawPrefs) {
      broadcastSnapshot({
        prefs: enforceEffectiveConsentOrigin(info.rawPrefs),
        resetGeneration: getResetGeneration(),
        consentGeneration: getConsentGeneration(),
        hasPersistedKey: true,
      })
    }
    return 'stale'
  }
  return 'authorized'
}

function load(): UserPrefs {
  const res = readPersistedPrefsStrict()
  if (res.status === 'ok') {
    return enforceEffectiveConsentOrigin(res.prefs)
  }
  const defaults = createDefaultPrefs()
  if (res.status === 'error') {
    // Unreadable/corrupt preferences must fail closed — never enter legacy GPS auto-grant.
    return hasExistingUserFootprint()
      ? { ...defaults, onboardingCompleted: true, gpsConsent: 'denied' }
      : { ...defaults, gpsConsent: 'denied' }
  }
  const missingPrefs = hasExistingUserFootprint()
    ? { ...defaults, onboardingCompleted: true }
    : defaults
  return applyInMemoryRevocationFloor(missingPrefs)
}

function persist(p: UserPrefs): { ok: boolean; serialized: string } {
  const serialized = JSON.stringify(p)
  try {
    localStorage.setItem(KEY, serialized)
    return { ok: true, serialized }
  } catch {
    return { ok: false, serialized }
  }
}

export function getPersistedPrefsKeyState(): PersistedKeyState {
  try {
    return localStorage.getItem(KEY) !== null ? 'present' : 'missing'
  } catch {
    return 'error'
  }
}

function safeHasStoredPrefsKey(): boolean {
  return getPersistedPrefsKeyState() === 'present'
}

export function hasPersistedPrefsKey(): boolean {
  return safeHasStoredPrefsKey()
}

export function readLivePersistedGpsConsent(): UserPrefs['gpsConsent'] {
  const res = readPersistedPrefsStrict()
  if (res.status === 'ok') {
    return res.prefs.gpsConsent
  }
  if (res.status === 'error') {
    return 'denied'
  }
  return isInMemoryRevocationFloorActive() ? 'denied' : 'pending'
}

function readLatestStorageForReconcile(
  fallback: UserPrefs,
  hookKnewKeyExisted: boolean,
): {
  base: UserPrefs
  remoteReset: boolean
  remoteConsentChanged: boolean
  hasPersistedKey: boolean
  readError: boolean
} {
  const res = readPersistedPrefsStrict()
  if (res.status === 'error') {
    return {
      base: fallback,
      remoteReset: false,
      remoteConsentChanged: false,
      hasPersistedKey: hookKnewKeyExisted,
      readError: true,
    }
  }
  if (res.status === 'missing') {
    if (hookKnewKeyExisted) {
      return {
        base: createDefaultPrefs(),
        remoteReset: true,
        remoteConsentChanged: fallback.gpsConsent !== 'pending',
        hasPersistedKey: false,
        readError: false,
      }
    }
    return {
      base: fallback,
      remoteReset: false,
      remoteConsentChanged: false,
      hasPersistedKey: false,
      readError: false,
    }
  }
  return {
    base: res.prefs,
    remoteReset: false,
    remoteConsentChanged: res.prefs.gpsConsent !== fallback.gpsConsent,
    hasPersistedKey: true,
    readError: false,
  }
}

// ---------------------------------------------------------------------------
// Centralized cross-hook & cross-tab sync
// ---------------------------------------------------------------------------

interface PrefsSnapshot {
  prefs: UserPrefs
  resetGeneration: number
  consentGeneration: number
  hasPersistedKey: boolean
}

const prefsListeners = new Set<(snap: PrefsSnapshot) => void>()
let unsubGlobalReset: (() => void) | null = null
let unsubGlobalStorage: (() => void) | null = null
let lastBroadcastSnapshot: PrefsSnapshot | null = null
let activePersistedKeyKnown = false

export function getPrefsResetGeneration(): number {
  return getResetGeneration()
}

export function hasActivePersistedPrefsKey(): boolean {
  return activePersistedKeyKnown || safeHasStoredPrefsKey()
}

export function reconcileRemoteResetState(): 'reset' | 'ok' | 'error' {
  if (!activePersistedKeyKnown) return 'ok'
  const keyState = getPersistedPrefsKeyState()
  if (keyState === 'error') {
    // Storage read failure is NOT a confirmed reset; never clear in-memory revocation floor.
    return 'error'
  }
  if (keyState === 'missing') {
    activePersistedKeyKnown = false
    triggerAppResetSync()
    return 'reset'
  }
  return 'ok'
}

export function reconcileRemoteResetIfNeeded(): boolean {
  return reconcileRemoteResetState() === 'reset'
}

export type ConsentReconciliationStatus = 'authorized' | 'stale' | 'storage_error'

/**
 * Synchronously reconcile live persisted GPS consent against the state observed when
 * a geolocation request began, distinguishing authorized state, stale/revoked state,
 * and transient storage read errors.
 */
export function reconcileLiveConsentStatus(
  expectedConsent: UserPrefs['gpsConsent'],
  startedWithStoredKey: boolean,
  expectedOrigin?: string,
  expectedConsentRev?: number,
  expectedGrantId?: string,
): ConsentReconciliationStatus {
  const res = readPersistedPrefsStrict()
  if (res.status === 'error') {
    return 'storage_error'
  }

  let currentDestOrigin: string | null = null
  if (expectedConsent === 'granted' || expectedOrigin !== undefined) {
    const dest = resolveStrictApiDestination()
    if (!dest.ok) {
      return 'storage_error'
    }
    currentDestOrigin = dest.origin
    if (expectedOrigin !== undefined && dest.origin !== expectedOrigin) {
      bumpConsentGeneration()
      return 'stale'
    }
  }

  if (res.status === 'missing') {
    if (startedWithStoredKey || activePersistedKeyKnown) {
      activePersistedKeyKnown = false
      triggerAppResetSync()
      return 'stale'
    }
    if (
      (expectedConsentRev !== undefined && expectedConsentRev !== 0) ||
      expectedGrantId !== undefined
    ) {
      bumpConsentGeneration()
      return 'stale'
    }
    const effectiveMissingConsent = isInMemoryRevocationFloorActive() ? 'denied' : 'pending'
    if (expectedConsent !== effectiveMissingConsent) {
      bumpConsentGeneration()
      broadcastSnapshot({
        prefs: applyInMemoryRevocationFloor(createDefaultPrefs()),
        resetGeneration: getResetGeneration(),
        consentGeneration: getConsentGeneration(),
        hasPersistedKey: false,
      })
      return 'stale'
    }
    return 'authorized'
  }

  const livePrefs = res.prefs
  const liveRev = livePrefs.gpsConsentRev ?? 0
  activePersistedKeyKnown = true
  if (
    expectedConsent === 'granted' &&
    livePrefs.gpsConsent === 'granted' &&
    !isGpsGrantAuthorizedForOrigin(livePrefs, currentDestOrigin)
  ) {
    // Persisted GPS authorization is unbound (legacy), missing grant ID, or belongs to a
    // different API origin; fail closed and require explicit user consent for the current destination.
    bumpConsentGeneration()
    broadcastSnapshot({
      prefs: {
        ...livePrefs,
        gpsConsent: 'denied',
        gpsConsentOrigin: undefined,
        gpsConsentGrantId: undefined,
      },
      resetGeneration: getResetGeneration(),
      consentGeneration: getConsentGeneration(),
      hasPersistedKey: true,
    })
    return 'stale'
  }
  if (
    (expectedConsentRev !== undefined && liveRev !== expectedConsentRev) ||
    (expectedGrantId !== undefined && livePrefs.gpsConsentGrantId !== expectedGrantId)
  ) {
    // A persisted consent revision or grant ID change occurred (e.g. queued deny -> regrant
    // or factory reset + same-origin regrant in another tab before StorageEvent delivery):
    // invalidate the pre-transition callback/token synchronously.
    bumpConsentGeneration()
    broadcastSnapshot({
      prefs: enforceEffectiveConsentOrigin(livePrefs),
      resetGeneration: getResetGeneration(),
      consentGeneration: getConsentGeneration(),
      hasPersistedKey: true,
    })
    return 'stale'
  }
  if (livePrefs.gpsConsent !== expectedConsent) {
    bumpConsentGeneration()
    broadcastSnapshot({
      prefs: enforceEffectiveConsentOrigin(livePrefs),
      resetGeneration: getResetGeneration(),
      consentGeneration: getConsentGeneration(),
      hasPersistedKey: true,
    })
    return 'stale'
  }
  return 'authorized'
}

/**
 * Boolean wrapper over reconcileLiveConsentStatus: fail-closed on both stale state
 * and storage read errors.
 */
export function reconcileLiveConsentForGeolocation(
  expectedConsent: UserPrefs['gpsConsent'],
  startedWithStoredKey: boolean,
  expectedOrigin?: string,
  expectedConsentRev?: number,
  expectedGrantId?: string,
): boolean {
  return (
    reconcileLiveConsentStatus(
      expectedConsent,
      startedWithStoredKey,
      expectedOrigin,
      expectedConsentRev,
      expectedGrantId,
    ) === 'authorized'
  )
}

/**
 * Centralized fail-closed guard checked immediately before any GPS-derived network dispatch
 * (including same-origin fallback retries in the API client).
 */
export function authorizeGpsDispatch(
  startedWithStoredKey: boolean = hasActivePersistedPrefsKey(),
  expectedOrigin?: string,
  expectedConsentRev?: number,
  expectedGrantId?: string,
): boolean {
  return reconcileLiveConsentForGeolocation(
    'granted',
    startedWithStoredKey,
    expectedOrigin,
    expectedConsentRev,
    expectedGrantId,
  )
}

function broadcastSnapshot(snap: PrefsSnapshot) {
  lastBroadcastSnapshot = snap
  activePersistedKeyKnown = snap.hasPersistedKey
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
    const keyState = getPersistedPrefsKeyState()
    const confirmedErased =
      keyState === 'missing' &&
      (inMemoryRevocationFloorErasedGen === null ||
        inMemoryRevocationFloorErasedGen !== getConfirmedPrefsErasedGeneration())
    if (confirmedErased) {
      inMemoryRevocationFloorErasedGen = null
      activePersistedKeyKnown = false
      const fresh = createDefaultPrefs()
      broadcastSnapshot({
        prefs: fresh,
        resetGeneration: getResetGeneration(),
        consentGeneration: getConsentGeneration(),
        hasPersistedKey: false,
      })
      return
    }
    // Factory reset failed to erase iett-prefs (or storage threw): preserve any active
    // in-memory revocation floor and never restore a stale persisted GPS grant.
    const strictLive = readPersistedPrefsStrict()
    const nextPrefs =
      strictLive.status === 'ok'
        ? enforceEffectiveConsentOrigin(strictLive.prefs)
        : applyInMemoryRevocationFloor(createDefaultPrefs())
    activePersistedKeyKnown = keyState === 'present'
    broadcastSnapshot({
      prefs: nextPrefs,
      resetGeneration: getResetGeneration(),
      consentGeneration: getConsentGeneration(),
      hasPersistedKey: keyState === 'present',
    })
  })

  unsubGlobalStorage = subscribeStorageChange((e) => {
    if (e.key === SETTINGS_KEY || e.key === RESET_INCOMPLETE_KEY) {
      const strictLive = readPersistedPrefsStrict()
      if (strictLive.status !== 'ok') return
      const effective = enforceEffectiveConsentOrigin(strictLive.prefs)
      const prevSnap =
        lastBroadcastSnapshot && lastBroadcastSnapshot.resetGeneration === getResetGeneration()
          ? lastBroadcastSnapshot.prefs
          : null
      if (
        prevSnap &&
        (effective.gpsConsent !== prevSnap.gpsConsent ||
          effective.gpsConsentOrigin !== prevSnap.gpsConsentOrigin ||
          effective.gpsConsentGrantId !== prevSnap.gpsConsentGrantId)
      ) {
        bumpConsentGeneration()
        broadcastSnapshot({
          prefs: effective,
          resetGeneration: getResetGeneration(),
          consentGeneration: getConsentGeneration(),
          hasPersistedKey: true,
        })
      }
      return
    }
    if (e.key === KEY && e.newValue !== null) {
      const strictLive = readPersistedPrefsStrict()
      if (strictLive.status !== 'ok') {
        return
      }
      const loaded = enforceEffectiveConsentOrigin(strictLive.prefs)

      const parseEventConsent = (rawVal: string | null): UserPrefs['gpsConsent'] | null => {
        if (typeof rawVal !== 'string') return null
        try {
          const parsedVal: unknown = JSON.parse(rawVal)
          return isPlainObject(parsedVal) ? coercePrefs(parsedVal).gpsConsent : null
        } catch {
          return null
        }
      }

      const prevSnapSameReset =
        lastBroadcastSnapshot && lastBroadcastSnapshot.resetGeneration === getResetGeneration()
          ? lastBroadcastSnapshot.prefs
          : null
      const eventOldConsent = parseEventConsent(e.oldValue)
      const eventNewConsent = parseEventConsent(e.newValue)
      const prevConsent: UserPrefs['gpsConsent'] | null =
        prevSnapSameReset?.gpsConsent ?? eventOldConsent
      const prevRev: number | null =
        prevSnapSameReset !== null ? (prevSnapSameReset.gpsConsentRev ?? 0) : null
      const loadedRev = loaded.gpsConsentRev ?? 0

      // Detect persisted revision increments, grant ID rotations (including clean reset +
      // same-origin regrant), AND queued StorageEvent transitions so stale GPS tokens
      // are always invalidated while unrelated preference edits never abort geolocation.
      const consentChanged =
        (prevConsent !== null && loaded.gpsConsent !== prevConsent) ||
        (prevRev !== null && loadedRev !== prevRev) ||
        (prevConsent !== null && eventNewConsent !== null && eventNewConsent !== prevConsent) ||
        (eventOldConsent !== null && eventNewConsent !== null && eventOldConsent !== eventNewConsent) ||
        (prevSnapSameReset !== null &&
          (prevSnapSameReset.gpsConsentOrigin !== loaded.gpsConsentOrigin ||
            prevSnapSameReset.gpsConsentGrantId !== loaded.gpsConsentGrantId))

      if (consentChanged) {
        bumpConsentGeneration()
      }
      broadcastSnapshot({
        prefs: loaded,
        resetGeneration: getResetGeneration(),
        consentGeneration: getConsentGeneration(),
        hasPersistedKey: true,
      })
    }
  })
}

function detachGlobalPrefsSubscriptionsIfUnused(): void {
  if (prefsListeners.size > 0) return
  unsubGlobalReset?.()
  unsubGlobalReset = null
  unsubGlobalStorage?.()
  unsubGlobalStorage = null
  lastBroadcastSnapshot = null
  activePersistedKeyKnown = false
}

export function useUserPrefs() {
  const [snapshot, setSnapshot] = useState<PrefsSnapshot>(() => {
    const initial = load()
    const hasKey = safeHasStoredPrefsKey()
    return {
      prefs: initial,
      resetGeneration: getResetGeneration(),
      consentGeneration: getConsentGeneration(),
      hasPersistedKey: hasKey,
    }
  })
  const prefs = snapshot.prefs
  const prefsRef = useRef<UserPrefs>(prefs)
  const hadStoredKeyRef = useRef<boolean>(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    const hasKey = safeHasStoredPrefsKey() || activePersistedKeyKnown
    hadStoredKeyRef.current = hasKey
    if (hasKey) {
      activePersistedKeyKnown = true
    }
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    prefsRef.current = prefs
  }, [prefs])

  useEffect(() => {
    hadStoredKeyRef.current = snapshot.hasPersistedKey
  }, [snapshot.hasPersistedKey])

  useEffect(() => {
    applyMapColorFilter(prefs.mapColorFilter)
  }, [prefs.mapColorFilter])

  useEffect(() => {
    const syncListener = (nextSnap: PrefsSnapshot) => {
      prefsRef.current = nextSnap.prefs
      hadStoredKeyRef.current = nextSnap.hasPersistedKey
      setSnapshot(nextSnap)
    }
    if (
      lastBroadcastSnapshot === null ||
      lastBroadcastSnapshot.resetGeneration !== getResetGeneration()
    ) {
      lastBroadcastSnapshot = {
        prefs: prefsRef.current,
        resetGeneration: getResetGeneration(),
        consentGeneration: getConsentGeneration(),
        hasPersistedKey: hadStoredKeyRef.current,
      }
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
      guard?: ConsentMutationGuard,
      options?: { explicitConsentMutation?: boolean },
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

      // Reconcile against the latest persisted storage before applying our patch so
      // an unnotified remote revocation or factory reset in another tab is NEVER undone.
      // For explicit user re-consent (`guard.isReconsent`), compare the captured raw persisted
      // storage state independently from effective fail-closed preferences so users after a
      // partial reset (where `iett-prefs` was removed while `iett-reset-incomplete` remains set)
      // or with unbound legacy grants can explicitly establish a fresh bound grant.
      const rawReconsentRead = guard?.isReconsent ? readRawPersistedPrefsStrict() : null
      const {
        base,
        rawCompareBase,
        remoteReset,
        remoteConsentChanged,
        hasPersistedKey,
        readError,
      } =
        rawReconsentRead !== null
          ? rawReconsentRead.status === 'error'
            ? {
                base: prefsRef.current,
                rawCompareBase: prefsRef.current,
                remoteReset: false,
                remoteConsentChanged: false,
                hasPersistedKey: hadStoredKeyRef.current || activePersistedKeyKnown,
                readError: true,
              }
            : rawReconsentRead.status === 'missing'
              ? guard?.expectedRawStatus === 'ok' ||
                hadStoredKeyRef.current ||
                activePersistedKeyKnown
                ? {
                    base: createDefaultPrefs(),
                    rawCompareBase: createDefaultPrefs(),
                    remoteReset: true,
                    remoteConsentChanged: prefsRef.current.gpsConsent !== 'pending',
                    hasPersistedKey: false,
                    readError: false,
                  }
                : {
                    base: {
                      ...prefsRef.current,
                      gpsConsent: 'pending' as const,
                      gpsConsentOrigin: undefined,
                      gpsConsentGrantId: undefined,
                      gpsConsentRev: 0,
                    },
                    rawCompareBase: {
                      ...createDefaultPrefs(),
                      gpsConsent: 'pending' as const,
                      gpsConsentOrigin: undefined,
                      gpsConsentGrantId: undefined,
                      gpsConsentRev: 0,
                    },
                    remoteReset: false,
                    remoteConsentChanged: false,
                    hasPersistedKey: false,
                    readError: false,
                  }
              : {
                  base: rawReconsentRead.prefs,
                  rawCompareBase: rawReconsentRead.prefs,
                  remoteReset: false,
                  remoteConsentChanged: guard?.expectedRawStatus === 'missing',
                  hasPersistedKey: true,
                  readError: false,
                }
          : (() => {
              const reconciled = readLatestStorageForReconcile(
                prefsRef.current,
                hadStoredKeyRef.current || activePersistedKeyKnown,
              )
              return { ...reconciled, rawCompareBase: reconciled.base }
            })()
      if (readError) {
        // Never perform a stale read-modify-write when persisted preferences cannot be read
        // reliably; only explicit denial may still enforce the in-memory revocation floor.
        const tentative = fn(prefsRef.current)
        if (tentative.gpsConsent === 'denied' && prefsRef.current.gpsConsent !== 'denied') {
          bumpConsentGeneration()
          inMemoryRevocationFloorErasedGen = getConfirmedPrefsErasedGeneration()
          const deniedSnap: PrefsSnapshot = {
            prefs: {
              ...prefsRef.current,
              gpsConsent: 'denied',
              gpsConsentOrigin: undefined,
              gpsConsentGrantId: undefined,
            },
            resetGeneration: getResetGeneration(),
            consentGeneration: getConsentGeneration(),
            hasPersistedKey: hadStoredKeyRef.current,
          }
          prefsRef.current = deniedSnap.prefs
          setSnapshot(deniedSnap)
          broadcastSnapshot(deniedSnap)
        }
        return false
      }
      if (remoteReset) {
        hadStoredKeyRef.current = false
        activePersistedKeyKnown = false
        triggerAppResetSync()
        return false
      }
      if (hasPersistedKey) {
        hadStoredKeyRef.current = true
        activePersistedKeyKnown = true
      }

      const compareRev = rawCompareBase.gpsConsentRev ?? 0
      const persistedConsentMismatched =
        guard?.expectedPersistedConsent !== undefined &&
        rawCompareBase.gpsConsent !== guard.expectedPersistedConsent
      const persistedRevMismatched =
        guard?.expectedConsentRev !== undefined &&
        compareRev !== guard.expectedConsentRev
      const persistedGrantIdMismatched =
        guard?.expectedGrantId !== undefined &&
        rawCompareBase.gpsConsentGrantId !== guard.expectedGrantId
      const persistedRawOriginMismatched =
        Boolean(guard?.isReconsent) &&
        rawCompareBase.gpsConsentOrigin !== guard?.expectedRawOrigin
      const resetIncompleteMismatched =
        guard?.expectedResetIncomplete !== undefined &&
        isResetIncompleteFlagSet() !== guard.expectedResetIncomplete

      const rawStatusMismatched =
        Boolean(guard?.isReconsent) &&
        guard?.expectedRawStatus !== undefined &&
        rawReconsentRead !== null &&
        rawReconsentRead.status !== guard.expectedRawStatus

      if (
        remoteConsentChanged ||
        rawStatusMismatched ||
        persistedConsentMismatched ||
        persistedRevMismatched ||
        persistedGrantIdMismatched ||
        persistedRawOriginMismatched ||
        resetIncompleteMismatched
      ) {
        bumpConsentGeneration()
        if (
          rawStatusMismatched ||
          persistedConsentMismatched ||
          persistedRevMismatched ||
          persistedGrantIdMismatched ||
          persistedRawOriginMismatched ||
          resetIncompleteMismatched ||
          (guard?.expectedConsentGen !== undefined &&
            getConsentGeneration() !== guard.expectedConsentGen)
        ) {
          const effectiveBase = enforceEffectiveConsentOrigin(base)
          const reconciledSnap: PrefsSnapshot = {
            prefs: effectiveBase,
            resetGeneration: getResetGeneration(),
            consentGeneration: getConsentGeneration(),
            hasPersistedKey,
          }
          prefsRef.current = effectiveBase
          hadStoredKeyRef.current = hasPersistedKey
          setSnapshot(reconciledSnap)
          broadcastSnapshot(reconciledSnap)
          return false
        }
      }

      const baseRev = base.gpsConsentRev ?? 0

      let next = fn(base)
      const isExplicitConsent = Boolean(options?.explicitConsentMutation)
      const nextRev = baseRev + 1
      let consentTransitioned = next.gpsConsent !== base.gpsConsent

      if (isExplicitConsent && next.gpsConsent === 'granted') {
        const dest = resolveStrictApiDestination()
        if (!dest.ok || (guard?.expectedOrigin !== undefined && dest.origin !== guard.expectedOrigin)) {
          return false
        }
        consentTransitioned = true
        next = {
          ...next,
          gpsConsentOrigin: dest.origin,
          gpsConsentGrantId: generateGpsConsentGrantId(),
          gpsConsentRev: nextRev,
        }
      } else if (
        next.gpsConsent !== 'granted' &&
        (consentTransitioned ||
          base.gpsConsentOrigin !== undefined ||
          base.gpsConsentGrantId !== undefined)
      ) {
        consentTransitioned = true
        next = {
          ...next,
          gpsConsentOrigin: undefined,
          gpsConsentGrantId: undefined,
          gpsConsentRev: nextRev,
        }
      }

      const persisted = persist(next)
      if (!persisted.ok && isExplicitConsent && next.gpsConsent === 'granted') {
        // Never advertise an unpersisted GPS grant in memory (prevents stale grant / retry loops).
        return false
      }

      if (persisted.ok && isExplicitConsent && next.gpsConsent === 'granted') {
        // Explicit fresh user consent clears an incomplete-reset marker ONLY if removal succeeds;
        // if storage blocks clearing the marker, fail closed and keep effective denial enforced.
        if (isResetIncompleteFlagSet() && !setResetIncompleteFlag(false)) {
          return false
        }
      }

      if (consentTransitioned) {
        bumpConsentGeneration()
      }
      if (persisted.ok) {
        hadStoredKeyRef.current = true
        activePersistedKeyKnown = true
        if (isExplicitConsent && next.gpsConsent !== 'denied') {
          inMemoryRevocationFloorErasedGen = null
          clearFailedPrefsResetRevocationFloor()
        }
      } else if (next.gpsConsent === 'denied') {
        // Keep denial active in memory across all hook mounts even when storage rejects the write.
        inMemoryRevocationFloorErasedGen = getConfirmedPrefsErasedGeneration()
      }

      const effectiveNext = enforceEffectiveConsentOrigin(next)
      const nextSnap: PrefsSnapshot = {
        prefs: effectiveNext,
        resetGeneration: getResetGeneration(),
        consentGeneration: getConsentGeneration(),
        hasPersistedKey: hadStoredKeyRef.current,
      }
      prefsRef.current = effectiveNext
      setSnapshot(nextSnap)
      if (effectiveNext.onboardingCompleted) {
        setOnboardingPendingFlag(false)
      }
      broadcastSnapshot(nextSnap)
      return persisted.ok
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
      guard?: ConsentMutationGuard,
    ): boolean => {
      return patch((p) => ({ ...p, gpsConsent: status }), guard, { explicitConsentMutation: true })
    },
    [patch],
  )

  const completeOnboardingWithConsent = useCallback(
    (status: 'granted' | 'denied', guard?: ConsentMutationGuard): boolean => {
      return patch((p) => ({ ...p, onboardingCompleted: true, gpsConsent: status }), guard, {
        explicitConsentMutation: true,
      })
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

    const { gpsConsentGrantId: _omittedGrantId, ...exportablePrefs } = prefs
    void _omittedGrantId
    const backup: BackupDataV2 = {
      _schemaVersion: 2,
      _app: 'iett-pwa',
      metadata: {
        exportedAt: new Date().toISOString(),
        appVersion,
        backendVersion: backendVersion ?? null,
      },
      preferences: { ...exportablePrefs, exportedAt: new Date().toISOString() },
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

        // Reconcile against latest persisted preferences before validating partial imports
        // so an unnotified remote revocation or reset in another tab is always honored.
        const reconciled = readLatestStorageForReconcile(
          prefsRef.current,
          hadStoredKeyRef.current || activePersistedKeyKnown,
        )
        if (reconciled.readError) {
          return {
            success: false,
            error: i18n.t('settings.importFailed', {
              defaultValue: 'Depolama hatası nedeniyle yedek geri yüklenemedi.',
            }),
          }
        }
        if (reconciled.remoteReset) {
          hadStoredKeyRef.current = false
          activePersistedKeyKnown = false
          triggerAppResetSync()
          return { success: false, cancelled: true }
        }
        if (reconciled.hasPersistedKey) {
          hadStoredKeyRef.current = true
          activePersistedKeyKnown = true
        }
        if (reconciled.remoteConsentChanged) {
          bumpConsentGeneration()
        }
        const mergeBasePrefs = reconciled.base

        // Detect Schema v2
        if (parsed._schemaVersion === 2 && parsed._app === 'iett-pwa') {
          const validated = validateV2BackupPayload(parsed, mergeBasePrefs, coercePrefs)
          if (!validated.ok) {
            return {
              success: false,
              error: validated.storageError
                ? i18n.t('settings.importFailed', {
                    defaultValue: 'Depolama hatası nedeniyle yedek geri yüklenemedi.',
                  })
                : i18n.t('settings.importUnknownFormat', {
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

          // Phase 3: shared transactional storage writes (abort on snapshot read error, rollback on write failure)
          const serializedPrefs = JSON.stringify(coerced)
          const writes: Array<[string, string]> = [[KEY, serializedPrefs]]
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
            if (announcements.dismissedIds !== undefined) {
              writes.push([DISMISSED_STORAGE_KEY, JSON.stringify(announcements.dismissedIds)])
            }
            if (announcements.seenSingleIds !== undefined) {
              writes.push([SEEN_SINGLE_STORAGE_KEY, JSON.stringify(announcements.seenSingleIds)])
            }
            if (announcements.lastSeenVersion !== undefined && announcements.lastSeenVersion !== null) {
              writes.push([LAST_SEEN_VERSION_KEY, announcements.lastSeenVersion])
            }
          }
          if (nextSettings) {
            writes.push([SETTINGS_KEY, JSON.stringify(nextSettings)])
          }

          if (!commitStorageTransaction(writes)) {
            return {
              success: false,
              error: i18n.t('settings.importFailed', {
                defaultValue: 'Depolama hatası nedeniyle yedek geri yüklenemedi.',
              }),
            }
          }

          // Phase 4: commit in-memory state & side effects ONLY after all storage writes succeeded
          hadStoredKeyRef.current = true
          activePersistedKeyKnown = true
          if (
            coerced.gpsConsent !== mergeBasePrefs.gpsConsent ||
            coerced.gpsConsentRev !== mergeBasePrefs.gpsConsentRev ||
            coerced.gpsConsentOrigin !== mergeBasePrefs.gpsConsentOrigin ||
            coerced.gpsConsentGrantId !== mergeBasePrefs.gpsConsentGrantId
          ) {
            bumpConsentGeneration()
          }
          const effectiveCoerced = enforceEffectiveConsentOrigin(coerced)
          const nextSnap: PrefsSnapshot = {
            prefs: effectiveCoerced,
            resetGeneration: getResetGeneration(),
            consentGeneration: getConsentGeneration(),
            hasPersistedKey: true,
          }
          prefsRef.current = effectiveCoerced
          setSnapshot(nextSnap)
          if (effectiveCoerced.onboardingCompleted) {
            setOnboardingPendingFlag(false)
          }
          broadcastSnapshot(nextSnap)

          if (nextSettings) {
            clearAracSession()
          }
          if (nextFavorites !== null) {
            try {
              window.dispatchEvent(new CustomEvent('iett:favorites-sync'))
            } catch { /* ignore */ }
          }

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

        // Backward Compatibility: Schema v1 with strict validation & partial merging
        const validatedV1 = validateV1BackupPayload(parsed, mergeBasePrefs, coercePrefs)
        if (!validatedV1.ok && validatedV1.storageError) {
          return {
            success: false,
            error: i18n.t('settings.importFailed', {
              defaultValue: 'Depolama hatası nedeniyle yedek geri yüklenemedi.',
            }),
          }
        }
        if (validatedV1.ok) {
          const { coerced, nextFavorites } = validatedV1
          if (isCancelled()) {
            return { success: false, cancelled: true }
          }

          const serializedPrefs = JSON.stringify(coerced)
          const v1Writes: Array<[string, string]> = [[KEY, serializedPrefs]]
          if (nextFavorites !== null) {
            v1Writes.push(['iett_favorites', JSON.stringify(nextFavorites)])
          }

          if (!commitStorageTransaction(v1Writes)) {
            return {
              success: false,
              error: i18n.t('settings.importFailed', {
                defaultValue: 'Depolama hatası nedeniyle yedek geri yüklenemedi.',
              }),
            }
          }

          hadStoredKeyRef.current = true
          activePersistedKeyKnown = true
          if (
            coerced.gpsConsent !== mergeBasePrefs.gpsConsent ||
            coerced.gpsConsentRev !== mergeBasePrefs.gpsConsentRev ||
            coerced.gpsConsentOrigin !== mergeBasePrefs.gpsConsentOrigin ||
            coerced.gpsConsentGrantId !== mergeBasePrefs.gpsConsentGrantId
          ) {
            bumpConsentGeneration()
          }
          const effectiveCoerced = enforceEffectiveConsentOrigin(coerced)
          const nextSnap: PrefsSnapshot = {
            prefs: effectiveCoerced,
            resetGeneration: getResetGeneration(),
            consentGeneration: getConsentGeneration(),
            hasPersistedKey: true,
          }
          prefsRef.current = effectiveCoerced
          setSnapshot(nextSnap)
          if (effectiveCoerced.onboardingCompleted) {
            setOnboardingPendingFlag(false)
          }
          broadcastSnapshot(nextSnap)

          if (nextFavorites !== null) {
            try {
              window.dispatchEvent(new CustomEvent('iett:favorites-sync'))
            } catch { /* ignore */ }
          }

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
    completeOnboardingWithConsent,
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
