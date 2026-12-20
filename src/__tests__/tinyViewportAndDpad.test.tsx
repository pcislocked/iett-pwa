import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  COMPACT_VIEWPORT_QUERY,
  useCompactViewport,
  useIsAppBarHidden,
} from '@/hooks/useCompactViewport'
import { handleDpadKey, useDpadNavigation } from '@/hooks/useDpadNavigation'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import Home from '@/pages/Home'
import SearchPage from '@/pages/SearchPage'
import SettingsPage from '@/pages/SettingsPage'
import FavoritesPage from '@/pages/FavoritesPage'
import AnnouncementsPage from '@/pages/AnnouncementsPage'
import PinnedManagePage from '@/pages/PinnedManagePage'
import ChangelogPage from '@/pages/ChangelogPage'
import MapStopCard from '@/components/MapStopCard'
import PullToRefresh from '@/components/PullToRefresh'

/**
 * Simulates CSS media query evaluation for our 4 device viewport profiles:
 * - Qin F22 DPR 1.5 (320x427)
 * - Qin F22 DPR 2.0 (240x320)
 * - Smartwatch (240x240)
 * - Standard phone (390x844)
 */
function mockViewport(width: number, height: number, legacyListenerOnly = false) {
  let matchesCompact = (width <= 360 && height <= 520) || height <= 450
  const listeners = new Set<(e: MediaQueryListEvent) => void>()

  const mql: Record<string, unknown> = {
    get matches() {
      return matchesCompact
    },
    media: COMPACT_VIEWPORT_QUERY,
    onchange: null,
    dispatchEvent: vi.fn(),
  }

  if (legacyListenerOnly) {
    mql.addListener = vi.fn((cb: (e: MediaQueryListEvent) => void) => {
      listeners.add(cb)
    })
    mql.removeListener = vi.fn((cb: (e: MediaQueryListEvent) => void) => {
      listeners.delete(cb)
    })
  } else {
    mql.addEventListener = vi.fn((_ev: string, cb: (e: MediaQueryListEvent) => void) => {
      listeners.add(cb)
    })
    mql.removeEventListener = vi.fn((_ev: string, cb: (e: MediaQueryListEvent) => void) => {
      listeners.delete(cb)
    })
    mql.addListener = vi.fn()
    mql.removeListener = vi.fn()
  }

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => {
      if (query === COMPACT_VIEWPORT_QUERY) return mql
      return {
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }
    }),
  })

  const emitResize = (nextWidth: number, nextHeight: number) => {
    matchesCompact = (nextWidth <= 360 && nextHeight <= 520) || nextHeight <= 450
    listeners.forEach((cb) => cb({ matches: matchesCompact } as MediaQueryListEvent))
  }

  return { mql, listeners, emitResize }
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

function LocationStateProbe() {
  const loc = useLocation()
  return (
    <div data-testid="loc-probe">
      {loc.pathname}|{JSON.stringify(loc.state)}
    </div>
  )
}

