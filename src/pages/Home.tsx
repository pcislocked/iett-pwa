import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import PinnedStopRow from '@/components/PinnedStopRow'
import AppLogo from '@/components/AppLogo'
import { PINNED_STOPS_MAX, useUserPrefs, type PinnedStop } from '@/hooks/useUserPrefs'
import { getRecent, type RecentSearch } from '@/hooks/useRecentSearches'
import { api, type NearbyStop, type ScheduledDeparture, type OfficialAnnouncementItem, type OfficialAnnouncementsResponse, type RouteMetadata } from '@/api/client'
import { distanceLabel } from '@/utils/distance'
import LocationConsentModal from '@/components/LocationConsentModal'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'
import { triggerHaptic } from '@/utils/haptics'
import { useLocationManager } from '@/hooks/useLocationManager'
import { useHomeBundle } from '@/hooks/useHomeBundle'
import { useViewportBundleCodes } from '@/hooks/useViewportBundleCodes'
import { STOP_NAME_BACKFILLED_EVENT } from '@/utils/stopNameUtils'
import { etaTextClass } from '@/utils/etaColor'
import { useFavorites } from '@/hooks/useFavorites'
import { useGlobalNotices } from '@/hooks/useGlobalNotices'
import { getDirectionLabel } from '@/utils/routeDirectionLabels'
import { useSharedRouteTickerNowMs } from '@/hooks/useSharedRouteTickerClock'
import { useRouteTickerData } from '@/hooks/useRouteTickerData'
import PullToRefresh from '@/components/PullToRefresh'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { isRecentAnnouncement } from '@/utils/dateUtils'
import { useKioskMode } from '@/hooks/useKioskMode'
import { useIsAppBarHidden } from '@/hooks/useCompactViewport'
import MetrobusIcon from '@/components/MetrobusIcon'
import { useVersionBanner } from '@/hooks/useVersionBanner'
import UpdateBanner from '@/components/UpdateBanner'
import { usePwaAnnouncements } from '@/hooks/usePwaAnnouncements'
import { useBoardNavigation } from '@/hooks/useEmbedConfig'
import AnnouncementCard from '@/components/AnnouncementCard'
import pkg from '../../package.json'

export const HOME_FAVORITES_LIMIT = 10

// ── Quick-access item ──────────────────────────────────────────────────────────
function QuickRow({
  to,
  state,
  href,
  onPress,
  icon,
  label,
  sub,
  external,
}: {
  to?: string
  state?: unknown
  href?: string
  onPress?: () => void
  icon: React.ReactNode
  label: string
  sub: string
  external?: boolean
}) {
  const inner = (
    <>
      <span style={{ color: 'var(--wp-accent)' }} className="shrink-0 w-5 h-5 flex items-center justify-center">
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-text-primary flex items-center gap-1.5">
          <span>{label}</span>
          {external && (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5 text-text-muted shrink-0">
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
          )}
        </div>
        {sub && <div className="text-xs text-text-secondary">{sub}</div>}
      </div>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
           className="w-4 h-4 shrink-0 text-text-muted">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
      </svg>
    </>
  )
  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="metro-row">
        {inner}
      </a>
    )
  }
  if (to) return <Link to={to} state={state} className="metro-row">{inner}</Link>
  return <button onClick={onPress} className="metro-row w-full text-left">{inner}</button>
}

function LoadingDots({ text }: { text: string }) {
  const [frame, setFrame] = useState(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    timerRef.current = setInterval(() => setFrame(f => (f + 1) % 4), 400)
    return () => { if (timerRef.current) clearInterval(timerRef.current) }
  }, [])
  const dots = ['·', '··', '···', '····'][frame]
  return (
    <div aria-live="polite" className="flex items-center gap-2.5 px-4 py-3 min-h-[52px]">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}
           className="w-4 h-4 shrink-0 text-text-muted">
        <path strokeLinecap="round" strokeLinejoin="round"
          d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
        <path strokeLinecap="round" strokeLinejoin="round"
          d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
      </svg>
      <span className="text-[13px] text-text-muted">
        {text}<span aria-hidden="true" className="font-mono">{dots}</span>
      </span>
    </div>
  )
}

const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000

function getIstanbulWallClock(nowMs: number): { dayType: 'H' | 'C' | 'P'; minutesNow: number } {
  const tr = new Date(nowMs + ISTANBUL_OFFSET_MS)
  const day = tr.getUTCDay()
  const dayType: 'H' | 'C' | 'P' = day === 0 ? 'P' : day === 6 ? 'C' : 'H'
  return { dayType, minutesNow: tr.getUTCHours() * 60 + tr.getUTCMinutes() }
}

