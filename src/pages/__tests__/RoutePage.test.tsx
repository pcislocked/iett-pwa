import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { MemoryRouter, Routes, Route, useLocation, useNavigationType, useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api } from '@/api/client'
import * as tickerClock from '@/hooks/useSharedRouteTickerClock'
import { AnimatedMain } from '@/App'
import RoutePage from '@/pages/RoutePage'
import React from 'react'

vi.mock('@/api/client', () => ({
  api: {
    routes: {
      metadata: vi.fn().mockResolvedValue([
        {
          hat_kodu: '15TY',
          direction_name: 'Gidiş',
          full_name: 'Test',
          variant_code: '15TY_G',
          direction: 0,
          depar_no: 1,
        },
      ]),
      schedule: vi.fn().mockResolvedValue([]),
      stops: vi.fn().mockResolvedValue([]),
      announcements: vi.fn().mockResolvedValue([]),
      buses: vi.fn().mockResolvedValue([]),
    },
    stops: { announcements: vi.fn().mockResolvedValue([]) },
  },
}))

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children, dragging }: { children?: React.ReactNode; dragging?: boolean }) => (
    <div data-testid="map-container" data-locked={dragging === false}>{children}</div>
  ),
  TileLayer: ({ url }: { url: string }) => <div data-testid="tile-layer" data-url={url} />,
  Marker: ({ children, icon }: { children: React.ReactNode; icon: { options: { html: string } } }) => (
    <div data-testid="marker" data-icon={icon.options.html}>{children}</div>
  ),
  Popup: ({ children }: { children: React.ReactNode }) => <div data-testid="popup">{children}</div>,
  CircleMarker: () => <div data-testid="circle-marker" />,
  useMap: () => ({ setView: vi.fn(), getBounds: vi.fn(), fitBounds: vi.fn(), addLayer: vi.fn(), removeLayer: vi.fn() }),
  useMapEvents: () => ({})
}))

