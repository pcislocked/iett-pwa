import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'

import StopPage from '@/pages/StopPage'
import { api, ApiHttpError, type Arrival } from '@/api/client'

vi.mock('@/api/client', () => ({
  ApiHttpError: class ApiHttpError extends Error {
    status: number
    constructor(_path: string, status: number, _text: string) {
      super(`HTTP ${status}`)
      this.status = status
    }
  },
  api: {
    stops: {
      detail: vi.fn(),
      arrivals: vi.fn().mockResolvedValue({ data: [], headers: new Headers() }),
      routes: vi.fn().mockResolvedValue([]),
      announcements: vi.fn().mockResolvedValue([]),
    },
    routes: {
      announcements: vi.fn().mockResolvedValue([]),
    },
    notices: {
      global: vi.fn().mockResolvedValue([]),
      official: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    },
  },
}))

const createMockArrival = (overrides: Partial<Arrival> = {}): Arrival => ({
  route_code: '15TY',
  destination: 'Test Dest',
  eta_minutes: 5,
  eta_raw: '5 dk',
  plate: null,
  kapino: null,
  lat: null,
  lon: null,
  speed_kmh: null,
  last_seen_ts: null,
  amenities: null,
  ...overrides,
})

describe('StopPage Announcements', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.stops.routes).mockResolvedValue([])
    vi.mocked(api.stops.announcements).mockResolvedValue([])
    vi.mocked(api.stops.arrivals).mockResolvedValue({ data: [], headers: new Headers() })
    localStorage.removeItem('iett-prefs')
  })

  function renderPage(dcode = '1234') {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/stops/${dcode}`]}>
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
  }

  it('fetches announcements for all routes at the stop and renders accordion', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234', name: 'Test Stop', latitude: 41, longitude: 29
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({ route_code: '15TY', eta_minutes: 5 }),
        createMockArrival({ route_code: '11H', eta_minutes: 15 }),
      ],
      headers: new Headers(),
    })

    vi.mocked(api.stops.announcements).mockResolvedValue([
      { type: 'Duyuru', updated_at: '2026-06-05', message: '15TY is delayed', route_code: '15TY', route_name: '' },
      { type: 'Bilgi', updated_at: '2026-06-05', message: '11H extra bus added', route_code: '11H', route_name: '' }
    ])

    renderPage()

    // Wait for the accordion button to appear (2 announcements; allow extra budget on cold first mount)
    const btn = await screen.findByRole('button', { name: /Duyurular \(2\)/i }, { timeout: 3000 })
    expect(btn).toBeInTheDocument()

    // Expand accordion
    fireEvent.click(btn)

    // Verify announcements are rendered
    await waitFor(() => {
      expect(screen.getByText(/15TY is delayed/i)).toBeInTheDocument()
      expect(screen.getByText(/11H extra bus added/i)).toBeInTheDocument()
    })
  })

  it('shows error banner when announcement fetch fails', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      direction: 'North',
      latitude: 41,
      longitude: 29
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({ route_code: '15TY', eta_minutes: 5 }),
        createMockArrival({ route_code: '11H', eta_minutes: 15 }),
      ],
      headers: new Headers(),
    })
    vi.mocked(api.stops.routes).mockResolvedValue(['15TY', '11H'])

    // Fails
    vi.mocked(api.stops.announcements).mockRejectedValue(new Error('API Error'))

    renderPage()

    // Verify error banner is displayed
    await waitFor(() => {
      expect(screen.getByText(/Duyurular yüklenirken geçici bir hata oluştu/i)).toBeInTheDocument()
    })
  })

  it('shows empty banner when there are no announcements', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41,
      longitude: 29
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({ data: [], headers: new Headers() })
    vi.mocked(api.stops.announcements).mockResolvedValue([])

    renderPage()

    await waitFor(() => {
      expect(screen.getByText(/Aktif duyuru yok/i)).toBeInTheDocument()
    })
  })

  it('renders not found when detail throws 404', async () => {
    // Return a mock error with status 404
    vi.mocked(api.stops.detail).mockRejectedValue(new ApiHttpError('/v1/stops/1234', 404, 'Not Found'))
    renderPage()

    await waitFor(() => {
      expect(screen.getByText('Durak Bulunamadı')).toBeInTheDocument()
      expect(screen.getByText('Ana Sayfaya Dön')).toBeInTheDocument()
    })
  })

  it('renders in kiosk mode without back button, refresh button or action buttons', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Kiosk Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [createMockArrival({ route_code: '500T', destination: 'Cevizlibağ' })],
      headers: new Headers(),
    })
    vi.mocked(api.stops.announcements).mockResolvedValue([])

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/stops/1234?kiosk=1']}>
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Kiosk Test Stop')).toBeInTheDocument()
    })

    // Back button and directions/info/pin buttons should not exist
    expect(screen.queryByLabelText(/Yol Tarifi Al/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Durak Bilgisi/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Yenile/i)).not.toBeInTheDocument()

    // Arrival route 500T should be rendered as a non-link div
    const routeCode = await screen.findByText('500T')
    expect(routeCode.closest('a')).toBeNull()
  })

  it('keeps interactive arrival cards in the frame and respects the split height', async () => {
    const query = '?kiosk=1&interactive=1&map=split&mapHeight=55&header=0&announcements=0'
    vi.mocked(api.stops.detail).mockResolvedValue({ dcode: '1234', name: 'TEST', latitude: 41, longitude: 29 })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [createMockArrival({ route_code: '500T' })], headers: new Headers(),
    })
    renderPage('1234' + query)
    const route = await screen.findByText('500T')
    expect(route.closest('a')).toBeNull()
    expect(screen.getByTestId('stop-map-pane')).toHaveStyle({ height: '55%' })
    expect(screen.queryByRole('heading', { name: 'TEST' })).toBeNull()
    expect(api.stops.announcements).not.toHaveBeenCalled()
  })

  it('renders sliding announcement card in kiosk mode with counter', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Kiosk Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [createMockArrival({ route_code: '500T', destination: 'Cevizlibağ' })],
      headers: new Headers(),
    })
    vi.mocked(api.stops.announcements).mockResolvedValue([
      { type: 'Duyuru', updated_at: '2026-10-26', message: '500T detour active', route_code: '500T', route_name: '' },
      { type: 'Bilgi', updated_at: '2026-10-26', message: 'Winter schedule in effect', route_code: 'GENEL', route_name: '' },
    ])

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/stops/1234?kiosk=1']}>
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText(/Duyuru \(1\/2\)/i)).toBeInTheDocument()
      expect(screen.getByText(/500T detour active/i)).toBeInTheDocument()
    })
  })

  it('does not show false 404 stop-not-found screen when offline', async () => {
    onlineManager.setOnline(false)
    try {
      vi.mocked(api.stops.detail).mockImplementation(() => new Promise(() => {}))
      renderPage('1234')

      await waitFor(() => {
        expect(screen.getByText(/#1234/)).toBeInTheDocument()
      })
      expect(screen.queryByText(/Durak Bulunamadı/i)).not.toBeInTheDocument()
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it('uses normal refresh for Yenile button and force=true only for Zorla Yenile', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [createMockArrival({ route_code: '14M', eta_minutes: 5 })],
      headers: new Headers({ 'X-IETT-Updated-At': '2026-12-06T00:00:00Z' }),
    })

    renderPage('1234')

    // The menu can mount before the initial arrivals query completes.
    await screen.findByText('5 dk')
    // Normal refresh inside actions menu must NOT send { force: true }
    fireEvent.click(await screen.findByTestId('stop-actions-menu-btn'))
    const refreshBtn = await screen.findByRole('menuitem', { name: /Yenile/i })
    const initialCalls = vi.mocked(api.stops.arrivals).mock.calls.length
    fireEvent.click(refreshBtn)
    await waitFor(() => {
      expect(vi.mocked(api.stops.arrivals).mock.calls.length).toBeGreaterThan(initialCalls)
    })
    const callsAfterNormal = vi.mocked(api.stops.arrivals).mock.calls
    const normalCall = callsAfterNormal[callsAfterNormal.length - 1]
    expect(normalCall?.[3]).toBeUndefined()

    // Open timestamp info modal via actions menu and click "Zorla Yenile"
    fireEvent.click(screen.getByTestId('stop-actions-menu-btn'))
    const timestampsItem = await screen.findByRole('menuitem', { name: /Zaman Damgaları/i })
    fireEvent.click(timestampsItem)
    const forceBtn = await screen.findByRole('button', { name: /Zorla Yenile/i })
    fireEvent.click(forceBtn)

    await waitFor(() => {
      const callsAfterForce = vi.mocked(api.stops.arrivals).mock.calls
      const forcedCall = callsAfterForce[callsAfterForce.length - 1]
      expect(forcedCall?.[3]).toEqual({ force: true })
    })
  })

  it('keeps only Favorite, Pin, and actions menu inline in wide header while placing secondary actions inside menu', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [createMockArrival({ route_code: '14M', eta_minutes: 5 })],
      headers: new Headers(),
    })

    renderPage('1234')

    const menuBtn = await screen.findByTestId('stop-actions-menu-btn')
    const headerActionGroup = menuBtn.parentElement?.parentElement
    expect(headerActionGroup).toBeTruthy()
    // Inline header buttons: Favori, Sabitle, and Menu trigger (3 buttons total)
    const inlineButtons = Array.from(headerActionGroup?.querySelectorAll(':scope > button') ?? [])
    expect(inlineButtons).toHaveLength(2) // Favori + Sabitle (Menu trigger is wrapped inside its ref div)
    expect(screen.queryByRole('menuitem', { name: /Haritayı/i })).toBeNull()

    fireEvent.click(menuBtn)
    expect(await screen.findByRole('menuitem', { name: /Haritayı/i })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Yol Tarifi/i })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Bilgi/i })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Yenile/i })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /Zaman Damgaları/i })).toBeTruthy()
  })

  it('renders the bottom timebar and route ribbon outside the split resize container', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.routes).mockResolvedValue(['14M', '15F'])
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [createMockArrival({ route_code: '14M', eta_minutes: 5 })],
      headers: new Headers(),
    })

    localStorage.setItem('iett-prefs', JSON.stringify({ showRouteRibbon: true, showTimebar: true }))
    const { container } = renderPage('1234')

    const allChip = await screen.findByRole('button', { name: 'Tümü' })
    const separator = container.querySelector('[role="separator"]')
    const splitContainer = separator?.parentElement
    expect(splitContainer).toBeTruthy()
    expect(splitContainer?.contains(allChip)).toBe(false)
  })

  it('keeps BusDetailSheet bounded above AppBar with preserved bottom CTA padding', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [createMockArrival({ route_code: '14M', eta_minutes: 5 })],
      headers: new Headers(),
    })

    renderPage('1234')

    const etaChip = await screen.findByText('5 dk')
    const triggerBtn = etaChip.closest('button')
    expect(triggerBtn).toBeTruthy()
    triggerBtn!.focus()
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
    fireEvent.click(triggerBtn!)

    const dialog = await screen.findByRole('dialog')
    expect(dialog.className).toContain('max-h-[94%]')
    expect(dialog.className).not.toContain('max-h-[92dvh]')
    expect(dialog.parentElement?.className).toContain('overflow-hidden')

    await waitFor(() => {
      expect(
        focusSpy.mock.calls.some(
          (args, idx) => focusSpy.mock.contexts[idx] === dialog && args[0]?.preventScroll === true,
        ),
      ).toBe(true)
    })

    const openRouteLink = screen.getByRole('link', { name: /Hattı Aç/i })
    const ctaWrapper = openRouteLink.parentElement?.parentElement
    expect(ctaWrapper?.className).toContain('pb-6-safe')
    expect(ctaWrapper?.className).not.toContain('safe-area-pb')

    focusSpy.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /Kapat/i }))
    await waitFor(() => {
      expect(
        focusSpy.mock.calls.some(
          (args, idx) =>
            focusSpy.mock.contexts[idx] === triggerBtn && args[0]?.preventScroll === true,
        ),
      ).toBe(true)
    })
    focusSpy.mockRestore()
  })

  it('shows announcement error banner with retry button when stop announcements fail (BUG-5)', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [],
      headers: new Headers(),
    })
    vi.mocked(api.stops.announcements)
      .mockRejectedValueOnce(new Error('502 Bad Gateway'))
      .mockResolvedValueOnce([])

    renderPage('1234')

    const alert = await screen.findByTestId('stop-announcements-error')
    expect(alert).toBeInTheDocument()
    expect(screen.queryByText(/Aktif duyuru yok/i)).not.toBeInTheDocument()

    const retryBtn = screen.getByRole('button', { name: /Tekrar Dene/i })
    fireEvent.click(retryBtn)

    await waitFor(() => {
      expect(api.stops.announcements).toHaveBeenCalledTimes(2)
    })
    expect(await screen.findByText(/Aktif duyuru yok/i)).toBeInTheDocument()
  })

  it('still shows stop-announcements error banner and Retry button when global notices exist (BUG-5)', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [],
      headers: new Headers(),
    })
    vi.mocked(api.notices.global).mockResolvedValue([
      {
        notice_noticeid: 'g-1',
        notice_imageid: null,
        notice_title: 'Sistem Duyurusu',
        notice_body: 'Genel bilgilendirme',
        notice_starttime: Date.parse('2026-12-20T08:00:00Z'),
        notice_endtime: Date.parse('2026-12-21T08:00:00Z'),
        page_name: 'home',
        page_pageid: '1',
      },
    ])
    vi.mocked(api.stops.announcements).mockRejectedValueOnce(new Error('502 Bad Gateway'))

    try {
      renderPage('1234')

      expect(await screen.findByTestId('stop-announcements-error')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Tekrar Dene/i })).toBeInTheDocument()
      expect(screen.getByText(/Duyurular.*\(1\)/)).toBeInTheDocument()
    } finally {
      vi.mocked(api.notices.global).mockResolvedValue([])
    }
  })
})
