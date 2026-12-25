import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DEFAULT_PREFS, coercePrefs, useUserPrefs } from '@/hooks/useUserPrefs'
import SettingsPage from '@/pages/SettingsPage'
import StopPage from '@/pages/StopPage'
import { api } from '@/api/client'

vi.mock('@/api/client', () => ({
  ApiHttpError: class ApiHttpError extends Error {
    status: number
    constructor(_path: string, status: number) {
      super(`HTTP ${status}`)
      this.status = status
    }
  },
  api: {
    stops: {
      detail: vi.fn(),
      arrivals: vi.fn(),
      routes: vi.fn(),
      announcements: vi.fn().mockResolvedValue([]),
      announcementsEnvelope: vi.fn().mockResolvedValue({
        items: [],
        degraded: false,
        failed_sources: [],
      }),
    },
    routes: {
      announcements: vi.fn().mockResolvedValue([]),
      buses: vi.fn().mockResolvedValue([]),
    },
    notices: {
      global: vi.fn().mockResolvedValue([]),
      official: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    },
  },
}))

describe('showRouteRibbon setting (fresh false, upgrade true)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.stubGlobal('__APP_VERSION__', '0.4.13.1')
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '220601',
      name: 'AHMET MİTHAT EFENDİ',
      latitude: 41.08,
      longitude: 29.08,
    })
    vi.mocked(api.stops.routes).mockResolvedValue(['15', '15F'])
    vi.mocked(api.stops.arrivals).mockResolvedValue({ data: [], headers: new Headers() })
  })

  it('defaults showRouteRibbon to false on fresh installs but preserves true on upgrades', () => {
    expect(DEFAULT_PREFS.showRouteRibbon).toBe(false)
    const { result: fresh } = renderHook(() => useUserPrefs())
    expect(fresh.current.prefs.showRouteRibbon).toBe(false)

    // Existing saved config without showRouteRibbon key
    expect(coercePrefs({ nearbyRadius: 1500 }).showRouteRibbon).toBe(true)

    localStorage.setItem('iett-prefs', JSON.stringify({ nearbyRadius: 1500 }))
    const { result: upgraded } = renderHook(() => useUserPrefs())
    expect(upgraded.current.prefs.showRouteRibbon).toBe(true)

    act(() => {
      upgraded.current.setShowRouteRibbon(false)
    })
    expect(upgraded.current.prefs.showRouteRibbon).toBe(false)
  })

  it('toggles showRouteRibbon in SettingsPage and hides/shows the bottom ribbon on StopPage', async () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/settings/stop']}>
        <Routes>
          <Route path="/settings/:section" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const sw = screen.getByTestId('toggle-route-ribbon')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sw)
    expect(sw.getAttribute('aria-checked')).toBe('true')
    unmount()

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { unmount: unmountStopOn } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/stops/220601']}>
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('button', { name: 'Tümü' })).toBeTruthy()
    unmountStopOn()

    // Disable ribbon and re-mount StopPage
    localStorage.setItem('iett-prefs', JSON.stringify({ showRouteRibbon: false }))
    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/stops/220601']}>
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await screen.findByText('AHMET MİTHAT EFENDİ')
    expect(screen.queryByRole('button', { name: 'Tümü' })).toBeNull()
  })
})
