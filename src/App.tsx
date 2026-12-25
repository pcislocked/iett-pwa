import { BrowserRouter, Navigate, Routes, Route, useLocation, useNavigationType } from 'react-router-dom'
import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import OrientationGuard from '@/components/OrientationGuard'
import AppBar from '@/components/AppBar'
import ErrorBoundary from '@/components/ErrorBoundary'
import { InstallPromptContext, useInstallPrompt } from '@/hooks/useInstallPrompt'
import { useEmbedConfig } from '@/hooks/useEmbedConfig'
import { getInitialTheme } from '@/hooks/useTheme'
import { useIsAppBarHidden } from '@/hooks/useCompactViewport'
import { useDpadNavigation } from '@/hooks/useDpadNavigation'
import { useAppBack } from '@/hooks/useAppBack'
import { useViewportLock } from '@/hooks/useViewportLock'
import Home from '@/pages/Home'
import { BottomBarContext, useBottomBarState } from '@/hooks/useBottomBar'
import { syncIfStale } from '@/utils/timeSync'
import { isIPadOSDevice, isIPhoneDevice } from '@/utils/platform'
import { lazyWithRetry } from '@/utils/lazyWithRetry'
import { prefersReducedMotionFromBrowser, useUserPrefs } from '@/hooks/useUserPrefs'
import { onStartupSettled } from '@/utils/startupTrace'

const SearchPage = lazyWithRetry(() => import('@/pages/SearchPage'))
const PrivacyPolicyPage = lazyWithRetry(() => import('@/pages/PrivacyPolicyPage'))
const StopPage = lazyWithRetry(() => import('@/pages/StopPage'))
const RoutePage = lazyWithRetry(() => import('@/pages/RoutePage'))
const MetrobusPage = lazyWithRetry(() => import('@/pages/MetrobusPage'))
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
      <Route path="/stops/:dcode"        element={<LazyRoute><StopPage /></LazyRoute>} />
      <Route path="/routes/:hatKodu"     element={<LazyRoute><RoutePage /></LazyRoute>} />
      <Route path="/metrobus"            element={<LazyRoute><MetrobusPage /></LazyRoute>} />
      <Route path="/uzuncayir"           element={<Navigate replace to={{ pathname: '/routes/UK', search: loc.search, hash: loc.hash }} />} />
      <Route path="/embed/stops/:dcode"  element={<LazyRoute><StopPage /></LazyRoute>} />
      <Route path="/embed/routes/:hatKodu" element={<LazyRoute><RoutePage /></LazyRoute>} />
      <Route path="/map"                 element={<LazyRoute><MapPage /></LazyRoute>} />
      <Route path="/arac/bus/:kapino" element={<LazyRoute><AracBusOverlayPage /></LazyRoute>} />
      <Route path="/arac-sorgu"      element={<LazyRoute><AracQueryPage /></LazyRoute>} />
      <Route path="/favorites"       element={<LazyRoute><FavoritesPage /></LazyRoute>} />
      <Route path="/settings"        element={<LazyRoute><SettingsPage /></LazyRoute>} />
      <Route path="/settings/:section" element={<LazyRoute><SettingsPage /></LazyRoute>} />
      <Route path="/pinned"          element={<LazyRoute><PinnedManagePage /></LazyRoute>} />
      <Route path="/share-target"    element={<LazyRoute><ShareTargetPage /></LazyRoute>} />
      <Route path="/announcements"   element={<LazyRoute><AnnouncementsPage /></LazyRoute>} />
      <Route path="/changelog"       element={<LazyRoute><ChangelogPage /></LazyRoute>} />
      <Route path="/privacy"         element={<LazyRoute><PrivacyPolicyPage /></LazyRoute>} />
    </Routes>
  )
}

/**
 * Unified GPU-composited route transitions across all screens (zero white flash):
 *  - Stable location keys preserve the exiting DOM node without remounting/flickering
 *  - Transition state is derived synchronously during render (no 1-frame 1 -> 0 -> 1 opacity strobe)
 *  - Smooth 180ms fade for Home <-> /search, /search <-> Stop/Route, and wide desktop (>=768px)
 *  - Solid-opaque 260ms iOS-style parallax slide on mobile viewports
 */
type RouteLayer = {
  loc: ReturnType<typeof useLocation>
  layerKey: string
}

