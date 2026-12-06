import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  COMPACT_VIEWPORT_QUERY,
  useCompactViewport,
  useIsAppBarHidden,
} from '@/hooks/useCompactViewport'
import { handleDpadKey } from '@/hooks/useDpadNavigation'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import Home from '@/pages/Home'
import SearchPage from '@/pages/SearchPage'
import SettingsPage from '@/pages/SettingsPage'

/**
 * Simulates CSS media query evaluation for our 4 device viewport profiles:
 * - Qin F22 DPR 1.5 (320x427)
 * - Qin F22 DPR 2.0 (240x320)
 * - Smartwatch (240x240)
 * - Standard phone (390x844)
 */
function mockViewport(width: number, height: number) {
  const matchesCompact =
    (width <= 360 && height <= 520) || height <= 450
  const listeners = new Set<(e: MediaQueryListEvent) => void>()

  const mql = {
    matches: matchesCompact,
    media: COMPACT_VIEWPORT_QUERY,
    onchange: null,
    addEventListener: vi.fn((_ev: string, cb: (e: MediaQueryListEvent) => void) => {
      listeners.add(cb)
    }),
    removeEventListener: vi.fn((_ev: string, cb: (e: MediaQueryListEvent) => void) => {
      listeners.delete(cb)
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      ...mql,
      media: query,
      matches: query === COMPACT_VIEWPORT_QUERY ? matchesCompact : false,
    })),
  })

  return { mql, listeners }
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
  })

  describe('4-viewport profile matrix (Qin F22, Smartwatch, Standard Phone)', () => {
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

  describe('Home top search bar fade navigation & touch back buttons', () => {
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

    it('renders accessible back buttons on SearchPage and SettingsPage when bottom bar is hidden, plus hideBottomBar switch', () => {
      mockViewport(240, 320)
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

      const { unmount } = render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/', '/search']} initialIndex={1}>
            <SearchPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )
      expect(screen.getByTestId('search-back-btn')).toBeInTheDocument()
      unmount()

      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/', '/settings']} initialIndex={1}>
            <SettingsPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )
      expect(screen.getByTestId('settings-back-btn')).toBeInTheDocument()
      const toggle = screen.getByRole('switch', { name: /Alt Gezinme Çubuğunu Gizle/i })
      expect(toggle).toHaveAttribute('aria-checked', 'false')
      fireEvent.click(toggle)
      expect(toggle).toHaveAttribute('aria-checked', 'true')
    })
  })

  describe('Full keyboard / D-pad navigation (Arrow*, Enter, Escape/GoBack/Backspace)', () => {
    beforeEach(() => {
      document.body.innerHTML = `
        <div id="exiting" data-dpad-exiting="true">
          <button id="old-btn">Old</button>
        </div>
        <main>
          <input id="search-input" type="search" value="" />
          <button id="res-1">Result 1</button>
          <div id="custom-tab" role="tab" tabindex="0">Tab</div>
        </main>
      `
      const oldBtn = document.getElementById('old-btn') as HTMLElement
      const searchInput = document.getElementById('search-input') as HTMLElement
      const res1 = document.getElementById('res-1') as HTMLElement
      const customTab = document.getElementById('custom-tab') as HTMLElement

      oldBtn.getBoundingClientRect = () => rect(0, 0, 200, 40)
      searchInput.getBoundingClientRect = () => rect(0, 10, 200, 40)
      res1.getBoundingClientRect = () => rect(0, 60, 200, 40)
      customTab.getBoundingClientRect = () => rect(0, 110, 200, 40)
    })

    it('skips elements inside [data-dpad-exiting="true"] and moves ArrowDown from search input to first result', () => {
      const searchInput = document.getElementById('search-input') as HTMLInputElement
      const res1 = document.getElementById('res-1') as HTMLButtonElement

      // Initial focus ignores exiting page's button
      const e1 = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      expect(handleDpadKey(e1)).toBe(true)
      expect(document.activeElement).toBe(searchInput)

      // ArrowDown from search input jumps to result 1
      const e2 = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      searchInput.dispatchEvent(e2)
      expect(handleDpadKey(e2)).toBe(true)
      expect(document.activeElement).toBe(res1)
    })

    it('activates custom role="tab" element on Enter without double-clicking native buttons', () => {
      const customTab = document.getElementById('custom-tab') as HTMLElement
      const clickSpy = vi.fn()
      customTab.addEventListener('click', clickSpy)
      customTab.focus()

      const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      customTab.dispatchEvent(ev)
      expect(handleDpadKey(ev)).toBe(true)
      expect(clickSpy).toHaveBeenCalledTimes(1)
    })

    it('invokes onBack on Escape, GoBack, and non-input Backspace, but never inside open modal or typing Backspace', () => {
      const onBack = vi.fn()
      const res1 = document.getElementById('res-1') as HTMLButtonElement
      const searchInput = document.getElementById('search-input') as HTMLInputElement

      // Escape & GoBack & Backspace on a button trigger onBack
      res1.focus()
      for (const key of ['Escape', 'GoBack', 'Backspace']) {
        const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        res1.dispatchEvent(ev)
        expect(handleDpadKey(ev, document, { onBack })).toBe(true)
      }
      expect(onBack).toHaveBeenCalledTimes(3)

      // Backspace inside search input must NOT trigger onBack
      onBack.mockClear()
      searchInput.value = '500T'
      searchInput.focus()
      const bsEv = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
      searchInput.dispatchEvent(bsEv)
      expect(handleDpadKey(bsEv, document, { onBack })).toBe(false)
      expect(onBack).not.toHaveBeenCalled()

      // Escape when an open modal dialog exists must NOT trigger onBack
      const dlg = document.createElement('div')
      dlg.setAttribute('role', 'dialog')
      dlg.setAttribute('aria-modal', 'true')
      dlg.getBoundingClientRect = () => rect(0, 0, 240, 200)
      document.body.appendChild(dlg)
      res1.focus()
      const escModalEv = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      res1.dispatchEvent(escModalEv)
      expect(handleDpadKey(escModalEv, document, { onBack })).toBe(false)
      expect(onBack).not.toHaveBeenCalled()
    })
  })
})
