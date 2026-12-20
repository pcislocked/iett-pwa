import { useState, useEffect, useRef, useContext, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { QueryClientContext } from '@tanstack/react-query'
import { ensureCurrentVersionStored } from '@/hooks/useVersionBanner'
import { resetDismissedPwaAnnouncements } from '@/hooks/usePwaAnnouncements'
import {
  type Settings,
  SETTINGS_KEY,
  REFRESH_INTERVAL_MIN,
  REFRESH_INTERVAL_MAX,
  clampRefreshInterval,
  getBuildConfiguredApiBase,
  isValidApiBaseInput,
  loadSettings,
  loadSettingsStrict,
  resolveEffectiveApiOrigin,
  sanitizeApiBase,
  saveSettings,
} from '@/utils/settings'
import {
  readRawPersistedPrefsStrict,
  reconcileRemoteResetState,
  useUserPrefs,
  type ConsentMutationGuard,
  type StopMapSplitMode,
} from '@/hooks/useUserPrefs'
import { clearAracSession } from '@/api/aracSession'
import { useModalFocusTrap } from '@/hooks/useModalFocusTrap'
import CompactBackButton from '@/components/CompactBackButton'
import ArrivalDensityPicker from '@/components/ArrivalDensityPicker'
import MockLocationPicker from '@/components/MockLocationPicker'
import { useTranslation } from 'react-i18next'
import { useTheme, type Theme } from '@/hooks/useTheme'
import { DEFAULT_MOCK_LOCATION } from '@/hooks/useLocationManager'
import LocationConsentModal from '@/components/LocationConsentModal'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'
import AppLogo from '@/components/AppLogo'
import { useMapTiles } from '@/hooks/useMapTiles'
import { triggerHaptic } from '@/utils/haptics'
import { nukeAllAppData } from '@/utils/nukeAppData'
import { subscribeAppReset, subscribeStorageChange } from '@/utils/appResetBus'
import { useIsExitingRoute } from '@/utils/routeTransitionContext'
import {
  SETTINGS_RETURN_SECTION_KEY,
  SETTINGS_SCROLL_Y_KEY,
  navigateBackFromSettingsSubmenu,
  parseSettingsSection,
  rememberSettingsReturnContext,
  type SettingsSection,
} from '@/utils/settingsNav'

const NEARBY_RADIUS_MIN = 100
const NEARBY_RADIUS_MAX = 3000
const NEARBY_MAX_MIN = 5
const NEARBY_MAX_MAX = 50

function findScrollContainer(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null
  while (node && node !== document.body && node !== document.documentElement) {
    if (
      node.hasAttribute('data-route-scroller') ||
      node.classList.contains('overflow-y-auto') ||
      node.classList.contains('overflow-y-scroll')
    ) {
      return node
    }
    const oy = window.getComputedStyle(node).overflowY
    if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') return node
    node = node.parentElement
  }
  return null
}

function ThemeSwitcher({ hapticFeedback = true }: { hapticFeedback?: boolean }) {
  const { theme, setTheme } = useTheme()
  const { t } = useTranslation()
  const options: { value: Theme; label: string }[] = [
    { value: 'dark',   label: t('settings.themes.dark', { defaultValue: 'Koyu' }) },
    { value: 'amoled', label: t('settings.themes.amoled', { defaultValue: 'AMOLED' }) },
    { value: 'light',  label: t('settings.themes.light', { defaultValue: 'Açık' }) },
  ]
  return (
    <fieldset style={{ border: 'none', padding: 0 }}>
      <legend id="theme-group-label" style={{ fontSize: 14, color: 'var(--color-text-2)', marginBottom: 8, display: 'block' }}>
        {t('settings.theme', { defaultValue: 'Tema' })}
      </legend>
      <div role="group" aria-labelledby="theme-group-label" style={{ display: 'flex', gap: 8 }}>
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => {
              triggerHaptic('selection', hapticFeedback)
              setTheme(opt.value)
            }}
            aria-pressed={theme === opt.value}
            style={{
              flex: 1, padding: '8px 14px', borderRadius: 8,
              border: `1px solid ${theme === opt.value ? 'var(--color-brand)' : 'var(--color-border)'}`,
              background: theme === opt.value ? 'var(--color-brand)' : 'transparent',
              color: theme === opt.value ? '#000' : 'var(--color-text-2)',
              fontWeight: theme === opt.value ? 700 : 500,
              cursor: 'pointer', fontSize: 13,
              transition: 'all 0.15s',
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function NukeConfirmModal({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation()
  const cancelBtnRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)

  useModalFocusTrap(dialogRef, true, {
    initialFocusRef: cancelBtnRef,
    onEscape: onCancel,
  })

  const modal = (
    <div
      data-dpad-escape-trap="true"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm px-4"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="nuke-confirm-title"
        data-testid="nuke-confirm-modal"
        className="bg-surface-card border border-red-500/40 rounded-2xl w-full max-w-sm max-h-[90vh] overflow-y-auto p-5 flex flex-col gap-4 shadow-2xl focus:outline-none"
      >
        <div className="flex items-center gap-2.5 text-red-700 dark:text-red-400">
          <span className="text-xl" aria-hidden="true">⚠️</span>
          <h2 id="nuke-confirm-title" className="text-base font-bold">
            {t('settings.nukeConfirmTitle')}
          </h2>
        </div>
        <p className="text-xs text-text-secondary leading-relaxed">
          {t('settings.nukeConfirmDesc')}
        </p>
        <div className="flex gap-2">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="flex-1 py-2.5 rounded-xl text-xs font-semibold bg-surface-muted hover:bg-surface-border text-text-primary transition-colors"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            data-testid="nuke-confirm-btn"
            onClick={onConfirm}
            className="flex-1 py-2.5 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-500 text-white transition-colors"
          >
            {t('settings.nukeConfirmBtn')}
          </button>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
}

function SettingsMenuRow({
  testId,
  icon,
  iconClass,
  title,
  subtitle,
  value,
  onClick,
}: {
  testId: string
  icon: React.ReactNode
  iconClass: string
  title: string
  subtitle: string
  value?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-surface-muted/50 active:bg-surface-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
    >
      <span
        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${iconClass}`}
        aria-hidden="true"
      >
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-text-primary truncate">{title}</span>
          {value && (
            <span className="text-xs text-text-muted font-medium shrink-0">{value}</span>
          )}
        </div>
        <p className="text-xs text-text-muted truncate mt-0.5">{subtitle}</p>
      </div>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        className="w-4 h-4 shrink-0 text-text-muted"
        aria-hidden="true"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
      </svg>
    </button>
  )
}

const LANGUAGES = [
  { code: 'tr', native: 'Türkçe' },
  { code: 'en', native: 'English' },
  { code: 'ku', native: 'Kürtçe' },
] as const

export default function SettingsPage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const activeSection = parseSettingsSection(searchParams.get('section'))
  const isExitingRoute = useIsExitingRoute()
  const queryClient = useContext(QueryClientContext)
  const { theme } = useTheme()

  const [initialStrictSettings] = useState(() => loadSettingsStrict())
  const [settings, setSettings] = useState<Settings>(() =>
    initialStrictSettings.status === 'error' ? loadSettings() : initialStrictSettings.settings,
  )
  const [apiBaseDraft, setApiBaseDraft] = useState<string>(() =>
    initialStrictSettings.status === 'invalid_api_base'
      ? initialStrictSettings.rawApiBase
      : settings.apiBase,
  )
  const [apiBaseError, setApiBaseError] = useState(
    () => initialStrictSettings.status === 'invalid_api_base',
  )
  const [refreshDraft, setRefreshDraft] = useState<string>(() => String(settings.refreshInterval))
  const [saved, setSaved] = useState(false)
  const savedBadgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const langRadioRefs = useRef<Array<HTMLInputElement | null>>([])
  const {
    prefs,
    setNearbySettings,
    exportAllData,
    importAllData,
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
    setPageTransitions,
    setMapColorFilter,
  } = useUserPrefs()
  const [nearbyRadiusDraft, setNearbyRadiusDraft] = useState<string>(() => String(prefs.nearbyRadius))
  const [nearbyRadiusError, setNearbyRadiusError] = useState(false)
  const [nearbyMaxDraft, setNearbyMaxDraft] = useState<string>(() => String(prefs.nearbyMax))
  const [nearbyMaxError, setNearbyMaxError] = useState(false)
  const { satellite, setSatelliteMode } = useMapTiles()
  const pageRef = useRef<HTMLDivElement>(null)
  const subHeadingRef = useRef<HTMLHeadingElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const importAbortRef = useRef<AbortController | null>(null)
  const busyOpRef = useRef<'idle' | 'import' | 'nuke'>('idle')
  const [importStatus, setImportStatus] = useState<'idle' | 'ok' | 'err'>('idle')
  const [importNotice, setImportNotice] = useState<string | null>(null)
  const [showConsentModal, setShowConsentModal] = useState(false)
  const [gpsPersistWarning, setGpsPersistWarning] = useState<string | null>(null)
  const [settingsSaveError, setSettingsSaveError] = useState<string | null>(null)
  const [nukeError, setNukeError] = useState<string | null>(null)
  const [showWelcomeModal, setShowWelcomeModal] = useState(false)
  const [showNukeConfirm, setShowNukeConfirm] = useState(false)
  const [resetAnnouncementsOk, setResetAnnouncementsOk] = useState(false)
  const resetAnnouncementsTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const revokeGpsConsent = useCallback(
    (options?: {
      completeOnboarding?: boolean
      reloadOnSuccess?: boolean
      guard?: ConsentMutationGuard
    }): boolean => {
      const persisted = options?.completeOnboarding
        ? completeOnboardingWithConsent('denied', options.guard)
        : setGpsConsent('denied', options?.guard)
      if (!persisted) {
        if (reloadTimer.current) {
          clearTimeout(reloadTimer.current)
          reloadTimer.current = null
        }
        setGpsPersistWarning(
          t('settings.gpsRevokePersistFailed', {
            defaultValue:
              'Konum izni bu oturum için iptal edildi ancak tarayıcı depolamasına kaydedilemedi. Sayfayı yenilemeden önce depolama alanı açın veya uygulama verilerini sıfırlayın.',
          }),
        )
        return false
      }
      setGpsPersistWarning(null)
      if (options?.reloadOnSuccess) {
        if (reloadTimer.current) clearTimeout(reloadTimer.current)
        reloadTimer.current = setTimeout(() => window.location.reload(), 100)
      }
      return true
    },
    [completeOnboardingWithConsent, setGpsConsent, t],
  )

  useEffect(() => {
    setNearbyRadiusDraft((prev) => {
      const parsed = Number(prev)
      return Number.isFinite(parsed) && parsed === prefs.nearbyRadius ? prev : String(prefs.nearbyRadius)
    })
  }, [prefs.nearbyRadius])

  useEffect(() => {
    setNearbyMaxDraft((prev) => {
      const parsed = Number(prev)
      return Number.isFinite(parsed) && parsed === prefs.nearbyMax ? prev : String(prefs.nearbyMax)
    })
  }, [prefs.nearbyMax])

  // Manage focus & scroll position when entering/leaving Settings sub-menus.
  // Never consume return context inside an exiting animated route subtree.
  useEffect(() => {
    if (isExitingRoute || pageRef.current?.closest('[data-dpad-exiting="true"]')) return
    if (activeSection) {
      subHeadingRef.current?.focus()
      return
    }
    try {
      const returnSection = sessionStorage.getItem(SETTINGS_RETURN_SECTION_KEY)
      if (returnSection) {
        sessionStorage.removeItem(SETTINGS_RETURN_SECTION_KEY)
        const target = pageRef.current?.querySelector<HTMLButtonElement>(
          `[data-testid="settings-nav-${returnSection}"]`,
        )
        target?.focus()
      }
      const savedScroll = sessionStorage.getItem(SETTINGS_SCROLL_Y_KEY)
      if (savedScroll !== null) {
        sessionStorage.removeItem(SETTINGS_SCROLL_Y_KEY)
        const y = Number(savedScroll)
        if (Number.isFinite(y) && y >= 0) {
          const scroller = findScrollContainer(pageRef.current)
          if (scroller) {
            scroller.scrollTop = y
          }
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, [activeSection, isExitingRoute])

  useEffect(() => {
    return () => {
      if (resetAnnouncementsTimer.current) clearTimeout(resetAnnouncementsTimer.current)
    }
  }, [])

  const handleResetHiddenAnnouncements = () => {
    triggerHaptic('success', prefs.hapticFeedback)
    resetDismissedPwaAnnouncements()
    setResetAnnouncementsOk(true)
    if (resetAnnouncementsTimer.current) clearTimeout(resetAnnouncementsTimer.current)
    resetAnnouncementsTimer.current = setTimeout(() => {
      setResetAnnouncementsOk(false)
    }, 2500)
  }

  const isMounted = useRef(true)

  const handleNukeEverything = async () => {
    if (busyOpRef.current === 'nuke') return
    busyOpRef.current = 'nuke'
    importAbortRef.current?.abort()
    importAbortRef.current = null
    if (reloadTimer.current) {
      clearTimeout(reloadTimer.current)
      reloadTimer.current = null
    }
    if (statusTimer.current) {
      clearTimeout(statusTimer.current)
      statusTimer.current = null
    }
    setShowNukeConfirm(false)
    setNukeError(null)
    let nukeResult: { ok: boolean; remainingKeys: string[] }
    try {
      nukeResult = await nukeAllAppData(queryClient)
    } catch {
      nukeResult = { ok: false, remainingKeys: ['unexpected'] }
    }
    if (!isMounted.current) return
    if (!nukeResult.ok) {
      busyOpRef.current = 'idle'
      setNukeError(
        t('settings.nukeFailed', {
          defaultValue:
            'Bazı uygulama verileri silinemedi. Lütfen tekrar deneyin veya tarayıcı site verilerini manuel olarak temizleyin.',
        }),
      )
      return
    }
    window.location.replace('/')
  }

  const isWakeLockSupported = typeof navigator !== 'undefined' && 'wakeLock' in navigator
  const isHapticsSupported = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'

  const lastSavedRef = useRef<string>(JSON.stringify(settings))
  const apiBaseDirtyRef = useRef(false)
  const refreshDirtyRef = useRef(false)

  const syncFromStorageWithoutPersist = useCallback((isFullReset: boolean) => {
    const strictFresh = loadSettingsStrict()
    const fresh = strictFresh.status === 'error' ? loadSettings() : strictFresh.settings
    lastSavedRef.current = JSON.stringify(fresh)
    apiBaseDirtyRef.current = false
    refreshDirtyRef.current = false
    setSettings(fresh)
    setApiBaseDraft(
      strictFresh.status === 'invalid_api_base' ? strictFresh.rawApiBase : fresh.apiBase,
    )
    setApiBaseError(strictFresh.status === 'invalid_api_base')
    setRefreshDraft(String(fresh.refreshInterval))
    setSaved(false)
    setSettingsSaveError(null)
    if (savedBadgeTimer.current) {
      clearTimeout(savedBadgeTimer.current)
      savedBadgeTimer.current = null
    }
    if (isFullReset) {
      importAbortRef.current?.abort()
      importAbortRef.current = null
      if (reloadTimer.current) {
        clearTimeout(reloadTimer.current)
        reloadTimer.current = null
      }
      if (statusTimer.current) {
        clearTimeout(statusTimer.current)
        statusTimer.current = null
      }
      setNearbyRadiusError(false)
      setNearbyMaxError(false)
      setShowConsentModal(false)
      setGpsPersistWarning(null)
      setNukeError(null)
      setShowWelcomeModal(false)
      setShowNukeConfirm(false)
    }
  }, [])

  // Synchronize settings & drafts across cross-tab resets and storage edits without persisting back
  useEffect(() => {
    const unsubReset = subscribeAppReset(() => {
      syncFromStorageWithoutPersist(true)
    })
    const unsubStorage = subscribeStorageChange((e) => {
      if (e.key === null) {
        syncFromStorageWithoutPersist(true)
      } else if (e.key === SETTINGS_KEY) {
        syncFromStorageWithoutPersist(false)
      }
    })
    return () => {
      unsubReset()
      unsubStorage()
    }
  }, [syncFromStorageWithoutPersist])

  // Clean up timers & abort pending imports on unmount so stale updates never fire after navigation
  useEffect(() => {
    ensureCurrentVersionStored()
    isMounted.current = true
    return () => {
      isMounted.current = false
      importAbortRef.current?.abort()
      importAbortRef.current = null
      if (reloadTimer.current) clearTimeout(reloadTimer.current)
      if (statusTimer.current) clearTimeout(statusTimer.current)
      if (savedBadgeTimer.current) clearTimeout(savedBadgeTimer.current)
    }
  }, [])

  // Merge single-field commits onto fresh strict settings so another tab's deleted
  // API endpoint is never resurrected and transient read failures never overwrite settings.
  const commitSettingsPatch = useCallback(
    (partial: Partial<Settings>) => {
      const remoteState = reconcileRemoteResetState()
      if (remoteState === 'reset') {
        syncFromStorageWithoutPersist(true)
        return
      }
      if (remoteState === 'error') {
        setSaved(false)
        setSettingsSaveError(
          t('settings.saveFailed', {
            defaultValue:
              'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
          }),
        )
        return
      }
      const strictBase = loadSettingsStrict()
      if (strictBase.status === 'error') {
        setSaved(false)
        setSettingsSaveError(
          t('settings.saveFailed', {
            defaultValue:
              'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
          }),
        )
        return
      }
      const recoveringInvalidApiBase = strictBase.status === 'invalid_api_base'
      if (
        recoveringInvalidApiBase &&
        (partial.apiBase === undefined || !isValidApiBaseInput(partial.apiBase))
      ) {
        // Never silently overwrite a malformed persisted apiBase while editing unrelated fields;
        // require an explicit validated replacement in the Server Address field.
        setApiBaseError(true)
        setSaved(false)
        setSettingsSaveError(
          t('settings.saveFailed', {
            defaultValue:
              'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
          }),
        )
        return
      }
      const base = strictBase.settings
      const next: Settings = {
        ...base,
        ...partial,
        apiBase: sanitizeApiBase(partial.apiBase !== undefined ? partial.apiBase : base.apiBase),
        refreshInterval: clampRefreshInterval(
          partial.refreshInterval !== undefined ? partial.refreshInterval : base.refreshInterval,
        ),
        autoLocate: partial.autoLocate !== undefined ? Boolean(partial.autoLocate) : base.autoLocate,
      }
      const serialized = JSON.stringify(next)
      if (
        !recoveringInvalidApiBase &&
        serialized === lastSavedRef.current &&
        serialized === JSON.stringify(base)
      ) {
        setSettings(next)
        return
      }
      const originChanged =
        recoveringInvalidApiBase ||
        resolveEffectiveApiOrigin(next.apiBase) !== resolveEffectiveApiOrigin(base.apiBase)
      if (originChanged) {
        // Check LIVE persisted preferences (not stale rendered state) BEFORE persisting the
        // new endpoint. Switching API origin must durably revoke any granted or pending
        // (legacy-migratable) GPS authorization first; if denial cannot be persisted, reject
        // the endpoint change so GPS authorization is never silently transferred.
        const livePrefsRes = readRawPersistedPrefsStrict()
        if (livePrefsRes.status === 'error') {
          if (savedBadgeTimer.current) {
            clearTimeout(savedBadgeTimer.current)
            savedBadgeTimer.current = null
          }
          setSaved(false)
          setSettingsSaveError(
            t('settings.saveFailed', {
              defaultValue:
                'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
            }),
          )
          return
        }
        const alreadyDurablyDenied =
          livePrefsRes.status === 'ok' &&
          livePrefsRes.prefs.gpsConsent === 'denied' &&
          livePrefsRes.prefs.gpsConsentOrigin === undefined &&
          livePrefsRes.prefs.gpsConsentGrantId === undefined
        if (!alreadyDurablyDenied) {
          const deniedPersisted = setGpsConsent('denied')
          if (!deniedPersisted) {
            if (savedBadgeTimer.current) {
              clearTimeout(savedBadgeTimer.current)
              savedBadgeTimer.current = null
            }
            setSaved(false)
            setSettingsSaveError(
              t('settings.saveFailed', {
                defaultValue:
                  'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
              }),
            )
            return
          }
        }
      }
      const persisted = saveSettings(next)
      if (!persisted) {
        if (savedBadgeTimer.current) {
          clearTimeout(savedBadgeTimer.current)
          savedBadgeTimer.current = null
        }
        setSaved(false)
        setSettingsSaveError(
          t('settings.saveFailed', {
            defaultValue:
              'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
          }),
        )
        return
      }
      if (originChanged) {
        // Invalidate vehicle sessions bound to the previous API origin
        clearAracSession()
      }
      lastSavedRef.current = serialized
      setSettingsSaveError(null)
      setSettings(next)
      setSaved(true)
      if (savedBadgeTimer.current) clearTimeout(savedBadgeTimer.current)
      savedBadgeTimer.current = setTimeout(() => {
        savedBadgeTimer.current = null
        setSaved(false)
      }, 1500)
    },
    [setGpsConsent, syncFromStorageWithoutPersist, t],
  )

  const commitApiBaseDraft = useCallback(() => {
    const remoteState = reconcileRemoteResetState()
    if (remoteState === 'reset') {
      syncFromStorageWithoutPersist(true)
      return
    }
    if (remoteState === 'error') {
      setSaved(false)
      setSettingsSaveError(
        t('settings.saveFailed', {
          defaultValue:
            'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
        }),
      )
      return
    }
    const strictFresh = loadSettingsStrict()
    if (strictFresh.status === 'error') {
      if (apiBaseDirtyRef.current) {
        setSaved(false)
        setSettingsSaveError(
          t('settings.saveFailed', {
            defaultValue:
              'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
          }),
        )
      }
      return
    }
    const fresh = strictFresh.settings
    const hasInvalidPersistedEndpoint = strictFresh.status === 'invalid_api_base'
    // Blurring an unedited field must NEVER resurrect a remotely deleted or updated endpoint.
    if (!apiBaseDirtyRef.current) {
      const displayEndpoint = hasInvalidPersistedEndpoint ? strictFresh.rawApiBase : fresh.apiBase
      if (displayEndpoint !== apiBaseDraft) {
        setApiBaseDraft(displayEndpoint)
        setSettings(fresh)
        lastSavedRef.current = JSON.stringify(fresh)
      }
      setApiBaseError(hasInvalidPersistedEndpoint)
      return
    }
    if (!isValidApiBaseInput(apiBaseDraft)) {
      setApiBaseError(true)
      setSaved(false)
      return
    }
    const sanitized = sanitizeApiBase(apiBaseDraft)
    apiBaseDirtyRef.current = false
    setApiBaseError(false)
    setApiBaseDraft(sanitized)
    if (hasInvalidPersistedEndpoint || sanitized !== fresh.apiBase) {
      commitSettingsPatch({ apiBase: sanitized })
    }
  }, [apiBaseDraft, commitSettingsPatch, syncFromStorageWithoutPersist, t])

  const commitRefreshDraft = useCallback(() => {
    const remoteState = reconcileRemoteResetState()
    if (remoteState === 'reset') {
      syncFromStorageWithoutPersist(true)
      return
    }
    if (remoteState === 'error') {
      setSaved(false)
      setSettingsSaveError(
        t('settings.saveFailed', {
          defaultValue:
            'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
        }),
      )
      return
    }
    const strictBase = loadSettingsStrict()
    if (strictBase.status === 'error') {
      if (refreshDirtyRef.current) {
        setSaved(false)
        setSettingsSaveError(
          t('settings.saveFailed', {
            defaultValue:
              'Ayarlar tarayıcı depolamasına kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
          }),
        )
      }
      return
    }
    const base = strictBase.settings
    if (!refreshDirtyRef.current) {
      if (String(base.refreshInterval) !== refreshDraft) {
        setRefreshDraft(String(base.refreshInterval))
        setSettings(base)
        lastSavedRef.current = JSON.stringify(base)
      }
      return
    }
    const clamped = clampRefreshInterval(
      refreshDraft.trim() === '' ? base.refreshInterval : refreshDraft,
    )
    refreshDirtyRef.current = false
    setRefreshDraft(String(clamped))
    if (clamped !== base.refreshInterval) {
      commitSettingsPatch({ refreshInterval: clamped })
    }
  }, [refreshDraft, commitSettingsPatch, syncFromStorageWithoutPersist, t])

  const selectLanguage = useCallback(
    (code: (typeof LANGUAGES)[number]['code']) => {
      triggerHaptic('selection', prefs.hapticFeedback)
      void i18n.changeLanguage(code)
      document.documentElement.lang = code
    },
    [i18n, prefs.hapticFeedback],
  )

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || busyOpRef.current !== 'idle') return

    busyOpRef.current = 'import'
    importAbortRef.current?.abort()
    const controller = new AbortController()
    importAbortRef.current = controller

    try {
      const res = await importAllData(file, { signal: controller.signal })
      if (controller.signal.aborted || !isMounted.current || res.cancelled) return
      if (reloadTimer.current) {
        clearTimeout(reloadTimer.current)
        reloadTimer.current = null
      }
      if (statusTimer.current) {
        clearTimeout(statusTimer.current)
        statusTimer.current = null
      }
      if (res.success) {
        triggerHaptic('success', prefs.hapticFeedback)
        setImportStatus('ok')
        if (res.versionNotice) setImportNotice(res.versionNotice)
        reloadTimer.current = setTimeout(() => { window.location.reload() }, 1000)
      } else {
        triggerHaptic('warning', prefs.hapticFeedback)
        setImportStatus('err')
        if (res.error) setImportNotice(res.error)
        statusTimer.current = setTimeout(() => { setImportStatus('idle'); setImportNotice(null) }, 3000)
      }
    } catch {
      if (controller.signal.aborted || !isMounted.current) return
      if (statusTimer.current) {
        clearTimeout(statusTimer.current)
        statusTimer.current = null
      }
      triggerHaptic('warning', prefs.hapticFeedback)
      setImportStatus('err')
      statusTimer.current = setTimeout(() => { setImportStatus('idle'); setImportNotice(null) }, 3000)
    } finally {
      if (importAbortRef.current === controller) {
        importAbortRef.current = null
      }
      if (busyOpRef.current === 'import') {
        busyOpRef.current = 'idle'
      }
    }
  }

  const openSection = (section: SettingsSection) => {
    triggerHaptic('selection', prefs.hapticFeedback)
    const scroller = findScrollContainer(pageRef.current)
    rememberSettingsReturnContext(section, scroller?.scrollTop ?? 0)
    navigate(`/settings?section=${section}`, { state: { fromSettingsRoot: true } })
  }

  const handleSubBack = () => {
    triggerHaptic('selection', prefs.hapticFeedback)
    navigateBackFromSettingsSubmenu(navigate, location)
  }

  const activeLangCode = (i18n.language || 'tr').split('-')[0]
  const activeLangLabel =
    LANGUAGES.find((l) => l.code === activeLangCode)?.native ?? 'Türkçe'

  const themeLabel =
    theme === 'amoled'
      ? t('settings.themes.amoled', { defaultValue: 'AMOLED' })
      : theme === 'light'
        ? t('settings.themes.light', { defaultValue: 'Açık' })
        : t('settings.themes.dark', { defaultValue: 'Koyu' })

  const gpsShortBadge =
    prefs.gpsConsent === 'granted'
      ? t('settings.gpsBadgeLive')
      : t('settings.gpsBadgeMock')

  const sectionTitleMap: Record<SettingsSection, string> = {
    language: t('settings.menuLanguage'),
    appearance: t('settings.menuAppearance'),
    stop: t('settings.menuStop'),
    map: t('settings.menuMapGps'),
    advanced: t('settings.menuAdvanced'),
  }

  return (
    <div ref={pageRef} className="page-container px-4 py-6 pb-8 flex flex-col gap-5">
      {/* ── Header ───────────────────────────────────────────────────────── */}
      {activeSection ? (
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="settings-sub-back-btn"
            onClick={handleSubBack}
            aria-label={t('nav.back', { defaultValue: 'Geri' })}
            className="shrink-0 w-9 h-9 -ml-1.5 flex items-center justify-center rounded-full text-text-secondary hover:text-text-primary hover:bg-surface-muted transition-colors"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              className="w-5 h-5"
              aria-hidden="true"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
            </svg>
          </button>
          <h1
            ref={subHeadingRef}
            tabIndex={-1}
            data-testid="settings-sub-heading"
            className="text-xl font-bold truncate focus:outline-none"
          >
            {sectionTitleMap[activeSection]}
          </h1>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <CompactBackButton testId="settings-back-btn" />
          <h1 className="text-xl font-bold">{t('nav.settings', { defaultValue: 'Ayarlar' })}</h1>
        </div>
      )}

      {gpsPersistWarning && (
        <div
          role="alert"
          data-testid="gps-persist-warning"
          className="px-3 py-2.5 rounded-xl text-xs font-medium bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700/50 flex flex-col gap-2"
        >
          <p>{gpsPersistWarning}</p>
          <button
            type="button"
            data-testid="gps-persist-retry-btn"
            onClick={() => {
              revokeGpsConsent({
                completeOnboarding: prefs.onboardingCompleted,
                reloadOnSuccess: activeSection === 'map',
              })
            }}
            className="self-start px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-900 text-amber-50 hover:bg-amber-800 dark:bg-amber-500/20 dark:text-amber-100 dark:hover:bg-amber-500/30 border border-amber-700/40 transition-colors cursor-pointer"
          >
            {t('common.retry', { defaultValue: 'Tekrar Dene' })}
          </button>
        </div>
      )}

      {/* ── Root Menu (Telegram-style categorized sub-menus) ─────────────── */}
      {!activeSection && (
        <>
          <nav
            aria-label={t('nav.settings', { defaultValue: 'Ayarlar' })}
            data-testid="settings-menu"
            className="bg-surface-card border border-surface-border rounded-2xl overflow-hidden divide-y divide-surface-border"
          >
            <SettingsMenuRow
              testId="settings-nav-language"
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9 9 0 100-18 9 9 0 000 18z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3.6 9h16.8M3.6 15h16.8M12 3a13.5 13.5 0 010 18M12 3a13.5 13.5 0 000 18" />
                </svg>
              }
              iconClass="bg-sky-500/15 text-sky-400 border-sky-500/20"
              title={t('settings.menuLanguage')}
              subtitle={t('settings.menuLanguageSub')}
              value={activeLangLabel}
              onClick={() => openSection('language')}
            />

            <SettingsMenuRow
              testId="settings-nav-appearance"
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.098 19.902a3.75 3.75 0 005.304 0l6.401-6.402M6.75 21A3.75 3.75 0 013 17.25V4.125C3 3.504 3.504 3 4.125 3h5.25c.621 0 1.125.504 1.125 1.125v4.072M6.75 21a3.75 3.75 0 003.75-3.75V8.197M6.75 21h13.125c.621 0 1.125-.504 1.125-1.125v-5.25c0-.621-.504-1.125-1.125-1.125h-4.072M10.5 8.197l2.88-2.88c.438-.439 1.15-.439 1.59 0l3.712 3.713c.44.44.44 1.152 0 1.59l-2.879 2.88M6.75 17.25h.008v.008H6.75v-.008z" />
                </svg>
              }
              iconClass="bg-indigo-500/15 text-indigo-400 border-indigo-500/20"
              title={t('settings.menuAppearance')}
              subtitle={t('settings.menuAppearanceSub')}
              value={themeLabel}
              onClick={() => openSection('appearance')}
            />

            <SettingsMenuRow
              testId="settings-nav-stop"
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              }
              iconClass="bg-amber-500/15 text-amber-400 border-amber-500/20"
              title={t('settings.menuStop')}
              subtitle={t('settings.menuStopSub')}
              onClick={() => openSection('stop')}
            />

            <SettingsMenuRow
              testId="settings-nav-map"
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
                </svg>
              }
              iconClass="bg-emerald-500/15 text-emerald-400 border-emerald-500/20"
              title={t('settings.menuMapGps')}
              subtitle={t('settings.menuMapGpsSub')}
              value={gpsShortBadge}
              onClick={() => openSection('map')}
            />

            <SettingsMenuRow
              testId="settings-nav-advanced"
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75" />
                </svg>
              }
              iconClass="bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/25"
              title={t('settings.menuAdvanced')}
              subtitle={t('settings.menuAdvancedSub')}
              onClick={() => openSection('advanced')}
            />
          </nav>

          {/* ── Centered About Footer (outside cards) ─────────────────────── */}
          <footer
            data-testid="settings-about-footer"
            className="mt-4 pt-3 px-4 flex flex-col items-center text-center gap-2.5 text-xs text-text-muted"
          >
            <AppLogo className="w-8 h-8" />
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-text-primary tracking-tight">iett-pwa</span>
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-surface-muted text-text-secondary">
                v{__APP_VERSION__}
              </span>
            </div>
            <p className="text-text-secondary leading-relaxed max-w-xs">
              {t('settings.aboutDesc', { defaultValue: 'İstanbul otobüs hatlarını gerçek zamanlı takip etmek için açık kaynaklı PWA.' })}
            </p>
            <div className="flex flex-col items-center gap-1 text-[11px] text-text-muted max-w-sm leading-relaxed">
              <p>
                {t('settings.dataSource', { defaultValue: 'Veri kaynağı: İETT / İBB açık API' })} ·{' '}
                {t('settings.backendSource', { defaultValue: 'Arka uç: iett-middle (FastAPI)' })}
              </p>
              <a
                href="https://data.ibb.gov.tr/license"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-brand-400 underline decoration-slate-600 underline-offset-2 text-[10px]"
              >
                {t('settings.licenseInfo', { defaultValue: 'Atıf 4.0 Uluslararası (CC BY 4.0) kapsamında lisanslanan kamu sektörü bilgilerini içerir.' })}
              </a>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 pt-1.5">
              <a
                href="https://pcislocked.net/kvkk#iett-pwa"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-brand-700 hover:text-brand-800 dark:text-brand-400 dark:hover:text-brand-300 transition-colors underline decoration-brand-500/40 underline-offset-2"
              >
                🔒 {t('settings.privacyPolicy')}
              </a>
              <a
                href="https://github.com/pcislocked/iett-pwa"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-brand-700 hover:text-brand-800 dark:text-brand-400 dark:hover:text-brand-300 transition-colors"
              >
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 fill-current" aria-hidden="true">
                  <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38
                    0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13
                    -.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66
                    .07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15
                    -.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0
                    1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82
                    1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01
                    1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/>
                </svg>
                GitHub
              </a>
              <Link
                to="/changelog"
                data-testid="settings-changelog-link"
                className="inline-flex items-center gap-1 text-brand-700 hover:text-brand-800 dark:text-brand-400 dark:hover:text-brand-300 transition-colors"
              >
                📋 {t('settings.changelog', { defaultValue: 'Sürüm Geçmişi' })}
              </Link>
            </div>
          </footer>
        </>
      )}

      {/* ── Sub-menu 1: Language ─────────────────────────────────────────── */}
      {activeSection === 'language' && (
        <fieldset
          role="radiogroup"
          aria-label={t('settings.language', { defaultValue: 'Dil / Language' })}
          className="bg-surface-card border border-surface-border rounded-2xl overflow-hidden divide-y divide-surface-border"
        >
          <legend className="sr-only">
            {t('settings.language', { defaultValue: 'Dil / Language' })}
          </legend>
          {LANGUAGES.map((lang, idx) => {
            const active = activeLangCode === lang.code
            return (
              <label
                key={lang.code}
                data-testid={`lang-option-${lang.code}`}
                className="w-full flex items-center justify-between px-4 py-3.5 text-left hover:bg-surface-muted/50 transition-colors cursor-pointer focus-within:ring-2 focus-within:ring-inset focus-within:ring-amber-400"
              >
                <input
                  ref={(el) => {
                    langRadioRefs.current[idx] = el
                  }}
                  type="radio"
                  name="iett-app-language"
                  value={lang.code}
                  checked={active}
                  onChange={() => selectLanguage(lang.code)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                      e.preventDefault()
                      const nextIdx = (idx + 1) % LANGUAGES.length
                      selectLanguage(LANGUAGES[nextIdx].code)
                      langRadioRefs.current[nextIdx]?.focus()
                    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                      e.preventDefault()
                      const prevIdx = (idx - 1 + LANGUAGES.length) % LANGUAGES.length
                      selectLanguage(LANGUAGES[prevIdx].code)
                      langRadioRefs.current[prevIdx]?.focus()
                    } else if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      selectLanguage(lang.code)
                    }
                  }}
                  className="sr-only"
                />
                <span className={`text-sm ${active ? 'font-semibold text-brand-700 dark:text-brand-400' : 'text-text-primary'}`}>
                  {lang.native}
                </span>
                {active && (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.5}
                    className="w-4 h-4 text-brand-700 dark:text-brand-400 shrink-0"
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                )}
              </label>
            )
          })}
        </fieldset>
      )}

      {/* ── Sub-menu 2: Appearance & Interaction ─────────────────────────── */}
      {activeSection === 'appearance' && (
        <>
          <section className="card rounded-2xl flex flex-col gap-4" aria-labelledby="sub-appearance-theme">
            <h2 id="sub-appearance-theme" className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.menuAppearance')}
            </h2>

            <ThemeSwitcher hapticFeedback={prefs.hapticFeedback} />

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-surface-muted/60">
              <div>
                <p id="homeCompactMode-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.homeCompactMode')}
                </p>
                <p id="homeCompactMode-desc" className="text-xs text-text-muted mt-0.5">
                  {t('settings.homeCompactModeDesc')}
                </p>
              </div>
              <button
                type="button"
                data-testid="toggle-home-compact"
                role="switch"
                aria-checked={prefs.homeCompactMode}
                aria-labelledby="homeCompactMode-label"
                aria-describedby="homeCompactMode-desc"
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setHomeCompactMode(!prefs.homeCompactMode)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  prefs.homeCompactMode ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    prefs.homeCompactMode ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-surface-muted/60">
              <div>
                <p id="hideBottomBar-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.hideBottomBar', { defaultValue: 'Alt Gezinme Çubuğunu Gizle' })}
                </p>
                <p id="hideBottomBar-desc" className="text-xs text-text-muted mt-0.5">
                  {t('settings.hideBottomBarDesc', { defaultValue: 'Alt çubuğu gizler ve ana sayfanın üstünde hızlı arama çubuğu gösterir. Çok küçük ekranlarda otomatik olarak aktiftir.' })}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.hideBottomBar}
                aria-labelledby="hideBottomBar-label"
                aria-describedby="hideBottomBar-desc"
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setHideBottomBar(!prefs.hideBottomBar)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  prefs.hideBottomBar ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    prefs.hideBottomBar ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-surface-muted/60">
              <div>
                <p id="pageTransitions-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.pageTransitions', { defaultValue: 'Sayfa Geçiş Animasyonları' })}
                </p>
                <p id="pageTransitions-desc" className="text-xs text-text-muted mt-0.5">
                  {t('settings.pageTransitionsDesc', {
                    defaultValue:
                      'Arama, durak ve hat ekranları arasındaki geçiş animasyonlarını açar. Varsayılan olarak tarayıcınızın hareket tercihine uyar.',
                  })}
                </p>
              </div>
              <button
                type="button"
                data-testid="toggle-page-transitions"
                role="switch"
                aria-checked={prefs.pageTransitions}
                aria-labelledby="pageTransitions-label"
                aria-describedby="pageTransitions-desc"
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setPageTransitions(!prefs.pageTransitions)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  prefs.pageTransitions ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    prefs.pageTransitions ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </section>

          <section className="card rounded-2xl flex flex-col gap-4" aria-labelledby="sub-appearance-interaction">
            <h2 id="sub-appearance-interaction" className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.subInteraction')}
            </h2>

            <div className="flex items-center justify-between gap-3">
              <div>
                <p id="hapticFeedback-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.hapticFeedback', { defaultValue: 'Dokunsal Geri Bildirim (Haptik)' })}
                </p>
                <p className="text-xs text-text-muted mt-0.5">
                  {isHapticsSupported
                    ? t('settings.hapticFeedbackDesc', { defaultValue: 'Önemli butonlara ve seçimlere dokunulduğunda hafif titreşim verir.' })
                    : t('settings.hapticFeedbackNotSupported', { defaultValue: 'Cihazınız dokunsal geri bildirimi desteklemiyor.' })}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                disabled={!isHapticsSupported}
                aria-checked={prefs.hapticFeedback}
                aria-labelledby="hapticFeedback-label"
                onClick={() => {
                  triggerHaptic('medium', true)
                  setHapticFeedback(!prefs.hapticFeedback)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  !isHapticsSupported ? 'opacity-40 cursor-not-allowed bg-surface-muted' :
                  prefs.hapticFeedback ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    prefs.hapticFeedback ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-surface-muted/60">
              <div>
                <p id="showUpdateBanner-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.showUpdateBanner', { defaultValue: 'Güncelleme Bilgi Çubuğu' })}
                </p>
                <p id="showUpdateBanner-desc" className="text-xs text-text-muted mt-0.5">
                  {t('settings.showUpdateBannerDesc', { defaultValue: 'Uygulama yeni bir sürüme güncellendiğinde ana sayfada bilgi çubuğu göster' })}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.showUpdateBanner}
                aria-labelledby="showUpdateBanner-label"
                aria-describedby="showUpdateBanner-desc"
                onClick={() => {
                  triggerHaptic('medium', prefs.hapticFeedback)
                  setShowUpdateBanner(!prefs.showUpdateBanner)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  prefs.showUpdateBanner ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    prefs.showUpdateBanner ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="pt-2 border-t border-surface-muted/60 flex flex-col gap-2">
              <p className="text-xs text-text-muted leading-relaxed">
                {t('settings.resetHiddenAnnouncementsDesc', {
                  defaultValue: 'Kapatılan uygulama duyurularını yeniden görünür yapar.',
                })}
              </p>
              <button
                type="button"
                onClick={handleResetHiddenAnnouncements}
                data-testid="reset-hidden-announcements-btn"
                className="flex items-center justify-between py-2.5 px-3 bg-surface-muted hover:bg-surface-border
                           rounded-xl text-sm text-text-primary transition-colors w-full cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <span className="text-base" aria-hidden="true">&#x1F514;</span>
                  <span>{t('settings.resetHiddenAnnouncements', { defaultValue: 'Gizlenen Duyuruları Sıfırla' })}</span>
                </span>
                {resetAnnouncementsOk && (
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {t('settings.resetOk', { defaultValue: '✓ Sıfırlandı' })}
                  </span>
                )}
              </button>
            </div>

            <div className="pt-2 border-t border-surface-muted/60 flex flex-col gap-2">
              <p className="text-xs text-text-muted leading-relaxed">
                {t('settings.replayWelcomeDesc')}
              </p>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setShowWelcomeModal(true)
                }}
                data-testid="replay-welcome-btn"
                className="flex items-center justify-between py-2.5 px-3 bg-surface-muted hover:bg-surface-border
                           rounded-xl text-sm text-text-primary transition-colors w-full cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <span className="text-base" aria-hidden="true">👋</span>
                  <span>{t('settings.replayWelcome')}</span>
                </span>
              </button>
            </div>
          </section>
        </>
      )}

      {/* ── Sub-menu 3: Stop Screen ──────────────────────────────────────── */}
      {activeSection === 'stop' && (
        <>
          <section className="card rounded-2xl flex flex-col gap-4" aria-labelledby="sub-stop-layout">
            <h2 id="sub-stop-layout" className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.menuStop')}
            </h2>

            <div>
              <p id="stopMapSplitMode-label" className="text-sm text-text-secondary font-medium">
                {t('settings.stopMapSplitMode', { defaultValue: 'Durak Haritası Bölünmüş Görünümü' })}
              </p>
              <p className="text-xs text-text-muted mt-0.5 mb-2.5">
                {t('settings.stopMapSplitModeDesc', {
                  defaultValue: 'Otomatik modda küçük ekranlarda harita gizlenip tam liste açılır; tek tıkla haritaya geçilebilir.',
                })}
              </p>
              <div role="radiogroup" aria-labelledby="stopMapSplitMode-label" className="grid grid-cols-3 gap-2">
                {(
                  [
                    { value: 'auto', label: t('settings.splitAuto', { defaultValue: 'Otomatik' }) },
                    { value: 'always-split', label: t('settings.splitAlways', { defaultValue: 'Her Zaman' }) },
                    { value: 'list-first', label: t('settings.splitListFirst', { defaultValue: 'Önce Liste' }) },
                  ] as { value: StopMapSplitMode; label: string }[]
                ).map((opt) => {
                  const active = prefs.stopMapSplitMode === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        triggerHaptic('selection', prefs.hapticFeedback)
                        setStopMapSplitMode(opt.value)
                      }}
                      className={`px-2 py-2 rounded-lg text-xs font-semibold border transition-colors text-center ${
                        active
                          ? 'bg-brand-600 text-white border-brand-500'
                          : 'bg-surface border-surface-border text-text-secondary hover:border-text-muted/60'
                      }`}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-surface-muted/60">
              <ArrivalDensityPicker
                value={prefs.arrivalListDensity}
                onChange={setArrivalListDensity}
                hapticFeedback={prefs.hapticFeedback}
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-surface-muted/60">
              <div>
                <p id="showRouteRibbon-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.showRouteRibbon', { defaultValue: 'Durak Hat Filtre Şeridi' })}
                </p>
                <p id="showRouteRibbon-desc" className="text-xs text-text-muted mt-0.5">
                  {t('settings.showRouteRibbonDesc', {
                    defaultValue:
                      'Durak ekranının altındaki hat filtreleme butonlarını gösterir (kapatılırsa hat filtreleme gizlenir; eski sürümden geçişlerde açık kalır).',
                  })}
                </p>
              </div>
              <button
                type="button"
                data-testid="toggle-route-ribbon"
                role="switch"
                aria-checked={prefs.showRouteRibbon}
                aria-labelledby="showRouteRibbon-label"
                aria-describedby="showRouteRibbon-desc"
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setShowRouteRibbon(!prefs.showRouteRibbon)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  prefs.showRouteRibbon ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    prefs.showRouteRibbon ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </section>

          <section className="card rounded-2xl flex flex-col gap-4" aria-labelledby="sub-stop-timebar">
            <h2 id="sub-stop-timebar" className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.subTimebar')}
            </h2>

            <div className="flex items-center justify-between gap-3">
              <div>
                <p id="showTimebar-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.showTimebar', { defaultValue: 'Zaman & Yenileme Çubuğunu Göster' })}
                </p>
                <p id="showTimebar-desc" className="text-xs text-text-muted mt-0.5">
                  {t('settings.showTimebarDesc', {
                    defaultValue: 'Durak ve araç ekranında GPS/önbellek zaman ve yenileme şeridini gösterir.',
                  })}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.showTimebar}
                aria-labelledby="showTimebar-label"
                aria-describedby="showTimebar-desc"
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setShowTimebar(!prefs.showTimebar)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  prefs.showTimebar ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    prefs.showTimebar ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className={`flex flex-col gap-4 transition-opacity ${prefs.showTimebar ? '' : 'opacity-50'}`}>
              <div>
                <label htmlFor="timestampMode" className="text-sm text-text-secondary block mb-1">
                  {t('settings.timestampMode', { defaultValue: 'Güncelleme Zamanı Gösterimi' })}
                </label>
                <select
                  id="timestampMode"
                  value={prefs.timestampMode}
                  onChange={(e) => setTimestampMode(e.target.value as 'relative' | 'absolute' | 'both')}
                  className="bg-surface border border-surface-muted rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-brand-500 w-full"
                >
                  <option value="both">{t('settings.timestampBoth', { defaultValue: 'Her İkisi (2 dk önce - 14:05)' })}</option>
                  <option value="relative">{t('settings.timestampRelative', { defaultValue: 'Sadece Göreceli (2 dk önce)' })}</option>
                  <option value="absolute">{t('settings.timestampAbsolute', { defaultValue: 'Sadece Tam Saat (14:05)' })}</option>
                </select>
              </div>
              <div>
                <label htmlFor="timebarFormat" className="text-sm text-text-secondary block mb-1">
                  {t('settings.timebarFormat', { defaultValue: 'Zaman Barı Formatı' })}
                </label>
                <select
                  id="timebarFormat"
                  value={prefs.timebarFormat}
                  onChange={(e) => setTimebarFormat(e.target.value as 'standard' | 'compact' | 'emoji')}
                  className="bg-surface border border-surface-muted rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-brand-500 w-full"
                >
                  <option value="standard">{t('settings.timebarStandard', { defaultValue: 'Standart / Uzun (güncelleme: 4 sn önce)' })}</option>
                  <option value="compact">{t('settings.timebarCompact', { defaultValue: 'Kısa Format (-4s)' })}</option>
                  <option value="emoji">{t('settings.timebarEmoji', { defaultValue: 'Emoji Formatı (🔄 -4s / 📡 -12s)' })}</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div>
                  <p id="showCurrentTime-label" className="text-sm text-text-secondary font-medium">
                    {t('settings.showCurrentTime', { defaultValue: 'Canlı Saati Göster (hh:mm:ss)' })}
                  </p>
                  <p className="text-xs text-text-muted mt-0.5">
                    {t('settings.showCurrentTimeDesc', { defaultValue: 'Durak ve Araç zaman barında mevcut saati canlı gösterir' })}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.showCurrentTime}
                  aria-labelledby="showCurrentTime-label"
                  onClick={() => setShowCurrentTime(!prefs.showCurrentTime)}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                    prefs.showCurrentTime ? 'bg-brand-600' : 'bg-surface-muted'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                      prefs.showCurrentTime ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-surface-muted/60">
              <div>
                <p id="keepScreenAwake-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.keepScreenAwake', { defaultValue: 'Ekranı Açık Tut (Durak Ekranı)' })}
                </p>
                <p className="text-xs text-text-muted mt-0.5">
                  {isWakeLockSupported
                    ? t('settings.keepScreenAwakeDesc', { defaultValue: 'Durak sayfasındayken cihaz ekranının uyku moduna geçmesini engeller (30 dk emniyet zaman aşımı).' })
                    : t('settings.keepScreenAwakeNotSupported', { defaultValue: 'Cihazınız veya tarayıcınız ekran kilidi desteği sunmuyor.' })}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                disabled={!isWakeLockSupported}
                aria-checked={prefs.keepScreenAwake}
                aria-labelledby="keepScreenAwake-label"
                onClick={() => {
                  triggerHaptic('medium', prefs.hapticFeedback)
                  setKeepScreenAwake(!prefs.keepScreenAwake)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  !isWakeLockSupported ? 'opacity-40 cursor-not-allowed bg-surface-muted' :
                  prefs.keepScreenAwake ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    prefs.keepScreenAwake ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </section>
        </>
      )}

      {/* ── Sub-menu 4: Map & GPS ────────────────────────────────────────── */}
      {activeSection === 'map' && (
        <>
          <section className="card rounded-2xl flex flex-col gap-4" aria-labelledby="sub-map-display">
            <h2 id="sub-map-display" className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.subMap')}
            </h2>

            <div className="flex items-center justify-between gap-3">
              <div>
                <p id="useSatellite-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.useSatellite', { defaultValue: 'Uydu Haritası Kullan' })}
                </p>
                <p id="useSatellite-desc" className="text-xs text-text-muted mt-0.5">
                  {t('settings.useSatelliteDesc', {
                    defaultValue:
                      'Haritalarda varsayılan olarak uydu görünümünü kullanır. Standart harita da raster karo indirdiği için veri kullanımında aşırı bir fark yoktur.',
                  })}
                </p>
              </div>
              <button
                type="button"
                data-testid="toggle-satellite-map"
                role="switch"
                aria-checked={satellite}
                aria-labelledby="useSatellite-label"
                aria-describedby="useSatellite-desc"
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setSatelliteMode(!satellite)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  satellite ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    satellite ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-surface-muted/60">
              <div>
                <p id="mapColorFilter-label" className="text-sm text-text-secondary font-medium">
                  {t('settings.mapColorFilter', { defaultValue: 'Harita Renk Filtresi' })}
                </p>
                <p id="mapColorFilter-desc" className="text-xs text-text-muted mt-0.5">
                  {t('settings.mapColorFilterDesc', {
                    defaultValue:
                      'Harita ve uydu karolarında tema uyumlu parlaklık, kontrast ve doygunluk ayarlarını uygular.',
                  })}
                </p>
              </div>
              <button
                type="button"
                data-testid="toggle-map-color-filter"
                role="switch"
                aria-checked={prefs.mapColorFilter}
                aria-labelledby="mapColorFilter-label"
                aria-describedby="mapColorFilter-desc"
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setMapColorFilter(!prefs.mapColorFilter)
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                  prefs.mapColorFilter ? 'bg-brand-600' : 'bg-surface-muted'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    prefs.mapColorFilter ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </section>

          <section className="card rounded-2xl flex flex-col gap-4" aria-labelledby="sub-map-nearby">
            <h2 id="sub-map-nearby" className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.subNearby')}
            </h2>

            <div>
              <label htmlFor="settings-nearby-radius" className="text-sm text-text-secondary block mb-1">
                {t('settings.nearbyRadius', 'Yakın Duraklar: Arama Yarıçapı (metre)')}
              </label>
              <input
                id="settings-nearby-radius"
                type="number"
                min={NEARBY_RADIUS_MIN}
                max={NEARBY_RADIUS_MAX}
                step={100}
                value={nearbyRadiusDraft}
                aria-invalid={nearbyRadiusError || undefined}
                aria-describedby={nearbyRadiusError ? 'settings-nearby-radius-error' : undefined}
                onChange={(e) => {
                  const raw = e.target.value
                  setNearbyRadiusDraft(raw)
                  if (raw.trim() === '') {
                    setNearbyRadiusError(true)
                    return
                  }
                  const parsed = Number(raw)
                  if (
                    Number.isFinite(parsed) &&
                    parsed >= NEARBY_RADIUS_MIN &&
                    parsed <= NEARBY_RADIUS_MAX
                  ) {
                    setNearbyRadiusError(false)
                    setNearbySettings(Math.round(parsed), prefs.nearbyMax)
                  } else {
                    setNearbyRadiusError(true)
                  }
                }}
                onBlur={() => {
                  const raw = nearbyRadiusDraft.trim()
                  if (raw === '') {
                    setNearbyRadiusDraft(String(prefs.nearbyRadius))
                    setNearbyRadiusError(false)
                    return
                  }
                  const parsed = Number(raw)
                  if (!Number.isFinite(parsed)) {
                    setNearbyRadiusDraft(String(prefs.nearbyRadius))
                    setNearbyRadiusError(false)
                    return
                  }
                  const clamped = Math.min(
                    NEARBY_RADIUS_MAX,
                    Math.max(NEARBY_RADIUS_MIN, Math.round(parsed)),
                  )
                  setNearbyRadiusDraft(String(clamped))
                  setNearbyRadiusError(false)
                  setNearbySettings(clamped, prefs.nearbyMax)
                }}
                className="w-32 bg-surface border border-surface-muted rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              {nearbyRadiusError && (
                <p
                  id="settings-nearby-radius-error"
                  role="alert"
                  className="text-xs text-red-700 dark:text-red-400 mt-1"
                >
                  {t('settings.nearbyRadiusRange')}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="settings-nearby-max-stops" className="text-sm text-text-secondary block mb-1">
                {t('settings.nearbyMaxStops', 'Yakın Duraklar: Maksimum Durak Sayısı')}
              </label>
              <input
                id="settings-nearby-max-stops"
                type="number"
                min={NEARBY_MAX_MIN}
                max={NEARBY_MAX_MAX}
                step={1}
                value={nearbyMaxDraft}
                aria-invalid={nearbyMaxError || undefined}
                aria-describedby={nearbyMaxError ? 'settings-nearby-max-error' : undefined}
                onChange={(e) => {
                  const raw = e.target.value
                  setNearbyMaxDraft(raw)
                  if (raw.trim() === '') {
                    setNearbyMaxError(true)
                    return
                  }
                  const parsed = Number(raw)
                  if (
                    Number.isFinite(parsed) &&
                    parsed >= NEARBY_MAX_MIN &&
                    parsed <= NEARBY_MAX_MAX
                  ) {
                    setNearbyMaxError(false)
                    setNearbySettings(prefs.nearbyRadius, Math.round(parsed))
                  } else {
                    setNearbyMaxError(true)
                  }
                }}
                onBlur={() => {
                  const raw = nearbyMaxDraft.trim()
                  if (raw === '') {
                    setNearbyMaxDraft(String(prefs.nearbyMax))
                    setNearbyMaxError(false)
                    return
                  }
                  const parsed = Number(raw)
                  if (!Number.isFinite(parsed)) {
                    setNearbyMaxDraft(String(prefs.nearbyMax))
                    setNearbyMaxError(false)
                    return
                  }
                  const clamped = Math.min(
                    NEARBY_MAX_MAX,
                    Math.max(NEARBY_MAX_MIN, Math.round(parsed)),
                  )
                  setNearbyMaxDraft(String(clamped))
                  setNearbyMaxError(false)
                  setNearbySettings(prefs.nearbyRadius, clamped)
                }}
                className="w-32 bg-surface border border-surface-muted rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              {nearbyMaxError && (
                <p
                  id="settings-nearby-max-error"
                  role="alert"
                  className="text-xs text-red-700 dark:text-red-400 mt-1"
                >
                  {t('settings.nearbyMaxRange')}
                </p>
              )}
            </div>
          </section>

          <section className="card rounded-2xl flex flex-col gap-3" aria-labelledby="sub-map-gps">
            <h2 id="sub-map-gps" className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.gpsAndMock', 'GPS ve Sahte Konum')}
            </h2>
            <div className="flex flex-col gap-1">
              <p className="text-sm text-text-secondary font-medium">
                {prefs.gpsConsent === 'granted'
                  ? t('settings.gpsConsentGranted', 'Konum İzni: Verildi')
                  : prefs.gpsConsent === 'denied'
                    ? t('settings.gpsConsentDenied', 'Konum İzni: Reddedildi')
                    : t('settings.gpsConsentWaiting', 'Konum İzni: Bekliyor')}
              </p>
              {prefs.gpsConsent !== 'granted' && (
                <p className="text-xs text-text-muted mt-0.5 leading-relaxed">
                  {t('settings.gpsMockWarning', 'Eğer gerçek konumunuzu paylaşmak istemiyorsanız, uygulama aşağıdaki sahte konumu kullanır. Haritaya dokunarak konumunuzu değiştirebilirsiniz.')}
                </p>
              )}
            </div>

            {prefs.gpsConsent !== 'granted' && (
              <div className="mt-1 relative z-0">
                <MockLocationPicker
                  initialLat={prefs.mockLocation?.[0] ?? DEFAULT_MOCK_LOCATION[0]}
                  initialLon={prefs.mockLocation?.[1] ?? DEFAULT_MOCK_LOCATION[1]}
                  onPick={(lat, lon) => setMockLocation(lat, lon)}
                />
              </div>
            )}

            {prefs.gpsConsent !== 'granted' ? (
              <button
                type="button"
                onClick={() => {
                  setGpsPersistWarning(null)
                  setShowConsentModal(true)
                }}
                className="mt-2 shrink-0 py-2.5 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-500 text-white transition-colors w-full"
              >
                {t('settings.requestGpsModal', 'Konum İznini İste')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  revokeGpsConsent({ reloadOnSuccess: true })
                }}
                className="mt-2 shrink-0 py-2.5 rounded-xl text-xs font-semibold bg-red-100 text-red-800 hover:bg-red-200 dark:bg-red-900/40 dark:text-red-300 dark:hover:bg-red-900/60 transition-colors w-full"
              >
                {t('settings.revokeGpsModal', 'İzni İptal Et (Sahte Konuma Dön)')}
              </button>
            )}
          </section>
        </>
      )}

      {/* ── Sub-menu 5: Advanced ─────────────────────────────────────────── */}
      {activeSection === 'advanced' && (
        <>
          <section className="card rounded-2xl flex flex-col gap-4" aria-labelledby="sub-advanced-server">
            <h2 id="sub-advanced-server" className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.subServer')}
            </h2>

            <div>
              <label htmlFor="settings-api-base" className="text-sm text-text-secondary block mb-1">
                {t('settings.apiBase', { defaultValue: 'iett-middle Sunucu Adresi' })}
              </label>
              <input
                id="settings-api-base"
                type="url"
                value={apiBaseDraft}
                aria-invalid={apiBaseError || undefined}
                aria-describedby={
                  apiBaseError
                    ? 'settings-api-base-hint settings-api-base-error'
                    : 'settings-api-base-hint'
                }
                onChange={(e) => {
                  const raw = e.target.value
                  apiBaseDirtyRef.current = true
                  setApiBaseDraft(raw)
                  setApiBaseError(!isValidApiBaseInput(raw))
                  setSaved(false)
                  setSettingsSaveError(null)
                }}
                onBlur={commitApiBaseDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitApiBaseDraft()
                  }
                }}
                placeholder={
                  getBuildConfiguredApiBase()
                    ? t('settings.apiBasePlaceholderBuildDefault', {
                        defaultValue: 'https://iett-middle.yourdomain.com (boş = varsayılan sunucu)',
                      })
                    : t('settings.apiBasePlaceholder', {
                        defaultValue: 'https://iett-middle.yourdomain.com (boş = aynı origin)',
                      })
                }
                className="w-full bg-surface border border-surface-muted rounded-lg
                           px-3 py-2 text-sm text-text-primary placeholder-slate-500
                           focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              <p id="settings-api-base-hint" className="text-xs text-text-muted mt-1">
                {getBuildConfiguredApiBase()
                  ? t('settings.apiBaseHintBuildDefault', {
                      defaultValue: 'Boş bırakırsanız varsayılan sunucu kullanılır: {{origin}}',
                      origin: resolveEffectiveApiOrigin(''),
                    })
                  : t('settings.apiBaseHint', { defaultValue: 'Boş bırakırsanız PWA ile aynı origin kullanılır' })}
              </p>
              {apiBaseError && (
                <p
                  id="settings-api-base-error"
                  role="alert"
                  data-testid="settings-api-base-error"
                  className="text-xs text-red-700 dark:text-red-400 mt-1"
                >
                  {getBuildConfiguredApiBase()
                    ? t('settings.apiBaseInvalidBuildDefault', {
                        defaultValue:
                          'Geçerli bir http(s) adresi veya / ile başlayan göreli yol girin (boş = varsayılan sunucu: {{origin}}).',
                        origin: resolveEffectiveApiOrigin(''),
                      })
                    : t('settings.apiBaseInvalid')}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="settings-refresh-interval" className="text-sm text-text-secondary block mb-1">
                {t('settings.refreshInterval', { defaultValue: 'Yenileme Aralığı (saniye)' })}
              </label>
              <input
                id="settings-refresh-interval"
                type="number"
                min={REFRESH_INTERVAL_MIN}
                max={REFRESH_INTERVAL_MAX}
                value={refreshDraft}
                onChange={(e) => {
                  const raw = e.target.value
                  refreshDirtyRef.current = true
                  setRefreshDraft(raw)
                  setSaved(false)
                  setSettingsSaveError(null)
                }}
                onBlur={commitRefreshDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitRefreshDraft()
                  }
                }}
                className="w-32 bg-surface border border-surface-muted rounded-lg
                           px-3 py-2 text-sm text-text-primary
                           focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div role="status" aria-live="polite" className="min-h-[1rem]">
              {saved && (
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {t('settings.saved', { defaultValue: '✓ Ayarlar kaydedildi' })}
                </p>
              )}
            </div>
            {settingsSaveError && (
              <p
                role="alert"
                data-testid="settings-save-error"
                className="text-xs font-medium text-red-700 dark:text-red-400"
              >
                {settingsSaveError}
              </p>
            )}
          </section>

          <section className="card rounded-2xl flex flex-col gap-3" aria-labelledby="sub-advanced-backup">
            <h2 id="sub-advanced-backup" className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.dataBackup', { defaultValue: 'Veri Yedekleme' })}
            </h2>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('success', prefs.hapticFeedback)
                exportAllData()
              }}
              className="flex items-center gap-3 py-2.5 px-3 bg-surface-muted hover:bg-surface-border
                         rounded-xl text-sm text-text-primary transition-colors w-full text-left"
            >
              <span className="text-base" aria-hidden="true">&#x1F4E4;</span>
              {t('settings.exportData', { defaultValue: 'Ayarları Dışa Aktar' })}
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className={`flex items-center gap-3 py-2.5 px-3 rounded-xl text-sm transition-colors w-full text-left ${
                importStatus === 'ok'  ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-300' :
                importStatus === 'err' ? 'bg-red-100 text-red-900 dark:bg-red-900/50 dark:text-red-300' :
                'bg-surface-muted hover:bg-surface-border text-text-primary'
              }`}
            >
              <span className="text-base" aria-hidden="true">&#x1F4E5;</span>
              {importStatus === 'ok'
                ? t('settings.importOk', { defaultValue: '✓ İçe aktarıldı' })
                : importStatus === 'err'
                  ? t('settings.importErr', { defaultValue: '✗ Geçersiz dosya' })
                  : t('settings.importData', { defaultValue: 'Ayarları İçe Aktar' })}
            </button>
            <div role="status" aria-live="polite">
              {importNotice && (
                <p className={`text-xs px-2.5 py-1.5 rounded-lg leading-relaxed ${importStatus === 'err' ? 'bg-red-50 text-red-800 border border-red-300 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800/40' : 'bg-brand-50 text-brand-800 border border-brand-300 dark:bg-brand-950/40 dark:text-brand-300 dark:border-brand-800/40'}`}>
                  {importNotice}
                </p>
              )}
            </div>
            <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={handleImport} />
          </section>

          <section className="card rounded-2xl border-red-500/30 dark:border-red-900/40 flex flex-col gap-2.5" aria-labelledby="sub-advanced-danger">
            <h2 id="sub-advanced-danger" className="text-xs font-bold uppercase tracking-wider text-red-700 dark:text-red-400">
              {t('settings.categoryDanger')}
            </h2>
            <p className="text-xs text-text-muted leading-relaxed">
              {t('settings.nukeAllDesc')}
            </p>
            {nukeError && (
              <div
                role="alert"
                data-testid="nuke-error-alert"
                className="px-3 py-2.5 rounded-xl text-xs font-medium bg-red-50 text-red-900 border border-red-300 dark:bg-red-950/50 dark:text-red-200 dark:border-red-800/60 flex flex-col gap-2"
              >
                <p>{nukeError}</p>
                <button
                  type="button"
                  data-testid="nuke-retry-btn"
                  onClick={() => { void handleNukeEverything() }}
                  className="self-start px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-700 text-white hover:bg-red-600 transition-colors cursor-pointer"
                >
                  {t('common.retry', { defaultValue: 'Tekrar Dene' })}
                </button>
              </div>
            )}
            <button
              type="button"
              data-testid="nuke-all-btn"
              onClick={() => {
                triggerHaptic('warning', prefs.hapticFeedback)
                setShowNukeConfirm(true)
              }}
              className="flex items-center gap-3 py-2.5 px-3 bg-red-50 hover:bg-red-100 border border-red-300 text-red-800 dark:bg-red-950/50 dark:hover:bg-red-900/60 dark:border-red-800/50
                         rounded-xl text-sm font-semibold dark:text-red-300 transition-colors w-full text-left cursor-pointer"
            >
              <span className="text-base" aria-hidden="true">🗑️</span>
              <span>{t('settings.nukeAll')}</span>
            </button>
          </section>
        </>
      )}

      {showConsentModal && (
        <LocationConsentModal
          onConfirm={(guard) => {
            const ok = setGpsConsent('granted', guard)
            if (!ok) {
              return false
            }
            setShowConsentModal(false)
            setGpsPersistWarning(null)
            if (reloadTimer.current) clearTimeout(reloadTimer.current)
            reloadTimer.current = setTimeout(() => window.location.reload(), 100)
            return true
          }}
          onDismiss={(guard) => {
            revokeGpsConsent({ reloadOnSuccess: false, guard })
            setShowConsentModal(false)
          }}
        />
      )}

      {showWelcomeModal && (
        <WelcomeOnboardingModal
          onDismiss={() => setShowWelcomeModal(false)}
          onGrantGps={(guard) => {
            const ok = completeOnboardingWithConsent('granted', guard)
            if (!ok) {
              return false
            }
            setGpsPersistWarning(null)
            setShowWelcomeModal(false)
            return true
          }}
          onUseMockLocation={(guard) => {
            revokeGpsConsent({
              completeOnboarding: true,
              reloadOnSuccess: false,
              guard,
            })
            setShowWelcomeModal(false)
          }}
        />
      )}

      {showNukeConfirm && (
        <NukeConfirmModal
          onCancel={() => setShowNukeConfirm(false)}
          onConfirm={() => { void handleNukeEverything() }}
        />
      )}
    </div>
  )
}