function renderUkRoute(prefix = '') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`${prefix}/routes/UK${prefix ? '?interactive=1' : ''}`]}>
        <Routes>
          <Route path={`${prefix}/routes/:hatKodu`} element={<RoutePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('RoutePage', () => {
  function renderBoard(search: string) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/embed/routes/15TY' + search]}>
          <Routes><Route path="/embed/routes/:hatKodu" element={<RoutePage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
  }

  it('locks a standalone route map, hides the header and skips unused queries', async () => {
    vi.clearAllMocks()
    renderBoard('?map=only&header=0&satellite=1&refresh=45')
    expect(await screen.findByTestId('map-container')).toHaveAttribute('data-locked', 'true')
    expect(screen.getByTestId('tile-layer').getAttribute('data-url')).toContain('World_Imagery')
    expect(screen.getByTestId('map-container').closest('[inert]')).toBeTruthy()
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByText('15TY')).toBeNull()
    expect(screen.queryByText('Haritaya gir')).toBeNull()
    expect(api.routes.buses).toHaveBeenCalled()
    expect(api.routes.schedule).not.toHaveBeenCalled()
    expect(api.routes.announcements).not.toHaveBeenCalled()
  })

  it('retains the query on interactive stop links and removes hidden tabs', async () => {
    const query = '?interactive=1&map=hidden&announcements=0&lang=en'
    vi.mocked(api.routes.stops).mockResolvedValueOnce([{
      direction: 'G', route_code: '15TY_G', sequence: 1, stop_code: '220601',
      stop_name: 'TEST', latitude: 41, longitude: 29, district: null,
    }])
    renderBoard(query)
    expect(screen.queryByRole('tab', { name: /Harita|Duyurular/ })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Duraklar' }))
    expect(await screen.findByRole('link', { name: /TEST/ })).toHaveAttribute('href', '/embed/stops/220601' + query)
    expect(screen.queryByTestId('map-container')).toBeNull()
  })

  it('keeps split embed maps pinned while each route pane scrolls below', async () => {
    vi.mocked(api.routes.stops).mockResolvedValueOnce([{
      direction: 'G', route_code: '15TY_G', sequence: 1, stop_code: '220601',
      stop_name: 'TEST', latitude: 41, longitude: 29, district: null,
    }])
    renderBoard('?interactive=1&map=split&mapHeight=45')
    const map = await screen.findByTestId('map-container')
    expect(map.closest('[style*="height: 45%"]')).toBeTruthy()
    expect(map.closest('[class~="overflow-hidden"]')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Duraklar' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Duraklar' }))
    const stopLink = await screen.findByRole('link', { name: /TEST/ })
    expect(stopLink.closest('[class~="overflow-y-auto"]')).toBeTruthy()
  })
  it('replaces the old Uzunçayır link without dropping kiosk options', async () => {
    const trip = { route_code: 'UK', route_name: 'UK', direction: 'G', day_type: 'H', service_type: 'Normal', route_variant: 'UK_G_D0' }
    // Sustained high-frequency UK schedule (>8 trips/hr across >=3 hours)
    const denseUkSchedule = ['07', '08', '09'].flatMap((hh) =>
      ['00', '06', '12', '18', '24', '30', '36', '42', '48'].map((mm) => ({
        ...trip,
        departure_time: `${hh}:${mm}`,
      })),
    )
    vi.mocked(api.routes.schedule).mockResolvedValueOnce(denseUkSchedule)
    function LocationProbe() {
      const location = useLocation()
      return <output>{useNavigationType()} {location.pathname}{location.search}{location.hash}</output>
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/uzuncayir?kiosk=1#schedule']}>
          <LocationProbe />
          <AnimatedMain />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('REPLACE /routes/UK?kiosk=1#schedule')).toBeInTheDocument()
    const freqBtn = await screen.findByRole('button', { name: 'Sıklık Özeti' })
    expect(freqBtn).toBeInTheDocument()
    expect(freqBtn.className).toContain('border-b-2')
    expect(screen.queryByTestId('route-back-btn')).toBeNull()
  })

  it('keeps UK bands static on dense schedules and shows short trips only in the full timetable', async () => {
    const trip = { route_code: 'UK', route_name: 'UK', direction: 'G', day_type: 'H', service_type: 'Normal' }
    // Sustained high frequency (>8 departures/hr in 07, 08, 09) so Frequency Summary tab is shown
    const fillerHours = ['07', '08'].flatMap((hh) =>
      ['00', '06', '12', '18', '24', '30', '36', '42', '48'].map((mm) => ({
        ...trip,
        departure_time: `${hh}:${mm}`,
        route_variant: 'UK_G_D0',
      })),
    )
    vi.mocked(api.routes.schedule).mockResolvedValueOnce([
      ...fillerHours,
      ...['09:00', '09:03', '09:06', '09:12', '09:15', '09:18', '09:21', '09:24'].map(departure_time => ({
        ...trip, departure_time, route_variant: 'UK_G_D0',
      })),
      { ...trip, departure_time: '09:06', route_variant: 'UK_D_D7105', direction: 'D' },
      { ...trip, departure_time: '09:09', route_variant: 'UK_G_D7104' },
      { ...trip, departure_time: '09:22', route_variant: 'UK_G_D7178' },
    ])
    renderUkRoute()
    const rows = await screen.findAllByRole('listitem')
    const row = rows.find((r) => r.textContent?.includes('09:00 – 09:24'))!
    expect(row).toBeTruthy()
    expect(row).toHaveTextContent('3 dk')
    expect(row.querySelector('button, [aria-expanded]')).toBeNull()
    fireEvent.click(row)
    expect(screen.queryByText('09:03')).toBeNull()
    expect(screen.queryByText('U→K')).toBeNull()
    expect(screen.queryByText('K→U')).toBeNull()
    expect(screen.queryByRole('link', { name: /özel sayfası/ })).toBeNull()
    expect(screen.getByRole('tab', { name: 'Harita' })).toBeInTheDocument()
    const freqToggle = screen.getByRole('button', { name: 'Sıklık Özeti' })
    expect(freqToggle.className).toContain('border-b-2')
    expect(freqToggle.className).toContain('border-brand-primary')
    fireEvent.click(screen.getByRole('button', { name: 'Tüm Saatler' }))
    expect(screen.getByTitle('Uzunçayır → Kadıköy')).toHaveTextContent('06U→K')
    expect(screen.getByTitle('Kadıköy → Uzunçayır')).toHaveTextContent('09K→U')
    expect(screen.getAllByTitle('Kadıköy > Uzunçayır > Kadıköy')).toHaveLength(26)
    expect(screen.queryByText('22')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sıklık Özeti' }))
    expect(screen.getAllByRole('listitem').some((r) => r.textContent?.includes('3 dk'))).toBe(true)
  })

  it.each(['', '/embed'])('keeps both ends of the loop and omits the UK variant selector under %s/routes', async (prefix) => {
    const stop = { direction: 'G', route_code: 'UK_G_D0', stop_code: '414031', stop_name: 'KADIKÖY', latitude: 41, longitude: 29, district: null }
    vi.mocked(api.routes.stops).mockResolvedValueOnce([
      { ...stop, sequence: 1 },
      { ...stop, sequence: 7, stop_code: '292212', stop_name: 'UZUNÇAYIR' },
      { ...stop, sequence: 14 },
      { ...stop, sequence: 1, route_code: 'UK_G_D7178', stop_name: 'GHOST' },
      { ...stop, sequence: 1, route_code: 'UK_D_D7105', direction: 'D', stop_name: 'SHORT' },
    ])
    renderUkRoute(prefix)
    fireEvent.click(screen.getByRole('tab', { name: 'Duraklar' }))
    expect(await screen.findByText('Ring Dönüş')).toBeInTheDocument()
    expect(document.querySelector('[aria-haspopup="listbox"]')).toBeNull()
    expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      ...['414031', '292212', '414031'].map(code => `${prefix}/stops/${code}${prefix ? '?interactive=1' : ''}`),
    ])
  })

  it('uses the loop position for UK markers when both legs report G', async () => {
    const stop = { direction: 'G', route_code: 'UK_G_D0', stop_name: 'STOP', latitude: 41, longitude: 29, district: null }
    vi.mocked(api.routes.stops).mockResolvedValueOnce([
      { ...stop, sequence: 1, stop_code: '414031' },
      { ...stop, sequence: 1, stop_code: '292212' },
      { ...stop, sequence: 2, stop_code: '266891' },
      { ...stop, sequence: 3, stop_code: '414031' },
      { ...stop, sequence: 1, stop_code: 'OTHER', route_code: 'UK_G_D7104' },
    ])
    const bus = {
      route_code: 'UK', route_variant: 'UK_G_D0', direction_letter: 'G', direction: 'G',
      plate: null, latitude: 41, longitude: 29, speed: null, operator: null,
      last_seen: '', route_name: null, nearest_stop: null,
    }
    vi.mocked(api.routes.buses).mockResolvedValueOnce([
      { ...bus, kapino: 'OUT', stop_sequence: 2 },
      { ...bus, kapino: 'BACK', stop_sequence: 3 },
      { ...bus, kapino: 'UNKNOWN', stop_sequence: null },
      { ...bus, kapino: 'SHORT', route_variant: 'UK_G_D7104', stop_sequence: 2 },
      { ...bus, kapino: 'GHOST', route_variant: 'UK_G_D7178', stop_sequence: 1 },
    ])
    renderUkRoute()
    fireEvent.click(screen.getByRole('tab', { name: 'Harita' }))
    await screen.findByText('BACK')
    expect(document.querySelector('[aria-haspopup="listbox"]')).toBeNull()
    expect(screen.getAllByTestId('circle-marker')).toHaveLength(3)
    const markers = screen.getAllByTestId('marker')
    expect(markers).toHaveLength(3)
    expect(markers[0]).toHaveTextContent('OUTUzunçayır’a gidiş')
    expect(markers[0].dataset.icon).toContain('#2563eb')
    expect(markers[1]).toHaveTextContent('BACKUzunçayır’dan dönüş')
    expect(markers[1].dataset.icon).toContain('#f59e0b')
    expect(markers[2].dataset.icon).toContain('#6b7280')
    expect(screen.getAllByText('Uzunçayır’a gidiş')).toHaveLength(2)
    expect(screen.getAllByText('Uzunçayır’dan dönüş')).toHaveLength(2)
  })

  it.each([
    ['04:59', 'Cumartesi'],
    ['05:00', 'Pazar'],
  ])('switches the Istanbul UK service day at 05:00 (%s)', async (time, selectedDay) => {
    const clock = vi.spyOn(tickerClock, 'useSharedRouteTickerNowMs')
      .mockReturnValue(Date.parse(`2026-12-20T${time}:00+03:00`))
    try {
      renderUkRoute()
      expect(await screen.findByRole('tab', { name: selectedDay })).toHaveAttribute('aria-selected', 'true')
    } finally {
      clock.mockRestore()
    }
  })

  it('links from 34G to the full Metrobüs corridor without setting a filter', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/34G']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('link', { name: /Metrobüs özel sayfası/ })).toHaveAttribute('href', '/metrobus')
  })

  it('keeps the embedded UK route separate from the main app and its favorite actions', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/embed/routes/UK']}>
          <Routes>
            <Route path="/embed/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('Tarife')).toBeInTheDocument()
    expect(document.querySelector('a[href="/uzuncayir"]')).toBeNull()
    expect(screen.queryByRole('button', { name: '' })).toBeNull()
  })

  it('renders correctly', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/15TY']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Tarife')).toBeInTheDocument()
    })
  })

  it('renders not found for empty metadata', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    
    // Mock the api response for this specific test
    vi.mocked(api.routes.metadata).mockResolvedValueOnce([])
    
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/UNKNOWN']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Hat Bulunamadı')).toBeInTheDocument()
      expect(screen.getByText('Ana Sayfaya Dön')).toBeInTheDocument()
    })
  })

  it('renders disjoint 85C direction tabs with pinned non-truncating KALKIŞ micro-tags', async () => {
    vi.mocked(api.routes.metadata).mockResolvedValueOnce([
      {
        hat_kodu: '85C',
        direction_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU - KAZLIÇEŞME MARMARAY',
        full_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU - KAZLIÇEŞME MARMARAY',
        variant_code: '85C_G_G0',
        direction: 0,
        depar_no: 0,
      },
      {
        hat_kodu: '85C',
        direction_name: 'KAZLIÇEŞME MARMARAY - FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU',
        full_name: 'KAZLIÇEŞME MARMARAY - FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU',
        variant_code: '85C_D_D0',
        direction: 1,
        depar_no: 0,
      },
    ])
    vi.mocked(api.routes.stops).mockResolvedValueOnce([
      { route_code: '85C_G_G0', direction: 'G', sequence: 1, stop_code: '101', stop_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', latitude: 41.0, longitude: 28.9, district: null },
      { route_code: '85C_G_G0', direction: 'G', sequence: 15, stop_code: '102', stop_name: 'KAZLIÇEŞME MARMARAY', latitude: 40.99, longitude: 28.91, district: null },
      { route_code: '85C_D_D0', direction: 'D', sequence: 1, stop_code: '102', stop_name: 'KAZLIÇEŞME MARMARAY', latitude: 40.99, longitude: 28.91, district: null },
      { route_code: '85C_D_D0', direction: 'D', sequence: 15, stop_code: '101', stop_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', latitude: 41.0, longitude: 28.9, district: null },
      { route_code: '85C_D_D1', direction: 'D', sequence: 1, stop_code: '103', stop_name: 'CEVİZLİBAĞ', latitude: 41.01, longitude: 28.92, district: null },
      { route_code: '85C_D_D1', direction: 'D', sequence: 10, stop_code: '101', stop_name: 'FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU', latitude: 41.0, longitude: 28.9, district: null },
    ])
    vi.mocked(api.routes.schedule).mockResolvedValueOnce([
      { route_code: '85C', route_name: '85C', route_variant: '85C_G_G0', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '07:00' },
      { route_code: '85C', route_name: '85C', route_variant: '85C_D_D0', direction: 'D', day_type: 'H', service_type: 'Normal', departure_time: '07:15' },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/85C']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const dirTabList = await screen.findByRole('tablist', { name: 'Yön seçimi' })
    const dirTabs = dirTabList.querySelectorAll('[role="tab"]')
    expect(dirTabs).toHaveLength(2)
    expect(dirTabs[0]).toHaveTextContent('KAZLIÇEŞME MARMARAY')
    expect(dirTabs[0]).toHaveTextContent('KALKIŞ')
    expect(dirTabs[1]).toHaveTextContent('FATİH SULTAN MEHMET ERKEK ÖĞRENCİ YURDU')
    expect(dirTabs[1]).toHaveTextContent('KALKIŞ')
  })

  it('renders clean directional bus blips with stop_sequence and trail heading, removes G/D legend, and applies kiosk-map-locked', async () => {
    vi.mocked(api.routes.metadata).mockResolvedValueOnce([
      { hat_kodu: '15TY', direction_name: 'TOKATKÖY - ÜSKÜDAR', full_name: 'TOKATKÖY - ÜSKÜDAR', variant_code: '15TY_G_G0', direction: 0, depar_no: 0 },
      { hat_kodu: '15TY', direction_name: 'ÜSKÜDAR - TOKATKÖY', full_name: 'ÜSKÜDAR - TOKATKÖY', variant_code: '15TY_D_D0', direction: 1, depar_no: 0 },
    ])
    vi.mocked(api.routes.stops).mockResolvedValueOnce([
      { route_code: '15TY_G_G0', direction: 'G', sequence: 1, stop_code: '220601', stop_name: 'TOKATKÖY', latitude: 41.1, longitude: 29.1, district: null },
      { route_code: '15TY_D_D0', direction: 'D', sequence: 1, stop_code: '220602', stop_name: 'ÜSKÜDAR', latitude: 41.02, longitude: 29.01, district: null },
    ])
    vi.mocked(api.routes.buses).mockResolvedValueOnce([
      {
        kapino: 'C-100',
        plate: '34 HO 100',
        latitude: 41.101,
        longitude: 29.1,
        speed: 30,
        operator: null,
        last_seen: '12:00:00',
        route_code: '15TY',
        route_variant: '15TY_G_G0',
        route_name: '15TY',
        direction: 'ÜSKÜDAR',
        direction_letter: 'G',
        nearest_stop: null,
        stop_sequence: 7,
        trail: [{ lat: 41.1, lon: 29.1, ts: '11:59:30' }],
      },
      {
        kapino: 'C-200',
        plate: '34 HO 200',
        latitude: 41.02,
        longitude: 29.01,
        speed: 0,
        operator: null,
        last_seen: '12:00:00',
        route_code: '15TY',
        route_variant: '15TY_D_D0',
        route_name: '15TY',
        direction: 'TOKATKÖY',
        direction_letter: 'D',
        nearest_stop: null,
        stop_sequence: null,
      },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/15TY']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: 'Harita' }))
    // Default effectiveDir is 'D' (sorted ['D', 'G']) -> C-200 has null stop_sequence so renders route code fallback
    const initialMarkers = await screen.findAllByTestId('marker')
    expect(initialMarkers).toHaveLength(1)
    expect(initialMarkers[0].dataset.icon).toContain('15TY')
    expect(initialMarkers[0].dataset.icon).not.toContain('#2563eb')
    expect(initialMarkers[0].dataset.icon).not.toContain('#f59e0b')

    // Active bus count (1) appears in VariantSelect trigger; switch to G direction to inspect C-100 (#7 + trail heading)
    const variantTrigger = screen.getByRole('button', { name: /\(1\)/ })
    expect(variantTrigger).toBeInTheDocument()
    fireEvent.click(variantTrigger)
    fireEvent.click(screen.getByRole('option', { name: /TOKATKÖY > ÜSKÜDAR \(1\)/ }))

    const markers = await screen.findAllByTestId('marker')
    expect(markers).toHaveLength(1)
    expect(markers[0].dataset.icon).toContain('#7')
    expect(markers[0].dataset.icon).toContain('data-heading="0"')
    // No legacy G/D fixed blue/amber dots
    expect(markers[0].dataset.icon).not.toContain('#2563eb')
    expect(markers[0].dataset.icon).not.toContain('#f59e0b')
    unmount()

    // Kiosk ?kiosk=1 locked attribution guard
    renderBoard('?kiosk=1&map=only')
    const kioskMap = await screen.findByTestId('map-container')
    expect(kioskMap.closest('[data-kiosk-locked="true"]')).toBeTruthy()
    expect(kioskMap.closest('.kiosk-map-locked')).toBeTruthy()
  })

  it('renders 98D unified ring timetable with trip-kind filters, footnotes, ghost filtering, and 98D_G_D7754 stops loop', async () => {
    vi.mocked(api.routes.metadata).mockResolvedValueOnce([
      { hat_kodu: '98D', variant_code: '98D_G_D7754', direction: 0, direction_name: 'YENİ MAHALLE - BAKIRKÖY', full_name: 'YENİ MAHALLE - BAKIRKÖY', depar_no: 7754 },
      { hat_kodu: '98D', variant_code: '98D_G_D0', direction: 0, direction_name: 'YENİ MAHALLE - ZİRAAT ODASI', full_name: 'YENİ MAHALLE - ZİRAAT ODASI', depar_no: 0 },
      { hat_kodu: '98D', variant_code: '98D_G_D8217', direction: 0, direction_name: 'GHOST', full_name: 'GHOST', depar_no: 8217 },
    ])
    vi.mocked(api.routes.schedule).mockResolvedValueOnce([
      { route_code: '98D', route_name: '98D', route_variant: '98D_G_D7754', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '07:00' },
      { route_code: '98D', route_name: '98D', route_variant: '98D_G_D0', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '07:15' },
      { route_code: '98D', route_name: '98D', route_variant: '98D_D_D0', direction: 'D', day_type: 'H', service_type: 'Normal', departure_time: '07:30' },
      { route_code: '98D', route_name: '98D', route_variant: '98D_G_D8217', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '07:45' },
    ])
    vi.mocked(api.routes.stops).mockResolvedValueOnce([
      { route_code: '98D_G_D7754', direction: 'G', sequence: 1, stop_code: '110001', stop_name: 'YENİ MAHALLE', latitude: 41.02, longitude: 28.85, district: null },
      { route_code: '98D_G_D7754', direction: 'G', sequence: 2, stop_code: '110002', stop_name: 'BAKIRKÖY', latitude: 40.98, longitude: 28.87, district: null },
      { route_code: '98D_G_D0', direction: 'G', sequence: 1, stop_code: '999001', stop_name: 'ZİRAAT SHORT', latitude: 41.0, longitude: 28.86, district: null },
      { route_code: '98D_G_D8217', direction: 'G', sequence: 1, stop_code: '999002', stop_name: 'GHOST STOP', latitude: 41.0, longitude: 28.86, district: null },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/98D']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // 98D has low frequency (< 3 hours with > 8 trips/hr), so Sıklık Özeti toggle is hidden
    expect(screen.queryByRole('button', { name: 'Sıklık Özeti' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Tüm Saatler' })).toBeNull()

    // 98D defaults to raw view with trip-kind filters and footnotes, excluding ghost 07:45
    const filters = await screen.findByTestId('ring-trip-kind-filters')
    expect(filters).toHaveTextContent('Ring')
    expect(filters).toHaveTextContent('YM→ZO')
    expect(filters).toHaveTextContent('B→YM')
    expect(screen.getByTitle('Yeni Mahalle > Bakırköy > Yeni Mahalle')).toHaveTextContent('00')
    expect(screen.getByTitle('Yeni Mahalle → Ziraat Odası')).toHaveTextContent('15YM→ZO')
    expect(screen.getByTitle('Bakırköy → Yeni Mahalle')).toHaveTextContent('30B→YM')
    expect(screen.queryByText('45')).toBeNull()
    expect(screen.getByTestId('ring-trip-footnotes')).toHaveTextContent('Yeni Mahalle → Ziraat Odası')

    // Filtering by short_ziraat narrows to only 07:15
    fireEvent.click(screen.getByTestId('ring-filter-short_ziraat'))
    expect(screen.queryByTitle('Yeni Mahalle > Bakırköy > Yeni Mahalle')).toBeNull()
    expect(screen.getByTitle('Yeni Mahalle → Ziraat Odası')).toBeInTheDocument()

    // Stops tab renders 98D_G_D7754 loop without VariantSelect and without ghost/short stops
    fireEvent.click(screen.getByRole('tab', { name: 'Duraklar' }))
    expect(await screen.findByText('YENİ MAHALLE')).toBeInTheDocument()
    expect(screen.getByText('BAKIRKÖY')).toBeInTheDocument()
    expect(screen.queryByText('GHOST STOP')).toBeNull()
    expect(screen.queryByText('ZİRAAT SHORT')).toBeNull()
    expect(document.querySelector('[aria-haspopup="listbox"]')).toBeNull()

    // Map tab shows Ring Seferi badge instead of VariantSelect
    fireEvent.click(screen.getByRole('tab', { name: 'Harita' }))
    expect(await screen.findByText('Ring Seferi')).toBeInTheDocument()
  })

  it('renders UM13 unified ring hiding direction D ghost variant and showing K→EAH short trips', async () => {
    vi.mocked(api.routes.metadata).mockResolvedValueOnce([
      { hat_kodu: 'UM13', variant_code: 'UM13_G_D3186', direction: 0, direction_name: 'KÜÇÜKSU KASRI - ÜMRANİYE', full_name: 'KÜÇÜKSU KASRI - ÜMRANİYE', depar_no: 3186 },
      { hat_kodu: 'UM13', variant_code: 'UM13_G_D0', direction: 0, direction_name: 'KÜÇÜKSU KASRI - ÜMRANİYE E.A.H.', full_name: 'KÜÇÜKSU KASRI - ÜMRANİYE E.A.H.', depar_no: 0 },
      { hat_kodu: 'UM13', variant_code: 'UM13_D_D0', direction: 1, direction_name: 'GHOST D', full_name: 'GHOST D', depar_no: 0 },
    ])
    vi.mocked(api.routes.schedule).mockResolvedValueOnce([
      { route_code: 'UM13', route_name: 'UM13', route_variant: 'UM13_G_D3186', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '08:00' },
      { route_code: 'UM13', route_name: 'UM13', route_variant: 'UM13_G_D0', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '08:20' },
      { route_code: 'UM13', route_name: 'UM13', route_variant: 'UM13_D_D0', direction: 'D', day_type: 'H', service_type: 'Normal', departure_time: '08:55' },
    ])
    vi.mocked(api.routes.stops).mockResolvedValueOnce([
      { route_code: 'UM13_G_D3186', direction: 'G', sequence: 1, stop_code: '210001', stop_name: 'KÜÇÜKSU KASRI', latitude: 41.07, longitude: 29.06, district: null },
      { route_code: 'UM13_D_D0', direction: 'D', sequence: 1, stop_code: '210999', stop_name: 'GHOST D STOP', latitude: 41.02, longitude: 29.1, district: null },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/UM13']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByTitle('Küçüksu Kasrı > Ümraniye > Küçüksu Kasrı')).toHaveTextContent('00')
    expect(screen.queryByRole('button', { name: 'Sıklık Özeti' })).toBeNull()
    expect(screen.getByTitle('Küçüksu Kasrı → Ümraniye E.A.H.')).toHaveTextContent('20K→EAH')
    expect(screen.queryByText('55')).toBeNull()
    expect(screen.getByTestId('ring-trip-footnotes')).toHaveTextContent('Küçüksu Kasrı → Ümraniye E.A.H.')

    fireEvent.click(screen.getByRole('tab', { name: 'Duraklar' }))
    expect(await screen.findByText('KÜÇÜKSU KASRI')).toBeInTheDocument()
    expect(screen.queryByText('GHOST D STOP')).toBeNull()
  })

  it('applies standard-mode OOB rules (hideDirections, ghostVariants, primaryVariantByDirection, directionTabOverrides) on RoutePage', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          version: 1,
          routes: {
            '15X': {
              mode: 'standard',
              primaryVariantByDirection: { G: '15X_G_D500' },
              hideDirections: ['D'],
              ghostVariants: ['15X_G_D9999'],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.mocked(api.routes.metadata).mockResolvedValueOnce([
      { hat_kodu: '15X', variant_code: '15X_G_D0', direction: 0, direction_name: 'KADIKÖY - ESKİ', full_name: 'KADIKÖY - ESKİ', depar_no: 0 },
      { hat_kodu: '15X', variant_code: '15X_G_D500', direction: 0, direction_name: 'KADIKÖY - YENİ', full_name: 'KADIKÖY - YENİ', depar_no: 500 },
      { hat_kodu: '15X', variant_code: '15X_G_D9999', direction: 0, direction_name: 'GHOST', full_name: 'GHOST', depar_no: 9999 },
      { hat_kodu: '15X', variant_code: '15X_D_D0', direction: 1, direction_name: 'HIDDEN D', full_name: 'HIDDEN D', depar_no: 0 },
    ])
    vi.mocked(api.routes.stops).mockResolvedValueOnce([
      { route_code: '15X_G_D500', direction: 'G', sequence: 1, stop_code: '300001', stop_name: 'YENİ ANA DURAK', latitude: 41.0, longitude: 29.0, district: null },
      { route_code: '15X_G_D0', direction: 'G', sequence: 1, stop_code: '300002', stop_name: 'ESKİ DURAK', latitude: 41.0, longitude: 29.0, district: null },
      { route_code: '15X_G_D9999', direction: 'G', sequence: 1, stop_code: '300003', stop_name: 'HAYALET DURAK', latitude: 41.0, longitude: 29.0, district: null },
      { route_code: '15X_D_D0', direction: 'D', sequence: 1, stop_code: '300004', stop_name: 'GİZLİ D DURAK', latitude: 41.0, longitude: 29.0, district: null },
    ])
    vi.mocked(api.routes.schedule).mockResolvedValueOnce([
      { route_code: '15X', route_name: '15X', route_variant: '15X_G_D500', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '09:00' },
      { route_code: '15X', route_name: '15X', route_variant: '15X_D_D0', direction: 'D', day_type: 'H', service_type: 'Normal', departure_time: '09:10' },
    ])

    try {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/routes/15X']}>
            <Routes>
              <Route path="/routes/:hatKodu" element={<RoutePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      // Direction D is hidden, so no 2-direction tablist appears
      await screen.findByText('09')
      expect(screen.queryByRole('tablist', { name: 'Yön seçimi' })).toBeNull()

      // Stops tab defaults to overridden primary variant 15X_G_D500 and hides ghosts/D
      fireEvent.click(screen.getByRole('tab', { name: 'Duraklar' }))
      expect(await screen.findByText('YENİ ANA DURAK')).toBeInTheDocument()
      expect(screen.queryByText('HAYALET DURAK')).toBeNull()
      expect(screen.queryByText('GİZLİ D DURAK')).toBeNull()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('opens directly on Stops tab with the requested Depar variant selected via ?tab=stops&variant=&dir= (Madde 12)', async () => {
    vi.mocked(api.routes.metadata).mockResolvedValueOnce([
      { hat_kodu: '15TY', variant_code: '15TY_G_D0', direction: 0, direction_name: 'TOKATKÖY - ÜMRANİYE', full_name: 'TOKATKÖY - ÜMRANİYE', depar_no: 0 },
      { hat_kodu: '15TY', variant_code: '15TY_D_D0', direction: 1, direction_name: 'ÜMRANİYE - TOKATKÖY', full_name: 'ÜMRANİYE - TOKATKÖY', depar_no: 0 },
      { hat_kodu: '15TY', variant_code: '15TY_D_D2886', direction: 1, direction_name: 'ÜMRANİYE - KAVACIK (DEPAR)', full_name: 'ÜMRANİYE - KAVACIK (DEPAR)', depar_no: 2886 },
    ])
    vi.mocked(api.routes.stops).mockResolvedValueOnce([
      { route_code: '15TY_G_D0', direction: 'G', sequence: 1, stop_code: '100001', stop_name: 'GIDIS ANA DURAK', latitude: 41.0, longitude: 29.0, district: null },
      { route_code: '15TY_D_D0', direction: 'D', sequence: 1, stop_code: '100002', stop_name: 'DONUS ANA DURAK', latitude: 41.01, longitude: 29.01, district: null },
      { route_code: '15TY_D_D2886', direction: 'D', sequence: 1, stop_code: '100003', stop_name: 'DEPAR OZEL DURAK', latitude: 41.02, longitude: 29.02, district: null },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/15TY?tab=stops&variant=15TY_D_D2886&dir=D']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('tab', { name: 'Duraklar' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('DEPAR OZEL DURAK')).toBeInTheDocument()
    expect(screen.queryByText('DONUS ANA DURAK')).toBeNull()
  })

  it('resets tab, variant, and direction when query params are removed or invalid on same-path navigation (MEDIUM #5)', async () => {
    vi.mocked(api.routes.metadata).mockResolvedValue([
      { hat_kodu: '15TY', variant_code: '15TY_G_D0', direction: 0, direction_name: 'TOKATKÖY - ÜMRANİYE', full_name: 'TOKATKÖY - ÜMRANİYE', depar_no: 0 },
      { hat_kodu: '15TY', variant_code: '15TY_D_D0', direction: 1, direction_name: 'ÜMRANİYE - TOKATKÖY', full_name: 'ÜMRANİYE - TOKATKÖY', depar_no: 0 },
      { hat_kodu: '15TY', variant_code: '15TY_D_D2886', direction: 1, direction_name: 'ÜMRANİYE - KAVACIK (DEPAR)', full_name: 'ÜMRANİYE - KAVACIK (DEPAR)', depar_no: 2886 },
    ])
    vi.mocked(api.routes.stops).mockResolvedValue([
      { route_code: '15TY_G_D0', direction: 'G', sequence: 1, stop_code: '100001', stop_name: 'GIDIS ANA DURAK', latitude: 41.0, longitude: 29.0, district: null },
      { route_code: '15TY_D_D0', direction: 'D', sequence: 1, stop_code: '100002', stop_name: 'DONUS ANA DURAK', latitude: 41.01, longitude: 29.01, district: null },
      { route_code: '15TY_D_D2886', direction: 'D', sequence: 1, stop_code: '100003', stop_name: 'DEPAR OZEL DURAK', latitude: 41.02, longitude: 29.02, district: null },
    ])

    let navFn!: ReturnType<typeof useNavigate>
    function NavGrabber() {
      const nav = useNavigate()
      React.useEffect(() => { navFn = nav }, [nav])
      return null
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/15TY?tab=stops&variant=15TY_D_D2886&dir=D']}>
          <NavGrabber />
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('tab', { name: 'Duraklar' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('DEPAR OZEL DURAK')).toBeInTheDocument()

    // Navigate to bare /routes/15TY -> resets to Tarife (schedule) and clears forced Depar variant
    navFn('/routes/15TY', { replace: true })
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Tarife' })).toHaveAttribute('aria-selected', 'true')
    })

    // Switch back to Stops manually -> should show canonical DONUS ANA DURAK (not stale DEPAR OZEL DURAK)
    fireEvent.click(screen.getByRole('tab', { name: 'Duraklar' }))
    expect(await screen.findByText('DONUS ANA DURAK')).toBeInTheDocument()
    expect(screen.queryByText('DEPAR OZEL DURAK')).toBeNull()

    // Navigate with invalid tab -> resets back to Tarife (schedule)
    navFn('/routes/15TY?tab=invalid', { replace: true })
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Tarife' })).toHaveAttribute('aria-selected', 'true')
    })
  })

  it('renders keyboard-accessible DEPAR badge on RoutePage Map tab and bus popup and navigates to Stops tab (HIGH #2)', async () => {
    vi.mocked(api.routes.metadata).mockResolvedValue([
      { hat_kodu: '15TY', variant_code: '15TY_D_D0', direction: 1, direction_name: 'ÜMRANİYE - TOKATKÖY', full_name: 'ÜMRANİYE - TOKATKÖY', depar_no: 0 },
      { hat_kodu: '15TY', variant_code: '15TY_D_D2886', direction: 1, direction_name: 'ÜMRANİYE - KAVACIK', full_name: 'ÜMRANİYE - KAVACIK', depar_no: 2886 },
    ])
    vi.mocked(api.routes.stops).mockResolvedValue([
      { route_code: '15TY_D_D0', direction: 'D', sequence: 1, stop_code: '100002', stop_name: 'DONUS ANA DURAK', latitude: 41.01, longitude: 29.01, district: null },
      { route_code: '15TY_D_D2886', direction: 'D', sequence: 1, stop_code: '100003', stop_name: 'DEPAR OZEL DURAK', latitude: 41.02, longitude: 29.02, district: null },
    ])
    vi.mocked(api.routes.buses).mockResolvedValue([
      {
        kapino: 'M-2886',
        plate: '34 HO 2886',
        latitude: 41.02,
        longitude: 29.02,
        speed: 30,
        operator: null,
        last_seen: '12:00:00',
        route_code: '15TY',
        route_variant: '15TY_D_D2886',
        route_name: '15TY',
        direction: 'KAVACIK',
        direction_letter: 'D',
        nearest_stop: null,
        stop_sequence: 1,
      },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/15TY?tab=map&variant=15TY_D_D2886&dir=D']}>
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByRole('tab', { name: 'Harita' })).toHaveAttribute('aria-selected', 'true')
    // VariantSelect shows non-interactive DEPAR micro-pill
    expect(await screen.findByTestId('variant-depar-pill')).toHaveTextContent('DEPAR')
    // Map popup renders keyboard-accessible Depar button
    expect(await screen.findByTestId('route-popup-depar-badge')).toHaveTextContent('Depar · D2886')
    // Clicking route-map-depar-badge opens Stops tab with that Depar variant selected
    const mapDeparBtn = screen.getByTestId('route-map-depar-badge')
    expect(mapDeparBtn).toHaveTextContent('Depar · D2886')
    fireEvent.click(mapDeparBtn)

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Duraklar' })).toHaveAttribute('aria-selected', 'true')
    })
    expect(await screen.findByText('DEPAR OZEL DURAK')).toBeInTheDocument()
  })

  it('suppresses route-map-depar-badge for _D0-identical variants and route-popup-depar-badge when is_true_depar=false (MEDIUM #2)', async () => {
    vi.mocked(api.routes.metadata).mockResolvedValue([
      { hat_kodu: '15KB', variant_code: '15KB_G_D0', direction: 0, direction_name: 'KAVACIK - KADIKÖY', full_name: 'KAVACIK - KADIKÖY', depar_no: 0 },
      { hat_kodu: '15KB', variant_code: '15KB_G_D6642', direction: 0, direction_name: 'KAVACIK - KADIKÖY', full_name: 'KAVACIK - KADIKÖY', depar_no: 6642 },
      { hat_kodu: '15KB', variant_code: '15KB_G_D6233', direction: 0, direction_name: 'KAVACIK - ÜMRANİYE', full_name: 'KAVACIK - ÜMRANİYE', depar_no: 6233 },
    ])
    vi.mocked(api.routes.stops).mockResolvedValue([
      { route_code: '15KB_G_D0', direction: 'G', sequence: 1, stop_code: '100', stop_name: 'A', latitude: 41.01, longitude: 29.01, district: null },
      { route_code: '15KB_G_D0', direction: 'G', sequence: 2, stop_code: '200', stop_name: 'B', latitude: 41.02, longitude: 29.02, district: null },
      { route_code: '15KB_G_D6642', direction: 'G', sequence: 1, stop_code: '100', stop_name: 'A', latitude: 41.01, longitude: 29.01, district: null },
      { route_code: '15KB_G_D6642', direction: 'G', sequence: 2, stop_code: '200', stop_name: 'B', latitude: 41.02, longitude: 29.02, district: null },
      { route_code: '15KB_G_D6233', direction: 'G', sequence: 1, stop_code: '100', stop_name: 'A', latitude: 41.01, longitude: 29.01, district: null },
      { route_code: '15KB_G_D6233', direction: 'G', sequence: 2, stop_code: '999', stop_name: 'C', latitude: 41.03, longitude: 29.03, district: null },
    ])
    vi.mocked(api.routes.buses).mockResolvedValue([
      {
        kapino: 'M-FALSE',
        plate: '34 AA 6642',
        latitude: 41.01,
        longitude: 29.01,
        speed: 25,
        operator: null,
        last_seen: '12:00:00',
        route_code: '15KB',
        route_variant: '15KB_G_D6642',
        is_true_depar: false,
        route_name: '15KB',
        direction: 'KADIKÖY',
        direction_letter: 'G',
        nearest_stop: null,
        stop_sequence: 1,
      },
      {
        kapino: 'M-TRUE',
        plate: '34 BB 6233',
        latitude: 41.03,
        longitude: 29.03,
        speed: 30,
        operator: null,
        last_seen: '12:00:00',
        route_code: '15KB',
        route_variant: '15KB_G_D6233',
        is_true_depar: true,
        route_name: '15KB',
        direction: 'ÜMRANİYE',
        direction_letter: 'G',
        nearest_stop: null,
        stop_sequence: 2,
      },
    ])

    let navFn!: ReturnType<typeof useNavigate>
    function NavGrabber() {
      const nav = useNavigate()
      React.useEffect(() => { navFn = nav }, [nav])
      return null
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/routes/15KB?tab=map&variant=15KB_G_D6642&dir=G']}>
          <NavGrabber />
          <Routes>
            <Route path="/routes/:hatKodu" element={<RoutePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await screen.findByText('M-FALSE')
    // 15KB_G_D6642 has identical stop sequence to 15KB_G_D0 -> NO route-map-depar-badge, NO variant-depar-pill
    expect(screen.queryByTestId('route-map-depar-badge')).toBeNull()
    expect(screen.queryByTestId('variant-depar-pill')).toBeNull()
    // Popup for M-FALSE (is_true_depar=false) has NO popup depar button, while M-TRUE (is_true_depar=true) DOES
    const popupBadges = screen.getAllByTestId('route-popup-depar-badge')
    expect(popupBadges).toHaveLength(1)
    expect(popupBadges[0]).toHaveTextContent('Depar · D6233')

    // Switch to genuine depar variant 15KB_G_D6233 -> route-map-depar-badge appears
    navFn('/routes/15KB?tab=map&variant=15KB_G_D6233&dir=G', { replace: true })
    expect(await screen.findByTestId('route-map-depar-badge')).toHaveTextContent('Depar · D6233')
  })
})
