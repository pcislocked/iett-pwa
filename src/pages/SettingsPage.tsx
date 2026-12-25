import { lazy, Suspense, useState, useEffect, useRef } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { ensureCurrentVersionStored } from '@/hooks/useVersionBanner'
import { resetDismissedPwaAnnouncements } from '@/hooks/usePwaAnnouncements'
import { type Settings, clampRefreshInterval, loadSettings, saveSettings } from '@/utils/settings'
import { useUserPrefs, type StopMapSplitMode } from '@/hooks/useUserPrefs'
import SettingsMenu from '@/components/SettingsMenu'
import CompactBackButton from '@/components/CompactBackButton'
import ArrivalDensityPicker from '@/components/ArrivalDensityPicker'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'
import { useTranslation } from 'react-i18next'
import { selectLanguage } from '@/i18n'
import { useTheme, type Theme } from '@/hooks/useTheme'
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet'
import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'
import * as L from 'leaflet'
import { DEFAULT_MOCK_LOCATION } from '@/hooks/useLocationManager'
import LocationConsentModal from '@/components/LocationConsentModal'
import { useMapTiles } from '@/hooks/useMapTiles'
import { triggerHaptic } from '@/utils/haptics'
import { performFactoryReset } from '@/utils/factoryReset'
import { DpadMapController } from '@/components/DpadMapController'
import { useModalFocusTrap } from '@/hooks/useModalFocusTrap'

const StartupTracePanel = lazy(() => import('@/components/StartupTracePanel'))

const DEV_DIAGNOSTICS_KEY = 'iett-dev-diagnostics-enabled'

function readDevDiagnosticsEnabled(): boolean {
  try {
    return localStorage.getItem(DEV_DIAGNOSTICS_KEY) === 'true'
  } catch {
    return false
  }
}

type SettingsSection = 'language' | 'appearance' | 'stop' | 'map' | 'advanced' | 'diagnostics'

const VALID_SECTIONS = new Set<string>(['language', 'appearance', 'stop', 'map', 'advanced', 'diagnostics'])

const LANGUAGE_OPTIONS: ReadonlyArray<{ code: string; label: string; native: string }> = [
  { code: 'tr', label: 'Türkçe', native: 'TR' },
  { code: 'en', label: 'English', native: 'EN' },
  { code: 'ku', label: 'Kürtçe', native: 'KU' },
]

function ToggleRow({
  id,
  label,
  description,
  checked,
  disabled = false,
  testId,
  onToggle,
}: {
  id: string
  label: string
  description: string
  checked: boolean
  disabled?: boolean
  testId?: string
  onToggle: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p id={`${id}-label`} className="text-[15px] leading-5 text-text-primary font-medium">
          {label}
        </p>
        <p id={`${id}-desc`} className="text-[13px] text-text-secondary mt-0.5 leading-[18px]">
          {description}
        </p>
      </div>
      <button
        type="button"
        data-testid={testId}
        role="switch"
        disabled={disabled}
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-desc`}
        onClick={onToggle}
        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
          disabled
            ? 'opacity-40 cursor-not-allowed bg-surface-muted'
            : checked
            ? 'bg-brand-600'
            : 'bg-surface-muted'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  )
}

function ThemeSwitcher({ hapticFeedback = true }: { hapticFeedback?: boolean }) {
  const { theme, setTheme } = useTheme()
  const { t } = useTranslation()
  const options: { value: Theme; label: string }[] = [
    { value: 'dark', label: t('settings.themes.dark', { defaultValue: 'Koyu' }) },
    { value: 'amoled', label: t('settings.themes.amoled', { defaultValue: 'AMOLED' }) },
    { value: 'light', label: t('settings.themes.light', { defaultValue: 'Açık' }) },
  ]
  return (
    <fieldset style={{ border: 'none', padding: 0 }}>
      <legend
        id="theme-group-label"
        className="settings-heading mb-2"
      >
        {t('settings.theme', { defaultValue: 'Tema' })}
      </legend>
      <div role="group" aria-labelledby="theme-group-label" className="flex flex-wrap gap-2">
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
              flex: 1,
              padding: '10px 8px',
              borderRadius: 8,
              border: `1px solid ${theme === opt.value ? 'var(--color-brand)' : 'var(--color-border)'}`,
              background: theme === opt.value ? 'var(--color-brand)' : 'transparent',
              color: theme === opt.value ? '#000' : 'var(--color-text-2)',
              fontWeight: theme === opt.value ? 700 : 500,
              cursor: 'pointer',
              fontSize: 14,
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

function MockLocationPicker({
  initialLat,
  initialLon,
  onPick,
}: {
  initialLat: number
  initialLon: number
  onPick: (lat: number, lon: number) => void
}) {
  const {
    currentUrl,
    currentAttribution,
    currentSubdomains,
    tileCrossOrigin,
    tileReferrerPolicy,
    tileEventHandlers,
    mapClassName,
    tileClassName,
  } = useMapTiles()
  const customIcon = L.divIcon({
    className: '',
    html: `<div style="background:#f97316;border-radius:50%;width:18px;height:18px;border:3px solid #fff;box-shadow:0 0 0 4px rgba(249,115,22,0.35)"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  })

  function PickerEvents() {
    useMapEvents({
      click(e) {
        onPick(e.latlng.lat, e.latlng.lng)
      },
    })
    return null
  }

  return (
    <div
      style={{
        height: 200,
        width: '100%',
        borderRadius: 12,
        overflow: 'hidden',
        border: '1px solid var(--color-border)',
        zIndex: 0,
      }}
    >
      <MapContainer
        keyboard={false}
        center={[initialLat, initialLon]}
        zoom={13}
        minZoom={MAP_MIN_ZOOM}
        maxZoom={MAP_MAX_ZOOM}
        maxBounds={ISTANBUL_BOUNDS}
        maxBoundsViscosity={1.0}
        style={{ height: '100%', width: '100%' }}
        className={mapClassName}
      >
        <TileLayer
          key={currentUrl}
          className={tileClassName}
          attribution={currentAttribution}
          url={currentUrl}
          {...(currentSubdomains ? { subdomains: currentSubdomains } : {})}
          crossOrigin={tileCrossOrigin}
          referrerPolicy={tileReferrerPolicy}
          eventHandlers={tileEventHandlers}
          keepBuffer={2}
          updateWhenIdle={true}
          updateWhenZooming={false}
        />
        <Marker position={[initialLat, initialLon]} icon={customIcon} />
        <PickerEvents />
        <DpadMapController onPickCenter={onPick} />
      </MapContainer>
    </div>
  )
}

