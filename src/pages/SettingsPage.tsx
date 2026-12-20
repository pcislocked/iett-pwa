import { useState, useEffect, useRef, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ensureCurrentVersionStored } from '@/hooks/useVersionBanner'
import { resetDismissedPwaAnnouncements } from '@/hooks/usePwaAnnouncements'
import { type Settings, clampRefreshInterval, loadSettings, saveSettings } from '@/utils/settings'
import { useUserPrefs, type StopMapSplitMode } from '@/hooks/useUserPrefs'
import CompactBackButton from '@/components/CompactBackButton'
import ArrivalDensityPicker from '@/components/ArrivalDensityPicker'
import WelcomeOnboardingModal, { type OnboardingLocationChoice } from '@/components/WelcomeOnboardingModal'
import { useTranslation } from 'react-i18next'
import { useTheme, type Theme } from '@/hooks/useTheme'
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet'
import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'
import * as L from 'leaflet'
import { DEFAULT_MOCK_LOCATION } from '@/hooks/useLocationManager'
import LocationConsentModal from '@/components/LocationConsentModal'
import { useMapTiles } from '@/hooks/useMapTiles'
import { triggerHaptic } from '@/utils/haptics'
import { performFactoryReset } from '@/utils/factoryReset'
import { DpadMapController } from '@/hooks/useDpadMapNavigation'

type SettingsSection = 'language' | 'appearance' | 'stop' | 'map' | 'advanced'

const VALID_SECTIONS = new Set<string>(['language', 'appearance', 'stop', 'map', 'advanced'])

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
        <p id={`${id}-label`} className="text-sm text-text-secondary font-medium">
          {label}
        </p>
        <p id={`${id}-desc`} className="text-xs text-text-muted mt-0.5 leading-relaxed">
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

