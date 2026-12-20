import { useState, useEffect, useRef, useContext } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { QueryClientContext } from '@tanstack/react-query'
import { ensureCurrentVersionStored } from '@/hooks/useVersionBanner'
import { resetDismissedPwaAnnouncements } from '@/hooks/usePwaAnnouncements'
import { type Settings, clampRefreshInterval, loadSettings, saveSettings } from '@/utils/settings'
import { useUserPrefs, type StopMapSplitMode } from '@/hooks/useUserPrefs'
import CompactBackButton from '@/components/CompactBackButton'
import ArrivalDensityPicker from '@/components/ArrivalDensityPicker'
import MockLocationPicker from '@/components/MockLocationPicker'
import { useTranslation } from 'react-i18next'
import { useTheme, type Theme } from '@/hooks/useTheme'
import { DEFAULT_MOCK_LOCATION } from '@/hooks/useLocationManager'
import LocationConsentModal from '@/components/LocationConsentModal'
import { useMapTiles } from '@/hooks/useMapTiles'
import { triggerHaptic } from '@/utils/haptics'
import { nukeAllAppData } from '@/utils/nukeAppData'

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

  useEffect(() => {
    const prev = document.activeElement
    cancelBtnRef.current?.focus()
    return () => {
      if (prev instanceof HTMLElement && document.contains(prev)) prev.focus()
    }
  }, [])

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onCancel()
        return
      }
      if (e.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled])'),
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [onCancel])

  const modal = (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm px-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="nuke-confirm-title"
        data-testid="nuke-confirm-modal"
        className="bg-surface-card border border-red-500/40 rounded-2xl w-full max-w-sm p-5 flex flex-col gap-4 shadow-2xl"
      >
        <div className="flex items-center gap-2.5 text-red-400">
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

export default function SettingsPage() {
  const { t, i18n } = useTranslation()
  const queryClient = useContext(QueryClientContext)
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
    setHomeCompactMode,
    setPageTransitions,
    setMapColorFilter,
  } = useUserPrefs()
  const { satellite, setSatelliteMode } = useMapTiles()
  const fileRef = useRef<HTMLInputElement>(null)
  const [importStatus, setImportStatus] = useState<'idle' | 'ok' | 'err'>('idle')
  const [importNotice, setImportNotice] = useState<string | null>(null)
  const [showConsentModal, setShowConsentModal] = useState(false)
  const [showNukeConfirm, setShowNukeConfirm] = useState(false)
  const [resetAnnouncementsOk, setResetAnnouncementsOk] = useState(false)
  const resetAnnouncementsTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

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

  const handleNukeEverything = async () => {
    setShowNukeConfirm(false)
    await nukeAllAppData(queryClient)
    window.location.replace('/')
  }

  const isWakeLockSupported = typeof navigator !== 'undefined' && 'wakeLock' in navigator
  const isHapticsSupported = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'

  const isMounted = useRef(true)
  const lastSavedRef = useRef<string>(JSON.stringify(settings))

  // Clean up timers on unmount so stale updates don't fire after navigation
  useEffect(() => {
    ensureCurrentVersionStored()
    isMounted.current = true
    return () => {
      isMounted.current = false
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
        reloadTimer.current = setTimeout(() => { window.location.reload() }, 1000)
      } else {
        triggerHaptic('warning', prefs.hapticFeedback)
        setImportStatus('err')
        if (res.error) setImportNotice(res.error)
        statusTimer.current = setTimeout(() => { setImportStatus('idle'); setImportNotice(null) }, 3000)
      }
    } catch {
      if (!isMounted.current) return
      triggerHaptic('warning', prefs.hapticFeedback)
      setImportStatus('err')
      statusTimer.current = setTimeout(() => { setImportStatus('idle'); setImportNotice(null) }, 3000)
    }
  }

  return (
    <div className="page-container px-4 py-8 pb-6 flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <CompactBackButton testId="settings-back-btn" />
        <h1 className="text-xl font-bold">{t('nav.settings', { defaultValue: 'Ayarlar' })}</h1>
      </div>

      {/* ── Category 1: Appearance & Language ────────────────────────────── */}
      <section className="card flex flex-col gap-4" aria-labelledby="cat-appearance">
        <h2 id="cat-appearance" className="text-xs font-bold uppercase tracking-wider text-text-muted">
          {t('settings.categoryAppearance')}
        </h2>

        <div>
          <label htmlFor="settings-language-select" className="text-sm text-text-secondary block mb-1">
            {t('settings.language', { defaultValue: 'Dil / Language' })}
          </label>
          <select
            id="settings-language-select"
            value={i18n.language}
            onChange={(e) => {
              i18n.changeLanguage(e.target.value)
              document.documentElement.lang = e.target.value
            }}
            className="w-full bg-surface border border-surface-muted rounded-lg
                       px-3 py-2 text-sm text-text-primary
                       focus:outline-none focus:ring-1 focus:ring-brand-500"
          >
            <option value="tr" className="bg-surface-card">Türkçe</option>
            <option value="en" className="bg-surface-card">English</option>
            <option value="ku" className="bg-surface-card">Kurdî</option>
          </select>
        </div>

        <ThemeSwitcher hapticFeedback={prefs.hapticFeedback} />

        <div className="flex items-center justify-between gap-3 pt-1 border-t border-surface-muted/60">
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

        <ArrivalDensityPicker
          value={prefs.arrivalListDensity}
          onChange={setArrivalListDensity}
          hapticFeedback={prefs.hapticFeedback}
        />

        <div className="flex items-center justify-between gap-3">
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

        <div className="flex items-center justify-between gap-3">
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

      {/* ── Category 2: Stop Screen & Time Bar ───────────────────────────── */}
      <section className="card flex flex-col gap-4" aria-labelledby="cat-stop-view">
        <h2 id="cat-stop-view" className="text-xs font-bold uppercase tracking-wider text-text-muted">
          {t('settings.categoryStopView')}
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

        <div className="flex items-center justify-between gap-3 pt-1 border-t border-surface-muted/60">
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

        <div className="flex items-center justify-between gap-3">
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

          <div className="flex items-center justify-between">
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

        <div className="flex items-center justify-between pt-1 border-t border-surface-muted/60">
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

      {/* ── Category 3: Map & Nearby Stops ───────────────────────────────── */}
      <section className="card flex flex-col gap-4" aria-labelledby="cat-map-nearby">
        <h2 id="cat-map-nearby" className="text-xs font-bold uppercase tracking-wider text-text-muted">
          {t('settings.categoryMapNearby')}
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

        <div className="flex items-center justify-between gap-3">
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

        <div className="pt-2 border-t border-surface-muted/60 flex flex-col gap-4">
          <div>
            <label htmlFor="settings-nearby-radius" className="text-sm text-text-secondary block mb-1">
              {t('settings.nearbyRadius', 'Yakın Duraklar: Arama Yarıçapı (metre)')}
            </label>
            <input
              id="settings-nearby-radius"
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
            <label htmlFor="settings-nearby-max-stops" className="text-sm text-text-secondary block mb-1">
              {t('settings.nearbyMaxStops', 'Yakın Duraklar: Maksimum Durak Sayısı')}
            </label>
            <input
              id="settings-nearby-max-stops"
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
      </section>

      {/* ── Category 4: GPS & Mock Location ──────────────────────────────── */}
      <section className="card flex flex-col gap-3" aria-labelledby="cat-gps">
        <h2 id="cat-gps" className="text-xs font-bold uppercase tracking-wider text-text-muted">
          {t('settings.gpsAndMock', 'GPS ve Sahte Konum')}
        </h2>
        <div className="flex flex-col gap-1">
          <p className="text-sm text-text-secondary font-medium">
            {prefs.gpsConsent === 'granted' ? t('settings.gpsConsentGranted', 'Konum İzni: Verildi') : prefs.gpsConsent === 'denied' ? t('settings.gpsConsentDenied', 'Konum İzni: Reddedildi') : t('settings.gpsConsentWaiting', 'Konum İzni: Bekliyor')}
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
            onClick={() => setShowConsentModal(true)}
            className="mt-2 shrink-0 py-2.5 rounded-xl text-xs font-semibold bg-brand-600 hover:bg-brand-500 text-white transition-colors w-full"
          >
            {t('settings.requestGpsModal', 'Konum İznini İste')}
          </button>
        ) : (
          <button
            onClick={() => {
              setGpsConsent('denied')
              if (reloadTimer.current) clearTimeout(reloadTimer.current)
              reloadTimer.current = setTimeout(() => window.location.reload(), 100)
            }}
            className="mt-2 shrink-0 py-2.5 rounded-xl text-xs font-semibold bg-red-900/40 text-red-400 hover:bg-red-900/60 transition-colors w-full"
          >
            {t('settings.revokeGpsModal', 'İzni İptal Et (Sahte Konuma Dön)')}
          </button>
        )}
      </section>

      {/* ── Category 5: Notifications & Interaction ──────────────────────── */}
      <section className="card flex flex-col gap-4" aria-labelledby="cat-notifications">
        <h2 id="cat-notifications" className="text-xs font-bold uppercase tracking-wider text-text-muted">
          {t('settings.categoryNotifications')}
        </h2>

        <div className="flex items-center justify-between">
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

        <div className="flex items-center justify-between">
          <div>
            <p id="showUpdateBanner-label" className="text-sm text-text-secondary font-medium">
              {t('settings.showUpdateBanner', { defaultValue: 'Güncelleme Bildirimi Çubuğu' })}
            </p>
            <p id="showUpdateBanner-desc" className="text-xs text-text-muted mt-0.5">
              {t('settings.showUpdateBannerDesc', { defaultValue: 'Uygulama yeni bir sürüme güncellendiğinde ana sayfada bilgi çubuğu göster' })}
            </p>
          </div>
          <button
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
              <span className="text-xs font-semibold text-emerald-400">
                {t('settings.resetOk', { defaultValue: '✓ Sıfırlandı' })}
              </span>
            )}
          </button>
        </div>
      </section>

      {/* ── Category 6: Connection & Server ──────────────────────────────── */}
      <section className="card flex flex-col gap-4" aria-labelledby="cat-connection">
        <h2 id="cat-connection" className="text-xs font-bold uppercase tracking-wider text-text-muted">
          {t('settings.categoryConnection')}
        </h2>

        <div>
          <label htmlFor="settings-api-base" className="text-sm text-text-secondary block mb-1">
            {t('settings.apiBase', { defaultValue: 'iett-middle Sunucu Adresi' })}
          </label>
          <input
            id="settings-api-base"
            type="url"
            value={settings.apiBase}
            onChange={(e) => setSettings((s) => ({ ...s, apiBase: e.target.value }))}
            placeholder={t('settings.apiBasePlaceholder', { defaultValue: 'https://iett-middle.yourdomain.com (boş = aynı origin)' })}
            className="w-full bg-surface border border-surface-muted rounded-lg
                       px-3 py-2 text-sm text-text-primary placeholder-slate-500
                       focus:outline-none focus:ring-1 focus:ring-brand-500"
          />
          <p className="text-xs text-text-muted mt-1">
            {t('settings.apiBaseHint', { defaultValue: 'Boş bırakırsanız PWA ile aynı origin kullanılır' })}
          </p>
        </div>

        <div>
          <label htmlFor="settings-refresh-interval" className="text-sm text-text-secondary block mb-1">
            {t('settings.refreshInterval', { defaultValue: 'Yenileme Aralığı (saniye)' })}
          </label>
          <input
            id="settings-refresh-interval"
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
            className="w-32 bg-surface border border-surface-muted rounded-lg
                       px-3 py-2 text-sm text-text-primary
                       focus:outline-none focus:ring-1 focus:ring-brand-500"
          />
        </div>
      </section>

      {saved && (
        <p className="text-sm text-eta-soon text-center">{t('settings.saved', { defaultValue: '✓ Ayarlar kaydedildi' })}</p>
      )}

      {/* ── Category 7: Data Backup & Danger Zone ("Nuke Everything") ────── */}
      <section className="card flex flex-col gap-3" aria-labelledby="cat-backup">
        <h2 id="cat-backup" className="text-xs font-bold uppercase tracking-wider text-text-muted">
          {t('settings.dataBackup', { defaultValue: 'Veri Yedekleme' })}
        </h2>
        <button
          onClick={() => {
            triggerHaptic('success', prefs.hapticFeedback)
            exportAllData()
          }}
          className="flex items-center gap-3 py-2.5 px-3 bg-surface-muted hover:bg-slate-700
                     rounded-xl text-sm text-text-primary transition-colors w-full text-left"
        >
          <span className="text-base">&#x1F4E4;</span> {t('settings.exportData', { defaultValue: 'Ayarları Dışa Aktar' })}
        </button>
        <button
          onClick={() => fileRef.current?.click()}
          className={`flex items-center gap-3 py-2.5 px-3 rounded-xl text-sm transition-colors w-full text-left ${
            importStatus === 'ok'  ? 'bg-emerald-900/50 text-emerald-300' :
            importStatus === 'err' ? 'bg-red-900/50 text-red-300' :
            'bg-surface-muted hover:bg-slate-700 text-text-primary'
          }`}
        >
          <span className="text-base">&#x1F4E5;</span>
          {importStatus === 'ok' ? t('settings.importOk', { defaultValue: '✓ İçe aktarıldı' }) : importStatus === 'err' ? t('settings.importErr', { defaultValue: '✗ Geçersiz dosya' }) : t('settings.importData', { defaultValue: 'Ayarları İçe Aktar' })}
        </button>
        {importNotice && (
          <p className={`text-xs px-2.5 py-1.5 rounded-lg leading-relaxed ${importStatus === 'err' ? 'bg-red-950/40 text-red-300 border border-red-800/40' : 'bg-brand-950/40 text-brand-300 border border-brand-800/40'}`}>
            {importNotice}
          </p>
        )}
        <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={handleImport} />

        <div className="pt-3 mt-1 border-t border-red-900/40 flex flex-col gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-red-400">
            {t('settings.categoryDanger')}
          </p>
          <p className="text-xs text-text-muted leading-relaxed">
            {t('settings.nukeAllDesc')}
          </p>
          <button
            type="button"
            data-testid="nuke-all-btn"
            onClick={() => {
              triggerHaptic('warning', prefs.hapticFeedback)
              setShowNukeConfirm(true)
            }}
            className="flex items-center gap-3 py-2.5 px-3 bg-red-950/50 hover:bg-red-900/60 border border-red-800/50
                       rounded-xl text-sm font-semibold text-red-300 transition-colors w-full text-left cursor-pointer"
          >
            <span className="text-base" aria-hidden="true">🗑️</span>
            <span>{t('settings.nukeAll')}</span>
          </button>
        </div>
      </section>

      {showConsentModal && (
        <LocationConsentModal
          onConfirm={() => {
            setGpsConsent('granted')
            setShowConsentModal(false)
            if (reloadTimer.current) clearTimeout(reloadTimer.current)
            reloadTimer.current = setTimeout(() => window.location.reload(), 100)
          }}
          onDismiss={() => {
            setGpsConsent('denied')
            setShowConsentModal(false)
          }}
        />
      )}

      {showNukeConfirm && (
        <NukeConfirmModal
          onCancel={() => setShowNukeConfirm(false)}
          onConfirm={() => { void handleNukeEverything() }}
        />
      )}

      {/* ── Category 8: About ────────────────────────────────────────────── */}
      <section className="card text-xs text-text-muted flex flex-col gap-3" aria-labelledby="cat-about">
        <div className="flex items-center justify-between">
          <h2 id="cat-about" className="font-semibold text-text-secondary text-sm">{t('settings.about', { defaultValue: 'Hakkında' })}</h2>
          <span className="text-text-muted">v{__APP_VERSION__}</span>
        </div>
        <p className="text-text-secondary leading-relaxed">
          {t('settings.aboutDesc', { defaultValue: 'İstanbul otobüs hatlarını gerçek zamanlı takip etmek için açık kaynaklı PWA.' })}
        </p>
        <div className="flex flex-col gap-2">
          <p>{t('settings.dataSource', { defaultValue: 'Veri kaynağı: İETT / İBB açık API' })}</p>
          <p className="text-[10px] text-text-muted border-l-2 border-brand-500/30 pl-2">
            <a href="https://data.ibb.gov.tr/license" target="_blank" rel="noopener noreferrer" className="hover:text-brand-400 underline decoration-slate-600 underline-offset-2">
              {t('settings.licenseInfo', { defaultValue: 'Atıf 4.0 Uluslararası (CC BY 4.0) kapsamında lisanslanan kamu sektörü bilgilerini içerir.' })}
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
            className="flex items-center gap-1.5 text-brand-400 hover:text-brand-300 transition-colors w-fit"
          >
            📋 {t('settings.changelog', { defaultValue: 'Sürüm Geçmişi' })}
          </Link>
        </div>
      </section>
    </div>
  )
}
