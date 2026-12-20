import { BrowserRouter, Routes, Route, useNavigate, useLocation, useNavigationType } from 'react-router-dom'
import { Suspense, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { QueryClientContext } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { applySessionLanguageOverride } from '@/i18n'
import { applySessionThemeOverride } from '@/hooks/useTheme'
import { subscribeAppReset } from '@/utils/appResetBus'
import { RouteTransitionContext } from '@/utils/routeTransitionContext'
import OrientationGuard from '@/components/OrientationGuard'
import AppBar from '@/components/AppBar'
import ErrorBoundary from '@/components/ErrorBoundary'
import InstallBanner from '@/components/InstallBanner'
import { useInstallBanner } from '@/hooks/useInstallBanner'
import { hasEmbedInternalBack, useEmbedConfig } from '@/hooks/useKioskMode'
import {
  isSettingsSubmenuLocation,
  navigateBackFromSettingsSubmenu,
} from '@/utils/settingsNav'
import { useIsAppBarHidden } from '@/hooks/useCompactViewport'
import { useDpadNavigation } from '@/hooks/useDpadNavigation'
import { useViewportLock } from '@/hooks/useViewportLock'
import Home from '@/pages/Home'
import { BottomBarContext, useBottomBarState } from '@/hooks/useBottomBar'
import { syncServerTime } from '@/utils/timeSync'
import { isIOSDevice } from '@/utils/platform'
import { lazyWithRetry } from '@/utils/lazyWithRetry'
import { prefersReducedMotionFromBrowser, useUserPrefs } from '@/hooks/useUserPrefs'
import SearchPage from '@/pages/SearchPage'

const StopPage = lazyWithRetry(() => import('@/pages/StopPage'))
const RoutePage = lazyWithRetry(() => import('@/pages/RoutePage'))
const MapPage = lazyWithRetry(() => import('@/pages/MapPage'))
const AracBusOverlayPage = lazyWithRetry(() => import('@/pages/AracBusOverlayPage'))
const AracQueryPage = lazyWithRetry(() => import('@/pages/AracQueryPage'))
const SettingsPage = lazyWithRetry(() => import('@/pages/SettingsPage'))
const FavoritesPage = lazyWithRetry(() => import('@/pages/FavoritesPage'))
const NearbyPage = lazyWithRetry(() => import('@/pages/NearbyPage'))
const PinnedManagePage = lazyWithRetry(() => import('@/pages/PinnedManagePage'))
const ShareTargetPage = lazyWithRetry(() => import('@/pages/ShareTargetPage'))
const AnnouncementsPage = lazyWithRetry(() => import('@/pages/AnnouncementsPage'))
const ChangelogPage = lazyWithRetry(() => import('@/pages/ChangelogPage'))

function RouteFallback() {
  const { t } = useTranslation()
  return (
    <div className="flex-1 min-h-0 flex items-center justify-center bg-[var(--color-bg)] text-text-secondary text-sm">
      {t('common.loading', { defaultValue: 'Yükleniyor…' })}
    </div>
  )
}

function LazyRoute({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <ErrorBoundary resetKey={pathname}>
      <Suspense fallback={<RouteFallback />}>{children}</Suspense>
    </ErrorBoundary>
  )
}

/** Route definitions shared between exit and enter renderers. */
function MainRoutes({ loc }: { loc: ReturnType<typeof useLocation> }) {
  return (
    <Routes location={loc}>
      <Route path="/search"          element={<LazyRoute><SearchPage /></LazyRoute>} />
      <Route path="/"                element={<Home />} />
      <Route path="/nearby"          element={<LazyRoute><NearbyPage /></LazyRoute>} />
      <Route path="/stops/:dcode"       element={<LazyRoute><StopPage /></LazyRoute>} />
      <Route path="/embed/stops/:dcode" element={<LazyRoute><StopPage /></LazyRoute>} />
      <Route path="/routes/:hatKodu"    element={<LazyRoute><RoutePage /></LazyRoute>} />
      <Route path="/embed/routes/:hatKodu" element={<LazyRoute><RoutePage /></LazyRoute>} />
      <Route path="/map"             element={<LazyRoute><MapPage /></LazyRoute>} />
      <Route path="/arac/bus/:kapino" element={<LazyRoute><AracBusOverlayPage /></LazyRoute>} />
      <Route path="/arac-sorgu"      element={<LazyRoute><AracQueryPage /></LazyRoute>} />
      <Route path="/favorites"       element={<LazyRoute><FavoritesPage /></LazyRoute>} />
      <Route path="/settings"        element={<LazyRoute><SettingsPage /></LazyRoute>} />
      <Route path="/pinned"          element={<LazyRoute><PinnedManagePage /></LazyRoute>} />
      <Route path="/share-target"    element={<LazyRoute><ShareTargetPage /></LazyRoute>} />
      <Route path="/announcements"   element={<LazyRoute><AnnouncementsPage /></LazyRoute>} />
      <Route path="/changelog"       element={<LazyRoute><ChangelogPage /></LazyRoute>} />
    </Routes>
  )
}

/**
 * Unified GPU-composited route transitions across all screens:
 *  - Symmetric 240ms fade for Home <-> /search and /search <-> Stop/Route
 *  - Smooth 260ms iOS-style parallax slide for all other push & back transitions
 */
export function AnimatedMain() {
  const location = useLocation()
  const navType = useNavigationType()
  const { prefs } = useUserPrefs()
  const prevLocRef = useRef(location)
  const pageTransitionsRef = useRef(prefs.pageTransitions)

  useEffect(() => {
    pageTransitionsRef.current = prefs.pageTransitions
  }, [prefs.pageTransitions])

  const [exitLoc, setExitLoc] = useState<ReturnType<typeof useLocation> | null>(null)
  const [navDir, setNavDir] = useState<'left' | 'right'>('left')
  const [navMode, setNavMode] = useState<'slide' | 'fade'>('slide')

  useLayoutEffect(() => {
    if (location.key === prevLocRef.current.key) return
    const oldLoc = prevLocRef.current
    prevLocRef.current = location

    const animationsDisabled = !pageTransitionsRef.current || prefersReducedMotionFromBrowser()
    if (animationsDisabled) {
      setExitLoc(null)
      setNavMode('slide')
      return
    }

    const isReturningHome = location.pathname === '/' && oldLoc.pathname !== '/'
    const dir: 'left' | 'right' = navType === 'POP' || isReturningHome ? 'right' : 'left'

    const locTransition = (location.state as { transition?: string } | null)?.transition
    const oldTransition = (oldLoc.state as { transition?: string } | null)?.transition
    const isDetailRoute = (p: string) => p.startsWith('/stops/') || p.startsWith('/routes/')
    const isHomeSearchPair =
      (oldLoc.pathname === '/' && location.pathname === '/search') ||
      (oldLoc.pathname === '/search' && location.pathname === '/')
    const isSearchDetailPair =
      (oldLoc.pathname === '/search' && isDetailRoute(location.pathname)) ||
      (isDetailRoute(oldLoc.pathname) && location.pathname === '/search')

    const isWideDesktop =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(min-width: 768px)').matches

    const isFade =
      isWideDesktop ||
      isHomeSearchPair ||
      isSearchDetailPair ||
      locTransition === 'fade' ||
      (dir === 'right' && oldTransition === 'fade')

    setExitLoc(oldLoc)
    setNavDir(dir)
    setNavMode(isFade ? 'fade' : 'slide')

    const cleanupMs = isFade ? 270 : 290
    const t = window.setTimeout(() => {
      setExitLoc(null)
    }, cleanupMs)
    return () => {
      window.clearTimeout(t)
    }
  }, [location, navType])

  const isFadeTransition = navMode === 'fade'
  const isForward = navDir === 'left'

  let exitAnimClass = ''
  let enterAnimClass = ''
  if (exitLoc) {
    if (isFadeTransition) {
      // Forward fade keeps exiting screen solid behind while entering fades 0 -> 1 on top;
      // Back fade keeps entering screen solid behind while exiting fades 1 -> 0 on top.
      exitAnimClass = isForward ? 'z-0 pointer-events-none' : 'z-20 pointer-events-none anim-fade-out'
      enterAnimClass = isForward ? 'z-10 anim-fade-in' : 'z-10'
    } else {
      exitAnimClass = isForward
        ? 'z-0 pointer-events-none anim-slide-out-left'
        : 'z-20 pointer-events-none anim-slide-out-right shadow-[-8px_0_24px_rgba(0,0,0,0.35)]'
      enterAnimClass = isForward
        ? 'z-10 anim-slide-in-right shadow-[-8px_0_24px_rgba(0,0,0,0.35)]'
        : 'z-10 anim-slide-in-left'
    }
  }

  return (
    <div
      className="flex-1 min-h-0 relative overflow-hidden flex flex-col"
      style={{ transform: 'translate3d(0, 0, 0)' }}
    >
      {exitLoc && (
        <div
          key={`exit-${exitLoc.key}`}
          ref={(el) => {
            if (el) (el as HTMLElement & { inert: boolean }).inert = true
          }}
          data-dpad-exiting="true"
          data-route-scroller="true"
          aria-hidden="true"
          className={`absolute inset-0 bg-[var(--color-bg)] overflow-y-auto overscroll-none flex flex-col ${exitAnimClass}`}
          style={{ willChange: isFadeTransition ? 'opacity' : 'transform' }}
        >
          <RouteTransitionContext.Provider value={true}>
            <MainRoutes loc={exitLoc} />
          </RouteTransitionContext.Provider>
        </div>
      )}
      <div
        key={location.key}
        data-transition-mode={navMode}
        data-route-scroller="true"
        className={`absolute inset-0 bg-[var(--color-bg)] overflow-y-auto overscroll-none flex flex-col ${enterAnimClass}`}
        style={exitLoc ? { willChange: isFadeTransition ? 'opacity' : 'transform' } : undefined}
      >
        <RouteTransitionContext.Provider value={false}>
          <MainRoutes loc={location} />
        </RouteTransitionContext.Provider>
      </div>
    </div>
  )
}

function InstallBannerWrapper() {
  const { show, dismiss, install } = useInstallBanner()
  if (!show) return null
  return <InstallBanner onDismiss={dismiss} onInstall={install} />
}

function AppShell() {
  const navigate = useNavigate()
  const location = useLocation()
  const embedConfig = useEmbedConfig()
  const isKiosk = embedConfig.enabled

  useViewportLock()
  useDpadNavigation({
    onBack: (() => {
      // Never allow locked embeds/kiosks to navigate away via Escape/Back/Backspace
      if (isKiosk && !embedConfig.interactive) return undefined
      // Interactive embeds may only navigate back along internal embed transitions, never to '/'
      if (isKiosk) {
        return hasEmbedInternalBack(location.state) ? () => navigate(-1) : undefined
      }
      if (location.pathname === '/') return undefined
      if (isSettingsSubmenuLocation(location.pathname, location.search)) {
        return () => navigateBackFromSettingsSubmenu(navigate, location)
      }
      return () => {
        const idx = (window.history.state as { idx?: number } | null)?.idx
        if (typeof idx === 'number' && idx > 0) {
          navigate(-1)
        } else {
          navigate('/')
        }
      }
    })(),
  })

  // Apply session-only embed URL overrides (?theme=... & ?lang=...) without modifying saved prefs
  useEffect(() => {
    if (!embedConfig.enabled || !embedConfig.theme) return
    return applySessionThemeOverride(embedConfig.theme)
  }, [embedConfig.enabled, embedConfig.theme])

  useEffect(() => {
    if (!embedConfig.enabled || !embedConfig.lang) return
    return applySessionLanguageOverride(embedConfig.lang)
  }, [embedConfig.enabled, embedConfig.lang])

  const hideAppBar = useIsAppBarHidden()
  const isInstalledIOS =
    isIOSDevice() &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      window.matchMedia?.('(display-mode: fullscreen)').matches ||
      (window.navigator as { standalone?: boolean } | undefined)?.standalone === true)
  return (
    <div
      className="app-shell flex flex-col bg-[var(--color-bg)] overflow-hidden"
      data-ios-standalone={isInstalledIOS || undefined}
    >
      <OrientationGuard />
      {isInstalledIOS && (
        <div
          aria-hidden="true"
          className="ios-top-shield fixed top-0 inset-x-0 z-[9999] bg-[var(--color-bg)]/90 backdrop-blur-md pointer-events-none"
        />
      )}
      <AnimatedMain />
      {!isKiosk && <InstallBannerWrapper />}
      {!hideAppBar && <AppBar />}
    </div>
  )
}