export function AnimatedMain() {
  const location = useLocation()
  const navType = useNavigationType()
  const { prefs } = useUserPrefs()

  const [renderedLayer, setRenderedLayer] = useState<RouteLayer>(() => ({
    loc: location,
    layerKey: location.key,
  }))
  const [exitLayer, setExitLayer] = useState<RouteLayer | null>(null)
  const [navDir, setNavDir] = useState<'left' | 'right'>('left')
  const [navMode, setNavMode] = useState<'slide' | 'fade'>('slide')

  // Synchronous state-from-props transition derivation prevents any 1-frame flash before paint.
  if (
    location.key !== renderedLayer.loc.key ||
    location.pathname !== renderedLayer.loc.pathname ||
    location.search !== renderedLayer.loc.search ||
    location.hash !== renderedLayer.loc.hash
  ) {
    const oldLayer = renderedLayer
    const oldLoc = oldLayer.loc

    if (location.pathname === oldLoc.pathname) {
      // Same-pathname query/hash updates (e.g. ?tab=, ?variant=, ?bus=) update location in-place
      // without triggering exit transitions or changing layerKey (prevents remounting pages/maps).
      setRenderedLayer({ loc: location, layerKey: oldLayer.layerKey })
    } else {
      const animationsDisabled = !prefs.pageTransitions || prefersReducedMotionFromBrowser()
      const nextLayerKey =
        exitLayer && exitLayer.loc.pathname === location.pathname
          ? exitLayer.layerKey
          : location.key === oldLayer.layerKey
            ? `${location.pathname}:${location.key}`
            : location.key

      setRenderedLayer({ loc: location, layerKey: nextLayerKey })

      if (animationsDisabled) {
        setExitLayer(null)
        setNavMode('slide')
      } else {
        const isReturningHome = location.pathname === '/' && oldLoc.pathname !== '/'
        const isReturningSettingsHub =
          location.pathname === '/settings' && oldLoc.pathname.startsWith('/settings/')
        const dir: 'left' | 'right' =
          navType === 'POP' || isReturningHome || isReturningSettingsHub ? 'right' : 'left'

        const locTransition = (location.state as { transition?: string } | null)?.transition
        const oldTransition = (oldLoc.state as { transition?: string } | null)?.transition
        const isDetailRoute = (p: string) =>
          p.startsWith('/stops/') || p.startsWith('/routes/') || p === '/metrobus'
        const isHomeSearchPair =
          (oldLoc.pathname === '/' && location.pathname === '/search') ||
          (oldLoc.pathname === '/search' && location.pathname === '/')
        const isSearchDetailPair =
          (oldLoc.pathname === '/search' && isDetailRoute(location.pathname)) ||
          (isDetailRoute(oldLoc.pathname) && location.pathname === '/search')
        const isWideDesktop =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(min-width: 768px) and (hover: hover) and (pointer: fine)').matches

        const isFade =
          isWideDesktop ||
          isHomeSearchPair ||
          isSearchDetailPair ||
          locTransition === 'fade' ||
          (dir === 'right' && oldTransition === 'fade')

        setExitLayer(oldLayer)
        setNavDir(dir)
        setNavMode(isFade ? 'fade' : 'slide')
      }
    }
  }

  useEffect(() => {
    if (!exitLayer) return
    const cleanupMs = navMode === 'fade' ? 210 : 290
    const t = window.setTimeout(() => {
      setExitLayer(null)
    }, cleanupMs)
    return () => {
      window.clearTimeout(t)
    }
  }, [exitLayer, navMode])

  const isFadeTransition = navMode === 'fade'
  const isForward = navDir === 'left'

  let exitAnimClass = ''
  let enterAnimClass = ''
  if (exitLayer) {
    if (isFadeTransition) {
      // Forward fade keeps exiting screen solid behind while entering fades 0 -> 1 on top;
      // Back fade keeps entering screen solid behind while exiting fades 1 -> 0 on top.
      // Combined alpha stays strictly 1.0 across every frame so no white canvas bleeds through.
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

  // Render layers keyed by each pathname layer's stable key so transitioning current -> exit
  // reuses the exact DOM subtree and same-pathname search/hash updates never remount.
  const layers = exitLayer
    ? [
        { loc: exitLayer.loc, layerKey: exitLayer.layerKey, isExit: true },
        { loc: renderedLayer.loc, layerKey: renderedLayer.layerKey, isExit: false },
      ]
    : [{ loc: renderedLayer.loc, layerKey: renderedLayer.layerKey, isExit: false }]

  return (
    <div
      className="flex-1 min-h-0 relative overflow-hidden flex flex-col bg-[var(--color-bg)]"
      style={{ transform: 'translate3d(0, 0, 0)' }}
    >
      {layers.map(({ loc, layerKey, isExit }) => (
        <div
          key={layerKey}
          ref={(el) => { if (el) el.inert = isExit }}
          data-dpad-exiting={isExit ? 'true' : undefined}
          data-transition-mode={!isExit ? navMode : undefined}
          aria-hidden={isExit ? 'true' : undefined}
          className={`absolute inset-0 bg-[var(--color-bg)] overflow-y-auto overscroll-none flex flex-col ${
            isExit ? exitAnimClass : enterAnimClass
          }`}
          style={exitLayer ? { willChange: isFadeTransition ? 'opacity' : 'transform' } : undefined}
        >
          <MainRoutes loc={loc} />
        </div>
      ))}
    </div>
  )
}

function AppShell() {
  const goBack = useAppBack()
  const location = useLocation()
  useViewportLock()
  const embedConfig = useEmbedConfig()
  const isKiosk = embedConfig.isHeadless
  useDpadNavigation({
    disabled: isKiosk && !embedConfig.interactive,
    onBack: !isKiosk && window.self === window.top && location.pathname !== '/' ? goBack : undefined,
  })
  const install = useInstallPrompt(!isKiosk)
  const { i18n } = useTranslation()
  const hideAppBar = useIsAppBarHidden()

  // Apply session-only ?theme=... and ?lang=... embed overrides without mutating localStorage
  useEffect(() => {
    if (!embedConfig.theme) return
    const el = document.documentElement
    el.dataset.boardTheme = embedConfig.theme
    el.setAttribute('data-theme', embedConfig.theme)
    if (embedConfig.theme === 'light') el.classList.remove('dark')
    else el.classList.add('dark')
    return () => {
      delete el.dataset.boardTheme
      const saved = getInitialTheme()
      el.setAttribute('data-theme', saved)
      el.classList.toggle('dark', saved !== 'light')
    }
  }, [embedConfig.theme])

  useEffect(() => {
    if (!embedConfig.lang || i18n.language === embedConfig.lang) return
    const prevLang = i18n.language
    void i18n.changeLanguage(embedConfig.lang)
    return () => {
      if (prevLang && prevLang !== embedConfig.lang) {
        void i18n.changeLanguage(prevLang)
      }
    }
  }, [embedConfig.lang, i18n])
  // An embedded document keeps its original framing policy across SPA navigation.
  if (window.self !== window.top && !embedConfig.isHeadless) return null

  const isStandaloneDisplay =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: fullscreen)').matches ||
    (window.navigator as { standalone?: boolean } | undefined)?.standalone === true
  const isInstalledIPhone = isIPhoneDevice() && isStandaloneDisplay
  const isInstalledIPadOS = isIPadOSDevice() && isStandaloneDisplay
  const isInstalledIOS = isInstalledIPhone || isInstalledIPadOS
  return (
    <div
      className="app-shell flex flex-col bg-[var(--color-bg)] overflow-hidden"
      data-ios-standalone={isInstalledIOS || undefined}
      data-ipados={isInstalledIPadOS ? 'true' : undefined}
    >
      <OrientationGuard />
      {isInstalledIPhone && (
        <div
          aria-hidden="true"
          className="ios-top-shield fixed top-0 inset-x-0 z-[9999] bg-[var(--color-bg)]/90 backdrop-blur-md overflow-hidden pointer-events-none"
        />
      )}
      <InstallPromptContext.Provider value={install}>
        <AnimatedMain />
      </InstallPromptContext.Provider>
      {!hideAppBar && location.pathname !== '/privacy' && <AppBar />}
    </div>
  )
}

export default function App() {
  const bottomBarState = useBottomBarState()
  const { i18n } = useTranslation()

  useEffect(() => {
    document.documentElement.lang = i18n.language
  }, [i18n.language])

  useEffect(() => {
    if (import.meta.env.MODE === 'test') return
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (conn?.saveData) return

    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    const scheduleIdle = (cb: () => void, timeout: number): (() => void) => {
      if (typeof w.requestIdleCallback === 'function') {
        const id = w.requestIdleCallback(cb, { timeout })
        return () => w.cancelIdleCallback?.(id)
      }
      const id = window.setTimeout(cb, Math.min(timeout, 400))
      return () => window.clearTimeout(id)
    }

    let cancelled = false
    let cancelStage1: (() => void) | null = null
    let cancelStage2Delay: number | null = null
    let cancelStage2: (() => void) | null = null

    const warmStage1 = () => {
      if (cancelled) return
      void import('@/pages/StopPage')
      void import('@/pages/RoutePage')
      void import('@/pages/SearchPage')
      cancelStage2Delay = window.setTimeout(() => {
        if (cancelled) return
        cancelStage2 = scheduleIdle(() => {
          if (cancelled) return
          void import('@/pages/SettingsPage')
          void import('@/pages/NearbyPage')
          void import('@/pages/FavoritesPage')
          void import('@/pages/AnnouncementsPage')
          void import('@/pages/PinnedManagePage')
          void import('@/pages/MapPage')
          void import('@/pages/AracQueryPage')
        }, 2500)
      }, 1200)
    }

    const unsubSettled = onStartupSettled(() => {
      if (cancelled) return
      cancelStage1 = scheduleIdle(warmStage1, 1500)
    }, 4000)

    return () => {
      cancelled = true
      unsubSettled()
      cancelStage1?.()
      if (cancelStage2Delay !== null) window.clearTimeout(cancelStage2Delay)
      cancelStage2?.()
    }
  }, [])

  useEffect(() => {
    let timer: number | undefined
    const sync = () => {
      window.clearTimeout(timer)
      if (document.visibilityState === 'hidden') return
      // Give a fresh Home bundle first chance to set the clock, including on resume.
      if (window.location.pathname === '/') timer = window.setTimeout(syncIfStale, 3000)
      else syncIfStale()
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', sync)
    }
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