function minutesToNextDeparture(
  schedule: ScheduledDeparture[],
  dayType: 'H' | 'C' | 'P',
  direction: string,
  minutesNow: number,
): number | null {
  let best: number | null = null
  for (const row of schedule) {
    if (row.day_type !== dayType || row.direction !== direction) continue
    const [h, m] = row.departure_time.split(':').map(Number)
    if (!Number.isFinite(h) || !Number.isFinite(m)) continue
    const delta = (h * 60 + m) - minutesNow
    if (delta < 0) continue
    if (best === null || delta < best) best = delta
  }
  return best
}

function RouteTickerRow({
  code,
  name,
  icon,
  preloaded,
  skipAutoFetch = false,
}: {
  code: string
  name: string
  icon: string
  preloaded?: { schedule: ScheduledDeparture[]; metadata: RouteMetadata[] } | null
  skipAutoFetch?: boolean
}) {
  const navigate = useNavigate()
  const { href: boardHref } = useBoardNavigation()
  const { t } = useTranslation()
  const minUnit = t('common.min', { defaultValue: 'dk' })
  const nowMs = useSharedRouteTickerNowMs()
  const fetched = useRouteTickerData(skipAutoFetch ? '' : code)
  const data = skipAutoFetch ? (preloaded ?? null) : fetched.data
  const loading = skipAutoFetch ? !preloaded : fetched.loading

  const ticker = useMemo(() => {
    if (!data) return [] as Array<{ dir: string; label: string; eta: string; etaMinutes: number | null }>
    const { schedule, metadata } = data
    const { dayType, minutesNow } = getIstanbulWallClock(nowMs)
    const hasMetadata = !!metadata?.length
    const dirs = [...new Set(schedule.filter((s) => s.day_type === dayType).map((s) => s.direction))]
      .sort((a, b) => (a === 'D' ? -1 : b === 'D' ? 1 : a.localeCompare(b)))
      .slice(0, 2)

    return dirs.map((dir) => {
      const mins = minutesToNextDeparture(schedule, dayType, dir, minutesNow)
      const eta = mins === null ? '--' : mins > 30 ? '30+' : `${mins}${minUnit}`
      return { dir, label: getDirectionLabel(dir, metadata, hasMetadata), eta, etaMinutes: mins }
    })
  }, [data, nowMs, minUnit])

  return (
    <button
      onClick={() => navigate(boardHref(`/routes/${code}`))}
      className="w-full px-4 py-2.5 min-h-[64px] bg-surface-card active:bg-surface-muted transition-colors text-left"
    >
      <div className="flex items-center gap-2.5">
        <span className="text-base shrink-0 leading-none">{icon}</span>
        <span className="flex-1 text-[13px] font-bold text-text-primary truncate leading-tight font-mono">{code}</span>
        <svg className="w-3.5 h-3.5 text-text-muted shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
        </svg>
      </div>

      <div className="mt-0.5 pl-[26px]">
        <span className="text-[11px] text-text-secondary truncate block leading-tight">{name}</span>
      </div>

      <div className="mt-1 pl-[26px] flex items-center gap-x-2.5 min-h-[18px] overflow-hidden whitespace-nowrap">
        {loading && ticker.length === 0 ? (
          <>
            <span className="w-20 h-4 rounded-full bg-surface-muted animate-pulse" />
            <span className="w-20 h-4 rounded-full bg-surface-muted animate-pulse opacity-50" />
          </>
        ) : ticker.length > 0 ? (
          ticker.map((t) => {
            const color = t.etaMinutes === null ? 'text-text-muted' : etaTextClass(Math.min(t.etaMinutes, 30))
            return (
              <span key={`${code}-${t.dir}`} className={`text-[11px] font-bold font-mono ${color} max-w-[48%] truncate`}>
                {t.label}:{t.eta}
              </span>
            )
          })
        ) : (
          <span className="text-[11px] text-text-muted">—</span>
        )}
      </div>
    </button>
  )
}