export default function App() {
  const bottomBarState = useBottomBarState()
  const { i18n } = useTranslation()
  const queryClient = useContext(QueryClientContext)

  useEffect(() => {
    return subscribeAppReset(() => {
      try {
        queryClient?.clear()
      } catch {
        // ignore
      }
    })
  }, [queryClient])

  useEffect(() => {
    document.documentElement.lang = i18n.language
  }, [i18n.language])

  useEffect(() => {
    if (import.meta.env.MODE === 'test') return
    const warm = () => {
      void import('@/pages/StopPage')
      void import('@/pages/RoutePage')
      void import('@/pages/SettingsPage')
      void import('@/pages/NearbyPage')
      void import('@/pages/FavoritesPage')
      void import('@/pages/AnnouncementsPage')
      void import('@/pages/PinnedManagePage')
      void import('@/pages/MapPage')
      void import('@/pages/AracQueryPage')
    }
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warm, { timeout: 1500 })
      return () => w.cancelIdleCallback?.(id)
    }
    const id = window.setTimeout(warm, 800)
    return () => window.clearTimeout(id)
  }, [])

  useEffect(() => {
    syncServerTime()
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncServerTime()
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [])

  useEffect(() => {
    function handleGlobalExternalLinks(e: MouseEvent) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return

      const target = e.target
      if (!(target instanceof Element)) return

      const anchor = target.closest('a')
      if (!anchor) return

      const href = anchor.getAttribute('href')
      if (!href) return

      const isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        ('standalone' in window.navigator && (window.navigator as unknown as { standalone: boolean }).standalone)

      if (
        (href.startsWith('http://') || href.startsWith('https://')) &&
        anchor.origin !== window.location.origin &&
        (isStandalone || anchor.getAttribute('target') !== '_blank')
      ) {
        e.preventDefault()
        window.open(href, '_blank', 'noopener,noreferrer')
      }
    }

    document.addEventListener('click', handleGlobalExternalLinks, { capture: true })
    return () => document.removeEventListener('click', handleGlobalExternalLinks, { capture: true })
  }, [])

  return (
    <BrowserRouter>
      <BottomBarContext.Provider value={bottomBarState}>
        <AppShell />
      </BottomBarContext.Provider>
    </BrowserRouter>
  )
}
