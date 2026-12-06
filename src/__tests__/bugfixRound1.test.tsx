import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { renderHook, act } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BottomBarContext } from '@/hooks/useBottomBar'
import { DEFAULT_PREFS, coercePrefs, useUserPrefs } from '@/hooks/useUserPrefs'
import OrientationGuard from '@/components/OrientationGuard'
import ArrivalDensityPicker from '@/components/ArrivalDensityPicker'
import TimestampInfoModal from '@/components/TimestampInfoModal'
import CompactBackButton from '@/components/CompactBackButton'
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
    vi.mocked(api.notices.global).mockResolvedValue([])
    vi.mocked(api.routes.buses).mockResolvedValue([])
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
    expect(css).toContain('saturate(1.15)')

    render(<OrientationGuard />)
    const dismissBtn = screen.getByRole('button', { name: /Yine de devam et/i })
    fireEvent.click(dismissBtn)
    expect(sessionStorage.getItem('iett_orientation_guard_dismissed')).toBe('1')
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('renders live Telegram-style ArrivalDensityPicker with 97, 19F, 41AT, 31dk preview cards (BUG-20)', () => {
    const onChange = vi.fn()
    render(<ArrivalDensityPicker value="comfortable" onChange={onChange} hapticFeedback={false} />)

    const comfort = screen.getByTestId('density-option-comfortable')
    const compact = screen.getByTestId('density-option-compact')
    expect(comfort.getAttribute('aria-checked')).toBe('true')
    expect(compact.getAttribute('aria-checked')).toBe('false')
    expect(compact.textContent).toContain('97')
    expect(compact.textContent).toContain('19F')
    expect(compact.textContent).toContain('41AT')
    expect(compact.textContent).toContain('31dk')

    fireEvent.click(compact)
    expect(onChange).toHaveBeenCalledWith('compact')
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
})