export default function SettingsPage() {
  const { t, i18n } = useTranslation()
  const { section } = useParams<{ section?: string }>()
  const activeSection: SettingsSection | null =
    section && VALID_SECTIONS.has(section) ? (section as SettingsSection) : null

  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [refreshDraft, setRefreshDraft] = useState<string>(() => String(settings.refreshInterval))
  const [saved, setSaved] = useState(false)
  const [devDiagnosticsEnabled, setDevDiagnosticsEnabled] = useState<boolean>(readDevDiagnosticsEnabled)

  const toggleDevDiagnostics = () => {
    setDevDiagnosticsEnabled((prev) => {
      const next = !prev
      try {
        localStorage.setItem(DEV_DIAGNOSTICS_KEY, String(next))
      } catch {
        // ignore storage failures
      }
      return next
    })
  }
  const {
    prefs,
    setNearbySettings,
    exportAllData,
    importAllData,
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
    setHomeCompactRows,
    completeOnboarding,
    gpsDenialUnsaved,
    setPageTransitions,
    setMapColorFilter,
  } = useUserPrefs()
  const [showResetModal, setShowResetModal] = useState(false)
  const resetDialogRef = useRef<HTMLDivElement>(null)
  const resetCancelRef = useRef<HTMLButtonElement>(null)
  const resetOpenerRef = useRef<HTMLButtonElement>(null)
  const [resetting, setResetting] = useState(false)
  const [resetFailed, setResetFailed] = useState(false)
  const resetController = useRef<AbortController | null>(null)
  useEffect(() => () => resetController.current?.abort(), [])
  useModalFocusTrap(resetDialogRef, showResetModal, {
    initialFocusRef: resetCancelRef,
    restoreFocusRef: resetOpenerRef,
    onEscape: () => {
      if (!resetting) {
        setShowResetModal(false)
        setResetFailed(false)
      }
    },
  })
  const [showWelcomeModal, setShowWelcomeModal] = useState(false)

  const handleFactoryReset = async () => {
    if (resetController.current) return
    const controller = new AbortController()
    resetController.current = controller
    setResetting(true)
    setResetFailed(false)
    triggerHaptic('warning', prefs.hapticFeedback)
    try {
      await performFactoryReset()
      if (!controller.signal.aborted) window.location.reload()
    } catch {
      if (controller.signal.aborted) return
      resetController.current = null
      setResetFailed(true)
      setResetting(false)
    }
  }

  const handleWelcomeComplete = (consent: 'granted' | 'denied') => {
    const saved = completeOnboarding(consent)
    if (!saved && consent === 'granted') return false
    triggerHaptic('success', prefs.hapticFeedback)
    setShowWelcomeModal(false)
    return true
  }

  const { satellite, setSatelliteMode } = useMapTiles()
  const fileRef = useRef<HTMLInputElement>(null)
  const [importStatus, setImportStatus] = useState<'idle' | 'ok' | 'err'>('idle')
  const [importNotice, setImportNotice] = useState<string | null>(null)
  const [showConsentModal, setShowConsentModal] = useState(false)
  const [resetAnnouncementsOk, setResetAnnouncementsOk] = useState(false)
  const resetAnnouncementsTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const isMounted = useRef(true)
  const lastSavedRef = useRef<string>(JSON.stringify(settings))

  useEffect(() => {
    ensureCurrentVersionStored()
    isMounted.current = true
    return () => {
      isMounted.current = false
      if (resetAnnouncementsTimer.current) clearTimeout(resetAnnouncementsTimer.current)
      if (reloadTimer.current) clearTimeout(reloadTimer.current)
      if (statusTimer.current) clearTimeout(statusTimer.current)
    }
  }, [])

  useEffect(() => {
    const serialized = JSON.stringify(settings)
    if (serialized === lastSavedRef.current) return
    lastSavedRef.current = serialized
    saveSettings(settings)
    setSaved(true)
    const timer = setTimeout(() => setSaved(false), 1500)
    return () => clearTimeout(timer)
  }, [settings])

  const handleResetHiddenAnnouncements = () => {
    triggerHaptic('success', prefs.hapticFeedback)
    resetDismissedPwaAnnouncements()
    setResetAnnouncementsOk(true)
    if (resetAnnouncementsTimer.current) clearTimeout(resetAnnouncementsTimer.current)
    resetAnnouncementsTimer.current = setTimeout(() => {
      setResetAnnouncementsOk(false)
    }, 2500)
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const res = await importAllData(file)
      if (!isMounted.current) return
      if (res.success) {
        triggerHaptic('success', prefs.hapticFeedback)
        setImportStatus('ok')
        if (res.versionNotice) setImportNotice(res.versionNotice)
        reloadTimer.current = setTimeout(() => {
          window.location.reload()
        }, 1000)
      } else {
        triggerHaptic('warning', prefs.hapticFeedback)
        setImportStatus('err')
        if (res.error) setImportNotice(res.error)
        statusTimer.current = setTimeout(() => {
          setImportStatus('idle')
          setImportNotice(null)
        }, 3000)
      }
    } catch {
      if (!isMounted.current) return
      triggerHaptic('warning', prefs.hapticFeedback)
      setImportStatus('err')
      statusTimer.current = setTimeout(() => {
        setImportStatus('idle')
        setImportNotice(null)
      }, 3000)
    }
  }

  const isWakeLockSupported = typeof navigator !== 'undefined' && 'wakeLock' in navigator
  const isHapticsSupported =
    typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
  const currentLangOption =
    LANGUAGE_OPTIONS.find((opt) => i18n.language.startsWith(opt.code)) ?? LANGUAGE_OPTIONS[0]

  const sectionTitles: Record<SettingsSection, string> = {
    language: t('settings.menuLanguage'),
    appearance: t('settings.menuAppearance'),
    stop: t('settings.menuStop'),
    map: t('settings.menuMapGps'),
    advanced: t('settings.menuAdvanced'),
    diagnostics: t('settings.startupTraceTitle', { defaultValue: 'Açılış İzleme (Startup Trace)' }),
  }

  return (
    <div className={`settings-page ios-top-safe shrink-0 ${activeSection === null ? 'min-h-[calc(100%+1.5rem)]' : 'min-h-full'}`}>
      <div className="page-container px-3 pt-3 pb-6-safe flex flex-col gap-3">
      {activeSection === null ? (
        <SettingsMenu language={currentLangOption.label} gpsConsent={prefs.gpsConsent} />
      ) : (
        <header className="flex items-center gap-2 pl-1">
          <CompactBackButton
            alwaysShow
            testId="settings-sub-back-btn"
            onBeforeBack={() => triggerHaptic('selection', prefs.hapticFeedback)}
          />
          <h1 className="text-xl font-bold text-text-primary">{sectionTitles[activeSection]}</h1>
        </header>
      )}

      {/* ── SUB-MENU 1: LANGUAGE (/settings/language) ── */}
      {activeSection === 'language' && (
        <div
          role="radiogroup"
          aria-label={t('settings.menuLanguage', { defaultValue: 'Dil' })}
          className="settings-group overflow-hidden"
        >
          {LANGUAGE_OPTIONS.map((opt) => {
            const active = i18n.language.startsWith(opt.code)
            return (
              <button
                key={opt.code}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`lang-option-${opt.code}`}
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  selectLanguage(opt.code)
                }}
                className={`w-full flex items-center justify-between px-4 py-3.5 text-left transition-colors ${
                  active ? 'bg-[var(--wp-accent)]/12' : 'hover:bg-surface-muted/50'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs font-bold px-1.5 py-0.5 bg-surface-muted text-text-secondary">
                    {opt.native}
                  </span>
                  <span className={`text-[15px] ${active ? 'font-bold text-text-primary' : 'text-text-secondary'}`}>
                    {opt.label}
                  </span>
                </div>
                {active && (
                  <span className="text-sm font-bold text-[var(--wp-accent)]" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* ── SUB-MENU 2: APPEARANCE (/settings/appearance) ── */}
      {activeSection === 'appearance' && (
        <>
          <div className="settings-group p-4 flex flex-col gap-4">
            <ThemeSwitcher hapticFeedback={prefs.hapticFeedback} />

            <div className="pt-2 border-t border-surface-muted flex flex-col gap-4">
              <ToggleRow
                id="homeCompactRows"
                testId="toggle-home-compact-rows"
                label={t('settings.homeCompactRows', { defaultValue: 'Ana Sayfa Kompakt Satırlar' })}
                description={t('settings.homeCompactRowsDesc', {
                  defaultValue:
                    'Sabitlenen, yakın ve son aranan durak satırlarını sıkılaştırır; mesafe rozeti yerine satır içinde yön ibaresini gösterir.',
                })}
                checked={prefs.homeCompactRows}
                onToggle={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setHomeCompactRows(!prefs.homeCompactRows)
                }}
              />

              {/* Saved preferences and backups store the inverse flag. */}
              <ToggleRow
                id="showBottomBar"
                label={t('settings.showBottomBar')}
                description={t('settings.showBottomBarDesc')}
                checked={!prefs.hideBottomBar}
                onToggle={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setHideBottomBar(!prefs.hideBottomBar)
                }}
              />

              <ToggleRow
                id="pageTransitions"
                testId="toggle-page-transitions"
                label={t('settings.pageTransitions', { defaultValue: 'Sayfa Geçiş Animasyonları' })}
                description={t('settings.pageTransitionsDesc', {
                  defaultValue:
                    'Arama, durak ve hat ekranları arasındaki geçiş animasyonlarını açar. Varsayılan olarak tarayıcınızın hareket tercihine uyar.',
                })}
                checked={prefs.pageTransitions}
                onToggle={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setPageTransitions(!prefs.pageTransitions)
                }}
              />
            </div>
          </div>

          <div className="settings-group p-4 flex flex-col gap-4">
            <p className="settings-heading">
              {t('settings.subInteraction', { defaultValue: 'Etkileşim & Duyurular' })}
            </p>

            <ToggleRow
              id="hapticFeedback"
              label={t('settings.hapticFeedback', { defaultValue: 'Dokunsal Geri Bildirim (Haptik)' })}
              description={
                isHapticsSupported
                  ? t('settings.hapticFeedbackDesc', {
                      defaultValue: 'Önemli butonlara ve seçimlere dokunulduğunda hafif titreşim verir.',
                    })
                  : t('settings.hapticFeedbackNotSupported', {
                      defaultValue: 'Cihazınız dokunsal geri bildirimi desteklemiyor.',
                    })
              }
              checked={prefs.hapticFeedback}
              disabled={!isHapticsSupported}
              onToggle={() => {
                triggerHaptic('medium', true)
                setHapticFeedback(!prefs.hapticFeedback)
              }}
            />

            <ToggleRow
              id="showUpdateBanner"
              label={t('settings.showUpdateBanner')}
              description={t('settings.showUpdateBannerDesc')}
              checked={prefs.showUpdateBanner}
              onToggle={() => {
                triggerHaptic('medium', prefs.hapticFeedback)
                setShowUpdateBanner(!prefs.showUpdateBanner)
              }}
            />

            <div className="pt-2 border-t border-surface-muted flex flex-col gap-2">
              <p className="text-xs text-text-muted leading-relaxed">
                {t('settings.resetHiddenAnnouncementsDesc', {
                  defaultValue: 'Kapatılan uygulama duyurularını yeniden görünür yapar.',
                })}
              </p>
              <button
                type="button"
                onClick={handleResetHiddenAnnouncements}
                data-testid="reset-hidden-announcements-btn"
                className="flex items-center justify-between py-2.5 px-3 bg-surface-muted hover:bg-surface-border rounded-xl text-sm text-text-primary transition-colors w-full cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <span className="text-base" aria-hidden="true">&#x1F514;</span>
                  <span>
                    {t('settings.resetHiddenAnnouncements', { defaultValue: 'Gizlenen Duyuruları Sıfırla' })}
                  </span>
                </span>
                {resetAnnouncementsOk && (
                  <span className="text-xs font-semibold text-emerald-400">
                    {t('settings.resetOk', { defaultValue: '✓ Sıfırlandı' })}
                  </span>
                )}
              </button>
            </div>
          </div>
        </>
      )}

      {/* ── SUB-MENU 3: STOP SCREEN (/settings/stop) ── */}
      {activeSection === 'stop' && (
        <>
          <div className="settings-group p-4 flex flex-col gap-4">
            <div>
              <p id="stopMapSplitMode-label" className="text-[15px] text-text-primary font-medium">
                {t('settings.stopMapSplitMode', { defaultValue: 'Durak Haritası Bölünmüş Görünümü' })}
              </p>
              <p className="text-xs text-text-muted mt-0.5 mb-2.5">
                {t('settings.stopMapSplitModeDesc', {
                  defaultValue:
                    'Otomatik modda küçük ekranlarda harita gizlenip tam liste açılır; tek tıkla haritaya geçilebilir.',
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

            <ArrivalDensityPicker
              value={prefs.arrivalListDensity}
              onChange={setArrivalListDensity}
              hapticFeedback={prefs.hapticFeedback}
            />

            <div className="pt-2 border-t border-surface-muted">
              <ToggleRow
                id="showRouteRibbon"
                testId="toggle-route-ribbon"
                label={t('settings.showRouteRibbon')}
                description={t('settings.showRouteRibbonDesc')}
                checked={prefs.showRouteRibbon}
                onToggle={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setShowRouteRibbon(!prefs.showRouteRibbon)
                }}
              />
            </div>
          </div>

          <div className="settings-group p-4 flex flex-col gap-4">
            <p className="settings-heading">
              {t('settings.subTimebar', { defaultValue: 'Zaman Çubuğu & Ekran' })}
            </p>

            <ToggleRow
              id="showTimebar"
              label={t('settings.showTimebar')}
              description={t('settings.showTimebarDesc')}
              checked={prefs.showTimebar}
              onToggle={() => {
                triggerHaptic('selection', prefs.hapticFeedback)
                setShowTimebar(!prefs.showTimebar)
              }}
            />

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
                  {t('settings.timebarFormat')}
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

              <ToggleRow
                id="showCurrentTime"
                label={t('settings.showCurrentTime')}
                description={t('settings.showCurrentTimeDesc')}
                checked={prefs.showCurrentTime}
                onToggle={() => setShowCurrentTime(!prefs.showCurrentTime)}
              />
            </div>

            <div className="pt-2 border-t border-surface-muted">
              <ToggleRow
                id="keepScreenAwake"
                label={t('settings.keepScreenAwake', { defaultValue: 'Ekranı Açık Tut (Durak Ekranı)' })}
                description={
                  isWakeLockSupported
                    ? t('settings.keepScreenAwakeDesc', {
                        defaultValue:
                          'Durak sayfasındayken cihaz ekranının uyku moduna geçmesini engeller (30 dk emniyet zaman aşımı).',
                      })
                    : t('settings.keepScreenAwakeNotSupported', {
                        defaultValue: 'Cihazınız veya tarayıcınız ekran kilidi desteği sunmuyor.',
                      })
                }
                checked={prefs.keepScreenAwake}
                disabled={!isWakeLockSupported}
                onToggle={() => {
                  triggerHaptic('medium', prefs.hapticFeedback)
                  setKeepScreenAwake(!prefs.keepScreenAwake)
                }}
              />
            </div>
          </div>
        </>
      )}

      {/* ── SUB-MENU 4: MAP & GPS (/settings/map) ── */}
      {activeSection === 'map' && (
        <>
          <div className="settings-group p-4 flex flex-col gap-4">
            <p className="settings-heading">
              {t('settings.subMap', { defaultValue: 'Harita' })}
            </p>

            <ToggleRow
              id="useSatellite"
              testId="toggle-satellite-map"
              label={t('settings.useSatellite', { defaultValue: 'Uydu Haritası Kullan' })}
              description={t('settings.useSatelliteDesc', {
                defaultValue:
                  'Haritalarda varsayılan olarak uydu görünümünü kullanır. Standart harita da raster karo indirdiği için veri kullanımında aşırı bir fark yoktur.',
              })}
              checked={satellite}
              onToggle={() => {
                triggerHaptic('selection', prefs.hapticFeedback)
                setSatelliteMode(!satellite)
              }}
            />

            <ToggleRow
              id="mapColorFilter"
              testId="toggle-map-color-filter"
              label={t('settings.mapColorFilter', { defaultValue: 'Harita Renk Filtresi' })}
              description={t('settings.mapColorFilterDesc', {
                defaultValue:
                  'Harita ve uydu karolarında tema uyumlu parlaklık, kontrast ve doygunluk ayarlarını uygular.',
              })}
              checked={prefs.mapColorFilter}
              onToggle={() => {
                triggerHaptic('selection', prefs.hapticFeedback)
                setMapColorFilter(!prefs.mapColorFilter)
              }}
            />
          </div>

          <div className="settings-group p-4 flex flex-col gap-3">
            <p className="settings-heading">
              {t('settings.gpsAndMock', 'GPS ve Sahte Konum')}
            </p>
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
                  {t(
                    'settings.gpsMockWarning',
                    'Eğer gerçek konumunuzu paylaşmak istemiyorsanız, uygulama aşağıdaki sahte konumu kullanır. Haritaya dokunarak veya ok tuşlarıyla konumunuzu değiştirebilirsiniz.',
                  )}
                </p>
              )}
              {gpsDenialUnsaved && (
                <p role="alert" className="text-sm text-text-primary">{t('settings.gpsRevokePersistFailed')}</p>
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
                onClick={() => setShowConsentModal(true)}
                className="mt-1 shrink-0 py-2.5 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-500 text-white transition-colors w-full"
              >
                {t('settings.requestGpsModal', 'Konum İznini İste')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setGpsConsent('denied')}
                className="mt-1 shrink-0 py-2.5 rounded-xl text-xs font-semibold bg-red-900/40 text-red-400 hover:bg-red-900/60 transition-colors w-full"
              >
                {t('settings.revokeGpsModal', 'İzni İptal Et (Sahte Konuma Dön)')}
              </button>
            )}
          </div>

          <div className="settings-group p-4 flex flex-col gap-4">
            <p className="settings-heading">
              {t('settings.subNearby', { defaultValue: 'Yakın Durak Filtresi' })}
            </p>
            <div>
              <label htmlFor="nearby-radius" className="text-sm text-text-secondary block mb-1">
                {t('settings.nearbyRadius', 'Yakın Duraklar: Arama Yarıçapı (metre)')}
              </label>
              <input
                id="nearby-radius"
                type="number"
                min={100}
                max={3000}
                step={100}
                value={prefs.nearbyRadius}
                onChange={(e) => setNearbySettings(Number(e.target.value), prefs.nearbyMax)}
                className="w-32 bg-surface border border-surface-muted rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>
            <div>
              <label htmlFor="nearby-max-stops" className="text-sm text-text-secondary block mb-1">
                {t('settings.nearbyMaxStops', 'Yakın Duraklar: Maksimum Durak Sayısı')}
              </label>
              <input
                id="nearby-max-stops"
                type="number"
                min={5}
                max={50}
                step={1}
                value={prefs.nearbyMax}
                onChange={(e) => setNearbySettings(prefs.nearbyRadius, Number(e.target.value))}
                className="w-32 bg-surface border border-surface-muted rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>
          </div>
        </>
      )}

      {/* ── SUB-MENU 5: ADVANCED (/settings/advanced) ── */}
      {activeSection === 'advanced' && (
        <>
          <div className="settings-group p-4 flex flex-col gap-4">
            <p className="settings-heading">
              {t('settings.subServer', { defaultValue: 'Sunucu & Yenileme' })}
            </p>

            <div>
              <label htmlFor="api-base" className="text-sm text-text-secondary block mb-1">
                {t('settings.apiBase', { defaultValue: 'iett-middle Sunucu Adresi' })}
              </label>
              <input
                id="api-base"
                type="url"
                value={settings.apiBase}
                onChange={(e) => setSettings((s) => ({ ...s, apiBase: e.target.value }))}
                placeholder={t('settings.apiBasePlaceholder', {
                  defaultValue: 'https://iett-middle.yourdomain.com (boş = aynı origin)',
                })}
                aria-describedby="api-base-hint"
                className="w-full bg-surface border border-surface-muted rounded-lg px-3 py-2 text-sm text-text-primary placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              <p id="api-base-hint" className="text-xs text-text-muted mt-1">
                {t('settings.apiBaseHint', { defaultValue: 'Boş bırakırsanız PWA ile aynı origin kullanılır' })}
              </p>
            </div>

            <div>
              <label htmlFor="refresh-interval" className="text-sm text-text-secondary block mb-1">
                {t('settings.refreshInterval', { defaultValue: 'Yenileme Aralığı (saniye)' })}
              </label>
              <input
                id="refresh-interval"
                type="number"
                min={5}
                max={300}
                value={refreshDraft}
                onChange={(e) => {
                  const raw = e.target.value
                  setRefreshDraft(raw)
                  if (raw.trim() === '') return
                  const parsed = Number(raw)
                  if (Number.isFinite(parsed)) {
                    setSettings((s) => ({ ...s, refreshInterval: clampRefreshInterval(parsed) }))
                  }
                }}
                onBlur={() => {
                  const clamped = clampRefreshInterval(
                    refreshDraft.trim() === '' ? settings.refreshInterval : refreshDraft,
                  )
                  setRefreshDraft(String(clamped))
                  setSettings((s) => ({ ...s, refreshInterval: clamped }))
                }}
                className="w-32 bg-surface border border-surface-muted rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            {saved && (
              <p className="text-xs text-eta-soon font-medium">
                {t('settings.saved', { defaultValue: '✓ Ayarlar kaydedildi' })}
              </p>
            )}
          </div>

          <div className="settings-group p-4 flex flex-col gap-3">
            <p className="settings-heading">
              {t('settings.dataBackup', { defaultValue: 'Veri Yedekleme' })}
            </p>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('success', prefs.hapticFeedback)
                exportAllData()
              }}
              className="flex items-center gap-3 py-2.5 px-3 bg-surface-muted hover:bg-surface-border rounded-xl text-sm text-text-primary transition-colors w-full text-left"
            >
              <span className="text-base">&#x1F4E4;</span>{' '}
              {t('settings.exportData', { defaultValue: 'Ayarları Dışa Aktar' })}
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className={`flex items-center gap-3 py-2.5 px-3 rounded-xl text-sm transition-colors w-full text-left ${
                importStatus === 'ok'
                  ? 'bg-emerald-900/50 text-emerald-300'
                  : importStatus === 'err'
                  ? 'bg-red-900/50 text-red-300'
                  : 'bg-surface-muted hover:bg-surface-border text-text-primary'
              }`}
            >
              <span className="text-base">&#x1F4E5;</span>
              {importStatus === 'ok'
                ? t('settings.importOk', { defaultValue: '✓ İçe aktarıldı' })
                : importStatus === 'err'
                ? t('settings.importErr', { defaultValue: '✗ Geçersiz dosya' })
                : t('settings.importData', { defaultValue: 'Ayarları İçe Aktar' })}
            </button>
            {importNotice && (
              <p
                className={`text-xs px-2.5 py-1.5 rounded-lg leading-relaxed ${
                  importStatus === 'err'
                    ? 'bg-red-950/40 text-red-300 border border-red-800/40'
                    : 'bg-brand-950/40 text-brand-300 border border-brand-800/40'
                }`}
              >
                {importNotice}
              </p>
            )}
            <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={handleImport} />
          </div>

          <div className="settings-group p-4 flex flex-col gap-3">
            <p className="text-sm font-semibold text-[var(--color-danger)]">
              {t('settings.categoryDanger', { defaultValue: 'Sıfırlama & Tehlikeli İşlemler' })}
            </p>

            <div className="flex flex-col gap-1.5">
              <p className="text-xs text-text-muted leading-relaxed">
                {t('settings.replayWelcomeDesc', {
                  defaultValue: 'İlk açılış tanıtım ekranını ve konum tercihini yeniden açar.',
                })}
              </p>
              <button
                type="button"
                data-testid="replay-welcome-btn"
                onClick={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setShowWelcomeModal(true)
                }}
                className="py-2.5 px-3 rounded-xl text-xs font-semibold border border-surface-border bg-surface-muted text-text-primary hover:border-text-muted transition-colors w-full"
              >
                {t('settings.replayWelcome', { defaultValue: 'Karşılama Ekranını Tekrar Göster' })}
              </button>
              {gpsDenialUnsaved && (
                <p role="alert" className="text-sm text-text-primary">{t('settings.gpsRevokePersistFailed')}</p>
              )}
            </div>

            <div className="pt-3 border-t border-surface-muted flex flex-col gap-2">
              <p className="text-sm font-semibold text-red-400">
                {t('settings.factoryResetTitle', { defaultValue: 'Tümünü Sıfırla' })}
              </p>
              <p className="text-xs text-text-muted leading-relaxed">
                {t('settings.factoryResetDesc', {
                  defaultValue:
                    'Tüm tercihler, favoriler, sabitlenen duraklar, son aramalar ve yerel önbellek silinir.',
                })}
              </p>
              <button
                type="button"
                data-testid="factory-reset-btn"
                ref={resetOpenerRef}
                onClick={() => setShowResetModal(true)}
                className="py-2.5 px-3 rounded-xl text-xs font-bold border border-red-500/50 bg-red-950/40 text-red-300 hover:bg-red-900/50 transition-colors w-full"
              >
                {t('settings.factoryResetBtn', { defaultValue: 'Tümünü Sıfırla (Fabrika Ayarları)' })}
              </button>
            </div>
          </div>

          <div className="settings-group p-4 flex flex-col gap-3">
            <p className="settings-heading">
              {t('settings.subDeveloper', { defaultValue: 'Geliştirici' })}
            </p>
            <ToggleRow
              id="devDiagnosticsMode"
              testId="toggle-dev-diagnostics"
              label={t('settings.devDiagnosticsMode', { defaultValue: 'Geliştirici Tanılama Kipi' })}
              description={t('settings.devDiagnosticsModeDesc', {
                defaultValue:
                  'Açılış zaman çizelgesi, ağ kaynakları ve önbellek tanılama ekranına erişimi açar.',
              })}
              checked={devDiagnosticsEnabled}
              onToggle={() => {
                triggerHaptic('selection', prefs.hapticFeedback)
                toggleDevDiagnostics()
              }}
            />
            {devDiagnosticsEnabled && (
              <Link
                to="/settings/diagnostics"
                data-testid="open-diagnostics-link"
                className="flex items-center justify-between py-2.5 px-3 rounded-xl text-xs font-semibold border border-surface-border bg-surface-muted hover:bg-surface-border text-text-primary transition-colors"
              >
                <span>
                  {t('settings.openStartupDiagnostics', { defaultValue: 'Açılış Tanılama Ekranını Aç →' })}
                </span>
              </Link>
            )}
          </div>
        </>
      )}

      {/* ── SUB-MENU 6: DEVELOPER DIAGNOSTICS (/settings/diagnostics) ── */}
      {activeSection === 'diagnostics' && (
        devDiagnosticsEnabled ? (
          <Suspense
            fallback={
              <div className="settings-group p-4 text-xs text-text-muted">
                {t('common.loading', { defaultValue: 'Yükleniyor…' })}
              </div>
            }
          >
            <StartupTracePanel />
          </Suspense>
        ) : (
          <Navigate to="/settings/advanced" replace />
        )
      )}

      {showConsentModal && (
        <LocationConsentModal
          onConfirm={() => {
            if (!setGpsConsent('granted')) return false
            setShowConsentModal(false)
            return true
          }}
          onDismiss={() => {
            setGpsConsent('denied')
            setShowConsentModal(false)
          }}
        />
      )}

      {showWelcomeModal && (
        <WelcomeOnboardingModal
          key={prefs.gpsConsent}
          onDismiss={() => setShowWelcomeModal(false)}
          onGrantGps={() => handleWelcomeComplete('granted')}
          onUseMockLocation={() => handleWelcomeComplete('denied')}
        />
      )}

      {showResetModal && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div
            ref={resetDialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="factory-reset-modal-title"
            data-testid="factory-reset-dialog"
            className="w-full max-w-sm max-h-full overflow-y-auto bg-surface-card border border-red-500/60 p-5 flex flex-col gap-3 shadow-2xl"
          >
            <h2 id="factory-reset-modal-title" className="text-base font-bold text-red-400">
              {t('settings.factoryResetConfirmTitle', { defaultValue: 'Tüm Veriler Silinsin mi?' })}
            </h2>
            <p className="text-xs text-text-secondary leading-relaxed">
              {t('settings.factoryResetConfirmDesc', {
                defaultValue:
                  'Sabitlenen duraklar, favoriler, son aramalar, tema/dil tercihleri ve yerel önbellek tamamen temizlenecek. Bu işlem geri alınamaz.',
              })}
            </p>
            {resetFailed && <p role="alert" className="text-sm text-text-primary">{t('settings.resetFailed')}</p>}
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                ref={resetCancelRef}
                disabled={resetting}
                onClick={() => { setShowResetModal(false); setResetFailed(false) }}
                className="flex-1 py-2 text-xs font-semibold border border-surface-border bg-surface-muted text-text-primary"
              >
                {t('nearby.closeModal', { defaultValue: 'İptal' })}
              </button>
              <button
                type="button"
                data-testid="factory-reset-confirm"
                disabled={resetting}
                onClick={() => void handleFactoryReset()}
                className="flex-1 py-2 text-xs font-bold bg-red-600 hover:bg-red-500 text-white disabled:opacity-50"
              >
                {resetting
                  ? t('common.loading', { defaultValue: 'Yükleniyor…' })
                  : t('settings.factoryResetConfirmBtn', { defaultValue: 'Evet, Sıfırla' })}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
