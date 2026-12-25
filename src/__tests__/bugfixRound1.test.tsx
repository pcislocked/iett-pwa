import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { renderHook, act } from '@testing-library/react'
import { syncServerTime } from '@/utils/timeSync'
import fs from 'node:fs'
import path from 'node:path'
import { useEffect } from 'react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BottomBarContext } from '@/hooks/useBottomBar'
import { DEFAULT_PREFS, coercePrefs, prefersReducedMotionFromBrowser, useUserPrefs } from '@/hooks/useUserPrefs'
import { validateBackupPayload } from '@/utils/backupValidation'
import { clearRecent, getRecent, scheduleAddRecent } from '@/hooks/useRecentSearches'
import App, { AnimatedMain } from '@/App'
import OrientationGuard from '@/components/OrientationGuard'
import ArrivalDensityPicker from '@/components/ArrivalDensityPicker'
import TimestampInfoModal from '@/components/TimestampInfoModal'
import CompactBackButton from '@/components/CompactBackButton'
import SearchPage from '@/pages/SearchPage'
import SettingsPage from '@/pages/SettingsPage'
import StopPage from '@/pages/StopPage'
import { api } from '@/api/client'

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children?: React.ReactNode }) => <div data-testid="mock-map">{children}</div>,
  TileLayer: () => null,
  Marker: () => null,
  Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Polyline: () => null,
  useMap: () => ({ flyTo: vi.fn(), flyToBounds: vi.fn(), fitBounds: vi.fn(), on: vi.fn(), off: vi.fn() }),
  useMapEvents: () => null,
}))

vi.mock('@/api/client', async () => {
  const actual = await vi.importActual<typeof import('@/api/client')>('@/api/client')
  return {
    ...actual,
    api: {
      ...actual.api,
      stops: {
        ...actual.api.stops,
        detail: vi.fn(),
        routes: vi.fn(),
        arrivals: vi.fn(),
        announcements: vi.fn(),
        announcementsEnvelope: vi.fn(),
      },
      notices: {
        global: vi.fn(),
        official: vi.fn(),
      },
      routes: {
        ...actual.api.routes,
        buses: vi.fn(),
      },
    },
  }
})

vi.mock('@/utils/timeSync', () => ({
  syncIfStale: vi.fn(),
  recordBundleTime: vi.fn(),
  syncServerTime: vi.fn().mockResolvedValue(0),
  getServerOffsetMs: vi.fn().mockReturnValue(0),
}))