describe('Tiny viewport, collapsible AppBar, fade search bar & D-pad (BUG-07)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('__APP_VERSION__', '0.4.13.1')
    vi.restoreAllMocks()
  })

  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  describe('4-viewport profile matrix & legacy WebView fallback', () => {
    it.each([
      { label: 'Qin F22 DPR 1.5 (320x427)', width: 320, height: 427, expectedCompact: true },
      { label: 'Qin F22 DPR 2.0 (240x320)', width: 240, height: 320, expectedCompact: true },
      { label: 'Smartwatch (240x240)', width: 240, height: 240, expectedCompact: true },
      { label: 'Standard Phone (390x844)', width: 390, height: 844, expectedCompact: false },
    ])('$label -> isCompact=$expectedCompact', ({ width, height, expectedCompact }) => {
      mockViewport(width, height)
      const { result } = renderHook(() => useCompactViewport())
      expect(result.current).toBe(expectedCompact)

      const { result: hiddenRes } = renderHook(() => useIsAppBarHidden())
      expect(hiddenRes.current).toBe(expectedCompact)
    })

    it('falls back to legacy addListener/removeListener and reacts to viewport media change events', () => {
      const { mql, emitResize } = mockViewport(390, 844, true)
      const { result, unmount } = renderHook(() => useCompactViewport())
      expect(result.current).toBe(false)
      expect(mql.addListener).toHaveBeenCalledTimes(1)

      act(() => {
        emitResize(320, 427)
      })
      expect(result.current).toBe(true)

      unmount()
      expect(mql.removeListener).toHaveBeenCalledTimes(1)
    })

    it('hides AppBar manually on standard phone when hideBottomBar pref is toggled and persists through backup/restore', async () => {
      mockViewport(390, 844)
      const { result: prefsHook } = renderHook(() => useUserPrefs())
      const { result: hiddenHook } = renderHook(() => useIsAppBarHidden())

      expect(hiddenHook.current).toBe(false)

      act(() => {
        prefsHook.current.setHideBottomBar(true)
      })
      expect(hiddenHook.current).toBe(true)

      const backup = prefsHook.current.exportAllData()
      expect(backup.preferences.hideBottomBar).toBe(true)

      act(() => {
        prefsHook.current.setHideBottomBar(false)
      })
      expect(hiddenHook.current).toBe(false)

      await act(async () => {
        const res = await prefsHook.current.importAllData(JSON.stringify(backup))
        expect(res.success).toBe(true)
      })
      expect(hiddenHook.current).toBe(true)
    })
  })

  describe('Home top search bar, exiting overlay focus guard & CompactBackButton across routes', () => {
    it('shows top search bar on Home in Qin F22 viewport and navigates to /search with fade transition state', () => {
      mockViewport(320, 427)
      localStorage.setItem('iett-prefs', JSON.stringify({ gpsConsent: 'denied' }))
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/search" element={<LocationStateProbe />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      const topSearchBtn = screen.getByTestId('home-top-search-bar')
      expect(topSearchBtn).toBeInTheDocument()
      fireEvent.click(topSearchBtn)

      expect(screen.getByTestId('loc-probe').textContent).toBe('/search|{"transition":"fade"}')
    })

    it('hides top search bar on Home on standard phone when hideBottomBar is false', () => {
      mockViewport(390, 844)
      localStorage.setItem('iett-prefs', JSON.stringify({ gpsConsent: 'denied', hideBottomBar: false }))
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/']}>
            <Home />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      expect(screen.queryByTestId('home-top-search-bar')).not.toBeInTheDocument()
    })

    it('prevents exiting SearchPage inside [data-dpad-exiting="true"] from stealing focus, and clears query on first Escape', () => {
      vi.useFakeTimers()
      mockViewport(320, 427)
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

      const { unmount } = render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/search']}>
            <div data-dpad-exiting="true" aria-hidden="true">
              <SearchPage />
            </div>
          </MemoryRouter>
        </QueryClientProvider>,
      )
      vi.advanceTimersByTime(200)
      expect(document.activeElement?.closest('[data-dpad-exiting="true"]')).toBeNull()
      unmount()

      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/search']}>
            <SearchPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )
      const input = screen.getByRole('searchbox') as HTMLInputElement
      fireEvent.change(input, { target: { value: '500T' } })
      expect(input.value).toBe('500T')
      // First Escape explicitly clears query even in non-Chromium/jsdom environments
      fireEvent.keyDown(input, { key: 'Escape' })
      expect(input.value).toBe('')
    })

    it('renders accessible CompactBackButton on Search, Settings, Favorites, Announcements, PinnedManage, and Changelog when bar is hidden', () => {
      mockViewport(240, 320)
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

      const cases = [
        { el: <SearchPage />, testId: 'search-back-btn' },
        { el: <SettingsPage />, testId: 'settings-back-btn' },
        { el: <FavoritesPage />, testId: 'favorites-back-btn' },
        { el: <AnnouncementsPage />, testId: 'announcements-back-btn' },
        { el: <PinnedManagePage />, testId: 'pinned-back-btn' },
        { el: <ChangelogPage />, testId: 'changelog-back-btn' },
      ]

      for (const { el, testId } of cases) {
        const { unmount } = render(
          <QueryClientProvider client={qc}>
            <MemoryRouter initialEntries={['/', '/sub']} initialIndex={1}>
              {el}
            </MemoryRouter>
          </QueryClientProvider>,
        )
        expect(screen.getByTestId(testId)).toBeInTheDocument()
        unmount()
      }

      // The compact layout must not overwrite the user's visibility preference.
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/', '/settings/appearance']} initialIndex={1}>
            <Routes>
              <Route path="/settings/:section" element={<SettingsPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )
      const toggle = screen.getByRole('switch', { name: 'Alt Gezinme Çubuğunu Göster' })
      expect(toggle).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(toggle)
      expect(toggle).toHaveAttribute('aria-checked', 'false')
      expect(JSON.parse(localStorage.getItem('iett-prefs') || '{}').hideBottomBar).toBe(true)
    })
  })

  describe('Full keyboard / D-pad navigation (Arrow*, Enter, Escape/GoBack/Backspace, modal & overlay traps)', () => {
    beforeEach(() => {
      document.body.innerHTML = `
        <div id="exiting" data-dpad-exiting="true">
          <button id="old-btn">Old</button>
        </div>
        <main>
          <input id="search-input" type="search" value="" />
          <button id="res-1">Result 1</button>
          <a id="res-link" href="#x">Link</a>
          <div id="custom-tab" role="tab" tabindex="0">Tab</div>
          <div id="disabled-tab" role="tab" tabindex="0" aria-disabled="true">Disabled</div>
          <select id="sel"><option>A</option></select>
          <textarea id="ta"></textarea>
        </main>
      `
      const positions: Array<[string, DOMRect]> = [
        ['old-btn', rect(0, 0, 200, 40)],
        ['search-input', rect(0, 10, 200, 40)],
        ['res-1', rect(0, 60, 200, 40)],
        ['res-link', rect(0, 110, 200, 40)],
        ['custom-tab', rect(0, 160, 200, 40)],
        ['disabled-tab', rect(0, 210, 200, 40)],
        ['sel', rect(0, 260, 200, 40)],
        ['ta', rect(0, 310, 200, 40)],
      ]
      for (const [id, r] of positions) {
        ;(document.getElementById(id) as HTMLElement).getBoundingClientRect = () => r
      }
    })

    it('skips [data-dpad-exiting="true"], moves ArrowDown from search input, and leaves ArrowLeft/Right & select/textarea arrows native', () => {
      const searchInput = document.getElementById('search-input') as HTMLInputElement
      const res1 = document.getElementById('res-1') as HTMLButtonElement
      const sel = document.getElementById('sel') as HTMLSelectElement
      const ta = document.getElementById('ta') as HTMLTextAreaElement

      // Initial focus skips exiting overlay
      const e1 = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      expect(handleDpadKey(e1)).toBe(true)
      expect(document.activeElement).toBe(searchInput)

      // ArrowLeft/ArrowRight inside search input stay native
      for (const key of ['ArrowLeft', 'ArrowRight']) {
        const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        searchInput.dispatchEvent(ev)
        expect(handleDpadKey(ev)).toBe(false)
      }

      // ArrowDown from search input jumps to result 1
      const e2 = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      searchInput.dispatchEvent(e2)
      expect(handleDpadKey(e2)).toBe(true)
      expect(document.activeElement).toBe(res1)

      // ArrowDown inside select moves vertically out to textarea (while ArrowLeft/Right stay native),
      // and textarea keeps all arrows native.
      sel.focus()
      const selRight = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
      sel.dispatchEvent(selRight)
      expect(handleDpadKey(selRight)).toBe(false)

      const selDown = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      sel.dispatchEvent(selDown)
      expect(handleDpadKey(selDown)).toBe(true)
      expect(document.activeElement).toBe(ta)

      ta.focus()
      const taDown = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      ta.dispatchEvent(taDown)
      expect(handleDpadKey(taDown)).toBe(false)
    })

    it('activates custom role="tab" on Enter, ignores aria-disabled="true", and does NOT double-click native buttons or anchors', () => {
      const customTab = document.getElementById('custom-tab') as HTMLElement
      const disabledTab = document.getElementById('disabled-tab') as HTMLElement
      const nativeBtn = document.getElementById('res-1') as HTMLButtonElement
      const nativeLink = document.getElementById('res-link') as HTMLAnchorElement

      const tabSpy = vi.fn()
      const disabledSpy = vi.fn()
      const btnSpy = vi.fn()
      const linkSpy = vi.fn()
      customTab.addEventListener('click', tabSpy)
      disabledTab.addEventListener('click', disabledSpy)
      nativeBtn.addEventListener('click', btnSpy)
      nativeLink.addEventListener('click', linkSpy)

      customTab.focus()
      const tabEv = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      customTab.dispatchEvent(tabEv)
      expect(handleDpadKey(tabEv)).toBe(true)
      expect(tabSpy).toHaveBeenCalledTimes(1)

      disabledTab.focus()
      const disEv = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      disabledTab.dispatchEvent(disEv)
      expect(handleDpadKey(disEv)).toBe(false)
      expect(disabledSpy).not.toHaveBeenCalled()

      // Native button & anchor must return false so browser native activation is not double-fired
      for (const [el, spy] of [[nativeBtn, btnSpy], [nativeLink, linkSpy]] as const) {
        el.focus()
        const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
        el.dispatchEvent(ev)
        expect(handleDpadKey(ev)).toBe(false)
        expect(spy).not.toHaveBeenCalled()
      }
    })

    it('respects open dialog, OrientationGuard alertdialog, MapStopCard escape trap, and cleans up hook listeners on unmount', () => {
      const onBack = vi.fn()
      const res1 = document.getElementById('res-1') as HTMLButtonElement

      // Mount useDpadNavigation hook and verify cleanup even if legacy WebView ignores { signal }
      const { unmount } = renderHook(() => useDpadNavigation({ onBack }))
      res1.focus()
      fireEvent.keyDown(res1, { key: 'Escape' })
      expect(onBack).toHaveBeenCalledTimes(1)

      // OrientationGuard uses role="alertdialog" aria-modal="true"
      onBack.mockClear()
      const alertDlg = document.createElement('div')
      alertDlg.setAttribute('role', 'alertdialog')
      alertDlg.setAttribute('aria-modal', 'true')
      alertDlg.getBoundingClientRect = () => rect(0, 0, 240, 200)
      document.body.appendChild(alertDlg)
      fireEvent.keyDown(res1, { key: 'Escape' })
      expect(onBack).not.toHaveBeenCalled()
      alertDlg.remove()

      // MapStopCard sets data-dpad-escape-trap="true" so Escape closes the card instead of leaving /map
      const onCloseCard = vi.fn()
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const { container, unmount: unmountCard } = render(
        <QueryClientProvider client={qc}>
          <MapStopCard
            stop={{ stop_code: '301234', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02 }}
            onClose={onCloseCard}
            onOpenStop={vi.fn()}
          />
        </QueryClientProvider>,
      )
      const trap = container.querySelector('[data-dpad-escape-trap="true"]') as HTMLElement
      expect(trap).not.toBeNull()
      trap.getBoundingClientRect = () => rect(0, 200, 320, 120)
      fireEvent.keyDown(res1, { key: 'Escape' })
      expect(onCloseCard).toHaveBeenCalledTimes(1)
      expect(onBack).not.toHaveBeenCalled()
      unmountCard()

      // Unmount hook -> Escape no longer triggers onBack
      onBack.mockClear()
      unmount()
      fireEvent.keyDown(res1, { key: 'Escape' })
      expect(onBack).not.toHaveBeenCalled()
    })

    it('skips Leaflet maps, controls, and blips in D-pad navigation and blocks arrow panning', () => {
      document.body.innerHTML = `
        <main>
          <button id="hdr-back">Back</button>
          <div id="map-box" class="leaflet-container" tabindex="0">
            <button id="map-tile-btn">Sat</button>
            <div id="bus-blip" class="leaflet-marker-icon leaflet-interactive" tabindex="0">Bus</div>
          </div>
          <button id="show-list">Listeyi Göster</button>
        </main>
      `
      const hdrBack = document.getElementById('hdr-back') as HTMLButtonElement
      const mapBox = document.getElementById('map-box') as HTMLDivElement
      const mapBtn = document.getElementById('map-tile-btn') as HTMLButtonElement
      const busBlip = document.getElementById('bus-blip') as HTMLDivElement
      const showList = document.getElementById('show-list') as HTMLButtonElement
      hdrBack.getBoundingClientRect = () => rect(0, 0, 40, 40)
      mapBox.getBoundingClientRect = () => rect(0, 50, 320, 260)
      mapBtn.getBoundingClientRect = () => rect(8, 260, 40, 40)
      busBlip.getBoundingClientRect = () => rect(120, 140, 24, 24)
      showList.getBoundingClientRect = () => rect(0, 320, 320, 40)

      // ArrowUp from Listeyi Göster jumps cleanly over the entire map + inner blips directly to Back
      showList.focus()
      const up1 = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
      showList.dispatchEvent(up1)
      expect(handleDpadKey(up1)).toBe(true)
      expect(document.activeElement).toBe(hdrBack)

      // ArrowLeft inside a focused map container stays blocked from panning
      mapBox.focus()
      const leftInMap = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
      mapBox.dispatchEvent(leftInMap)
      expect(handleDpadKey(leftInMap)).toBe(true)
      expect(leftInMap.defaultPrevented).toBe(true)
    })

    it('scrolls long unreadable prose via ArrowDown/ArrowUp before jumping to off-screen links', () => {
      document.body.innerHTML = `
        <header><button id="top-back">Back</button></header>
        <div id="scroller" style="overflow-y: auto; height: 300px;">
          <div style="height: 1000px;">Long announcement prose...</div>
          <a id="bottom-link" href="#end">More</a>
        </div>
      `
      const topBack = document.getElementById('top-back') as HTMLButtonElement
      const scroller = document.getElementById('scroller') as HTMLDivElement
      const bottomLink = document.getElementById('bottom-link') as HTMLAnchorElement
      topBack.getBoundingClientRect = () => rect(0, 0, 40, 40)
      scroller.getBoundingClientRect = () => rect(0, 44, 320, 300)
      Object.defineProperty(scroller, 'clientHeight', { value: 300, configurable: true })
      Object.defineProperty(scroller, 'scrollHeight', { value: 1200, configurable: true })
      scroller.scrollTop = 0
      const scrollSpy = vi.fn(({ top }: { top: number }) => {
        scroller.scrollTop += top
      })
      scroller.scrollBy = scrollSpy as unknown as typeof scroller.scrollBy
      bottomLink.getBoundingClientRect = () => rect(0, 1050, 200, 40)

      topBack.focus()
      const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      topBack.dispatchEvent(down)
      expect(handleDpadKey(down)).toBe(true)
      // Must scroll the container instead of skipping prose to bottom-link
      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(scroller.scrollTop).toBeGreaterThan(0)
      expect(document.activeElement).toBe(topBack)

      // Pressing ArrowUp scrolls back toward the top while scrollTop > 2
      const up = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
      topBack.dispatchEvent(up)
      expect(handleDpadKey(up)).toBe(true)
      expect(scrollSpy).toHaveBeenCalledTimes(2)
      expect(scroller.scrollTop).toBe(0)
    })

    it('escapes a directly focused .leaflet-container in capture phase before Leaflet eats arrows and supports number inputs vertically', () => {
      document.body.innerHTML = `
        <main>
          <input id="num-input" type="number" value="20" />
          <div id="map-box" class="leaflet-container" tabindex="0"></div>
          <button id="below-btn">GPS İzni İste</button>
        </main>
      `
      const numInput = document.getElementById('num-input') as HTMLInputElement
      const mapBox = document.getElementById('map-box') as HTMLDivElement
      const belowBtn = document.getElementById('below-btn') as HTMLButtonElement
      numInput.getBoundingClientRect = () => rect(0, 0, 200, 40)
      mapBox.getBoundingClientRect = () => rect(0, 50, 320, 200)
      belowBtn.getBoundingClientRect = () => rect(0, 260, 200, 40)

      // Number input navigates down cleanly instead of spinning numbers
      numInput.focus()
      const downFromNum = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      numInput.dispatchEvent(downFromNum)
      expect(handleDpadKey(downFromNum)).toBe(true)
      expect(document.activeElement).toBe(belowBtn)

      // Even if a Leaflet container itself gets focus, capture-phase hook escapes it via ArrowUp/ArrowDown
      const leafletStop = vi.fn((ev: KeyboardEvent) => {
        ev.stopPropagation()
      })
      mapBox.addEventListener('keydown', leafletStop)

      const { unmount } = renderHook(() => useDpadNavigation())
      mapBox.focus()
      fireEvent.keyDown(mapBox, { key: 'ArrowDown' })
      expect(document.activeElement).toBe(belowBtn)
      expect(leafletStop).not.toHaveBeenCalled()
      unmount()
    })

    it('reveals and executes "Yenile?" prompt in PullToRefresh when pressing ArrowUp at the top edge', async () => {
      const onRefresh = vi.fn().mockResolvedValue(undefined)
      const { container } = render(
        <PullToRefresh onRefresh={onRefresh}>
          <button id="top-search" data-testid="top-search">Search Pill</button>
        </PullToRefresh>,
      )
      const ptr = container.querySelector('[data-dpad-pull-refresh="true"]') as HTMLElement
      const topSearch = screen.getByTestId('top-search')
      ptr.getBoundingClientRect = () => rect(0, 0, 320, 427)
      topSearch.getBoundingClientRect = () => rect(16, 40, 288, 44)

      topSearch.focus()
      const up = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
      topSearch.dispatchEvent(up)
      expect(handleDpadKey(up)).toBe(true)

      const refreshBtn = await screen.findByTestId('dpad-refresh-btn')
      expect(refreshBtn.textContent).toContain('Yenile?')
      await act(async () => {
        fireEvent.click(refreshBtn)
      })
      expect(onRefresh).toHaveBeenCalledTimes(1)
    })
  })
})
