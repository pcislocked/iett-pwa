import { BrowserRouter, Routes, Route, useNavigate, useLocation, useNavigationType } from 'react-router-dom'
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import OrientationGuard from '@/components/OrientationGuard'
import AppBar from '@/components/AppBar'
import ErrorBoundary from '@/components/ErrorBoundary'
import InstallBanner from '@/components/InstallBanner'
import { useInstallBanner } from '@/hooks/useInstallBanner'
import { useKioskMode } from '@/hooks/useKioskMode'
import { useIsAppBarHidden } from '@/hooks/useCompactViewport'
import { useDpadNavigation } from '@/hooks/useDpadNavigation'
import { useViewportLock } from '@/hooks/useViewportLock'
import Home from '@/pages/Home'
import { BottomBarContext, useBottomBarState } from '@/hooks/useBottomBar'
import { MAIN_PATHS } from '@/routes'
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
const TileDemoPage = lazyWithRetry(() => import('@/pages/TileDemoPage'))

// Set by swipe commit before navigate() so useLayoutEffect skips CSS transition
let _swipeNav = false

/** Build a minimal Location object for static strip slots */
function makeLoc(pathname: string) {
  return { pathname, search: '', hash: '', state: null, key: `strip-${pathname}` }
}

function RouteFallback() {
  return (
    <div className="flex-1 min-h-0 flex items-center justify-center bg-[var(--color-bg)] text-text-secondary text-sm">
      Yükleniyor…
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
function MainRoutes({ loc }: { loc: ReturnType<typeof useLocation> | ReturnType<typeof makeLoc> }) {
  return (
    <Routes location={loc}>
      <Route path="/search"          element={<LazyRoute><SearchPage /></LazyRoute>} />
      <Route path="/"                element={<Home />} />
      <Route path="/nearby"          element={<LazyRoute><NearbyPage /></LazyRoute>} />
      <Route path="/stops/:dcode"    element={<LazyRoute><StopPage /></LazyRoute>} />
      <Route path="/routes/:hatKodu" element={<LazyRoute><RoutePage /></LazyRoute>} />
      <Route path="/map"             element={<LazyRoute><MapPage /></LazyRoute>} />
      <Route path="/arac/bus/:kapino" element={<LazyRoute><AracBusOverlayPage /></LazyRoute>} />
      <Route path="/arac-sorgu"      element={<LazyRoute><AracQueryPage /></LazyRoute>} />
      <Route path="/favorites"       element={<LazyRoute><FavoritesPage /></LazyRoute>} />
      <Route path="/settings"        element={<LazyRoute><SettingsPage /></LazyRoute>} />
      <Route path="/pinned"          element={<LazyRoute><PinnedManagePage /></LazyRoute>} />
      <Route path="/share-target"    element={<LazyRoute><ShareTargetPage /></LazyRoute>} />
      <Route path="/announcements"   element={<LazyRoute><AnnouncementsPage /></LazyRoute>} />
      <Route path="/changelog"       element={<LazyRoute><ChangelogPage /></LazyRoute>} />
      <Route path="/tile-demo"       element={<LazyRoute><TileDemoPage /></LazyRoute>} />
    </Routes>
  )
}

/**
 * Finger-following swipe between main tabs (strip model) +
 * CSS-transition slide for programmatic navigations (back, AppBar, links).
 */
function AnimatedMain() {
  const location  = useLocation()
  const navigate  = useNavigate()
  const navType   = useNavigationType()
  const { prefs } = useUserPrefs()
  const prevLocRef = useRef(location)
  const stripRef   = useRef<HTMLDivElement>(null)

  // Programmatic-transition state (non-swipe navigations)
  const [exitLoc, setExitLoc]  = useState<ReturnType<typeof useLocation> | null>(null)
  const [navDir,  setNavDir]   = useState<'left' | 'right'>('left')
  const [navMode, setNavMode]  = useState<'slide' | 'fade'>('slide')
  const [active,  setActive]   = useState(false)

  const currentIdx = (MAIN_PATHS as readonly string[]).indexOf(location.pathname)
  const onMainPath = currentIdx !== -1
  // Number of pages * 100% = strip width expressed as percentage of itself
  const N = MAIN_PATHS.length  // 1

  /* Programmatic transition (back button or AppBar taps) */
  useLayoutEffect(() => {
    if (location.key === prevLocRef.current.key) return
    if (_swipeNav) {
      // Swipe already handled the visual; just sync state
      _swipeNav = false
      prevLocRef.current = location
      return
    }
    const oldLoc = prevLocRef.current
    prevLocRef.current = location

    const newIdx = (MAIN_PATHS as readonly string[]).indexOf(location.pathname)
    const oldIdx = (MAIN_PATHS as readonly string[]).indexOf(oldLoc.pathname)

    const locTransition = (location.state as { transition?: string } | null)?.transition
    const oldTransition = (oldLoc.state as { transition?: string } | null)?.transition
    const isSearchTarget = (p: string) => p.startsWith('/stops/') || p.startsWith('/routes/')
    // Crossfade on direct Home <-> Search AND Search <-> Stop/Route transitions
    const isFade =
      (oldIdx !== -1 && location.pathname === '/search' && navType !== 'POP' && locTransition === 'fade') ||
      (oldLoc.pathname === '/search' && newIdx !== -1 && oldTransition === 'fade') ||
      (oldLoc.pathname === '/search' && isSearchTarget(location.pathname) && locTransition === 'fade') ||
      (isSearchTarget(oldLoc.pathname) && location.pathname === '/search' && oldTransition === 'fade')

    const animationsDisabled = !prefs.pageTransitions || prefersReducedMotionFromBrowser()

    // On navigation onto any main tab path, the strip branch renders; skip exit/enter overlay
    // unless fading back out of a fade-entered /search overlay.
    if ((newIdx !== -1 && !isFade) || animationsDisabled) {
      setExitLoc(null)
      setNavMode('slide')
      setActive(false)
      return
    }

    let d: 'left' | 'right'
    if (navType === 'POP') {
      d = 'right'
    } else {
      d = (newIdx !== -1 && oldIdx !== -1) ? (newIdx > oldIdx ? 'left' : 'right') : 'left'
    }

    setExitLoc(oldLoc)
    setNavDir(d)
    setNavMode(isFade ? 'fade' : 'slide')
    setActive(false)
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setActive(true)
      })
    })
    const durationMs = 240
    const t = window.setTimeout(() => { setExitLoc(null); setActive(false) }, durationMs)
    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      window.clearTimeout(t)
    }
  }, [location, navType, prefs.pageTransitions])

  /* Live-swipe touch handler (main-path strip only) */
  useEffect(() => {
    if (!onMainPath) return

    let swipeTimer: number | null = null
    // touchRef holds live drag state; written/read without React state to avoid re-renders
    // startX is null when the touch started on an interactive element and should be ignored
    const touchRef = { startX: null as number | null, startY: 0, locked: false, canceled: false, committed: false }

    function stripX(dx = 0, withTransition = false) {
      const el = stripRef.current
      if (!el) return
      el.style.transition = withTransition
        ? 'transform 280ms cubic-bezier(0.25,0.46,0.45,0.94)'
        : 'none'
      // Each page occupies (100/N)% of the strip; strip is N*100vw wide
      // Normal position: -currentIdx * (100/N)% -- same as -currentIdx * 100vw
      el.style.transform = `translateX(calc(${-currentIdx} * ${100 / N}% + ${dx}px))`
    }

    function onTouchStart(e: TouchEvent) {
      const target = e.target as Element
      if (target.closest('input, textarea, select, [contenteditable]')) {
        touchRef.startX = null   // mark as ignored so touchend skips it
        return
      }
      Object.assign(touchRef, {
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        locked: false, canceled: false, committed: false,
      })
    }

    function onTouchMove(e: TouchEvent) {
      if (touchRef.canceled || touchRef.committed || touchRef.startX === null) return
      const dx = e.touches[0].clientX - touchRef.startX
      const dy = e.touches[0].clientY - touchRef.startY

      if (!touchRef.locked) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return         // dead zone
        if (Math.abs(dy) > Math.abs(dx) * 1.2) { touchRef.canceled = true; return }
        // Check edge bounds
        if (dx > 0 && currentIdx === 0) { touchRef.canceled = true; return }
        if (dx < 0 && currentIdx === N - 1) { touchRef.canceled = true; return }
        touchRef.locked = true
      }

      e.preventDefault()   // prevent scroll while swiping horizontally
      stripX(dx)
    }

    function onTouchEnd(e: TouchEvent) {
      if (!touchRef.locked || touchRef.startX === null) return
      const dx = e.changedTouches[0].clientX - touchRef.startX
      const threshold = window.innerWidth * 0.28

      if (Math.abs(dx) > threshold) {
        touchRef.committed = true
        const dir: 'left' | 'right' = dx < 0 ? 'left' : 'right'
        const targetIdx = dir === 'left' ? currentIdx + 1 : currentIdx - 1
        const commitDx  = dir === 'left' ? -window.innerWidth : window.innerWidth
        const animateSwipe = prefs.pageTransitions && !prefersReducedMotionFromBrowser()
        stripX(commitDx, animateSwipe)
        _swipeNav      = true
        if (swipeTimer !== null) window.clearTimeout(swipeTimer)
        if (animateSwipe) {
          swipeTimer = window.setTimeout(() => navigate(MAIN_PATHS[targetIdx]), 280)
        } else {
          navigate(MAIN_PATHS[targetIdx])
        }
      } else {
        // Snap back
        stripX(0, prefs.pageTransitions && !prefersReducedMotionFromBrowser())
      }
    }

    document.addEventListener('touchstart',  onTouchStart, { passive: true })
    document.addEventListener('touchmove',   onTouchMove,  { passive: false })
    document.addEventListener('touchend',    onTouchEnd,   { passive: true })
    return () => {
      document.removeEventListener('touchstart',  onTouchStart)
      document.removeEventListener('touchmove',   onTouchMove)
      document.removeEventListener('touchend',    onTouchEnd)
      if (swipeTimer !== null) window.clearTimeout(swipeTimer)
    }
  }, [onMainPath, currentIdx, N, navigate, prefs.pageTransitions])

  /* Render: strip on main paths, overlay slide/fade elsewhere */
  if (onMainPath) {
    return (
      <div className="flex-1 min-h-0 relative overflow-hidden">
        <div
          ref={stripRef}
          className="absolute inset-y-0 left-0 flex"
          style={{
            width: `${N * 100}%`,
            transform: `translateX(calc(${-currentIdx} * ${100 / N}%))`,
            willChange: 'transform',
          }}
        >
          {(MAIN_PATHS as readonly string[]).map(path => (
            <div
              key={path}
              className="h-full overflow-y-auto overscroll-none bg-[var(--color-bg)] flex flex-col"
              style={{ width: `${100 / N}%` }}
            >
              <MainRoutes loc={makeLoc(path)} />
            </div>
          ))}
        </div>
        {exitLoc && navMode === 'fade' && (
          <div
            data-dpad-exiting="true"
            aria-hidden="true"
            className={`absolute inset-0 bg-[var(--color-bg)] overflow-y-auto overscroll-none flex flex-col pointer-events-none transition-opacity motion-reduce:transition-none duration-[220ms] ease-out ${
              active ? 'opacity-0' : 'opacity-100'
            }`}
            style={{ willChange: 'opacity' }}
          >
            <MainRoutes loc={exitLoc} />
          </div>
        )}
      </div>
    )
  }

  // Off main paths -- classic exit/enter overlay transition (slide or fade)
  const enterInit = navDir === 'left' ? 'translate-x-full' : '-translate-x-full'
  const exitFinal = navDir === 'left' ? '-translate-x-full' : 'translate-x-full'
  const isFadeTransition = navMode === 'fade'

  return (
    <div className="flex-1 min-h-0 relative overflow-hidden flex flex-col">
      {exitLoc && (
        <div
          data-dpad-exiting="true"
          aria-hidden="true"
          className={`absolute inset-0 bg-[var(--color-bg)] overflow-y-auto overscroll-none flex flex-col pointer-events-none motion-reduce:transition-none ${
            isFadeTransition
              ? `transition-opacity duration-[220ms] ease-out ${active ? 'opacity-0' : 'opacity-100'}`
              : `transition-transform duration-[220ms] ease-out ${active ? exitFinal : 'translate-x-0'}`
          }`}
          style={{ willChange: isFadeTransition ? 'opacity' : 'transform' }}
        >
          <MainRoutes loc={exitLoc} />
        </div>
      )}
      <div
        data-transition-mode={navMode}
        className={`absolute inset-0 bg-[var(--color-bg)] overflow-y-auto overscroll-none flex flex-col motion-reduce:transition-none ${
          isFadeTransition
            ? `transition-opacity duration-[220ms] ease-out ${(!exitLoc || active) ? 'opacity-100' : 'opacity-0'}`
            : `transition-transform duration-[220ms] ease-out ${(!exitLoc || active) ? 'translate-x-0' : enterInit}`
        }`}
        style={{ willChange: isFadeTransition ? 'opacity' : 'transform' }}
      >
        <MainRoutes loc={location} />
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
  useViewportLock()
  useDpadNavigation({
    onBack:
      location.pathname !== '/'
        ? () => {
            const idx = (window.history.state as { idx?: number } | null)?.idx
            if (typeof idx === 'number' && idx > 0) {
              navigate(-1)
            } else {
              navigate('/')
            }
          }
        : undefined,
  })
  const isKiosk = useKioskMode()
  const hideAppBar = useIsAppBarHidden()
  const isIOS = isIOSDevice()
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean } | undefined)?.standalone === true)
  return (
    <div className="app-shell flex flex-col bg-[var(--color-bg)] overflow-hidden">
      <OrientationGuard />
      {isIOS && isStandalone && (
        <div
          aria-hidden="true"
          className="fixed top-0 inset-x-0 z-[9999] bg-[var(--color-bg)]/90 backdrop-blur-md pointer-events-none"
          style={{ height: 'env(safe-area-inset-top, 0px)' }}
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

  useEffect(() => {
    if (isIOSDevice()) {
      document.documentElement.setAttribute('data-ios', 'true')
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = i18n.language
  }, [i18n.language])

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
        isStandalone &&
        (href.startsWith('http://') || href.startsWith('https://')) &&
        anchor.origin !== window.location.origin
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