describe('Bugfix Round 1 (BUG-12..BUG-22)', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.clearAllMocks()
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '220601',
      name: 'AHMET MİTHAT EFENDİ',
      latitude: 41.08,
      longitude: 29.08,
      direction: 'ÜSKÜDAR',
    })
    vi.mocked(api.stops.routes).mockResolvedValue(['15', '15F'])
    vi.mocked(api.stops.arrivals).mockResolvedValue({ data: [], headers: new Headers() })
    vi.mocked(api.stops.announcements).mockResolvedValue([])
    vi.mocked(api.stops.announcementsEnvelope).mockResolvedValue({
      items: [],
      degraded: false,
      failed_sources: [],
    })
    vi.mocked(api.notices.global).mockResolvedValue([])
    vi.mocked(api.routes.buses).mockResolvedValue([])
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['iPhone CriOS', 'iPhone', 5, 'standalone', true, true, false],
    ['iPhone CriOS', 'iPhone', 5, 'navigator', true, true, false],
    ['iPad', 'iPad', 5, 'fullscreen', true, false, true],
    ['Macintosh MacIntel', 'MacIntel', 5, 'standalone', true, false, true],
    ['iPhone CriOS', 'iPhone', 5, 'browser', false, false, false],
    ['Android Chrome', 'Linux armv8l', 5, 'standalone', false, false, false],
    ['Desktop Chrome', 'MacIntel', 0, 'browser', false, false, false],
  ] as const)(
    'protects the top inset on iPhone while omitting blur shield on iPadOS (%s in %s mode)',
    (userAgent, platform, maxTouchPoints, mode, standaloneIos, expectShield, expectIpad) => {
      vi.stubGlobal('navigator', {
        userAgent,
        platform,
        maxTouchPoints,
        standalone: mode === 'navigator',
        onLine: true,
      })
      vi.stubGlobal('matchMedia', (media: string) => ({
        media,
        matches: media === `(display-mode: ${mode})`,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
      const { container } = render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <App />
        </QueryClientProvider>,
      )
      expect(!!container.querySelector('.app-shell[data-ios-standalone="true"]')).toBe(standaloneIos)
      expect(!!container.querySelector('.app-shell[data-ipados="true"]')).toBe(expectIpad)
      const shield = container.querySelector('.ios-top-shield')
      expect(!!shield).toBe(expectShield)
      if (expectShield) {
        expect(shield).toHaveClass('backdrop-blur-md', 'overflow-hidden', 'pointer-events-none')
      }
    },
  )

  it('shares the iPhone zero-inset fallback, keeps iPadOS at env(safe-area-inset-top), and guards kiosk attribution links (BUG-14)', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf-8')
    expect(css).toContain('--ios-safe-top: max(env(safe-area-inset-top, 0px), 20px)')
    expect(css).toContain('--ios-safe-top: env(safe-area-inset-top, 0px)')
    expect(css).toMatch(/\.ios-top-safe\s*\{\s*padding-top: var\(--ios-safe-top, env\(safe-area-inset-top, 0px\)\)/)
    expect(css).toMatch(/\.ios-top-shield\s*\{[^}]*height: var\(--ios-safe-top\);[^}]*overflow: hidden;/)
    expect(css).toContain('.kiosk-map-locked .leaflet-control-attribution a')
    expect(css).toContain('[data-kiosk-locked="true"] .leaflet-control-attribution a')
  })

  it('defaults showTimebar to false on fresh installs but preserves true on upgrade (BUG-16)', () => {
    expect(DEFAULT_PREFS.showTimebar).toBe(false)
    expect(DEFAULT_PREFS.stopMapSplitMode).toBe('auto')
    expect(DEFAULT_PREFS.arrivalListDensity).toBe('comfortable')

    const { result: fresh } = renderHook(() => useUserPrefs())
    expect(fresh.current.prefs.showTimebar).toBe(false)

    // Existing v0.4.x saved prefs object without showTimebar key
    const upgraded = coercePrefs({ nearbyRadius: 1500, favorites: [] })
    expect(upgraded.showTimebar).toBe(true)

    localStorage.setItem('iett-prefs', JSON.stringify({ nearbyRadius: 1500 }))
    const { result: upgradedHook } = renderHook(() => useUserPrefs())
    expect(upgradedHook.current.prefs.showTimebar).toBe(true)

    act(() => {
      upgradedHook.current.setShowTimebar(false)
    })
    expect(upgradedHook.current.prefs.showTimebar).toBe(false)
  })

  it('uses min-aspect-ratio 3/2 in CSS so 4:3 screens are never locked, removes base tile filter & adds Continue anyway (BUG-13 & tile polish)', () => {
    const rawCss = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf-8')
    const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toContain('(min-aspect-ratio: 3/2) and (max-height: 450px)')
    expect(css).not.toContain('--map-tile-filter')
    expect(css).toContain('brightness(1.3) contrast(1.05) saturate(0.5)')
    expect(css).toContain('saturate(1.4)')
    expect(css).toContain('brightness(1.1) contrast(1.1) saturate(1.4)')
    expect(css).toContain('outline-offset: -2.5px;')

    render(<OrientationGuard />)
    const dismissBtn = screen.getByRole('button', { name: /Yine de devam et/i })
    fireEvent.click(dismissBtn)
    expect(sessionStorage.getItem('iett_orientation_guard_dismissed')).toBe('1')
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('renders 3-tier vertical 1:1 ArrivalDensityPicker (cozy/comfortable/compact) and supports cozy in prefs & backup validation (BUG-20 / Madde 11)', () => {
    const onChange = vi.fn()
    render(<ArrivalDensityPicker value="comfortable" onChange={onChange} hapticFeedback={false} />)

    const cozy = screen.getByTestId('density-option-cozy')
    const comfort = screen.getByTestId('density-option-comfortable')
    const compact = screen.getByTestId('density-option-compact')
    expect(cozy.getAttribute('aria-checked')).toBe('false')
    expect(comfort.getAttribute('aria-checked')).toBe('true')
    expect(compact.getAttribute('aria-checked')).toBe('false')

    expect(cozy.textContent).toContain('Ferah')
    expect(comfort.textContent).toContain('Standart')
    expect(compact.textContent).toContain('Kompakt')
    expect(cozy.textContent).toContain('15TY')
    expect(cozy.textContent).toContain('ÜSKÜDAR > ÜMRANİYE')
    expect(cozy.textContent).toContain('34 HO 3517')
    expect(cozy.textContent).toContain('C-1073')
    expect(cozy.textContent).toContain('DEPAR')
    expect(cozy.textContent).toContain('4 dk')

    fireEvent.click(cozy)
    expect(onChange).toHaveBeenCalledWith('cozy')
    fireEvent.click(compact)
    expect(onChange).toHaveBeenCalledWith('compact')

    expect(coercePrefs({ arrivalListDensity: 'cozy' }).arrivalListDensity).toBe('cozy')
    expect(
      validateBackupPayload({
        _schemaVersion: 2,
        _app: 'iett-pwa',
        preferences: { arrivalListDensity: 'cozy' },
      }).valid,
    ).toBe(true)
  })

  it('renders compact flat architecture strip and Force Refresh button in TimestampInfoModal (BUG-22)', () => {
    const onClose = vi.fn()
    const onForceRefresh = vi.fn()
    render(
      <TimestampInfoModal
        onClose={onClose}
        onForceRefresh={onForceRefresh}
        clientTime="12:00:00"
        serverTime="12:00:01"
        gpsTime="12:00:02"
      />,
    )

    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('iett.istanbul')
    expect(dialog.textContent).toContain('iett-middle')
    expect(dialog.textContent).toContain('iett-pwa')
    expect(dialog.textContent).not.toContain('↙')
    expect(dialog.textContent).not.toContain('↖')

    fireEvent.click(screen.getByRole('button', { name: /Zorla Yenile/i }))
    expect(onForceRefresh).toHaveBeenCalledTimes(1)
  })

  it('uses borderless chevron styling in CompactBackButton and gates StopPage hamburger without Force Refresh (BUG-15, BUG-17, BUG-22)', async () => {
    localStorage.setItem('iett-prefs', JSON.stringify({ hideBottomBar: true }))
    render(
      <MemoryRouter>
        <CompactBackButton testId="test-back-btn" />
      </MemoryRouter>,
    )
    const backBtn = screen.getByTestId('test-back-btn')
    expect(backBtn.className).toContain('rounded-full')
    expect(backBtn.className).not.toContain('border-surface-border')

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 360 })
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
          <MemoryRouter initialEntries={['/stops/220601']}>
            <Routes>
              <Route path="/stops/:dcode" element={<StopPage />} />
            </Routes>
          </MemoryRouter>
        </BottomBarContext.Provider>
      </QueryClientProvider>,
    )

    const menuBtn = await screen.findByTestId('stop-actions-menu-btn')
    fireEvent.click(menuBtn)
    const menu = await screen.findByRole('menu')
    expect(menu.className).toContain('z-[1200]')
    expect(screen.queryByRole('menuitem', { name: /Zorla Yenile/i })).toBeNull()
    expect(screen.getByRole('menuitem', { name: /Zaman Damgaları/i })).toBeTruthy()
  })

  it('collapses map in auto mode below 348px, toggles show-map/show-list bars, and shows Listeyi Göster in hamburger menu (BUG-18)', async () => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 360 })
    let roCallback: ResizeObserverCallback | null = null
    const measuredH = 300
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb
      }
      observe(target: Element) {
        Object.defineProperty(target, 'offsetHeight', { configurable: true, get: () => measuredH })
        roCallback?.([], this as unknown as ResizeObserver)
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver)

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
          <MemoryRouter initialEntries={['/stops/220601']}>
            <Routes>
              <Route path="/stops/:dcode" element={<StopPage />} />
            </Routes>
          </MemoryRouter>
        </BottomBarContext.Provider>
      </QueryClientProvider>,
    )

    // <348px auto mode collapses map to list-only bar
    const showMapBar = await screen.findByTestId('show-map-bar-btn')
    expect(screen.queryByTestId('stop-map-pane')).toBeNull()

    // Click show-map bar -> enters map-only (since container < 348px cannot fit both)
    fireEvent.click(showMapBar)
    expect(await screen.findByTestId('stop-map-pane')).toBeTruthy()
    const showListBar = await screen.findByTestId('show-list-bar-btn')

    // Hamburger menu shows "Listeyi Göster" in map-only mode
    fireEvent.click(screen.getByTestId('stop-actions-menu-btn'))
    expect(await screen.findByRole('menuitem', { name: /Listeyi Göster/i })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(document.activeElement).toBe(screen.getByTestId('stop-actions-menu-btn'))

    // Click show-list bar -> returns to list-only
    fireEvent.click(showListBar)
    expect(await screen.findByTestId('show-map-bar-btn')).toBeTruthy()
  })

  it('does not latch 220px at height 0, clamps split height on ResizeObserver shrink, and supports D-pad + drag snap without trapping ArrowUp/Down (BUG-18)', async () => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 480 })
    let roCallback: ResizeObserverCallback | null = null
    let measuredH = 0
    let observedTarget: Element | null = null
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb
      }
      observe(target: Element) {
        observedTarget = target
        Object.defineProperty(target, 'offsetHeight', { configurable: true, get: () => measuredH })
        roCallback?.([], this as unknown as ResizeObserver)
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver)

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
          <MemoryRouter initialEntries={['/stops/220601']}>
            <Routes>
              <Route path="/stops/:dcode" element={<StopPage />} />
            </Routes>
          </MemoryRouter>
        </BottomBarContext.Provider>
      </QueryClientProvider>,
    )

    const mapPane = await screen.findByTestId('stop-map-pane')
    // Container initially 0: percentage fallback preserved, no 220px latch
    expect(mapPane.style.height).toBe('40%')

    // Layout settles at 600px -> 40% = 240px
    act(() => {
      measuredH = 600
      roCallback?.([], {} as ResizeObserver)
    })
    await waitFor(() => expect(mapPane.style.height).toBe('240px'))

    // Container shrinks to 360px -> maxValid = 360 - 180 - 28 = 152px
    act(() => {
      measuredH = 360
      roCallback?.([], {} as ResizeObserver)
    })
    await waitFor(() => expect(mapPane.style.height).toBe('152px'))

    // Re-expand to 500px -> resets/keeps clamped px within valid range
    act(() => {
      measuredH = 500
      roCallback?.([], {} as ResizeObserver)
    })

    const separator = screen.getByRole('separator')
    // ArrowUp / ArrowDown MUST NOT be defaultPrevented by separator
    const arrowUpEv = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
    separator.dispatchEvent(arrowUpEv)
    expect(arrowUpEv.defaultPrevented).toBe(false)

    // ArrowLeft from 152px by 32px -> 120px < 140px -> collapses to list-only bar
    fireEvent.keyDown(separator, { key: 'ArrowLeft' })
    const showMapBar = await screen.findByTestId('show-map-bar-btn')
    // Enter on separator / click bar restores split when container >= 348px
    fireEvent.click(showMapBar)
    const sep2 = await screen.findByRole('separator')
    expect(observedTarget).toBeTruthy()

    // Pointer drag below 96px snaps to collapse-map -> list-only
    const mapPane2 = screen.getByTestId('stop-map-pane')
    Object.defineProperty(mapPane2, 'offsetHeight', { configurable: true, value: 200 })
    fireEvent.pointerDown(sep2, { pointerId: 1, clientY: 200 })
    fireEvent.pointerMove(sep2, { pointerId: 1, clientY: 50 })
    expect(sep2.textContent).toContain('Haritayı gizlemek için bırak')
    fireEvent.pointerUp(sep2, { pointerId: 1, clientY: 50 })
    expect(await screen.findByTestId('show-map-bar-btn')).toBeTruthy()

    // Toggle back to split and pointer drag down to <120px remaining -> map-only
    fireEvent.click(screen.getByTestId('show-map-bar-btn'))
    const sep3 = await screen.findByRole('separator')
    const mapPane3 = screen.getByTestId('stop-map-pane')
    Object.defineProperty(mapPane3, 'offsetHeight', { configurable: true, value: 200 })
    fireEvent.pointerDown(sep3, { pointerId: 2, clientY: 200 })
    fireEvent.pointerMove(sep3, { pointerId: 2, clientY: 420 })
    expect(sep3.textContent).toContain('Tam ekran harita için bırak')
    fireEvent.pointerUp(sep3, { pointerId: 2, clientY: 420 })
    expect(await screen.findByTestId('show-list-bar-btn')).toBeTruthy()
  })

  it('supports keyboard cycling in hamburger menu and compact arrival row density (BUG-17, BUG-20)', async () => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 360 })
    localStorage.setItem('iett-prefs', JSON.stringify({ arrivalListDensity: 'compact' }))
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        {
          route_code: '41AT',
          destination: 'AYAZAĞA - DAVUTPAŞA',
          eta_minutes: 31,
          eta_raw: '31 dk',
          kapino: 'C-101',
          plate: '34 HO 1001',
          last_seen_ts: null,
          lat: 41.08,
          lon: 29.08,
          speed_kmh: null,
          amenities: null,
        },
      ],
      headers: new Headers(),
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
          <MemoryRouter initialEntries={['/stops/220601']}>
            <Routes>
              <Route path="/stops/:dcode" element={<StopPage />} />
            </Routes>
          </MemoryRouter>
        </BottomBarContext.Provider>
      </QueryClientProvider>,
    )

    const routeBadge = await screen.findByText('41AT')
    const rowContainer = routeBadge.parentElement
    expect(rowContainer?.className).toContain('py-1.5')
    expect(rowContainer?.className).toContain('px-2')
    expect(rowContainer?.querySelector('a')).toBeTruthy()

    const menuBtn = screen.getByTestId('stop-actions-menu-btn')
    fireEvent.click(menuBtn)
    await screen.findByRole('menu')
    const arrowDownEv = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    document.dispatchEvent(arrowDownEv)
    expect(arrowDownEv.defaultPrevented).toBe(true)
    expect(document.activeElement?.getAttribute('role')).toBe('menuitem')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(menuBtn)
  })

  it('handles Escape focus restoration and unmount safety in TimestampInfoModal (BUG-22)', async () => {
    let resolveSync!: (v: number | null) => void
    vi.mocked(syncServerTime).mockImplementationOnce(
      () => new Promise<number | null>((r) => { resolveSync = r }),
    )
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onClose = vi.fn()

    const { unmount } = render(
      <div>
        <button data-testid="opener">Open</button>
        <TimestampInfoModal
          onClose={onClose}
          onForceRefresh={vi.fn()}
          clientTime="12:00:00"
          serverTime="12:00:01"
          gpsTime="12:00:02"
        />
      </div>,
    )

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    unmount()
    await act(async () => {
      resolveSync(123)
      await Promise.resolve()
    })
    expect(errSpy).not.toHaveBeenCalled()
    errSpy.mockRestore()
  })

  it('defaults pageTransitions from prefers-reduced-motion media query and toggles in SettingsPage', () => {
    expect(prefersReducedMotionFromBrowser()).toBe(false)
    expect(DEFAULT_PREFS.pageTransitions).toBe(true)

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((q: string) => ({
        matches: q === '(prefers-reduced-motion: reduce)',
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
    expect(prefersReducedMotionFromBrowser()).toBe(true)
    expect(coercePrefs({ nearbyRadius: 1000 }).pageTransitions).toBe(false)
    expect(coercePrefs({ pageTransitions: true }).pageTransitions).toBe(true)

    const { result: reducedHook } = renderHook(() => useUserPrefs())
    expect(reducedHook.current.prefs.pageTransitions).toBe(false)

    vi.unstubAllGlobals()
    localStorage.clear()
    vi.stubGlobal('__APP_VERSION__', '0.4.13.1')

    render(
      <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
        <MemoryRouter initialEntries={['/settings/appearance']}>
          <Routes>
            <Route path="/settings/:section" element={<SettingsPage />} />
          </Routes>
        </MemoryRouter>
      </BottomBarContext.Provider>,
    )

    const toggle = screen.getByTestId('toggle-page-transitions')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(JSON.parse(localStorage.getItem('iett-prefs') || '{}').pageTransitions).toBe(false)
  })

  it('delays recent-search reordering past the exit fade from SearchPage and passes fade transition state to stop/route views', () => {
    const seeded = [
      { kind: 'stop' as const, code: '111111', name: 'İLK DURAK' },
      { kind: 'route' as const, code: '500T', name: 'TUZLA - CEVİZLİBAĞ' },
    ]
    localStorage.setItem('iett_recent', JSON.stringify(seeded))

    function DestSpy() {
      const loc = useLocation()
      return (
        <div data-testid="dest-location">
          {loc.pathname}|{String((loc.state as { transition?: string } | null)?.transition)}
        </div>
      )
    }

    vi.useFakeTimers()
    try {
      render(
        <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
          <MemoryRouter initialEntries={['/search']}>
            <Routes>
              <Route path="/search" element={<SearchPage />} />
              <Route path="/stops/:dcode" element={<DestSpy />} />
              <Route path="/routes/:hatKodu" element={<DestSpy />} />
            </Routes>
          </MemoryRouter>
        </BottomBarContext.Provider>,
      )

      const secondItemBtn = screen.getByText('500T').closest('button')!
      fireEvent.click(secondItemBtn)

      // Navigated with fade state AND localStorage recent order stayed un-jumped at t=0
      expect(screen.getByTestId('dest-location').textContent).toBe('/routes/500T|fade')
      expect(getRecent().map((r) => r.code)).toEqual(['111111', '500T'])

      // After transition duration (~270ms), recent order commits cleanly
      act(() => {
        vi.advanceTimersByTime(270)
      })
      expect(getRecent().map((r) => r.code)).toEqual(['500T', '111111'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels pending scheduled recent-search save when clearRecent is called', () => {
    vi.useFakeTimers()
    try {
      scheduleAddRecent({ kind: 'stop', code: '999999', name: 'TEST STOP' }, 270)
      expect(getRecent()).toEqual([])
      clearRecent()
      act(() => {
        vi.advanceTimersByTime(300)
      })
      expect(getRecent()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('animates Home<->Search and Search->Stop with fade, Home<->Settings with slide, and disables all overlays when pageTransitions is off', () => {
    vi.useFakeTimers()
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      let navFn!: ReturnType<typeof useNavigate>
      function NavGrabber({ onNav }: { onNav: (n: ReturnType<typeof useNavigate>) => void }) {
        const nav = useNavigate()
        useEffect(() => { onNav(nav) }, [nav, onNav])
        return null
      }

      const { container } = render(
        <QueryClientProvider client={qc}>
          <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
            <MemoryRouter initialEntries={['/']}>
              <NavGrabber onNav={(n) => { navFn = n }} />
              <AnimatedMain />
            </MemoryRouter>
          </BottomBarContext.Provider>
        </QueryClientProvider>,
      )

      // Home -> /search (forward fade even without explicit state)
      act(() => { navFn('/search') })
      let enterEl = container.querySelector('[data-transition-mode]')!
      expect(enterEl.getAttribute('data-transition-mode')).toBe('fade')
      expect(enterEl.className).toContain('anim-fade-in')
      expect(container.querySelector('[data-dpad-exiting="true"]')).toBeTruthy()
      // Reusing the still-mounted exit layer on a rapid Back must restore input.
      act(() => { navFn(-1) })
      expect(container.querySelector<HTMLElement>('[data-transition-mode]')?.inert).toBe(false)
      act(() => { navFn('/search') })
      act(() => { vi.advanceTimersByTime(300) })

      // /search -> /stops/220601 (forward fade)
      act(() => { navFn('/stops/220601') })
      enterEl = container.querySelector('[data-transition-mode]')!
      expect(enterEl.getAttribute('data-transition-mode')).toBe('fade')
      expect(enterEl.className).toContain('anim-fade-in')
      act(() => { vi.advanceTimersByTime(300) })

      // Back POP to /search (symmetric fade out on exit layer)
      act(() => { navFn(-1) })
      const exitEl = container.querySelector('[data-dpad-exiting="true"]')!
      expect(exitEl.className).toContain('anim-fade-out')
      act(() => { vi.advanceTimersByTime(300) })

      // /search -> Home (symmetric fade out)
      act(() => { navFn('/') })
      expect(container.querySelector('[data-dpad-exiting="true"]')?.className).toContain('anim-fade-out')
      act(() => { vi.advanceTimersByTime(300) })

      // Home -> /settings (forward slide)
      act(() => { navFn('/settings') })
      enterEl = container.querySelector('[data-transition-mode]')!
      expect(enterEl.getAttribute('data-transition-mode')).toBe('slide')
      expect(enterEl.className).toContain('anim-slide-in-right')
      act(() => { vi.advanceTimersByTime(320) })

      // /settings -> Home (back slide returning home)
      act(() => { navFn('/') })
      expect(container.querySelector('[data-dpad-exiting="true"]')?.className).toContain('anim-slide-out-right')
      expect(container.querySelector('[data-transition-mode]')?.className).toContain('anim-slide-in-left')
      act(() => { vi.advanceTimersByTime(320) })

      // Disable pageTransitions via localStorage + storage event -> zero exit overlay
      act(() => {
        localStorage.setItem('iett-prefs', JSON.stringify({ pageTransitions: false }))
        window.dispatchEvent(new StorageEvent('storage', { key: 'iett-prefs', newValue: JSON.stringify({ pageTransitions: false }) }))
      })
      act(() => { navFn('/search') })
      expect(container.querySelector('[data-dpad-exiting="true"]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not trigger exit transition or remount layer on same-pathname query/hash updates (Madde 13)', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    let navFn!: ReturnType<typeof useNavigate>
    function NavGrabber({ onNav }: { onNav: (n: ReturnType<typeof useNavigate>) => void }) {
      const nav = useNavigate()
      useEffect(() => { onNav(nav) }, [nav, onNav])
      return null
    }

    const { container } = render(
      <QueryClientProvider client={qc}>
        <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
          <MemoryRouter initialEntries={['/']}>
            <NavGrabber onNav={(n) => { navFn = n }} />
            <AnimatedMain />
          </MemoryRouter>
        </BottomBarContext.Provider>
      </QueryClientProvider>,
    )

    const initialLayerNode = container.querySelector('[data-transition-mode]')
    expect(initialLayerNode).toBeTruthy()
    expect(container.querySelector('[data-dpad-exiting="true"]')).toBeNull()

    // Same-pathname query update (?bus=M-100) must NOT create an exit layer or remount the DOM layer
    act(() => { navFn('/?bus=M-100', { replace: true }) })
    expect(container.querySelector('[data-dpad-exiting="true"]')).toBeNull()
    expect(container.querySelector('[data-transition-mode]')).toBe(initialLayerNode)

    // Same-pathname query clear must also keep the exact same DOM node with zero transition
    act(() => { navFn('/', { replace: true }) })
    expect(container.querySelector('[data-dpad-exiting="true"]')).toBeNull()
    expect(container.querySelector('[data-transition-mode]')).toBe(initialLayerNode)
  })

  it('saves recent search immediately without delay when pageTransitions setting is disabled', () => {
    localStorage.setItem('iett-prefs', JSON.stringify({ pageTransitions: false }))
    localStorage.setItem(
      'iett_recent',
      JSON.stringify([
        { kind: 'stop', code: '111111', name: 'İLK DURAK' },
        { kind: 'stop', code: '222222', name: 'İKİNCİ DURAK' },
      ]),
    )

    render(
      <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
        <MemoryRouter initialEntries={['/search']}>
          <Routes>
            <Route path="/search" element={<SearchPage />} />
            <Route path="/stops/:dcode" element={<div data-testid="stop-dest" />} />
          </Routes>
        </MemoryRouter>
      </BottomBarContext.Provider>,
    )

    fireEvent.click(screen.getByText('İKİNCİ DURAK').closest('button')!)
    expect(screen.getByTestId('stop-dest')).toBeTruthy()
    expect(getRecent().map((r) => r.code)).toEqual(['222222', '111111'])
  })

  it('defaults mapColorFilter to true and toggles data-map-filter attribute in SettingsPage', () => {
    expect(DEFAULT_PREFS.mapColorFilter).toBe(true)
    expect(coercePrefs({ nearbyRadius: 1000 }).mapColorFilter).toBe(true)
    expect(coercePrefs({ mapColorFilter: false }).mapColorFilter).toBe(false)

    vi.stubGlobal('__APP_VERSION__', '0.4.13.1')
    render(
      <BottomBarContext.Provider value={{ customTabs: null, setCustomTabs: vi.fn() }}>
        <MemoryRouter initialEntries={['/settings/map']}>
          <Routes>
            <Route path="/settings/:section" element={<SettingsPage />} />
          </Routes>
        </MemoryRouter>
      </BottomBarContext.Provider>,
    )

    const toggle = screen.getByTestId('toggle-map-color-filter')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(document.documentElement.getAttribute('data-map-filter')).toBe('on')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(document.documentElement.getAttribute('data-map-filter')).toBe('off')
    expect(JSON.parse(localStorage.getItem('iett-prefs') || '{}').mapColorFilter).toBe(false)

    const satToggle = screen.getByTestId('toggle-satellite-map')
    expect(satToggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(satToggle)
    expect(satToggle.getAttribute('aria-checked')).toBe('false')
    expect(localStorage.getItem('map-satellite')).toBe('0')
    expect(localStorage.getItem('iett_satellite')).toBe('false')
    expect(screen.queryByText(/Otomatik Konum/i)).toBeNull()
  })

  it('opens external links without target=_blank (e.g. Leaflet attribution) in a new tab even outside standalone PWA mode', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation(() => ({
      matches: false,
      media: '',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))

    const { container, unmount } = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <App />
      </QueryClientProvider>,
    )
    const link = document.createElement('a')
    link.href = 'https://leafletjs.com'
    link.textContent = 'Leaflet'
    container.appendChild(link)

    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    link.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(openSpy).toHaveBeenCalledWith('https://leafletjs.com', '_blank', 'noopener,noreferrer')
    unmount()
    openSpy.mockRestore()
  })
})
