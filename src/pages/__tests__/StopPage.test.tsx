import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, useEffect, type ReactNode } from 'react'

import StopPage from '@/pages/StopPage'
import { api, ApiHttpError, type Arrival, type BusPosition } from '@/api/client'
import { saveAracSession, clearAracSession } from '@/api/aracSession'
import { saveAracReturnBus } from '@/utils/aracReturnBus'
import { DEV_DIAGNOSTICS_KEY, setDevDiagnosticsEnabled } from '@/utils/startupTrace'
import i18n from '@/i18n'

const mockContainerPoints = new Map<string, { x: number; y: number }>()

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children, className }: { children?: ReactNode; className?: string }) => (
    <div data-testid="mock-map" className={className}>
      {children}
    </div>
  ),
  TileLayer: () => null,
  Marker: ({
    position,
    eventHandlers,
  }: {
    position: [number, number]
    eventHandlers?: { click?: () => void }
  }) => (
    <button
      type="button"
      data-testid="mock-map-marker"
      data-pos={`${position[0]},${position[1]}`}
      onClick={() => eventHandlers?.click?.()}
    />
  ),
  Popup: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Polyline: () => null,
  useMap: () => ({
    flyTo: vi.fn(),
    flyToBounds: vi.fn(),
    fitBounds: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    latLngToContainerPoint: (latLng: [number, number]) =>
      mockContainerPoints.get(`${latLng[0]},${latLng[1]}`) ?? {
        x: latLng[1] * 1000,
        y: latLng[0] * 1000,
      },
  }),
  useMapEvents: () => null,
}))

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
      announcementsEnvelope: vi.fn().mockResolvedValue({ items: [], degraded: false, failed_sources: [] }),
    },
    routes: {
      announcements: vi.fn().mockResolvedValue([]),
      buses: vi.fn().mockResolvedValue([]),
    },
    arac: {
      detail: vi.fn().mockResolvedValue(null),
      autoDetail: vi.fn().mockResolvedValue(null),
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
    mockContainerPoints.clear()
    vi.mocked(api.stops.routes).mockResolvedValue([])
    vi.mocked(api.stops.announcements).mockResolvedValue([])
    vi.mocked(api.stops.announcementsEnvelope).mockResolvedValue({
      items: [],
      degraded: false,
      failed_sources: [],
    })
    vi.mocked(api.routes.buses).mockResolvedValue([])
    vi.mocked(api.stops.arrivals).mockResolvedValue({ data: [], headers: new Headers() })
    vi.mocked(api.arac.detail).mockResolvedValue(null as never)
    vi.mocked(api.arac.autoDetail).mockResolvedValue(null as never)
    clearAracSession()
    sessionStorage.clear()
    localStorage.removeItem('iett-prefs')
    setDevDiagnosticsEnabled(false)
    localStorage.removeItem(DEV_DIAGNOSTICS_KEY)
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

    vi.mocked(api.stops.announcementsEnvelope).mockResolvedValue({
      items: [
        { type: 'Duyuru', updated_at: '2026-06-05', message: '15TY is delayed', route_code: '15TY', route_name: '' },
        { type: 'Bilgi', updated_at: '2026-06-05', message: '11H extra bus added', route_code: '11H', route_name: '' },
      ],
      degraded: false,
      failed_sources: [],
    })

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
    vi.mocked(api.stops.announcementsEnvelope).mockRejectedValue(new Error('API Error'))

    renderPage()

    // Verify error banner is displayed
    await waitFor(() => {
      expect(screen.getByText(/Duyurular şu an kontrol edilemiyor/i)).toBeInTheDocument()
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
    vi.mocked(api.stops.announcementsEnvelope).mockResolvedValue({
      items: [],
      degraded: false,
      failed_sources: [],
    })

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
    vi.mocked(api.stops.announcementsEnvelope).mockResolvedValue({
      items: [],
      degraded: false,
      failed_sources: [],
    })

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
    expect(api.stops.announcementsEnvelope).not.toHaveBeenCalled()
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
    vi.mocked(api.stops.announcementsEnvelope).mockResolvedValue({
      items: [
        { type: 'Duyuru', updated_at: '2026-10-26', message: '500T detour active', route_code: '500T', route_name: '' },
        { type: 'Bilgi', updated_at: '2026-10-26', message: 'Winter schedule in effect', route_code: 'GENEL', route_name: '' },
      ],
      degraded: false,
      failed_sources: [],
    })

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
    vi.mocked(api.stops.announcementsEnvelope)
      .mockRejectedValueOnce(new Error('502 Bad Gateway'))
      .mockResolvedValueOnce({ items: [], degraded: false, failed_sources: [] })

    renderPage('1234')

    const alert = await screen.findByTestId('stop-announcements-error')
    expect(alert).toBeInTheDocument()
    expect(screen.queryByText(/Aktif duyuru yok/i)).not.toBeInTheDocument()

    const retryBtn = screen.getByRole('button', { name: /Tekrar Dene/i })
    fireEvent.click(retryBtn)

    await waitFor(() => {
      expect(api.stops.announcementsEnvelope).toHaveBeenCalledTimes(2)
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
    vi.mocked(api.stops.announcementsEnvelope).mockRejectedValueOnce(new Error('502 Bad Gateway'))

    try {
      renderPage('1234')

      expect(await screen.findByTestId('stop-announcements-error')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Tekrar Dene/i })).toBeInTheDocument()
      expect(screen.getByText(/Duyurular.*\(1\)/)).toBeInTheDocument()
    } finally {
      vi.mocked(api.notices.global).mockResolvedValue([])
    }
  })

  it('shows unavailable banner instead of empty state when announcements envelope is degraded with 0 items', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.announcementsEnvelope).mockResolvedValue({
      items: [],
      degraded: true,
      failed_sources: ['stop'],
    })

    renderPage('1234')

    const alert = await screen.findByTestId('stop-announcements-error')
    expect(alert.textContent).toContain('Duyurular şu an kontrol edilemiyor')
    expect(screen.queryByText(/Aktif duyuru yok/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Tekrar Dene/i })).toBeInTheDocument()
  })

  it('shows announcements plus partial-degraded note when envelope is degraded with items', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41,
      longitude: 29,
    })
    vi.mocked(api.stops.announcementsEnvelope).mockResolvedValue({
      items: [
        { type: 'Duyuru', updated_at: '2026-12-25', message: '15TY active notice', route_code: '15TY', route_name: '' },
      ],
      degraded: true,
      failed_sources: ['global'],
    })

    renderPage('1234')

    expect(await screen.findByRole('button', { name: /Duyurular \(1\)/i })).toBeInTheDocument()
    expect(screen.getByTestId('stop-announcements-partial-note')).toHaveTextContent(
      'Bazı duyuru kaynaklarına şu an ulaşılamıyor.',
    )
    expect(screen.queryByTestId('stop-announcements-error')).toBeNull()
  })

  it('renders line-2 DEPAR badge with p-0 arrival card, uniform 5-chip amenities, and standardized 3-col telemetry grid', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41.09,
      longitude: 29.09,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '15TY',
          destination: 'TOKATKÖY - ÜMRANİYE',
          eta_minutes: 4,
          eta_raw: '4 dk',
          kapino: 'M-4742',
          plate: '34TP4323',
          lat: 41.091,
          lon: 29.091,
          last_seen_ts: '13:08:57',
          route_variant: '15TY_D_D2886',
          prediction_type: 'live',
          data_source: 'ntcapi_ybs',
          destination_is_directional: true,
          amenities: { usb: true, wifi: false, ac: true, accessible: null, bicycle: true },
        }),
        createMockArrival({
          route_code: '15KB',
          destination: 'KAVACIK - KADIKÖY',
          eta_minutes: 8,
          eta_raw: '8 dk',
          route_variant: '15KB_G_D0',
          prediction_type: 'scheduled',
          data_source: 'iett_html',
          destination_is_directional: false,
          amenities: null,
        }),
      ],
      headers: new Headers(),
    })
    vi.mocked(api.routes.buses).mockResolvedValue([
      {
        kapino: 'M4742',
        plate: '34TP4323',
        latitude: 41.091,
        longitude: 29.091,
        speed: 25,
        operator: null,
        last_seen: '13:08:57',
        route_code: '15TY',
        route_variant: '15TY_D_D2886',
        route_name: null,
        direction: null,
        direction_letter: 'D',
        nearest_stop: null,
        stop_sequence: 12,
        last_stop_passed_at: '2026-12-25 13:04:00',
        last_stop_passed_age_s: 300,
        last_stop_code: '260211',
        last_stop_name: 'KAVACIK SAPAĞI',
      } as BusPosition,
    ])

    renderPage('1234')

    // Directional ">" when destination_is_directional === true, "-" preserved when false
    expect(await screen.findByText('TOKATKÖY > ÜMRANİYE')).toBeInTheDocument()
    expect(screen.getByText('KAVACIK - KADIKÖY')).toBeInTheDocument()

    // Only 15TY_D_D2886 gets DEPAR badge, positioned on line 2 next to vehicle plate/kapino, and card uses p-0
    const deparBadges = await screen.findAllByTestId('depar-badge')
    expect(deparBadges).toHaveLength(1)
    expect(deparBadges[0]).toHaveTextContent('DEPAR')
    expect(deparBadges[0].parentElement).toHaveTextContent('M-4742')
    const arrivalCard = deparBadges[0].closest('.card')
    expect(arrivalCard?.className).toContain('p-0')

    // Quiet split-tap footnote is rendered
    expect(screen.getByTestId('split-tap-footnote')).toBeInTheDocument()

    // useRouteBuses is NOT called before BusDetailSheet opens
    expect(api.routes.buses).not.toHaveBeenCalled()

    // Open BusDetailSheet for 15TY
    fireEvent.click(screen.getByText('4 dk').closest('button')!)

    expect(await screen.findByTestId('sheet-depar-badge')).toHaveTextContent('Depar · D2886')
    const titleEl = screen.getByRole('dialog').querySelector('#bus-detail-title')
    expect(titleEl).toHaveTextContent('TOKATKÖY > ÜMRANİYE')
    expect(titleEl?.className).toContain('whitespace-normal')
    expect(titleEl?.className).not.toContain('truncate')

    // Madde 20: VERİ KAYNAĞI is hidden by default (grid-cols-2) and appears (grid-cols-3) in Developer Diagnostics Mode
    const telemetry = await screen.findByTestId('bus-telemetry-block')
    expect(telemetry.className).toContain('grid-cols-2')
    expect(telemetry.className).toContain('break-words')
    expect(screen.getByTestId('bus-telemetry-prediction')).toHaveTextContent('Canlı Konum')
    expect(screen.queryByTestId('bus-telemetry-source')).toBeNull()
    await waitFor(() => {
      expect(screen.getByTestId('bus-telemetry-line2')).toHaveTextContent(
        'KAVACIK SAPAĞI (#12) · 5 dk önce (13:04)',
      )
    })
    // Prediction type stays visible after last_stop_passed loads
    expect(screen.getByTestId('bus-telemetry-prediction')).toHaveTextContent('Canlı Konum')

    // Enable Developer Diagnostics Mode -> VERİ KAYNAĞI column appears with grid-cols-3
    setDevDiagnosticsEnabled(true)
    const sourceEl = await screen.findByTestId('bus-telemetry-source')
    expect(screen.getByTestId('bus-telemetry-block').className).toContain('grid-cols-3')
    expect(sourceEl).toHaveTextContent('Otobüsüm Nerede')
    expect(sourceEl.className).toContain('text-[11px]')
    expect(sourceEl.className).toContain('font-medium')

    // Uniform 5-chip amenities (USB, Wi-Fi, Klima, Engelli, Bisiklet)
    const amenityRow = screen.getByTestId('amenity-icons')
    const chips = amenityRow.querySelectorAll('[data-amenity]')
    expect(chips).toHaveLength(5)
    expect(amenityRow.querySelector('[data-amenity="usb"]')?.getAttribute('data-available')).toBe('true')
    expect(amenityRow.querySelector('[data-amenity="wifi"]')?.getAttribute('data-available')).toBe('false')
    expect(amenityRow.querySelector('[data-amenity="wifi"]')?.className).toContain('line-through')
    expect(amenityRow.querySelector('[data-amenity="accessible"]')?.getAttribute('data-available')).toBe('false')
    expect(amenityRow.querySelector('[data-amenity="bicycle"]')?.getAttribute('data-available')).toBe('true')

    // Close and open scheduled arrival (amenities === null -> hidden, iett.istanbul source in dev mode + Planlı Kalkış (Kalkmadı))
    fireEvent.click(screen.getByRole('button', { name: /Kapat/i }))
    fireEvent.click(screen.getByText('8 dk').closest('button')!)
    expect(await screen.findByTestId('bus-telemetry-prediction')).toHaveTextContent('Planlı Kalkış (Kalkmadı)')
    expect(screen.getByTestId('bus-telemetry-source')).toHaveTextContent('iett.istanbul')
    // In Dev Mode, SON GEÇİLEN DURAK shows scheduled diagnostic reason (tahmintipi=0)
    expect(screen.getByTestId('dev-stop-pass-reason')).toHaveTextContent('tahmintipi=0')
    expect(screen.queryByTestId('amenity-icons')).toBeNull()

    // Disabling Dev Mode hides SON GEÇİLEN DURAK completely for scheduled arrival (Madde 25)
    setDevDiagnosticsEnabled(false)
    await waitFor(() => {
      expect(screen.queryByTestId('bus-telemetry-line2')).toBeNull()
    })
  })

  it('restores helicopter mismatch text with parenthetical cause, handles null last_stop_passed_at, and scales stuck thresholds by next_stop_segment_m', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41.0,
      longitude: 29.0,
    })
    const freshIso = new Date(Date.now() - 30_000).toISOString()
    // Bus is ~10km away with 2 min ETA -> triggers isMismatch
    const mismatchArrival = createMockArrival({
      route_code: '15KB',
      destination: 'KAVACIK',
      eta_minutes: 2,
      eta_raw: '2 dk',
      kapino: 'M-4742',
      lat: 41.09,
      lon: 29.09,
      last_seen_ts: freshIso,
      route_variant: '15KB_G_D0',
      stop_order: 10,
      prediction_type: 'live',
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [mismatchArrival],
      headers: new Headers(),
    })

    // Case 1: Stuck mission on urban 450m segment (6000m / 29m = 1740s) WITH physical mismatch -> helicopter text + parenthetical stuck note
    vi.mocked(api.routes.buses).mockResolvedValue([
      {
        kapino: 'M4742',
        plate: null,
        latitude: 41.09,
        longitude: 29.09,
        speed: 0,
        operator: null,
        last_seen: freshIso,
        route_code: '15KB',
        route_variant: '15KB_G_D0',
        route_name: null,
        direction: null,
        direction_letter: 'G',
        nearest_stop: null,
        stop_sequence: 5,
        last_stop_passed_at: '09:30:00',
        last_stop_passed_age_s: 1740,
        last_stop_distance_m: 6000,
        next_stop_segment_m: 450,
      } as BusPosition,
    ])

    const { unmount } = renderPage('1234')
    fireEvent.click((await screen.findByText('2 dk')).closest('button')!)
    await waitFor(() => {
      const warning = screen.getByTestId('bus-mismatch-warning')
      expect(warning).toHaveTextContent('helikopterle getirmiyorsa')
      expect(warning).toHaveTextContent('(Son durak geçişi 09:30 · 29 dk önce; araç bilgisayarı veya görev kaydı takılmış olabilir.)')
      expect(screen.getByTestId('stop-pass-stale-note')).toHaveTextContent(
        'Araç bilgisayarı takılmış olabilir',
      )
    })
    unmount()
    sessionStorage.clear()

    // Case 2: Wrong direction / already past stop WITH physical mismatch -> helicopter text + parenthetical dir/order note
    vi.mocked(api.routes.buses).mockResolvedValue([
      {
        kapino: 'M4742',
        plate: null,
        latitude: 41.09,
        longitude: 29.09,
        speed: 30,
        operator: null,
        last_seen: freshIso,
        route_code: '15KB',
        route_variant: '15KB_D_D0',
        route_name: null,
        direction: null,
        direction_letter: 'D',
        nearest_stop: null,
        stop_sequence: 5,
        last_stop_passed_at: '13:05:00',
        last_stop_passed_age_s: 120,
      } as BusPosition,
    ])
    const { unmount: unmount2 } = renderPage('1234')
    fireEvent.click((await screen.findByText('2 dk')).closest('button')!)
    await waitFor(() => {
      const warning = screen.getByTestId('bus-mismatch-warning')
      expect(warning).toHaveTextContent('helikopterle getirmiyorsa')
      expect(warning).toHaveTextContent('(Araç farklı yönde veya bu durağı geçmiş görünüyor.)')
    })
    unmount2()
    sessionStorage.clear()

    // Case 3: Pure helicopter fallback WITH physical mismatch (no stuck/dir contradiction)
    vi.mocked(api.routes.buses).mockResolvedValue([])
    const { unmount: unmount3 } = renderPage('1234')
    fireEvent.click((await screen.findByText('2 dk')).closest('button')!)
    await waitFor(() => {
      const warning = screen.getByTestId('bus-mismatch-warning')
      expect(warning).toHaveTextContent('helikopterle getirmiyorsa')
      expect(warning.textContent).not.toContain('(')
    })
    unmount3()
    sessionStorage.clear()

    // Case 4: null last_stop_passed_at completely hides SON GEÇİLEN DURAK row (Madde 20),
    // never shows misleading stop name or triggers stuck note, and prediction_type: null renders "Bilinmiyor"
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '500T',
          destination: 'CEVİZLİBAĞ',
          eta_minutes: 15,
          eta_raw: '15 dk',
          kapino: 'M-NULL',
          lat: 41.005,
          lon: 29.005,
          last_seen_ts: freshIso,
          prediction_type: null,
          data_source: 'iett_html',
        }),
      ],
      headers: new Headers(),
    })
    vi.mocked(api.routes.buses).mockResolvedValue([
      {
        kapino: 'MNULL',
        plate: null,
        latitude: 41.005,
        longitude: 29.005,
        speed: 45,
        operator: null,
        last_seen: freshIso,
        route_code: '500T',
        route_variant: '500T_G_D0',
        route_name: null,
        direction: null,
        direction_letter: 'G',
        nearest_stop: 'YANILTICI DURAK',
        stop_sequence: 9,
        last_stop_name: 'YANILTICI DURAK',
        last_stop_passed_at: null,
        last_stop_passed_age_s: 3600,
        last_stop_distance_m: 9000,
      } as BusPosition,
    ])
    const { unmount: unmount4 } = renderPage('1234')
    fireEvent.click((await screen.findByText('15 dk')).closest('button')!)
    await waitFor(() => {
      expect(screen.getByTestId('bus-telemetry-prediction')).toHaveTextContent('Bilinmiyor')
      expect(screen.queryByTestId('bus-telemetry-line2')).toBeNull()
      expect(screen.getByRole('dialog')).not.toHaveTextContent('YANILTICI DURAK')
      expect(screen.getByRole('dialog')).not.toHaveTextContent('Durak geçiş bilgisi yok')
    })
    expect(screen.getByTestId('bus-telemetry-block').className).toContain('border-b')
    expect(screen.queryByTestId('stop-pass-stale-note')).toBeNull()
    unmount4()
    sessionStorage.clear()

    // Case 5: Long bridge/TEM segment (FSM Bridge 5800m & 500T TEM 13500m) suppresses false-positive stuck alert,
    // while plausible ETA with short urban segment (450m) at 2400m triggers low-severity stuck note without ETA warning
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '500T',
          destination: 'TUZLA',
          eta_minutes: 18,
          eta_raw: '18 dk',
          kapino: 'C-TEM',
          lat: 41.005,
          lon: 29.005,
          last_seen_ts: freshIso,
          route_variant: '500T_G_D0',
          prediction_type: 'live',
        }),
        createMockArrival({
          route_code: '15KB',
          destination: 'KAVACIK',
          eta_minutes: 20,
          eta_raw: '20 dk',
          kapino: 'M-4742',
          lat: 41.005,
          lon: 29.005,
          last_seen_ts: freshIso,
          route_variant: '15KB_G_D0',
          prediction_type: 'live',
        }),
        createMockArrival({
          route_code: '14M',
          destination: 'KADIKÖY',
          eta_minutes: 10,
          eta_raw: '10 dk',
          kapino: 'C-NAN',
          lat: Number.NaN,
          lon: Number.NaN,
        }),
      ],
      headers: new Headers(),
    })
    vi.mocked(api.routes.buses).mockImplementation(async (hatKodu: string) => {
      if (hatKodu === '500T') {
        return [
          {
            kapino: 'CTEM',
            plate: null,
            latitude: 41.005,
            longitude: 29.005,
            speed: 75,
            operator: null,
            last_seen: freshIso,
            route_code: '500T',
            route_variant: '500T_G_D0',
            route_name: null,
            direction: null,
            direction_letter: 'G',
            nearest_stop: null,
            stop_sequence: 14,
            last_stop_name: 'KAVACIK KÖPRÜSÜ',
            last_stop_passed_at: '18:20:00',
            last_stop_passed_age_s: 1500,
            last_stop_distance_m: 11000,
            next_stop_segment_m: 13500,
          } as BusPosition,
        ]
      }
      return [
        {
          kapino: 'M4742',
          plate: null,
          latitude: 41.005,
          longitude: 29.005,
          speed: 20,
          operator: null,
          last_seen: freshIso,
          route_code: '15KB',
          route_variant: '15KB_G_D0',
          route_name: null,
          direction: null,
          direction_letter: 'G',
          nearest_stop: null,
          stop_sequence: 1,
          last_stop_name: 'TEKEL DEPOSU',
          last_stop_passed_at: '18:33:00',
          last_stop_passed_age_s: 600,
          last_stop_distance_m: 2400,
          next_stop_segment_m: 450,
        } as BusPosition,
      ]
    })
    renderPage('1234')
    // 500T across 13.5km TEM hop (11km, 25m) -> NOT stuck
    fireEvent.click((await screen.findByText('18 dk')).closest('button')!)
    await waitFor(() => {
      expect(screen.getByTestId('bus-telemetry-line2')).toHaveTextContent('KAVACIK KÖPRÜSÜ (#14)')
    })
    expect(screen.queryByTestId('stop-pass-stale-note')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Kapat/i }))

    // 15KB urban hop (450m segment, 2400m past stop) -> low-severity stuck note, no ETA warning
    fireEvent.click((await screen.findByText('20 dk')).closest('button')!)
    await waitFor(() => {
      expect(screen.getByTestId('stop-pass-stale-note')).toHaveTextContent(
        'Araç bilgisayarı takılmış olabilir',
      )
    })
    expect(screen.queryByTestId('bus-mismatch-warning')).toBeNull()
    expect(screen.queryByLabelText(/Fiziksel uyuşmazlık/i)).toBeNull()
    expect(
      screen.getAllByTestId('mock-map-marker').some((m) => m.getAttribute('data-pos')?.includes('NaN')),
    ).toBe(false)
  })

  it('restores BusDetailSheet from ?bus= param and silently enriches with sessionStorage arac token without autoDetail', async () => {
    saveAracSession({ sessionId: 'M-4742', sessionKey: '{"ASP.NET_SessionId":"ok"}' }, 'M-4742')
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41.09,
      longitude: 29.09,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '15TY',
          destination: 'TOKATKÖY',
          eta_minutes: 4,
          eta_raw: '4 dk',
          kapino: 'M-4742',
          plate: '34TP4323',
          lat: 41.091,
          lon: 29.091,
          prediction_type: 'live',
        }),
      ],
      headers: new Headers(),
    })
    vi.mocked(api.arac.detail).mockResolvedValueOnce({
      profile: {
        kapino: 'M-4742',
        plate: '34 TP 4323',
        latitude: 41.091,
        longitude: 29.091,
        speed: 25,
        operator: 'İETT',
        operator_name: 'İstanbul Halk Ulaşım',
        full_capacity: 96,
        last_seen: '13:08:57',
        route_code: '15TY',
        route_name: null,
        direction: null,
        direction_letter: null,
        nearest_stop: null,
        stop_sequence: null,
      },
      missions: {
        kapino: 'M-4742',
        summary: { mission_count: 5, completed_count: 4, pending_count: 1, distinct_line_codes: ['15TY'] },
        missions: [{ line_code: '15TY', first_stop: 'TOKATKÖY', departure_time: '14:20', state: 'B' }],
      },
    })

    renderPage('1234?bus=M-4742')

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    const aracSummary = await screen.findByTestId('bus-arac-summary')
    expect(aracSummary).toHaveTextContent('İstanbul Halk Ulaşım')
    expect(aracSummary).toHaveTextContent('5 sefer, 4 tamamlandı')
    expect(aracSummary).toHaveTextContent('14:20')
    expect(api.arac.autoDetail).not.toHaveBeenCalled()
  })

  it('opens multi-bus picker mode when overlapping map bus markers are within <= 22px and transitions to single bus detail', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41.09,
      longitude: 29.09,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '15TY',
          destination: 'TOKATKÖY',
          eta_minutes: 3,
          eta_raw: '3 dk',
          kapino: 'M-1001',
          plate: '34AA1001',
          lat: 41.091,
          lon: 29.091,
          route_variant: '15TY_D_D2886',
        }),
        createMockArrival({
          route_code: '11H',
          destination: 'ÜMRANİYE',
          eta_minutes: 6,
          eta_raw: '6 dk',
          kapino: 'C-2002',
          plate: '34BB2002',
          lat: 41.0911,
          lon: 29.0911,
        }),
      ],
      headers: new Headers(),
    })

    // Place both bus markers 10px apart (<= 22px)
    mockContainerPoints.set('41.091,29.091', { x: 100, y: 100 })
    mockContainerPoints.set('41.0911,29.0911', { x: 110, y: 100 })

    renderPage('1234')

    await screen.findByText('3 dk')
    const markers = screen.getAllByTestId('mock-map-marker')
    const busMarker = markers.find((m) => m.getAttribute('data-pos') === '41.091,29.091')
    expect(busMarker).toBeTruthy()
    fireEvent.click(busMarker!)

    // Multi-bus picker opens with zero nested interactive controls on picker-depar-badge
    expect(await screen.findByText('Bu noktada 2 otobüs var')).toBeInTheDocument()
    const pickerRows = screen.getAllByTestId('bus-picker-row')
    expect(pickerRows).toHaveLength(2)
    const pickerDeparBtn = screen.getByTestId('picker-depar-badge')
    expect(pickerDeparBtn.tagName).toBe('BUTTON')
    expect(pickerDeparBtn.closest('a, button')).toBe(pickerDeparBtn)
    expect(pickerDeparBtn.parentElement?.closest('a, button')).toBeNull()

    // Tapping a row transitions into single-bus detail with back button and moves focus onto dialog
    fireEvent.click(pickerRows[0])
    const backBtn = await screen.findByTestId('back-to-bus-picker-btn')
    expect(backBtn).toHaveTextContent('← Listeye dön (2)')
    expect(document.activeElement).toBe(screen.getByRole('dialog'))

    // Clicking back returns to picker and keeps focus on dialog
    fireEvent.click(backBtn)
    expect(await screen.findByText('Bu noktada 2 otobüs var')).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
  })

  it('api.stops.announcementsEnvelope normalizes legacy bare array responses from older servers', async () => {
    const actualClient = await vi.importActual<typeof import('@/api/client')>('@/api/client')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            route_code: '15F',
            route_name: 'BEYKOZ - KADIKÖY',
            type: 'Güzergah',
            updated_at: '12:00',
            message: 'Legacy sunucu duyurusu',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    try {
      const normalized = await actualClient.api.stops.announcementsEnvelope('260211')
      expect(normalized).toEqual({
        items: [
          {
            route_code: '15F',
            route_name: 'BEYKOZ - KADIKÖY',
            type: 'Güzergah',
            updated_at: '12:00',
            message: 'Legacy sunucu duyurusu',
          },
        ],
        degraded: false,
        failed_sources: [],
      })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('applies kiosk-map-locked guard, compact kiosk row alignment, and EN raw ETA localization', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Kiosk Compact Stop',
      latitude: 41.09,
      longitude: 29.09,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '500T',
          destination: 'CEVİZLİBAĞ',
          eta_minutes: null,
          eta_raw: '4 dk',
        }),
      ],
      headers: new Headers(),
    })

    await i18n.changeLanguage('en')
    try {
      const { container } = renderPage('1234?kiosk=1&density=compact')
      expect(await screen.findByText('4 min')).toBeInTheDocument()
      expect(container.querySelector('[data-kiosk-locked="true"]')).toBeTruthy()
      expect(screen.getByTestId('stop-map-pane').className).toContain('kiosk-map-locked')
      expect(screen.getByTestId('kiosk-eta-cell').className).toContain('py-1.5')
      expect(screen.queryByTestId('split-tap-footnote')).toBeNull()
    } finally {
      await i18n.changeLanguage('tr')
    }
  })

  it('uses one-shot return token ONLY on Daha Fazla Detay click and keeps Line-2 non-nested DEPAR button (Madde 21 & 22)', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41.09,
      longitude: 29.09,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '15TY',
          destination: 'TOKATKÖY - ÜMRANİYE',
          eta_minutes: 4,
          eta_raw: '4 dk',
          kapino: 'M-4742',
          plate: '34TP4323',
          lat: 41.091,
          lon: 29.091,
          route_variant: '15TY_D_D2886',
          prediction_type: 'live',
        }),
      ],
      headers: new Headers(),
    })

    function LocationSpy() {
      const loc = useLocation()
      return <output data-testid="loc-spy">{loc.pathname}{loc.search}</output>
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/stops/1234']}>
          <LocationSpy />
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
            <Route path="/routes/:hatKodu" element={<div data-testid="route-dest" />} />
            <Route path="/arac/bus/:kapino" element={<div data-testid="arac-dest" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Opening BusDetailSheet does NOT persist sticky token or mutate URL
    fireEvent.click((await screen.findByText('4 dk')).closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByTestId('loc-spy')).toHaveTextContent('/stops/1234')
    expect(sessionStorage.getItem('iett:arac-return-bus')).toBeNull()
    unmount()

    // Remounting StopPage WITHOUT having clicked Daha Fazla Detay does NOT re-open the sheet
    const qcReenter = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { unmount: unmountReenter } = render(
      <QueryClientProvider client={qcReenter}>
        <MemoryRouter initialEntries={['/stops/1234']}>
          <LocationSpy />
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
            <Route path="/arac/bus/:kapino" element={<div data-testid="arac-dest" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('4 dk')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()

    // Clicking Daha Fazla Detay saves one-shot token and navigates to /arac/bus/M-4742
    fireEvent.click(screen.getByText('4 dk').closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Daha Fazla Detay/i }))
    expect(await screen.findByTestId('arac-dest')).toBeInTheDocument()
    expect(sessionStorage.getItem('iett:arac-return-bus')).toContain('M-4742')
    unmountReenter()

    // Returning to /stops/1234 restores the sheet ONCE and immediately consumes the token
    const qcReturn = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { unmount: unmountReturn } = render(
      <QueryClientProvider client={qcReturn}>
        <MemoryRouter initialEntries={['/stops/1234']}>
          <LocationSpy />
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
            <Route path="/routes/:hatKodu" element={<div data-testid="route-dest" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('dialog')).toHaveTextContent('M-4742')
    expect(sessionStorage.getItem('iett:arac-return-bus')).toBeNull()

    // Clicking sheet-depar-badge navigates to Depar Stops URL
    fireEvent.click(screen.getByTestId('sheet-depar-badge'))
    expect(await screen.findByTestId('route-dest')).toBeInTheDocument()
    expect(screen.getByTestId('loc-spy')).toHaveTextContent(
      '/routes/15TY?tab=stops&variant=15TY_D_D2886&dir=D',
    )
    unmountReturn()

    // List row DEPAR badge sits on Line 2 alongside plate/kapino AND is NOT nested inside <a> or <button>
    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/stops/1234']}>
          <LocationSpy />
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
            <Route path="/routes/:hatKodu" element={<div data-testid="route-dest" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const deparBtn = await screen.findByTestId('depar-badge')
    expect(deparBtn.tagName).toBe('BUTTON')
    expect(deparBtn.closest('a, button')).toBe(deparBtn)
    expect(deparBtn.parentElement?.closest('a, button')).toBeNull()
    expect(deparBtn.parentElement).toHaveTextContent('M-4742')
    // Madde 29 + containment: expanded invisible mobile touch target clipped away from EtaChip
    expect(deparBtn.className).toContain('before:-inset-y-2.5')
    expect(deparBtn.className).toContain('before:-left-2')
    expect(deparBtn.className).toContain('before:right-0')
    expect(deparBtn.className).not.toContain('before:-inset-x-2')
    const leftColumn = deparBtn.closest('div.relative')
    expect(leftColumn?.className).toContain('overflow-hidden')
    // Clicking EtaChip opens BusDetailSheet without triggering DEPAR navigation
    fireEvent.click(screen.getByText('4 dk').closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByTestId('loc-spy')).toHaveTextContent('/stops/1234')
    fireEvent.click(screen.getByRole('button', { name: 'Kapat' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(deparBtn)
    expect(await screen.findByTestId('route-dest')).toBeInTheDocument()
    expect(screen.getByTestId('loc-spy')).toHaveTextContent(
      '/routes/15TY?tab=stops&variant=15TY_D_D2886&dir=D',
    )
  })

  it('suppresses DEPAR badge for is_true_depar=false in Normal Mode and renders neutral ANA HAT badge in Dev Mode (Madde 24 & 28)', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41.09,
      longitude: 29.09,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '15KB',
          destination: 'KAVACIK - KADIKÖY',
          eta_minutes: 3,
          eta_raw: '3 dk',
          kapino: 'M-6642',
          plate: '34AA6642',
          route_variant: '15KB_G_D6642',
          is_true_depar: false,
          prediction_type: 'live',
        }),
        createMockArrival({
          route_code: '15KB',
          destination: 'KAVACIK - ÜMRANİYE',
          eta_minutes: 7,
          eta_raw: '7 dk',
          kapino: 'M-6233',
          plate: '34BB6233',
          route_variant: '15KB_G_D6233',
          is_true_depar: true,
          prediction_type: 'live',
        }),
      ],
      headers: new Headers(),
    })

    renderPage('1234')

    // Only true depar (D6233) gets list-row DEPAR badge; D6642 (is_true_depar=false) is suppressed
    const badges = await screen.findAllByTestId('depar-badge')
    expect(badges).toHaveLength(1)
    expect(badges[0].parentElement).toHaveTextContent('M-6233')

    // Open BusDetailSheet for D6642 in normal passenger mode -> neither badge renders
    fireEvent.click(screen.getByText('3 dk').closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByTestId('sheet-depar-badge')).toBeNull()
    expect(screen.queryByTestId('sheet-main-variant-badge')).toBeNull()

    // Enable Developer Diagnostics Mode -> neutral ANA HAT · D6642 appears (NOT amber sheet-depar-badge)
    setDevDiagnosticsEnabled(true)
    const mainBadge = await screen.findByTestId('sheet-main-variant-badge')
    expect(mainBadge).toHaveTextContent('Ana Hat · D6642')
    expect(mainBadge.className).toContain('bg-surface-muted/70')
    expect(mainBadge.className).toContain('before:-inset-y-2.5')
    expect(screen.queryByTestId('sheet-depar-badge')).toBeNull()
    expect(screen.getAllByTestId('depar-badge')).toHaveLength(1)
  })

  it('always renders SON GEÇİLEN DURAK with exact diagnostic reasons in Dev Mode while hiding it in Normal Mode (Madde 27)', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41.09,
      longitude: 29.09,
    })

    // 1. No kapino on arrival
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [createMockArrival({ route_code: '15F', eta_minutes: 5, eta_raw: '5 dk', kapino: null, prediction_type: 'live' })],
      headers: new Headers(),
    })
    const { unmount: u1 } = renderPage('1234')
    fireEvent.click((await screen.findByText('5 dk')).closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByTestId('bus-telemetry-line2')).toBeNull()
    setDevDiagnosticsEnabled(true)
    expect(await screen.findByTestId('dev-stop-pass-reason')).toHaveTextContent('kapı no yok')
    setDevDiagnosticsEnabled(false)
    u1()

    // 2. routeBusesLoading (pending promise)
    let resolvePending!: (v: BusPosition[]) => void
    vi.mocked(api.routes.buses).mockReturnValueOnce(new Promise<BusPosition[]>((r) => { resolvePending = r }))
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [createMockArrival({ route_code: '15F', eta_minutes: 5, eta_raw: '5 dk', kapino: 'M-1', prediction_type: 'live' })],
      headers: new Headers(),
    })
    const { unmount: u2 } = renderPage('1234')
    fireEvent.click((await screen.findByText('5 dk')).closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByTestId('bus-telemetry-line2')).toBeNull()
    setDevDiagnosticsEnabled(true)
    expect(await screen.findByTestId('dev-stop-pass-reason')).toHaveTextContent('hat araçları bekleniyor')
    resolvePending([])
    // 3. After resolving empty -> not in point-passing list
    await waitFor(() => {
      expect(screen.getByTestId('dev-stop-pass-reason')).toHaveTextContent('point-passing listesinde yok')
    })
    setDevDiagnosticsEnabled(false)
    u2()

    // 4. routeBusesError
    vi.mocked(api.routes.buses).mockRejectedValueOnce(new Error('network error'))
    const { unmount: u3 } = renderPage('1234')
    fireEvent.click((await screen.findByText('5 dk')).closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByTestId('bus-telemetry-line2')).toBeNull()
    setDevDiagnosticsEnabled(true)
    await waitFor(() => {
      expect(screen.getByTestId('dev-stop-pass-reason')).toHaveTextContent('hat araçları sorgusu hata verdi')
    })
    setDevDiagnosticsEnabled(false)
    u3()

    // 5. GECISZAMANI=null with raw stop name + seq
    vi.mocked(api.routes.buses).mockResolvedValueOnce([
      {
        kapino: 'M-1',
        plate: null,
        latitude: 41.09,
        longitude: 29.09,
        speed: 20,
        operator: null,
        last_seen: '12:00:00',
        route_code: '15F',
        route_name: null,
        direction: null,
        direction_letter: 'G',
        nearest_stop: null,
        stop_sequence: 7,
        last_stop_name: 'KAVACIK',
        last_stop_passed_at: null,
      } as BusPosition,
    ])
    const { unmount: u4 } = renderPage('1234')
    fireEvent.click((await screen.findByText('5 dk')).closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByTestId('bus-telemetry-line2')).toBeNull()
    setDevDiagnosticsEnabled(true)
    await waitFor(() => {
      expect(screen.getByTestId('dev-stop-pass-reason')).toHaveTextContent('GECISZAMANI=null · ham: KAVACIK (#7)')
    })
    setDevDiagnosticsEnabled(false)
    u4()

    // 6. Bus present with neither stop_sequence nor last_stop_name nor timestamp (SOAP/fleet fallback)
    vi.mocked(api.routes.buses).mockResolvedValueOnce([
      {
        kapino: 'M-1',
        plate: null,
        latitude: 41.09,
        longitude: 29.09,
        speed: 20,
        operator: null,
        last_seen: '12:00:00',
        route_code: '15F',
        route_name: null,
        direction: null,
        direction_letter: 'G',
        nearest_stop: null,
        stop_sequence: null,
        last_stop_name: null,
        last_stop_passed_at: null,
      } as BusPosition,
    ])
    renderPage('1234')
    fireEvent.click((await screen.findByText('5 dk')).closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByTestId('bus-telemetry-line2')).toBeNull()
    setDevDiagnosticsEnabled(true)
    await waitFor(() => {
      expect(screen.getByTestId('dev-stop-pass-reason')).toHaveTextContent('SOAP/filo kaynağı')
    })
  })

  it('syncs BusDetailSheet on same-path ?bus= query updates and closes when ?bus= is removed (MEDIUM #4)', async () => {
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41.09,
      longitude: 29.09,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '15TY',
          destination: 'TOKATKÖY',
          eta_minutes: 3,
          eta_raw: '3 dk',
          kapino: 'M-1001',
          plate: '34AA1001',
          lat: 41.091,
          lon: 29.091,
        }),
        createMockArrival({
          route_code: '11H',
          destination: 'ÜMRANİYE',
          eta_minutes: 6,
          eta_raw: '6 dk',
          kapino: 'C-2002',
          plate: '34BB2002',
          lat: 41.092,
          lon: 29.092,
        }),
      ],
      headers: new Headers(),
    })

    let navFn!: ReturnType<typeof useNavigate>
    function NavGrabber() {
      const nav = useNavigate()
      useEffect(() => { navFn = nav }, [nav])
      return null
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/stops/1234?bus=M-1001']}>
          <NavGrabber />
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('dialog')).toHaveTextContent('M-1001')

    // Same-path ?bus= switch M-1001 -> C-2002 replaces open sheet
    act(() => {
      navFn('/stops/1234?bus=C-2002', { replace: true })
    })
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toHaveTextContent('C-2002')
    }, { timeout: 4000 })

    // Same-path ?bus= removal closes sheet and clears saved sessionStorage bus
    act(() => {
      navFn('/stops/1234', { replace: true })
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    }, { timeout: 4000 })
    expect(sessionStorage.getItem('iett:arac-return-bus')).toBeNull()
  })

  it('purges mismatched return token on another stop and restores cleanly under React.StrictMode (HIGH + MEDIUM #1)', async () => {
    vi.mocked(api.stops.detail).mockImplementation(async (dcode: string) => ({
      dcode,
      name: `Stop ${dcode}`,
      latitude: 41.09,
      longitude: 29.09,
    }))
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '15TY',
          destination: 'TOKATKÖY',
          eta_minutes: 4,
          eta_raw: '4 dk',
          kapino: 'M-4742',
          plate: '34TP4323',
          lat: 41.091,
          lon: 29.091,
        }),
      ],
      headers: new Headers(),
    })

    // 1. Mismatch purge: save token for /stops/220642, visit /stops/260211 -> does not open AND clears token
    saveAracReturnBus('/stops/220642', 'M-4742')
    const qcOther = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { unmount: unmountOther } = render(
      <QueryClientProvider client={qcOther}>
        <MemoryRouter initialEntries={['/stops/260211']}>
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('4 dk')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sessionStorage.getItem('iett:arac-return-bus')).toBeNull()
    unmountOther()

    // Later visiting /stops/220642 must NOT reopen stale bus
    const qcOriginal = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { unmount: unmountOriginal } = render(
      <QueryClientProvider client={qcOriginal}>
        <MemoryRouter initialEntries={['/stops/220642']}>
          <Routes>
            <Route path="/stops/:dcode" element={<StopPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('4 dk')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    unmountOriginal()

    // 2. React.StrictMode double-invocation preserves return token and restores sheet cleanly
    saveAracReturnBus('/stops/220642', 'M-4742')
    const qcStrict = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <StrictMode>
        <QueryClientProvider client={qcStrict}>
          <MemoryRouter initialEntries={['/stops/220642']}>
            <Routes>
              <Route path="/stops/:dcode" element={<StopPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>,
    )
    expect(await screen.findByRole('dialog')).toHaveTextContent('M-4742')
    expect(sessionStorage.getItem('iett:arac-return-bus')).toBeNull()
  })

  it('hides SON GEÇİLEN DURAK in Normal Mode when prediction_type is null and shows unknown-prediction reason in Dev Mode (MEDIUM #1)', async () => {
    const freshGps = new Date(Date.now() - 20_000).toISOString()
    vi.mocked(api.stops.detail).mockResolvedValue({
      dcode: '1234',
      name: 'Test Stop',
      latitude: 41.09,
      longitude: 29.09,
    })
    vi.mocked(api.stops.arrivals).mockResolvedValue({
      data: [
        createMockArrival({
          route_code: '15F',
          eta_minutes: 5,
          eta_raw: '5 dk',
          kapino: 'M-901',
          last_seen_ts: freshGps,
          prediction_type: null,
        }),
      ],
      headers: new Headers(),
    })
    vi.mocked(api.routes.buses).mockResolvedValue([
      {
        kapino: 'M-901',
        plate: '34AA901',
        latitude: 41.09,
        longitude: 29.09,
        speed: 20,
        operator: null,
        last_seen: freshGps,
        route_code: '15F',
        route_name: null,
        direction: null,
        direction_letter: 'G',
        nearest_stop: null,
        stop_sequence: 7,
        last_stop_name: 'KAVACIK',
        last_stop_passed_at: '12:00:00',
        last_stop_passed_age_s: 2000,
        last_stop_distance_m: 6000,
        next_stop_segment_m: 450,
      } as BusPosition,
    ])

    renderPage('1234')
    fireEvent.click((await screen.findByText('5 dk')).closest('button')!)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    // Normal mode: prediction_type=null hides SON GEÇİLEN DURAK and suppresses stale warning even with valid bus pass data
    expect(screen.queryByTestId('bus-telemetry-line2')).toBeNull()
    expect(screen.queryByTestId('stop-pass-stale-note')).toBeNull()

    // Dev mode: shows exact unknown-prediction diagnostic reason
    setDevDiagnosticsEnabled(true)
    expect(await screen.findByTestId('dev-stop-pass-reason')).toHaveTextContent(
      'canlı tahmin değil (tahmintipi bilinmiyor)',
    )
    expect(screen.queryByTestId('stop-pass-stale-note')).toBeNull()
  })
})