function HubMenuRow({
  to,
  testId,
  icon,
  title,
  subtitle,
  badge,
}: {
  to: string
  testId: string
  icon: ReactNode
  title: string
  subtitle: string
  badge?: ReactNode
}) {
  return (
    <Link
      to={to}
      data-testid={testId}
      className="flex items-center gap-3.5 px-4 py-3.5 hover:bg-surface-muted/60 active:bg-surface-muted transition-colors"
    >
      <span className="text-text-secondary shrink-0" aria-hidden="true">
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-[15px] font-semibold text-text-primary leading-snug">{title}</p>
        <p className="text-xs text-text-muted mt-0.5 leading-snug">{subtitle}</p>
      </div>
      {badge && <div className="shrink-0">{badge}</div>}
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        className="w-4 h-4 text-text-muted shrink-0"
        aria-hidden="true"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
      </svg>
    </Link>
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
        style={{ fontSize: 14, color: 'var(--color-text-2)', marginBottom: 8, display: 'block' }}
      >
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
              flex: 1,
              padding: '8px 14px',
              borderRadius: 8,
              border: `1px solid ${theme === opt.value ? 'var(--color-brand)' : 'var(--color-border)'}`,
              background: theme === opt.value ? 'var(--color-brand)' : 'transparent',
              color: theme === opt.value ? '#000' : 'var(--color-text-2)',
              fontWeight: theme === opt.value ? 700 : 500,
              cursor: 'pointer',
              fontSize: 13,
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
  const { currentUrl, currentAttribution, currentSubdomains, mapClassName, tileClassName } =
    useMapTiles()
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
  const navigate = useNavigate()
  const { section } = useParams<{ section?: string }>()
  const activeSection: SettingsSection | null =
    section && VALID_SECTIONS.has(section) ? (section as SettingsSection) : null

  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [refreshDraft, setRefreshDraft] = useState<string>(() => String(settings.refreshInterval))
  const [saved, setSaved] = useState(false)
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
    setOnboardingSeen,
    setPageTransitions,
    setMapColorFilter,
  } = useUserPrefs()
  const [showResetModal, setShowResetModal] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [showWelcomeModal, setShowWelcomeModal] = useState(false)

  const handleFactoryReset = async () => {
    setResetting(true)
    triggerHaptic('warning', prefs.hapticFeedback)
    await performFactoryReset()
    window.location.reload()
  }

  const handleWelcomeComplete = (choice: OnboardingLocationChoice) => {
    setOnboardingSeen(true)
    setShowWelcomeModal(false)
    if (choice === 'gps') {
      setGpsConsent('granted')
    } else if (prefs.gpsConsent === 'pending') {
      setGpsConsent('denied')
    }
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

  const sectionTitle =
    activeSection === 'language'
      ? t('settings.menuLanguage', { defaultValue: 'Dil' })
      : activeSection === 'appearance'
      ? t('settings.menuAppearance', { defaultValue: 'Görünüm' })
      : activeSection === 'stop'
      ? t('settings.menuStop', { defaultValue: 'Durak Ekranı' })
      : activeSection === 'map'
      ? t('settings.menuMapGps', { defaultValue: 'Harita ve GPS' })
      : activeSection === 'advanced'
      ? t('settings.menuAdvanced', { defaultValue: 'Gelişmiş' })
      : t('nav.settings', { defaultValue: 'Ayarlar' })

  return (
    <div className="ios-top-safe">
      <div className="page-container px-4 pt-6 pb-8 flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center gap-2.5 min-h-[36px]">
        {activeSection ? (
          <button
            type="button"
            data-testid="settings-sub-back-btn"
            onClick={() => {
              triggerHaptic('selection', prefs.hapticFeedback)
              navigate('/settings')
            }}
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
        ) : (
          <CompactBackButton testId="settings-back-btn" />
        )}
        <h1 className="text-xl font-bold text-text-primary truncate">{sectionTitle}</h1>
      </div>

      {/* ── MAIN HUB (/settings) ── */}
      {activeSection === null && (
        <>
          <nav
            aria-label={t('nav.settings', { defaultValue: 'Ayarlar' })}
            className="bg-surface-card border border-surface-border divide-y divide-surface-border overflow-hidden"
          >
            <HubMenuRow
              to="/settings/language"
              testId="settings-menu-language"
              title={t('settings.menuLanguage', { defaultValue: 'Dil' })}
              subtitle={t('settings.menuLanguageSub', { defaultValue: 'Uygulama arayüz dili' })}
              badge={
                <span className="text-xs font-medium text-text-secondary">
                  {currentLangOption.label}
                </span>
              }
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9 9 0 100-18 9 9 0 000 18z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3.6 9h16.8M3.6 15h16.8M12 3a14.5 14.5 0 010 18M12 3a14.5 14.5 0 000 18" />
                </svg>
              }
            />
            <HubMenuRow
              to="/settings/appearance"
              testId="settings-menu-appearance"
              title={t('settings.menuAppearance', { defaultValue: 'Görünüm' })}
              subtitle={t('settings.menuAppearanceSub', {
                defaultValue: 'Tema, kompakt düzen, animasyon, haptik ve duyurular',
              })}
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1.5M12 19.5V21M4.219 4.219l1.061 1.061M17.72 17.72l1.06 1.06M3 12h1.5M19.5 12H21M4.219 19.781l1.061-1.061M17.72 6.28l1.06-1.06M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
                </svg>
              }
            />
            <HubMenuRow
              to="/settings/stop"
              testId="settings-menu-stop"
              title={t('settings.menuStop', { defaultValue: 'Durak Ekranı' })}
              subtitle={t('settings.menuStopSub', {
                defaultValue: 'Bölünmüş harita, varış yoğunluğu, zaman çubuğu ve ekran kilidi',
              })}
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12" />
                </svg>
              }
            />
            <HubMenuRow
              to="/settings/map"
              testId="settings-menu-map"
              title={t('settings.menuMapGps', { defaultValue: 'Harita ve GPS' })}
              subtitle={t('settings.menuMapGpsSub', {
                defaultValue: 'Uydu görünümü, renk filtresi, sahte konum ve yakın durak aralığı',
              })}
              badge={
                <span
                  className={`text-[10px] font-mono font-bold uppercase px-1.5 py-0.5 ${
                    prefs.gpsConsent === 'granted'
                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                  }`}
                >
                  {prefs.gpsConsent === 'granted'
                    ? t('settings.gpsBadgeLive', { defaultValue: 'GPS' })
                    : t('settings.gpsBadgeMock', { defaultValue: 'Sahte' })}
                </span>
              }
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
                </svg>
              }
            />
            <HubMenuRow
              to="/settings/advanced"
              testId="settings-menu-advanced"
              title={t('settings.menuAdvanced', { defaultValue: 'Gelişmiş' })}
              subtitle={t('settings.menuAdvancedSub', {
                defaultValue: 'Sunucu adresi, yenileme sıklığı, yedekleme ve sıfırlama',
              })}
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75" />
                </svg>
              }
            />
          </nav>

          {/* About Footer Card */}
          <div className="card text-xs text-text-muted flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <p className="font-semibold text-text-secondary text-sm">
                {t('settings.about', { defaultValue: 'Hakkında' })}
              </p>
              <span className="text-text-muted font-mono">v{__APP_VERSION__}</span>
            </div>
            <p className="text-text-secondary leading-relaxed">
              {t('settings.aboutDesc', {
                defaultValue: 'İstanbul otobüs hatlarını gerçek zamanlı takip etmek için açık kaynaklı PWA.',
              })}
            </p>
            <div className="flex flex-col gap-2">
              <p>{t('settings.dataSource', { defaultValue: 'Veri kaynağı: İETT / İBB açık API' })}</p>
              <p className="text-[10px] text-text-muted border-l-2 border-brand-500/30 pl-2">
                <a
                  href="https://data.ibb.gov.tr/license"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-brand-400 underline decoration-slate-600 underline-offset-2"
                >
                  {t('settings.licenseInfo', {
                    defaultValue:
                      'Atıf 4.0 Uluslararası (CC BY 4.0) kapsamında lisanslanan kamu sektörü bilgilerini içerir.',
                  })}
                </a>
              </p>
              <p>{t('settings.backendSource', { defaultValue: 'Arka uç: iett-middle (FastAPI)' })}</p>
            </div>
            <div className="flex flex-wrap gap-4 items-center pt-1 border-t border-surface-muted/50">
              <a
                href="https://pcislocked.net/kvkk#iett-pwa"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-brand-400 hover:text-brand-300 transition-colors w-fit underline decoration-brand-500/40 underline-offset-2"
              >
                🔒 {t('settings.privacyPolicy')}
              </a>
              <a
                href="https://github.com/pcislocked/iett-pwa"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-brand-400 hover:text-brand-300 transition-colors w-fit"
              >
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 fill-current" aria-hidden="true">
                  <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
                </svg>
                GitHub
              </a>
              <Link
                to="/changelog"
                data-testid="settings-changelog-link"
                className="flex items-center gap-1.5 text-brand-400 hover:text-brand-300 transition-colors w-fit"
              >
                📋 {t('settings.changelog', { defaultValue: 'Sürüm Geçmişi' })}
              </Link>
            </div>
          </div>
        </>
      )}

      {/* ── SUB-MENU 1: LANGUAGE (/settings/language) ── */}
      {activeSection === 'language' && (
        <div
          role="radiogroup"
          aria-label={t('settings.menuLanguage', { defaultValue: 'Dil' })}
          className="bg-surface-card border border-surface-border divide-y divide-surface-border overflow-hidden"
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
                  void i18n.changeLanguage(opt.code)
                  document.documentElement.lang = opt.code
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
          <div className="card flex flex-col gap-4">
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

              <ToggleRow
                id="hideBottomBar"
                label={t('settings.hideBottomBar', { defaultValue: 'Alt Gezinme Çubuğunu Gizle' })}
                description={t('settings.hideBottomBarDesc', {
                  defaultValue:
                    'Alt çubuğu gizler ve ana sayfanın üstünde hızlı arama çubuğu gösterir. Çok küçük ekranlarda otomatik olarak aktiftir.',
                })}
                checked={prefs.hideBottomBar}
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

          <div className="card flex flex-col gap-4">
            <p className="text-xs font-bold uppercase tracking-wider text-text-muted">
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
              label={t('settings.showUpdateBanner', { defaultValue: 'Güncelleme Bildirimi Çubuğu' })}
              description={t('settings.showUpdateBannerDesc', {
                defaultValue: 'Uygulama yeni bir sürüme güncellendiğinde ana sayfada bilgi çubuğu göster',
              })}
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
          <div className="card flex flex-col gap-4">
            <div>
              <p id="stopMapSplitMode-label" className="text-sm text-text-secondary font-medium">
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
                label={t('settings.showRouteRibbon', { defaultValue: 'Durak Hat Filtre Şeridi' })}
                description={t('settings.showRouteRibbonDesc', {
                  defaultValue:
                    'Durak ekranının altındaki hat filtreleme butonlarını gösterir (kapatılırsa hat filtreleme gizlenir; eski sürümden geçişlerde açık kalır).',
                })}
                checked={prefs.showRouteRibbon}
                onToggle={() => {
                  triggerHaptic('selection', prefs.hapticFeedback)
                  setShowRouteRibbon(!prefs.showRouteRibbon)
                }}
              />
            </div>
          </div>

          <div className="card flex flex-col gap-4">
            <p className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.subTimebar', { defaultValue: 'Zaman Çubuğu & Ekran' })}
            </p>

            <ToggleRow
              id="showTimebar"
              label={t('settings.showTimebar', { defaultValue: 'Zaman & Yenileme Çubuğunu Göster' })}
              description={t('settings.showTimebarDesc', {
                defaultValue: 'Durak ve araç ekranında GPS/önbellek zaman ve yenileme şeridini gösterir.',
              })}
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

              <ToggleRow
                id="showCurrentTime"
                label={t('settings.showCurrentTime', { defaultValue: 'Canlı Saati Göster (hh:mm:ss)' })}
                description={t('settings.showCurrentTimeDesc', {
                  defaultValue: 'Durak ve Araç zaman barında mevcut saati canlı gösterir',
                })}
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
          <div className="card flex flex-col gap-4">
            <p className="text-xs font-bold uppercase tracking-wider text-text-muted">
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

          <div className="card flex flex-col gap-3">
            <p className="text-xs font-bold uppercase tracking-wider text-text-muted">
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
                onClick={() => {
                  setGpsConsent('denied')
                  setTimeout(() => window.location.reload(), 100)
                }}
                className="mt-1 shrink-0 py-2.5 rounded-xl text-xs font-semibold bg-red-900/40 text-red-400 hover:bg-red-900/60 transition-colors w-full"
              >
                {t('settings.revokeGpsModal', 'İzni İptal Et (Sahte Konuma Dön)')}
              </button>
            )}
          </div>

          <div className="card flex flex-col gap-4">
            <p className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.subNearby', { defaultValue: 'Yakın Durak Filtresi' })}
            </p>
            <div>
              <label className="text-sm text-text-secondary block mb-1">
                {t('settings.nearbyRadius', 'Yakın Duraklar: Arama Yarıçapı (metre)')}
              </label>
              <input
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
              <label className="text-sm text-text-secondary block mb-1">
                {t('settings.nearbyMaxStops', 'Yakın Duraklar: Maksimum Durak Sayısı')}
              </label>
              <input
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
          <div className="card flex flex-col gap-4">
            <p className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.subServer', { defaultValue: 'Sunucu & Yenileme' })}
            </p>

            <div>
              <label className="text-sm text-text-secondary block mb-1">
                {t('settings.apiBase', { defaultValue: 'iett-middle Sunucu Adresi' })}
              </label>
              <input
                type="url"
                value={settings.apiBase}
                onChange={(e) => setSettings((s) => ({ ...s, apiBase: e.target.value }))}
                placeholder={t('settings.apiBasePlaceholder', {
                  defaultValue: 'https://iett-middle.yourdomain.com (boş = aynı origin)',
                })}
                className="w-full bg-surface border border-surface-muted rounded-lg px-3 py-2 text-sm text-text-primary placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              <p className="text-xs text-text-muted mt-1">
                {t('settings.apiBaseHint', { defaultValue: 'Boş bırakırsanız PWA ile aynı origin kullanılır' })}
              </p>
            </div>

            <div>
              <label className="text-sm text-text-secondary block mb-1">
                {t('settings.refreshInterval', { defaultValue: 'Yenileme Aralığı (saniye)' })}
              </label>
              <input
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

          <div className="card flex flex-col gap-3">
            <p className="text-xs font-bold uppercase tracking-wider text-text-muted">
              {t('settings.dataBackup', { defaultValue: 'Veri Yedekleme' })}
            </p>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('success', prefs.hapticFeedback)
                exportAllData()
              }}
              className="flex items-center gap-3 py-2.5 px-3 bg-surface-muted hover:bg-slate-700 rounded-xl text-sm text-text-primary transition-colors w-full text-left"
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
                  : 'bg-surface-muted hover:bg-slate-700 text-text-primary'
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

          <div className="card flex flex-col gap-3">
            <p className="text-xs font-bold uppercase tracking-wider text-red-400">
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
                onClick={() => setShowResetModal(true)}
                className="py-2.5 px-3 rounded-xl text-xs font-bold border border-red-500/50 bg-red-950/40 text-red-300 hover:bg-red-900/50 transition-colors w-full"
              >
                {t('settings.factoryResetBtn', { defaultValue: 'Tümünü Sıfırla (Fabrika Ayarları)' })}
              </button>
            </div>
          </div>
        </>
      )}

      {showConsentModal && (
        <LocationConsentModal
          onConfirm={() => {
            setGpsConsent('granted')
            setShowConsentModal(false)
            setTimeout(() => window.location.reload(), 100)
          }}
          onDismiss={() => {
            setGpsConsent('denied')
            setShowConsentModal(false)
          }}
        />
      )}

      {showWelcomeModal && (
        <WelcomeOnboardingModal
          hapticFeedback={prefs.hapticFeedback}
          onComplete={handleWelcomeComplete}
        />
      )}

      {showResetModal && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="factory-reset-modal-title"
            data-testid="factory-reset-dialog"
            className="w-full max-w-sm bg-surface-card border border-red-500/60 p-5 flex flex-col gap-3 shadow-2xl"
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
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setShowResetModal(false)}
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