export default function Home() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { href: boardHref } = useBoardNavigation()
  const isKiosk = useKioskMode()
  const hideAppBar = useIsAppBarHidden()
  const { prefs, completeOnboarding, gpsDenialUnsaved } = useUserPrefs()
  const {
    transition: versionTransition,
    isVisible: isUpdateBannerVisible,
    dismissBanner: dismissUpdateBanner,
  } = useVersionBanner(prefs.showUpdateBanner)
  const {
    announcements: pwaAnnouncements,
    dismissAnnouncement: dismissPwaAnnouncement,
  } = usePwaAnnouncements()
  const { pinnedStops } = prefs
  const { favorites } = useFavorites()

  // ── Recent searches (auto-refreshed when Durak #<dcode> backfill fires) ──
  const [recents, setRecents] = useState<RecentSearch[]>(() => getRecent())
  useEffect(() => {
    const onBackfill = () => setRecents(getRecent())
    window.addEventListener(STOP_NAME_BACKFILLED_EVENT, onBackfill)
    return () => window.removeEventListener(STOP_NAME_BACKFILLED_EVENT, onBackfill)
  }, [])

  // ── Nearest stops & consolidated Home Bundle ──────────────────────────────
  const { location, loading: gpsLoading, acceptPosition } = useLocationManager()
  const handleWelcomeComplete = (consent: 'granted' | 'denied') => {
    const saved = completeOnboarding(consent)
    if (!saved && consent === 'granted') return false
    triggerHaptic('success', prefs.hapticFeedback)
    return true
  }

  const visibleFavorites = useMemo(
    () => favorites.slice(0, HOME_FAVORITES_LIMIT),
    [favorites],
  )

  const bundleStopCodes = useMemo(() => {
    const codes: string[] = []
    for (const p of pinnedStops) codes.push(p.dcode)
    for (const f of visibleFavorites) {
      if (f.kind === 'stop') codes.push(f.dcode)
    }
    for (const r of recents.slice(0, 5)) {
      if (r.kind === 'stop') codes.push(r.code)
    }
    return codes
  }, [pinnedStops, visibleFavorites, recents])

  const bundleRouteCodes = useMemo(() => {
    const codes: string[] = []
    for (const f of visibleFavorites) {
      if (f.kind === 'route') codes.push(f.hat_kodu)
    }
    for (const r of recents.slice(0, 5)) {
      if (r.kind === 'route') codes.push(r.code)
    }
    return codes
  }, [visibleFavorites, recents])

  const {
    registerRowRef,
    visibleStopCodes,
    visibleRouteCodes,
  } = useViewportBundleCodes(bundleStopCodes, bundleRouteCodes)

  const {
    bundle,
    bundleActive,
    bundleLoading,
    bundleStreaming,
    nearbyStreaming,
    bundleError,
    unsupported: bundleUnsupported,
    requestedStopCodes: bundleRequestedStops,
    requestedRouteCodes: bundleRequestedRoutes,
    refetch: refetchBundle,
  } = useHomeBundle({
    stopCodes: visibleStopCodes,
    routeCodes: visibleRouteCodes,
    allStopCodes: bundleStopCodes,
    allRouteCodes: bundleRouteCodes,
    location,
    enabled: !isKiosk,
  })

  const { data: legacyGlobalNotices } = useGlobalNotices(!bundleActive)
  const { data: legacyOfficialAnnouncements } = useQuery<OfficialAnnouncementsResponse>({
    queryKey: ['announcements', 'official', 0],
    queryFn: ({ signal }) => (api.notices?.official ? api.notices.official(0, { signal }) : Promise.resolve({ page: 0, total_items: 0, items: [] })),
    staleTime: 5 * 60 * 1000,
    enabled: !bundleActive,
  })

  const globalNotices = bundle?.global_notices ?? legacyGlobalNotices
  const officialAnnouncements = bundle?.official_announcements ?? legacyOfficialAnnouncements

  const todayAnnouncements = useMemo(() => {
    if (!officialAnnouncements?.items) return [] as OfficialAnnouncementItem[]
    return officialAnnouncements.items.filter((item: OfficialAnnouncementItem) => isRecentAnnouncement(item.date))
  }, [officialAnnouncements])

  const [legacyNearbyStops, setLegacyNearbyStops] = useState<NearbyStop[]>([])
  const [apiLoading, setApiLoading] = useState(false)
  const [apiError, setApiError] = useState<string | null>(null)
  const nearbyAbortRef = useRef<AbortController | null>(null)

  const fetchNearby = useCallback(() => {
    if (!location || bundleActive) return
    nearbyAbortRef.current?.abort()
    const abort = new AbortController()
    nearbyAbortRef.current = abort
    setApiLoading(true)
    setApiError(null)
    api.stops.nearby(location[0], location[1], 15, 500, { signal: abort.signal })
      .then(stops => {
        if (abort.signal.aborted) return
        setLegacyNearbyStops(
          [...stops]
            .sort((a, b) => (Number(a.distance_m) || 0) - (Number(b.distance_m) || 0))
            .slice(0, 5),
        )
      })
      .catch((err) => {
        if (abort.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return
        console.error(err)
        setApiError('Duraklar yüklenemedi.')
      })
      .finally(() => {
        if (!abort.signal.aborted) {
          setApiLoading(false)
        }
      })
    return abort
  }, [location, bundleActive])

  useEffect(() => {
    fetchNearby()
    return () => {
      nearbyAbortRef.current?.abort()
    }
  }, [fetchNearby])

  const bundleNearby = bundle?.nearby
  const nearbyStops = useMemo(() => {
    if (bundleNearby) {
      return [...bundleNearby]
        .sort((a, b) => (Number(a.distance_m) || 0) - (Number(b.distance_m) || 0))
        .slice(0, 5)
    }
    return legacyNearbyStops
  }, [bundleNearby, legacyNearbyStops])

  const nearbyLoading = bundleActive
    ? (bundleLoading || nearbyStreaming) && nearbyStops.length === 0
    : apiLoading
  const nearbyError = bundleActive
    ? (bundleError && nearbyStops.length === 0 && Object.keys(bundle?.stops ?? {}).length === 0
      ? t('common.error')
      : null)
    : apiError
  const bundleStopScope = useMemo(() => new Set(bundleRequestedStops), [bundleRequestedStops])
  const bundleRouteScope = useMemo(() => new Set(bundleRequestedRoutes), [bundleRequestedRoutes])
  const shouldUseBundle = (kind: 'stop' | 'route', code: string, entry: unknown) => {
    if (!bundleActive) return false
    if (entry) return true
    const inScope = kind === 'stop' ? bundleStopScope.has(code) : bundleRouteScope.has(code)
    // All rows in Home bundle scope stay managed by the viewport stream (off-screen rows
    // hydrate on scroll and transient errors never trigger per-row legacy fan-out).
    if (inScope) return !bundleUnsupported
    return bundleLoading || bundleStreaming || (!!bundleError && !bundleUnsupported)
  }
  const isRowPending = (entry: unknown) => bundleActive && !entry && !bundleError
  const compactRows = prefs.homeCompactRows

  return (
    <PullToRefresh onRefresh={async () => { window.location.reload(); await new Promise(r => setTimeout(r, 600)); }}>
      <div className="page-container pb-4">
      {gpsDenialUnsaved && (
        <p role="alert" className="p-3 text-sm text-text-primary">{t('settings.gpsRevokePersistFailed')}</p>
      )}

      {/* ── Title bar ────────────────────────────────────────────────────────── */}
      <div className="safe-area-pt border-b border-surface-border">
        <div className="px-4 max-[300px]:px-2 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 h-8">
            <AppLogo className="w-6 h-6 shrink-0" />
            <span className="text-xl font-bold text-text-primary tracking-tight truncate">iett-pwa</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {pkg.version.startsWith('0.') && (
              <span className="bg-amber-500/20 text-amber-800 dark:text-amber-400 border border-amber-500/30 dark:border-transparent text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider">Beta</span>
            )}
            <span className="text-text-muted font-mono text-xs">v{pkg.version}</span>
          </div>
        </div>
      </div>

      {/* ── Top Search Trigger (shown when bottom AppBar is hidden) ──────────── */}
      {hideAppBar && !isKiosk && (
        <div className="px-4 max-[300px]:px-2 pt-3 pb-2">
          <button
            type="button"
            data-testid="home-top-search-bar"
            onClick={() => navigate('/search', { state: { transition: 'fade' } })}
            className="relative w-full text-left bg-surface-card border border-surface-border rounded-2xl
                       pl-11 pr-10 py-3.5 text-slate-500 text-[15px] truncate
                       hover:border-brand-500/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors"
          >
            <svg
              className="absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-text-muted pointer-events-none"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
              />
            </svg>
            {t('search.placeholder', { defaultValue: 'Hat kodu, durak adı veya numara...' })}
          </button>
        </div>
      )}

      {/* ── App Update Banner ─────────────────────────────────────────────────── */}
      {!isKiosk && isUpdateBannerVisible && versionTransition && (
        <UpdateBanner
          oldVersion={versionTransition.oldVersion}
          newVersion={versionTransition.newVersion}
          onDismiss={dismissUpdateBanner}
          hapticFeedback={prefs.hapticFeedback}
        />
      )}

      {/* ── Unified Announcements Section (PWA + NTCAPI + Official İETT) ────────── */}
      {!isKiosk &&
        (pwaAnnouncements.length > 0 ||
          (globalNotices && globalNotices.length > 0) ||
          todayAnnouncements.length > 0) && (
          <div
            role="region"
            aria-label={t('announcements.pwaSectionTitle', { defaultValue: 'Duyurular ve Bildirimler' })}
            className="px-4 py-3 border-b border-surface-border bg-surface-muted/20"
          >
            <div className="flex flex-col gap-2.5">
              {/* 1. PWA Remote Announcements */}
              {pwaAnnouncements.map((ann) => (
                <AnnouncementCard
                  key={`pwa-${ann.id}`}
                  testId={`pwa-announcement-${ann.id}`}
                  toggleTestId={`pwa-announcement-toggle-${ann.id}`}
                  closeTestId={ann.isIgnorable ? `pwa-announcement-close-${ann.id}` : undefined}
                  badge="iett-pwa"
                  badgeVariant="pwa"
                  date={ann.date}
                  title={ann.title}
                  content={ann.content}
                  isMarkdown={true}
                  onDismiss={ann.isIgnorable ? () => dismissPwaAnnouncement(ann.id) : undefined}
                  hapticFeedback={prefs.hapticFeedback}
                />
              ))}

              {/* 2. System / NTCAPI Global Notices */}
              {globalNotices?.map((notice) => (
                <AnnouncementCard
                  key={`notice-${notice.notice_noticeid}`}
                  testId={`global-notice-${notice.notice_noticeid}`}
                  badge={notice.page_name || t('announcements.alert', { defaultValue: 'Sefer Uyarısı' })}
                  badgeVariant="alert"
                  title={notice.notice_title}
                  content={notice.notice_body}
                  isMarkdown={false}
                  hapticFeedback={prefs.hapticFeedback}
                />
              ))}

              {/* 3. Today's Official İETT Announcements */}
              {todayAnnouncements.map((ann: OfficialAnnouncementItem) => {
                const safeHref = /^https?:\/\//i.test(ann.url)
                  ? ann.url
                  : 'https://iett.istanbul/announcement/Index'
                return (
                  <AnnouncementCard
                    key={`official-${ann.id}`}
                    testId={`official-announcement-${ann.id}`}
                    badge={t('common.iettBadge', { defaultValue: 'İETT' })}
                    badgeVariant="official"
                    date={ann.date}
                    title={ann.title}
                    href={safeHref}
                    hapticFeedback={prefs.hapticFeedback}
                  />
                )
              })}

              {/* View All Announcements Link */}
              <div className="flex justify-end pt-0.5">
                <Link
                  to="/announcements"
                  className="text-xs font-semibold text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 transition-colors inline-flex items-center gap-1"
                >
                  <span>{t('home.allAnnouncements', { defaultValue: 'Tüm Duyurular & Uyarılar' })}</span>
                  <svg
                    className="w-3.5 h-3.5"
                    aria-hidden="true"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M9 5l7 7-7 7"
                    />
                  </svg>
                </Link>
              </div>
            </div>
          </div>
        )}

      {/* ── Pinned stops ─────────────────────────────────────────────────────── */}
      <section className="mb-4">
        <div className="flex items-center justify-between px-4 pt-4 pb-1">
          <span className="metro-section p-0">{t('home.pinnedStops', { defaultValue: 'Sabitlenmiş Duraklar' })}</span>
          <div className="flex items-center gap-3">
            {pinnedStops.length > 0 && (
              <Link to="/pinned" className="text-[11px] metro-tilt text-text-muted">{t('home.manage', { defaultValue: 'Yönet →' })}</Link>
            )}
            {pinnedStops.length < PINNED_STOPS_MAX && (
              <button
                onClick={() => navigate('/search', { state: { transition: 'fade' } })}
                className="text-[11px] metro-tilt"
                style={{ color: 'var(--wp-accent)' }}
              >
                {t('home.add', { defaultValue: '+ Ekle' })}
              </button>
            )}
          </div>
        </div>

        {pinnedStops.length > 0 ? (
          <div>
            {pinnedStops.map((p: PinnedStop) => {
              const entry = bundle?.stops?.[p.dcode]
              const useBundled = shouldUseBundle('stop', p.dcode, entry)
              return (
                <div key={p.dcode} ref={registerRowRef('stop', p.dcode, 'pinned')}>
                  <PinnedStopRow
                    dcode={p.dcode}
                    nick={p.nick}
                    icon="📌"
                    compact={compactRows}
                    skipAutoFetch={useBundled}
                    preloadedDetail={entry?.detail ?? null}
                    preloadedArrivals={entry?.arrivals ?? null}
                    preloadedLoading={isRowPending(entry)}
                  />
                </div>
              )
            })}
          </div>
        ) : (
          <button
            onClick={() => navigate('/search', { state: { transition: 'fade' } })}
            className="mx-4 w-[calc(100%-2rem)] py-6 flex flex-col items-center gap-2 metro-tilt border border-dashed border-surface-border text-text-secondary hover:text-text-primary transition-colors"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-7 h-7">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            <span className="text-sm">{t('home.pinStopTitle', { defaultValue: 'Durak sabitle' })}</span>
            <span className="text-xs text-text-muted">{t('home.pinStopDesc', { defaultValue: 'Durak sayfasındaki 📌 butonuna dokun' })}</span>
          </button>
        )}
      </section>

      {/* ── Nearest stops ──────────────────────────────────────────────────────── */}
      <section className="mb-4">
        <div className="flex items-center justify-between px-4 pt-2 pb-1">
          <span className="metro-section p-0">{t('home.nearbyStops', { defaultValue: 'Yakın Duraklar' })}</span>
          <Link
            to="/nearby"
            className="text-[11px] metro-tilt"
            style={{ color: 'var(--wp-accent)' }}
          >
            {t('home.seeAll', { defaultValue: 'Tümünü Gör →' })}
          </Link>
        </div>

        {/* Locating animation */}
        {gpsLoading ? (
          <LoadingDots text={t('common.locating', { defaultValue: 'Konum alınıyor' })} />
        ) : nearbyLoading ? (
          <LoadingDots text={t('common.loadingStops', { defaultValue: 'Duraklar yükleniyor' })} />
        ) : nearbyError ? (
          <div className="mx-4 py-5 flex flex-col items-center gap-2" style={{ border: '1px solid #222', borderRadius: '12px' }}>
            <span className="text-sm text-red-400">{nearbyError}</span>
            <button
              onClick={() => (bundleActive ? void refetchBundle() : fetchNearby())}
              className="px-4 py-1.5 bg-surface-muted hover:bg-slate-700 text-text-primary rounded-lg text-xs font-semibold transition-colors"
            >
              {t('common.retry', { defaultValue: 'Tekrar Dene' })}
            </button>
          </div>
        ) : nearbyStops.length > 0 ? (
          nearbyStops.map((s) => {
            const entry = bundle?.stops?.[s.stop_code]
            const useBundled = shouldUseBundle('stop', s.stop_code, entry)
            return (
              <div key={s.stop_code} ref={registerRowRef('stop', s.stop_code, 'nearby')}>
                <PinnedStopRow
                  dcode={s.stop_code}
                  nick={s.stop_name}
                  icon="📍"
                  distLabel={distanceLabel(s.distance_m)}
                  direction={s.direction}
                  compact={compactRows}
                  skipAutoFetch={useBundled}
                  preloadedDetail={entry?.detail ?? null}
                  preloadedArrivals={entry?.arrivals ?? null}
                  preloadedLoading={isRowPending(entry)}
                />
              </div>
            )
          })
        ) : (
          <div className="mx-4 py-5 flex flex-col items-center gap-1.5" style={{ border: '1px solid #222' }}>
            <span className="text-sm text-text-muted">{t('home.noNearby', { defaultValue: 'Durak Bulunamadı' })}</span>
            <span className="text-xs text-text-muted">{t('home.noNearbyDesc', { defaultValue: 'Bulunduğunuz konuma yakın İETT durağı yok.' })}</span>
          </div>
        )}
      </section>

      {/* ── Favorites ───────────────────────────────────────────────────────── */}
      {favorites.length > 0 && (
        <section className="mb-4" aria-label={t('home.favorites', { defaultValue: 'Favoriler' })}>
          <div className="flex items-center justify-between px-4 pt-2 pb-1">
            <span className="metro-section p-0">{t('home.favorites', { defaultValue: 'Favoriler' })}</span>
            <Link
              to={boardHref('/favorites')}
              data-testid="home-favorites-header-link"
              className="text-[11px] metro-tilt"
              style={{ color: 'var(--wp-accent)' }}
            >
              {t('home.allFavorites', { defaultValue: 'Tüm Favoriler →' })}
            </Link>
          </div>

          <div>
            {visibleFavorites.map((f) => {
              if (f.kind === 'stop') {
                const entry = bundle?.stops?.[f.dcode]
                const useBundled = shouldUseBundle('stop', f.dcode, entry)
                return (
                  <div key={`fav-stop-${f.dcode}`} ref={registerRowRef('stop', f.dcode, 'fav')}>
                    <PinnedStopRow
                      dcode={f.dcode}
                      nick={f.name}
                      icon="⭐"
                      compact={compactRows}
                      skipAutoFetch={useBundled}
                      preloadedDetail={entry?.detail ?? null}
                      preloadedArrivals={entry?.arrivals ?? null}
                      preloadedLoading={isRowPending(entry)}
                    />
                  </div>
                )
              }
              const routeKey = f.hat_kodu ? f.hat_kodu.toUpperCase() : ''
              const routeEntry = routeKey ? bundle?.routes?.[routeKey] : undefined
              const useBundledRoute = routeKey ? shouldUseBundle('route', routeKey, routeEntry) : false
              return (
                <div key={`fav-route-${f.hat_kodu}`} ref={routeKey ? registerRowRef('route', routeKey, 'fav') : undefined}>
                  <RouteTickerRow
                    code={f.hat_kodu}
                    name={f.name}
                    icon="🚌"
                    skipAutoFetch={useBundledRoute}
                    preloaded={routeEntry ?? (bundleError ? { schedule: [], metadata: [] } : null)}
                  />
                </div>
              )
            })}
          </div>

          {favorites.length > HOME_FAVORITES_LIMIT && (
            <div className="px-4 pt-2 pb-1">
              <Link
                to={boardHref('/favorites')}
                data-testid="home-all-favorites-link"
                className="w-full px-3.5 py-2 min-h-[40px] rounded-lg border border-brand-500/35 bg-brand-500/10 hover:bg-brand-500/15 active:bg-brand-500/20 flex items-center justify-between gap-2 transition-colors"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <span className="text-xs leading-none shrink-0" aria-hidden="true">⭐</span>
                  <span className="text-xs font-semibold text-text-primary truncate">
                    {t('home.allFavoritesLabel', { defaultValue: 'Tüm Favorileri Aç' })}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold shrink-0" style={{ color: 'var(--wp-accent)' }}>
                  <span>
                    {t('home.moreFavoritesCount', {
                      count: favorites.length - HOME_FAVORITES_LIMIT,
                      total: favorites.length,
                      defaultValue: '+{{count}} daha · {{total}} favori',
                    })}
                  </span>
                  <svg
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2.5}
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                  </svg>
                </span>
              </Link>
            </div>
          )}
        </section>
      )}

      {/* ── Last searches ────────────────────────────────────────────────────── */}
      {recents.length > 0 && (
        <section className="mb-4">
          <div className="flex items-center justify-between px-4 pt-2 pb-1">
            <span className="metro-section p-0">{t('home.recentSearches', { defaultValue: 'Son Aramalar' })}</span>
            <button
              onClick={() => navigate('/search', { state: { transition: 'fade' } })}
              className="text-[11px] metro-tilt"
              style={{ color: 'var(--wp-accent)' }}
            >
              {t('home.searchAll', { defaultValue: 'Tüm Aramalar →' })}
            </button>
          </div>
          <div>
            {recents.slice(0, 5).map((r) => {
              if (r.kind === 'stop') {
                const entry = bundle?.stops?.[r.code]
                const useBundled = shouldUseBundle('stop', r.code, entry)
                return (
                  <div key={`${r.kind}-${r.code}`} ref={registerRowRef('stop', r.code, 'recent')}>
                    <PinnedStopRow
                      dcode={r.code}
                      nick={r.name}
                      icon="📍"
                      compact={compactRows}
                      skipAutoFetch={useBundled}
                      preloadedDetail={entry?.detail ?? null}
                      preloadedArrivals={entry?.arrivals ?? null}
                      preloadedLoading={isRowPending(entry)}
                    />
                  </div>
                )
              }
              const routeKey = r.code ? r.code.toUpperCase() : ''
              const routeEntry = routeKey ? bundle?.routes?.[routeKey] : undefined
              const useBundledRoute = routeKey
                ? shouldUseBundle('route', routeKey, routeEntry)
                : false
              return (
                <div key={`${r.kind}-${r.code}`} ref={routeKey ? registerRowRef('route', routeKey, 'recent') : undefined}>
                  <RouteTickerRow
                    code={r.code}
                    name={r.name}
                    icon="🚌"
                    skipAutoFetch={useBundledRoute}
                    preloaded={routeEntry ?? (bundleError ? { schedule: [], metadata: [] } : null)}
                  />
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* ── Hızlı Erişim ─────────────────────────────────────────────────────── */}
      <section>
        <p className="metro-section">{t('home.quickAccess', { defaultValue: 'Hızlı Erişim' })}</p>
        <div>
          <QuickRow
            to={boardHref('/metrobus')}
            label={t('metrobus.title', { defaultValue: 'Metrobüs' })}
            sub={t('metrobus.quickSub')}
            icon={<MetrobusIcon />}
          />
          <QuickRow
            to={boardHref('/nearby')}
            label={t('home.nearbyStops', { defaultValue: 'Yakın Duraklar' })}
            sub={t('home.nearbyStopsDesc', { defaultValue: 'Konuma yakın durakları gör' })}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
              </svg>
            }
          />
          <QuickRow
            to={boardHref('/pinned')}
            label={t('home.managePinned', { defaultValue: 'Sabitlenmiş Durakları Yönet' })}
            sub={t('home.managePinnedDesc', { defaultValue: 'Sabitleme ekle, kaldır veya düzenle' })}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
              </svg>
            }
          />
          <QuickRow
            to={boardHref('/favorites')}
            label={t('home.manageFavs', { defaultValue: 'Favori Durakları Yönet' })}
            sub={t('home.manageFavsDesc', { defaultValue: 'Favori durak ve hatlarını düzenle' })}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z" />
              </svg>
            }
          />
          <QuickRow
            to={boardHref('/search')}
            state={{ transition: 'fade' }}
            label={t('nav.search', { defaultValue: 'Arama' })}
            sub={t('home.searchDesc', { defaultValue: 'Hat veya durak ara' })}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
              </svg>
            }
          />
          <QuickRow
            to={boardHref('/map')}
            label={t('nav.map', { defaultValue: 'Filo Haritası' })}
            sub={t('home.mapDesc', { defaultValue: 'Tüm otobüsleri haritada gör' })}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M9 6.75V15m6-6v8.25m.503 3.498l4.875-2.437c.381-.19.622-.58.622-1.006V4.82c0-.836-.88-1.38-1.628-1.006l-3.869 1.934c-.317.159-.69.159-1.006 0L9.503 3.252a1.125 1.125 0 00-1.006 0L3.622 5.689C3.24 5.88 3 6.27 3 6.695V19.18c0 .836.88 1.38 1.628 1.006l3.869-1.934c.317-.159.69-.159 1.006 0l4.994 2.497c.317.158.69.158 1.006 0z" />
              </svg>
            }
          />
          <QuickRow
            to={boardHref('/arac-sorgu')}
            label={t('nav.aracQuery', { defaultValue: 'Kapı No Sorgulama' })}
            sub={t('home.aracQueryDesc', { defaultValue: 'arac.iett.gov.tr üzerinden detaylı bilgi alın' })}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 21v-7.5a.75.75 0 01.75-.75h3a.75.75 0 01.75.75V21m-4.5 0H2.36m11.14 0H18m0 0h3.64m-1.39 0V9.349m-16.5 11.65V9.35m0 0a3.001 3.001 0 003.75-.615A2.993 2.993 0 009.75 9.75c.896 0 1.7-.393 2.25-1.016a2.993 2.993 0 002.25 1.016c.896 0 1.7-.393 2.25-1.016a3.001 3.001 0 003.75.614m-16.5 0a3.004 3.004 0 01-.621-4.72L4.318 3.44A1.5 1.5 0 015.378 3h13.243a1.5 1.5 0 011.06.44l1.19 1.189a3 3 0 01-.621 4.72m-13.5 8.65h3.75a.75.75 0 00.75-.75V13.5a.75.75 0 00-.75-.75H6.75a.75.75 0 00-.75.75v3.75c0 .415.336.75.75.75z" />
              </svg>
            }
          />
          <QuickRow
            to={boardHref('/announcements')}
            label={t('home.announcements', { defaultValue: 'Duyurular & Uyarılar' })}
            sub={t('home.announcementsDesc', { defaultValue: 'Resmi duyurular, güzergah ve tarife bilgileri' })}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.268-1.603.722-2.228.234-.847 1.058-1.354 1.938-1.354h2.24z" />
              </svg>
            }
          />
          <QuickRow
            href="https://iett.istanbul/icerik/IETT-Toplu-Ulasim-ucret-Tarifesi"
            external
            label={t('home.fareTariffLink', { defaultValue: 'Toplu Ulaşım Ücret Tarifesi' })}
            sub={t('home.fareTariffDesc', { defaultValue: 'Güncel bilet, abonman ve aktarma ücretleri' })}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z" />
              </svg>
            }
          />
          <QuickRow
            to={boardHref('/settings')}
            label={t('nav.settings', { defaultValue: 'Ayarlar' })}
            sub={t('home.settingsDesc', { defaultValue: 'Uygulama ayarları ve veri yönetimi' })}
            icon={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            }
          />
        </div>
      </section>

      {/* External Resources & Legal Footer */}
      <footer className="px-4 pt-3 pb-6 flex flex-col gap-2.5 text-center border-t border-surface-muted/40">
        <div className="flex items-center justify-center gap-3 text-[11px] text-text-muted">
          <a
            href="https://iett.istanbul"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            iett.istanbul ↗
          </a>
          <span>•</span>
          <a
            href="https://github.com/pcislocked/iett-pwa"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            GitHub ↗
          </a>
        </div>
      </footer>

      {!isKiosk && !prefs.onboardingSeen && favorites.length === 0 && recents.length === 0 && prefs.pinnedStops.length === 0 && prefs.gpsConsent === 'pending' ? (
        <WelcomeOnboardingModal
          onGrantGps={(position) => {
            if (!handleWelcomeComplete('granted')) return false
            acceptPosition(position)
            return true
          }}
          onUseMockLocation={() => handleWelcomeComplete('denied')}
        />
      ) : !isKiosk && prefs.gpsConsent === 'pending' && (
        <LocationConsentModal
          onConfirm={() => completeOnboarding('granted')}
          onDismiss={() => completeOnboarding('denied')}
        />
      )}
      </div>
    </PullToRefresh>
  )
}
