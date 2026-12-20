import { type Theme } from '@/hooks/useTheme'
import { type RecentSearch } from '@/hooks/useRecentSearches'
import { type Favorite } from '@/hooks/useFavorites'
import {
  clampRefreshInterval,
  isValidApiBaseInput,
  isValidRefreshInterval,
  loadSettingsStrict,
  resolveEffectiveApiOrigin,
  resolveStrictApiDestination,
  sanitizeApiBase,
  type Settings,
} from '@/utils/settings'
import type { FavStop, UserPrefs } from '@/hooks/useUserPrefs'
import { hasFailedPrefsResetRevocationFloor } from '@/utils/appResetBus'
import { isResetIncompleteFlagSet } from '@/utils/startupFootprint'

export interface PartialBackupAnnouncements {
  dismissedIds?: number[]
  seenSingleIds?: number[]
  lastSeenVersion?: string | null
}

export interface ValidatedV2Backup {
  ok: true
  coerced: UserPrefs
  validRecents: RecentSearch[] | null
  nextTheme: Theme | null
  nextLang: string | null
  nextSatellite: boolean | null
  nextFavorites: Favorite[] | null
  nextSettings: Settings | null
  announcements: PartialBackupAnnouncements | null
  appVersion: string | null
}

export interface ValidatedV1Backup {
  ok: true
  coerced: UserPrefs
  nextFavorites: Favorite[] | null
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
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
  'gpsConsentOrigin',
  'gpsConsentRev',
  'gpsConsentGrantId',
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

const KNOWN_UI_KEYS = new Set(['theme', 'language', 'satellite'])
const KNOWN_SETTINGS_KEYS = new Set(['apiBase', 'refreshInterval', 'autoLocate'])
const KNOWN_ANNOUNCEMENT_KEYS = new Set(['dismissedIds', 'seenSingleIds', 'lastSeenVersion'])

/**
 * Atomically persist multiple localStorage keys with strict pre-write snapshot reads.
 * If ANY snapshot read fails, aborts immediately without mutating storage.
 * If ANY write fails (e.g. QuotaExceededError), rolls back all written keys in reverse order.
 */
export function commitStorageTransaction(writes: Array<[string, string]>): boolean {
  if (writes.length === 0) return true

  const previousValues = new Map<string, string | null>()
  for (const [k] of writes) {
    if (previousValues.has(k)) continue
    try {
      previousValues.set(k, localStorage.getItem(k))
    } catch {
      // Never assume an unreadable key was absent; abort before mutating anything.
      return false
    }
  }

  const writtenKeys: string[] = []
  try {
    for (const [k, v] of writes) {
      localStorage.setItem(k, v)
      writtenKeys.push(k)
    }
    return true
  } catch {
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
    return false
  }
}

function validateAndMergePrefsFields(
  rawPrefs: Record<string, unknown>,
  currentPrefs: UserPrefs,
  coercePrefs: (raw: unknown) => UserPrefs,
  options: { allowLegacyStringFavStops: boolean; ignoreSchemaMetaKeys?: boolean },
): { ok: true; coerced: UserPrefs; knownPresentKeys: string[] } | { ok: false } {
  const ignoredKeys = options.ignoreSchemaMetaKeys
    ? new Set(['_schemaVersion', '_app'])
    : new Set<string>()
  const rawPrefKeys = Object.keys(rawPrefs).filter((k) => !ignoredKeys.has(k))
  const knownPresentKeys = rawPrefKeys.filter((k) => KNOWN_PREF_KEYS.has(k))

  // Reject unknown-only preference payloads
  if (rawPrefKeys.length > 0 && knownPresentKeys.length === 0) {
    return { ok: false }
  }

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

  if (rawPrefs.nicknames !== undefined) {
    if (!isPlainObject(rawPrefs.nicknames)) return { ok: false }
    for (const val of Object.values(rawPrefs.nicknames)) {
      if (typeof val !== 'string') return { ok: false }
    }
  }

  const effectiveNicknames: Record<string, string> = isPlainObject(rawPrefs.nicknames)
    ? (rawPrefs.nicknames as Record<string, string>)
    : currentPrefs.nicknames

  let normalizedFavStops: FavStop[] | undefined
  if (rawPrefs.favStops !== undefined) {
    if (!Array.isArray(rawPrefs.favStops)) return { ok: false }
    const nextFavStops: FavStop[] = []
    for (const s of rawPrefs.favStops) {
      if (options.allowLegacyStringFavStops && typeof s === 'string') {
        const dcode = s.trim()
        if (!dcode) return { ok: false }
        nextFavStops.push({
          dcode,
          name: effectiveNicknames[dcode] || dcode,
        })
        continue
      }
      if (
        !isPlainObject(s) ||
        typeof s.dcode !== 'string' ||
        s.dcode.trim().length === 0 ||
        typeof s.name !== 'string' ||
        (s.nick !== undefined && typeof s.nick !== 'string')
      ) {
        return { ok: false }
      }
      nextFavStops.push({
        dcode: s.dcode,
        name: s.name,
        ...(s.nick !== undefined ? { nick: s.nick } : {}),
      })
    }
    normalizedFavStops = nextFavStops
  }

  if (rawPrefs.favRoutes !== undefined) {
    if (!Array.isArray(rawPrefs.favRoutes)) return { ok: false }
    for (const r of rawPrefs.favRoutes) {
      if (typeof r !== 'string' || r.trim().length === 0) return { ok: false }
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
  if (rawPrefs.gpsConsentOrigin !== undefined && typeof rawPrefs.gpsConsentOrigin !== 'string') {
    return { ok: false }
  }
  if (rawPrefs.gpsConsentGrantId !== undefined && typeof rawPrefs.gpsConsentGrantId !== 'string') {
    return { ok: false }
  }
  if (
    rawPrefs.gpsConsentRev !== undefined &&
    (typeof rawPrefs.gpsConsentRev !== 'number' ||
      !Number.isFinite(rawPrefs.gpsConsentRev) ||
      rawPrefs.gpsConsentRev < 0)
  ) {
    return { ok: false }
  }

  // Merge ONLY explicitly supplied preference fields onto currentPrefs so partial backups
  // never wipe omitted fields like pinnedStops or reverse explicit gpsConsent denial.
  const mergedRaw: Record<string, unknown> = { ...currentPrefs }
  for (const k of knownPresentKeys) {
    if (k === 'gpsConsentOrigin' || k === 'gpsConsentRev' || k === 'gpsConsentGrantId') {
      // Never accept untrusted authorization origin, grant IDs, or revision counters from backup files;
      // local origin binding, grant IDs, and monotonic revision counters are derived authoritatively on commit.
      continue
    }
    if (k === 'favStops' && normalizedFavStops !== undefined) {
      mergedRaw.favStops = normalizedFavStops
    } else if (k === 'gpsConsent') {
      // Preserve explicit local denial during import (a backup must never silently re-enable GPS),
      // and never let undecided ('pending' / legacy null) backup consent reverse a decided state.
      if (currentPrefs.gpsConsent === 'denied') {
        mergedRaw.gpsConsent = 'denied'
      } else if (rawPrefs.gpsConsent === null || rawPrefs.gpsConsent === 'pending') {
        mergedRaw.gpsConsent =
          currentPrefs.gpsConsent !== 'pending' ? currentPrefs.gpsConsent : 'pending'
      } else {
        mergedRaw.gpsConsent = rawPrefs[k]
      }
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
  // Imported backups that complete onboarding with undecided ('pending') consent must NOT
  // enter the pre-v0.5.1 browser-permission auto-grant migration path; default safely to 'denied'.
  const resolvedGpsConsent =
    resolvedOnboardingCompleted && coercedFromMerged.gpsConsent === 'pending'
      ? 'denied'
      : coercedFromMerged.gpsConsent

  return {
    ok: true,
    coerced: {
      ...coercedFromMerged,
      onboardingCompleted: resolvedOnboardingCompleted,
      gpsConsent: resolvedGpsConsent,
    },
    knownPresentKeys,
  }
}

function readPersistedFavoritesStrict(): { ok: true; favorites: Favorite[] } | { ok: false } {
  let raw: string | null = null
  try {
    raw = localStorage.getItem('iett_favorites')
  } catch {
    // Never assume unreadable storage was empty; abort before mutating anything.
    return { ok: false }
  }
  if (raw === null) return { ok: true, favorites: [] }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      // Malformed/non-array existing payload must not be silently treated as empty and overwritten.
      return { ok: false }
    }
    const valid: Favorite[] = []
    for (const item of parsed) {
      if (!isPlainObject(item) || typeof item.name !== 'string') return { ok: false }
      if (item.kind === 'stop' && typeof item.dcode === 'string' && item.dcode.length > 0) {
        valid.push({ kind: 'stop', dcode: item.dcode, name: item.name })
      } else if (
        item.kind === 'route' &&
        typeof item.hat_kodu === 'string' &&
        item.hat_kodu.length > 0
      ) {
        valid.push({ kind: 'route', hat_kodu: item.hat_kodu, name: item.name })
      } else {
        return { ok: false }
      }
    }
    return { ok: true, favorites: valid }
  } catch {
    return { ok: false }
  }
}

function mergePartialFavoritesCategories(
  existing: Favorite[],
  suppliedStops: FavStop[] | undefined,
  suppliedRoutes: string[] | undefined,
): Favorite[] {
  const existingStopNames = new Map<string, string>()
  const existingRouteNames = new Map<string, string>()
  for (const fav of existing) {
    if (fav.kind === 'stop') existingStopNames.set(fav.dcode, fav.name)
    if (fav.kind === 'route') existingRouteNames.set(fav.hat_kodu, fav.name)
  }

  const nextStops: Favorite[] =
    suppliedStops !== undefined
      ? (() => {
          const seen = new Set<string>()
          const out: Favorite[] = []
          for (const s of suppliedStops) {
            if (seen.has(s.dcode)) continue
            seen.add(s.dcode)
            const preservedName =
              s.name === s.dcode && existingStopNames.has(s.dcode)
                ? existingStopNames.get(s.dcode)!
                : s.name
            out.push({ kind: 'stop', dcode: s.dcode, name: preservedName })
          }
          return out
        })()
      : existing.filter((f) => f.kind === 'stop')

  const nextRoutes: Favorite[] =
    suppliedRoutes !== undefined
      ? (() => {
          const seen = new Set<string>()
          const out: Favorite[] = []
          for (const r of suppliedRoutes) {
            if (seen.has(r)) continue
            seen.add(r)
            out.push({
              kind: 'route',
              hat_kodu: r,
              name: existingRouteNames.get(r) ?? r,
            })
          }
          return out
        })()
      : existing.filter((f) => f.kind === 'route')

  return [...nextStops, ...nextRoutes]
}

/**
 * Shared GPS consent finalization policy enforced identically across V1 and V2 backups:
 * - Imports NEVER create, elevate (pending/denied -> granted), reactivate an effectively
 *   revoked grant, restore an old grant ID, or rebind a GPS grant.
 * - An existing local grant is preserved ONLY when:
 *   1. Strict pre-import authorization succeeds (current settings resolve strictly, no
 *      incomplete-reset / failed-reset floor is active, and `currentPrefs` carries a valid
 *      origin-bound grant with a non-empty `gpsConsentGrantId` matching pre-import origin),
 *   2. The post-import destination resolves strictly to the EXACT same origin, AND
 *   3. The backup did not explicitly revoke consent.
 * - Otherwise consent downgrades safely to `'denied'` (clearing origin & grant ID) with an
 *   incremented persisted `gpsConsentRev`.
 */
function finalizeBackupConsentPolicy(
  coerced: UserPrefs,
  currentPrefs: UserPrefs,
  nextSettings: Settings | null,
): UserPrefs {
  const preImportDest = resolveStrictApiDestination()
  const revocationFloorActive =
    isResetIncompleteFlagSet() || hasFailedPrefsResetRevocationFloor()

  let finalDestOrigin: string | null = null
  if (nextSettings !== null) {
    const rawBuildBase = import.meta.env.VITE_API_BASE_URL
    const invalidBuildDefault =
      !nextSettings.apiBase &&
      typeof rawBuildBase === 'string' &&
      rawBuildBase.trim() !== '' &&
      !isValidApiBaseInput(rawBuildBase)
    if (!invalidBuildDefault) {
      finalDestOrigin = resolveEffectiveApiOrigin(nextSettings.apiBase)
    }
  } else if (preImportDest.ok) {
    finalDestOrigin = preImportDest.origin
  }

  const preImportGrantEffective =
    !revocationFloorActive &&
    preImportDest.ok &&
    currentPrefs.gpsConsent === 'granted' &&
    typeof currentPrefs.gpsConsentOrigin === 'string' &&
    currentPrefs.gpsConsentOrigin.trim() !== '' &&
    typeof currentPrefs.gpsConsentGrantId === 'string' &&
    currentPrefs.gpsConsentGrantId.trim() !== '' &&
    currentPrefs.gpsConsentOrigin === preImportDest.origin

  const existingGrantAuthorized =
    preImportGrantEffective &&
    finalDestOrigin !== null &&
    currentPrefs.gpsConsentOrigin === finalDestOrigin

  let finalGpsConsent: UserPrefs['gpsConsent']
  if (coerced.gpsConsent === 'granted') {
    // Only preserve an already-effective local grant for the exact same strictly resolved origin.
    finalGpsConsent = existingGrantAuthorized ? 'granted' : 'denied'
  } else {
    finalGpsConsent =
      coerced.onboardingCompleted && coerced.gpsConsent === 'pending'
        ? 'denied'
        : coerced.gpsConsent
  }

  const finalOrigin =
    finalGpsConsent === 'granted' && finalDestOrigin ? finalDestOrigin : undefined
  const finalGrantId =
    finalGpsConsent === 'granted' && existingGrantAuthorized
      ? currentPrefs.gpsConsentGrantId
      : undefined
  const baseConsentRev =
    typeof currentPrefs.gpsConsentRev === 'number' && Number.isFinite(currentPrefs.gpsConsentRev)
      ? Math.floor(currentPrefs.gpsConsentRev)
      : 0
  const consentTransitioned =
    finalGpsConsent !== currentPrefs.gpsConsent ||
    finalOrigin !== currentPrefs.gpsConsentOrigin ||
    finalGrantId !== currentPrefs.gpsConsentGrantId

  return {
    ...coerced,
    gpsConsent: finalGpsConsent,
    gpsConsentOrigin: finalOrigin,
    gpsConsentGrantId: finalGrantId,
    gpsConsentRev: consentTransitioned ? baseConsentRev + 1 : baseConsentRev,
  }
}

export function validateV2BackupPayload(
  parsed: Record<string, unknown>,
  currentPrefs: UserPrefs,
  coercePrefs: (raw: unknown) => UserPrefs,
): ValidatedV2Backup | { ok: false; storageError?: boolean } {
  const rawPrefs = parsed.preferences
  if (!isPlainObject(rawPrefs)) return { ok: false }

  const prefRes = validateAndMergePrefsFields(rawPrefs, currentPrefs, coercePrefs, {
    allowLegacyStringFavStops: false,
  })
  if (!prefRes.ok) return { ok: false }
  const { coerced, knownPresentKeys } = prefRes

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
    const uiKeys = Object.keys(ui)
    if (uiKeys.length > 0 && uiKeys.every((k) => !KNOWN_UI_KEYS.has(k))) {
      return { ok: false }
    }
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
  } else if (rawPrefs.favStops !== undefined || rawPrefs.favRoutes !== undefined) {
    const existingFavsRes = readPersistedFavoritesStrict()
    if (!existingFavsRes.ok) return { ok: false, storageError: true }
    nextFavorites = mergePartialFavoritesCategories(
      existingFavsRes.favorites,
      rawPrefs.favStops !== undefined ? coerced.favStops : undefined,
      rawPrefs.favRoutes !== undefined ? coerced.favRoutes : undefined,
    )
  }

  let nextSettings: Settings | null = null
  if (parsed.settings !== undefined) {
    if (!isPlainObject(parsed.settings)) return { ok: false }
    const s = parsed.settings
    const sKeys = Object.keys(s)
    const knownSKeys = sKeys.filter((k) => KNOWN_SETTINGS_KEYS.has(k))
    if (sKeys.length > 0 && knownSKeys.length === 0) {
      return { ok: false }
    }
    if (s.apiBase !== undefined && !isValidApiBaseInput(s.apiBase)) {
      return { ok: false }
    }
    if (s.refreshInterval !== undefined && !isValidRefreshInterval(s.refreshInterval)) {
      return { ok: false }
    }
    if (s.autoLocate !== undefined && typeof s.autoLocate !== 'boolean') {
      return { ok: false }
    }
    if (knownSKeys.length > 0) {
      const existingSettingsRes = loadSettingsStrict()
      if (existingSettingsRes.status === 'error') {
        return { ok: false, storageError: true }
      }
      if (existingSettingsRes.status === 'invalid_api_base' && s.apiBase === undefined) {
        return { ok: false, storageError: true }
      }
      const existingSettings = existingSettingsRes.settings
      const nextApiBase =
        typeof s.apiBase === 'string' ? sanitizeApiBase(s.apiBase) : existingSettings.apiBase
      nextSettings = {
        apiBase: nextApiBase,
        refreshInterval:
          s.refreshInterval !== undefined
            ? clampRefreshInterval(s.refreshInterval)
            : existingSettings.refreshInterval,
        autoLocate: typeof s.autoLocate === 'boolean' ? s.autoLocate : existingSettings.autoLocate,
      }
    }
  }

  let announcements: PartialBackupAnnouncements | null = null
  if (parsed.announcements !== undefined) {
    if (!isPlainObject(parsed.announcements)) return { ok: false }
    const a = parsed.announcements
    const aKeys = Object.keys(a)
    const knownAKeys = aKeys.filter((k) => KNOWN_ANNOUNCEMENT_KEYS.has(k))
    if (aKeys.length > 0 && knownAKeys.length === 0) {
      return { ok: false }
    }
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
    // Stage ONLY explicitly supplied announcement fields; an empty {} carries zero effective updates.
    if (knownAKeys.length > 0) {
      const partial: PartialBackupAnnouncements = {}
      if (a.dismissedIds !== undefined) {
        partial.dismissedIds = a.dismissedIds as number[]
      }
      if (a.seenSingleIds !== undefined) {
        partial.seenSingleIds = a.seenSingleIds as number[]
      }
      if (a.lastSeenVersion !== undefined) {
        partial.lastSeenVersion = a.lastSeenVersion as string | null
      }
      announcements = partial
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

  const finalCoerced = finalizeBackupConsentPolicy(coerced, currentPrefs, nextSettings)

  return {
    ok: true,
    coerced: finalCoerced,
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

export function validateV1BackupPayload(
  parsed: Record<string, unknown>,
  currentPrefs: UserPrefs,
  coercePrefs: (raw: unknown) => UserPrefs,
): ValidatedV1Backup | { ok: false; storageError?: boolean } {
  if (parsed._schemaVersion !== undefined && parsed._schemaVersion !== 1) {
    return { ok: false }
  }
  if (!('pinnedStops' in parsed || 'favStops' in parsed || 'favRoutes' in parsed)) {
    return { ok: false }
  }

  const prefRes = validateAndMergePrefsFields(parsed, currentPrefs, coercePrefs, {
    allowLegacyStringFavStops: true,
    ignoreSchemaMetaKeys: true,
  })
  if (!prefRes.ok) return { ok: false }
  const { coerced } = prefRes

  let nextFavorites: Favorite[] | null = null
  if (parsed.favStops !== undefined || parsed.favRoutes !== undefined) {
    const existingFavsRes = readPersistedFavoritesStrict()
    if (!existingFavsRes.ok) return { ok: false, storageError: true }
    nextFavorites = mergePartialFavoritesCategories(
      existingFavsRes.favorites,
      parsed.favStops !== undefined ? coerced.favStops : undefined,
      parsed.favRoutes !== undefined ? coerced.favRoutes : undefined,
    )
  }

  const finalCoerced = finalizeBackupConsentPolicy(coerced, currentPrefs, null)

  return {
    ok: true,
    coerced: finalCoerced,
    nextFavorites,
  }
}
