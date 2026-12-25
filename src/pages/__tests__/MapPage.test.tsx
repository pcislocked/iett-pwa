import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { StrictMode, useEffect } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import MapPage from '@/pages/MapPage'
import { api, type BusPosition } from '@/api/client'
import { saveAracSession, clearAracSession } from '@/api/aracSession'
import { saveAracReturnBus } from '@/utils/aracReturnBus'
import { DEV_DIAGNOSTICS_KEY, setDevDiagnosticsEnabled } from '@/utils/startupTrace'

let mockZoom = 11
let mockCenter = { lat: 41.04, lng: 29.01, distanceTo: () => 5 }
let lastCanvasBuses: BusPosition[] = []
let lastOnBusClick: ((kapino: string) => void) | null = null

vi.mock('@/components/CanvasFleetLayer', () => ({
  default: ({ buses, onBusClick }: { buses: BusPosition[]; onBusClick: (k: string) => void }) => {
    lastCanvasBuses = buses
    lastOnBusClick = onBusClick
    return <div data-testid="canvas-fleet-layer" data-bus-count={buses.length} />
  },
}))

interface MockMapHandle {
  getCenter: () => typeof mockCenter
  getZoom: () => number
  getBounds: () => { getNorthEast: () => { lat: number; lng: number } }
  latLngToContainerPoint: () => { distanceTo: () => number }
}

vi.mock('react-leaflet', async () => {
  const React = await import('react')
  return {
    MapContainer: React.forwardRef<MockMapHandle, { children?: React.ReactNode }>(({ children }, ref) => {
      React.useImperativeHandle(ref, () => ({
        getCenter: () => mockCenter,
        getZoom: () => mockZoom,
        getBounds: () => ({ getNorthEast: () => ({ lat: 41.05, lng: 29.02 }) }),
        latLngToContainerPoint: () => ({ distanceTo: () => 10 }),
      }))
      return <div data-testid="map-container">{children}</div>
    }),
    TileLayer: () => <div data-testid="tile-layer" />,
    Marker: () => <div data-testid="marker" />,
    Popup: () => <div data-testid="popup" />,
    Polyline: () => <div data-testid="polyline" />,
    CircleMarker: () => <div data-testid="circle-marker" />,
    useMap: () => ({ setView: vi.fn(), getBounds: vi.fn(), fitBounds: vi.fn(), addLayer: vi.fn(), removeLayer: vi.fn() }),
    useMapEvents: () => ({
      getZoom: () => mockZoom,
      getCenter: () => mockCenter,
    }),
  }
})

vi.mock('@/api/client', () => ({
  api: {
    stops: {
      nearby: vi.fn().mockResolvedValue([
        {
          stop_code: '113412',
          stop_name: 'BARBAROS BULVARI',
          latitude: 41.04,
          longitude: 29.01,
          district: 'Beşiktaş',
          direction: 'Levent Yönü',
          distance_m: 5,
        },
      ]),
      routes: vi.fn().mockResolvedValue([]),
      search: vi.fn().mockResolvedValue([]),
      detail: vi.fn().mockResolvedValue(null),
    },
    fleet: {
      all: vi.fn().mockResolvedValue([]),
      meta: vi.fn().mockResolvedValue({ bus_count: 0, updated_at: null, stale: false }),
      positions: vi.fn().mockResolvedValue([]),
      detail: vi.fn().mockResolvedValue(null),
    },
    arac: {
      detail: vi.fn().mockResolvedValue(null),
      autoDetail: vi.fn().mockResolvedValue(null),
    },
    routes: {
      metadata: vi.fn().mockResolvedValue(null),
      search: vi.fn().mockResolvedValue([]),
      buses: vi.fn().mockResolvedValue([]),
    },
  },
}))

describe('MapPage', () => {
  beforeEach(() => {
    mockZoom = 11
    mockCenter = { lat: 41.04, lng: 29.01, distanceTo: () => 5 }
    lastCanvasBuses = []
    lastOnBusClick = null
    sessionStorage.clear()
    clearAracSession()
    setDevDiagnosticsEnabled(false)
    localStorage.removeItem(DEV_DIAGNOSTICS_KEY)
    vi.clearAllMocks()
    vi.mocked(api.fleet.all).mockResolvedValue([])
    vi.mocked(api.fleet.meta).mockResolvedValue({ bus_count: 0, updated_at: null, stale: false })
  })

  it('renders correctly and displays zoom in prompt when zoom < 14', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.getByTestId('map-container')).toBeInTheDocument()
    // At default zoom (11), pill should prompt to zoom in
    expect(screen.getByText(/Durakları görmek için yakınlaşın/i)).toBeInTheDocument()
  })

  it('switches between "Bu Bölgedeki Durakları Ara", "Liste Olarak Göster", and clears area stops', async () => {
    mockZoom = 15
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // At zoom >= 14, search button appears
    const searchBtn = await screen.findByRole('button', { name: /Bu Bölgedeki Durakları Ara/i })
    expect(searchBtn).toBeInTheDocument()

    // Click search
    fireEvent.click(searchBtn)

    // After search resolves and distance <= 10m, transforms to "Liste Olarak Göster"
    const listBtn = await screen.findByRole('button', { name: /Liste Olarak Göster/i })
    expect(listBtn).toBeInTheDocument()

    // Clear button appears
    const clearBtn = screen.getByRole('button', { name: /Bölge duraklarını temizle/i })
    expect(clearBtn).toBeInTheDocument()

    // Click clear button
    fireEvent.click(clearBtn)

    // Reverts back to "Bu Bölgedeki Durakları Ara" and clear button disappears
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Bu Bölgedeki Durakları Ara/i })).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: /Bölge duraklarını temizle/i })).not.toBeInTheDocument()
  })

  it('shows stale fleet outage banner, filters >15m ghost buses by default, and toggles stale positions', async () => {
    const now = Date.now()
    const freshTs = new Date(now - 3 * 60_000).toISOString()
    const ghostTs = new Date(now - 40 * 60_000).toISOString()

    vi.mocked(api.fleet.meta).mockResolvedValueOnce({
      bus_count: 2,
      updated_at: ghostTs,
      is_full_snapshot: true,
      age_seconds: 2400,
      stale: true,
    })
    vi.mocked(api.fleet.all).mockResolvedValueOnce([
      {
        kapino: 'C-LIVE',
        plate: '34 HO 1001',
        latitude: 41.04,
        longitude: 29.01,
        speed: 25,
        operator: null,
        last_seen: freshTs,
        route_code: '500T',
        route_name: '500T',
        direction: 'LEVENT',
        direction_letter: 'G',
        nearest_stop: null,
        stop_sequence: 5,
        has_bicycle_rack: true,
      },
      {
        kapino: 'C-GHOST',
        plate: '34 HO 9999',
        latitude: 41.05,
        longitude: 29.02,
        speed: 0,
        operator: null,
        last_seen: ghostTs,
        route_code: '15F',
        route_name: '15F',
        direction: 'KADIKÖY',
        direction_letter: 'D',
        nearest_stop: null,
        stop_sequence: 1,
      },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByTestId('stale-fleet-banner')).toBeInTheDocument()
    await waitFor(() => {
      expect(lastCanvasBuses.map((b) => b.kapino)).toEqual(['C-LIVE'])
    })

    const toggleBtn = screen.getByRole('button', { name: /Eski konumları da göster/i })
    fireEvent.click(toggleBtn)

    await waitFor(() => {
      expect(lastCanvasBuses.map((b) => b.kapino)).toEqual(['C-LIVE', 'C-GHOST'])
    })
    expect(screen.getByRole('button', { name: /Eski konumları gizle/i })).toBeInTheDocument()

    // Select C-LIVE and verify bicycle amenity renders
    vi.mocked(api.fleet.detail).mockResolvedValueOnce({
      kapino: 'C-LIVE',
      plate: '34 HO 1001',
      latitude: 41.04,
      longitude: 29.01,
      speed: 25,
      operator: null,
      last_seen: freshTs,
      route_code: '500T',
      route_name: '500T',
      direction: 'LEVENT',
      direction_letter: 'G',
      nearest_stop: null,
      stop_sequence: 5,
      has_bicycle_rack: true,
      resolved_route_code: '500T',
      route_is_live: true,
      route_stops: [],
    })
    lastOnBusClick?.('C-LIVE')
    expect(await screen.findByText(/🚲/)).toBeInTheDocument()
    expect(screen.getByText(/Bisiklet/i)).toBeInTheDocument()
  })

  it('applies the 15-minute stale ghost filter to selected-route routeBusMap vehicles during fleet outages', async () => {
    const now = Date.now()
    const freshTs = new Date(now - 2 * 60_000).toISOString()
    const ghostTs = new Date(now - 45 * 60_000).toISOString()

    vi.mocked(api.fleet.meta).mockResolvedValue({
      bus_count: 0,
      updated_at: ghostTs,
      is_full_snapshot: true,
      age_seconds: 2700,
      stale: true,
    })
    vi.mocked(api.fleet.all).mockResolvedValue([])
    vi.mocked(api.routes.search).mockResolvedValue([{ hat_kodu: '500T', name: 'TUZLA - CEVİZLİBAĞ' }])
    vi.mocked(api.routes.buses).mockResolvedValue([
      {
        kapino: 'R-FRESH',
        plate: '34 AA 001',
        latitude: 41.04,
        longitude: 29.01,
        speed: 30,
        operator: null,
        last_seen: freshTs,
        route_code: '500T',
        route_name: '500T',
        direction: 'CEVİZLİBAĞ',
        direction_letter: 'G',
        nearest_stop: null,
        stop_sequence: 3,
      },
      {
        kapino: 'R-STALE',
        plate: '34 AA 999',
        latitude: 41.05,
        longitude: 29.02,
        speed: 0,
        operator: null,
        last_seen: ghostTs,
        route_code: '500T',
        route_name: '500T',
        direction: 'TUZLA',
        direction_letter: 'D',
        nearest_stop: null,
        stop_sequence: 1,
      },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByTestId('stale-fleet-banner')).toBeInTheDocument()

    // Select route 500T via MapSearchPanel
    const input = screen.getByRole('textbox')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '500T' } })
    fireEvent.click(await screen.findByText('TUZLA - CEVİZLİBAĞ'))

    await waitFor(() => {
      expect(lastCanvasBuses.map((b) => b.kapino)).toEqual(['R-FRESH'])
    })

    // Toggling stale positions on reveals R-STALE as well
    fireEvent.click(screen.getByRole('button', { name: /Eski konumları da göster/i }))
    await waitFor(() => {
      expect(lastCanvasBuses.map((b) => b.kapino)).toEqual(['R-FRESH', 'R-STALE'])
    })
  })

  it('restores ?bus= selection, uses sessionStorage arac token first, renders rich mission/operator/DEPAR/5-chip parity, and supports minimize mode', async () => {
    const freshTs = new Date(Date.now() - 60_000).toISOString()
    saveAracSession({ sessionId: 'A-003', sessionKey: '{"ASP.NET_SessionId":"sess"}' }, 'A-003')

    vi.mocked(api.fleet.detail).mockResolvedValueOnce({
      kapino: 'A-003',
      plate: '34HO1002',
      latitude: 41.04,
      longitude: 29.01,
      speed: 25,
      operator: 'İETT',
      last_seen: freshTs,
      route_code: '22',
      route_variant: '22_D_D1234',
      route_name: 'KABATAŞ - İSTİNYE DEREİÇİ',
      direction: 'KABATAŞ',
      direction_letter: 'D',
      nearest_stop: 'BEŞİKTAŞ',
      stop_sequence: 9,
      resolved_route_code: '22',
      route_is_live: true,
      route_stops: [],
    })
    vi.mocked(api.arac.detail).mockResolvedValueOnce({
      profile: {
        kapino: 'A-003',
        plate: '34 HO 1002',
        latitude: 41.04,
        longitude: 29.01,
        speed: 25,
        operator: 'İETT',
        operator_name: 'İstanbul Halk Ulaşım',
        vehicle_brand: 'Otokar',
        model_year: 2023,
        full_capacity: 102,
        has_usb: true,
        has_wifi: false,
        is_air_conditioned: true,
        accessible: true,
        has_bicycle_rack: false,
        last_seen: freshTs,
        route_code: '22',
        route_name: null,
        direction: null,
        direction_letter: 'D',
        nearest_stop: null,
        stop_sequence: 9,
      },
      missions: {
        kapino: 'A-003',
        summary: { mission_count: 5, completed_count: 4, pending_count: 1, distinct_line_codes: ['22'] },
        missions: [{ line_code: '22', first_stop: 'İSTİNYE DEREİÇİ', departure_time: '15:10', state: 'B' }],
      },
    })
    vi.mocked(api.routes.metadata).mockResolvedValueOnce([
      {
        hat_kodu: '22',
        direction_name: 'İSTİNYE DEREİÇİ - KABATAŞ',
        full_name: 'İSTİNYE DEREİÇİ - KABATAŞ Dönüş',
        variant_code: '22_D_D0',
        direction: 1,
        depar_no: 0,
      },
    ])

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/map?bus=A-003']}>
          <MapPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    // Restores A-003 directly from ?bus= and uses sessionStorage api.arac.detail instead of autoDetail
    expect(await screen.findByTestId('map-bus-card')).toBeInTheDocument()
    await waitFor(() => {
      expect(api.arac.detail).toHaveBeenCalledTimes(1)
    })
    expect(api.arac.autoDetail).not.toHaveBeenCalled()

    // Parity: directional ">" title, DEPAR badge, Operator/Model/Mission summary, Capacity, 5 uniform amenity chips
    expect(await screen.findByTestId('map-bus-title')).toHaveTextContent('İSTİNYE DEREİÇİ > KABATAŞ')
    expect(screen.getByTestId('map-depar-badge')).toHaveTextContent('Depar · D1234')
    const profileBox = screen.getByTestId('map-bus-profile-missions')
    expect(profileBox).toHaveTextContent('İstanbul Halk Ulaşım')
    expect(profileBox).toHaveTextContent('Otokar 2023')
    expect(profileBox).toHaveTextContent('5 sefer, 4 tamamlandı')
    expect(profileBox).toHaveTextContent('15:10')
    expect(screen.getByText('102 Kişi')).toBeInTheDocument()
    expect(screen.getByTestId('amenity-icons').querySelectorAll('[data-amenity]')).toHaveLength(5)

    // Minimize card -> compact bar, then expand back
    const minBtn = screen.getByTestId('map-bus-minimize-btn')
    fireEvent.click(minBtn)
    const slimBar = await screen.findByTestId('map-bus-card-minimized')
    expect(slimBar).toHaveTextContent('34 HO 1002')
    expect(slimBar).toHaveTextContent('A-003')
    expect(slimBar).toHaveTextContent('25 km/h')
    expect(screen.queryByTestId('map-bus-profile-missions')).toBeNull()

    fireEvent.click(screen.getByTestId('map-bus-minimize-btn'))
    expect(await screen.findByTestId('map-bus-profile-missions')).toBeInTheDocument()
    // Madde 20: Null last_stop_passed_at omits SON GEÇİLEN DURAK row completely (no misleading stop name)
    expect(screen.queryByTestId('map-bus-last-stop')).toBeNull()
    expect(screen.getByTestId('map-bus-card')).not.toHaveTextContent('BEŞİKTAŞ')
    expect(screen.queryByTestId('map-stop-pass-stale-note')).toBeNull()
    // Madde 23: map-bus-title supports multiline wrapping
    expect(screen.getByTestId('map-bus-title').className).toContain('whitespace-normal')
    expect(screen.getByTestId('map-bus-title').className).not.toContain('truncate')
  })

  it('uses one-shot return token on Daha Fazla Detay, gates VERİ KAYNAĞI behind dev mode, and navigates on DEPAR click (Madde 20, 21, 24)', async () => {
    const freshTs = new Date(Date.now() - 30_000).toISOString()
    vi.mocked(api.fleet.all).mockResolvedValue([
      {
        kapino: 'M-500',
        plate: '34 HO 500',
        latitude: 41.04,
        longitude: 29.01,
        speed: 35,
        operator: null,
        last_seen: freshTs,
        route_code: '15TY',
        route_variant: '15TY_D_D2886',
        route_name: 'TOKATKÖY - ÜMRANİYE',
        direction: 'ÜMRANİYE',
        direction_letter: 'D',
        nearest_stop: null,
        stop_sequence: 5,
        last_stop_passed_at: '13:04:00',
        last_stop_passed_age_s: 120,
        last_stop_name: 'KAVACIK',
      },
    ])
    vi.mocked(api.fleet.detail).mockResolvedValue({
      kapino: 'M-500',
      plate: '34 HO 500',
      latitude: 41.04,
      longitude: 29.01,
      speed: 35,
      operator: null,
      last_seen: freshTs,
      route_code: '15TY',
      route_variant: '15TY_D_D2886',
      route_name: 'TOKATKÖY - ÜMRANİYE',
      direction: 'ÜMRANİYE',
      direction_letter: 'D',
      nearest_stop: null,
      stop_sequence: 5,
      last_stop_passed_at: '13:04:00',
      last_stop_passed_age_s: 120,
      last_stop_name: 'KAVACIK',
      resolved_route_code: '15TY',
      route_is_live: true,
      route_stops: [],
    })

    function LocationSpy() {
      const loc = useLocation()
      return <output data-testid="map-loc-spy">{loc.pathname}{loc.search}</output>
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/map']}>
          <LocationSpy />
          <Routes>
            <Route path="/map" element={<MapPage />} />
            <Route path="/routes/:hatKodu" element={<div data-testid="map-route-dest" />} />
            <Route path="/arac/bus/:kapino" element={<div data-testid="map-arac-dest" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(lastOnBusClick).toBeTruthy()
    })
    lastOnBusClick?.('M-500')

    expect(await screen.findByTestId('map-bus-card')).toBeInTheDocument()
    // Zero URL churn & NO sticky selectedKapino in iett:map-view-state
    expect(screen.getByTestId('map-loc-spy')).toHaveTextContent('/map')
    const saved = JSON.parse(sessionStorage.getItem('iett:map-view-state') || '{}')
    expect(saved.selectedKapino).toBeUndefined()
    expect(screen.getByTestId('map-bus-last-stop')).toHaveTextContent('KAVACIK (#5)')

    // Madde 20: VERİ KAYNAĞI hidden by default (grid-cols-2 when full_capacity is null), visible in dev mode (grid-cols-3)
    expect(screen.getByTestId('map-bus-telemetry-grid').className).toContain('grid-cols-2')
    expect(screen.queryByTestId('map-bus-source')).toBeNull()
    setDevDiagnosticsEnabled(true)
    expect(await screen.findByTestId('map-bus-source')).toHaveTextContent('Canlı Filo')
    expect(screen.getByTestId('map-bus-telemetry-grid').className).toContain('grid-cols-3')

    // Clicking Daha Fazla Detay saves one-shot token
    fireEvent.click(screen.getByRole('button', { name: /Daha Fazla Detay/i }))
    expect(await screen.findByTestId('map-arac-dest')).toBeInTheDocument()
    expect(sessionStorage.getItem('iett:arac-return-bus')).toContain('M-500')
    unmount()

    // Returning to /map restores M-500 ONCE and immediately consumes the token
    const qcReturn = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={qcReturn}>
        <MemoryRouter initialEntries={['/map']}>
          <LocationSpy />
          <Routes>
            <Route path="/map" element={<MapPage />} />
            <Route path="/routes/:hatKodu" element={<div data-testid="map-route-dest" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByTestId('map-bus-card')).toHaveTextContent('M-500')
    expect(sessionStorage.getItem('iett:arac-return-bus')).toBeNull()

    // Clicking DEPAR navigates to RoutePage Stops tab for that Depar variant
    fireEvent.click(screen.getByTestId('map-depar-badge'))
    expect(await screen.findByTestId('map-route-dest')).toBeInTheDocument()
    expect(screen.getByTestId('map-loc-spy')).toHaveTextContent(
      '/routes/15TY?tab=stops&variant=15TY_D_D2886&dir=D',
    )
  })

  it('syncs selectedKapino on same-path ?bus= query updates and clears when ?bus= is removed (HIGH #1)', async () => {
    const freshTs = new Date(Date.now() - 30_000).toISOString()
    vi.mocked(api.fleet.detail).mockImplementation(async (kapino: string) => ({
      kapino,
      plate: kapino === 'A-001' ? '34AA001' : '34BB002',
      latitude: 41.04,
      longitude: 29.01,
      speed: 30,
      operator: null,
      last_seen: freshTs,
      route_code: '500T',
      route_name: 'TUZLA - CEVİZLİBAĞ',
      direction: 'CEVİZLİBAĞ',
      direction_letter: 'G',
      nearest_stop: null,
      stop_sequence: 4,
      resolved_route_code: '500T',
      route_is_live: true,
      route_stops: [],
    }))

    let navFn!: ReturnType<typeof useNavigate>
    function NavGrabber() {
      const nav = useNavigate()
      useEffect(() => { navFn = nav }, [nav])
      return null
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/map?bus=A-001']}>
          <NavGrabber />
          <Routes>
            <Route path="/map" element={<MapPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByTestId('map-bus-card')).toHaveTextContent('A-001')

    // Same-path ?bus= switch A-001 -> B-002
    fireEvent.click(document.body)
    navFn('/map?bus=B-002', { replace: true })
    await waitFor(() => {
      expect(screen.getByTestId('map-bus-card')).toHaveTextContent('B-002')
    })

    // Same-path ?bus= removal -> closes bus card
    navFn('/map', { replace: true })
    await waitFor(() => {
      expect(screen.queryByTestId('map-bus-card')).toBeNull()
    })
  })

  it('restores saved return-token bus cleanly under React.StrictMode and clears token (MEDIUM #1)', async () => {
    const freshTs = new Date(Date.now() - 30_000).toISOString()
    vi.mocked(api.fleet.detail).mockResolvedValue({
      kapino: 'M-500',
      plate: '34 HO 500',
      latitude: 41.04,
      longitude: 29.01,
      speed: 35,
      operator: null,
      last_seen: freshTs,
      route_code: '15TY',
      route_name: 'TOKATKÖY - ÜMRANİYE',
      direction: 'ÜMRANİYE',
      direction_letter: 'D',
      nearest_stop: null,
      stop_sequence: 5,
      resolved_route_code: '15TY',
      route_is_live: true,
      route_stops: [],
    })

    saveAracReturnBus('/map', 'M-500')
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/map']}>
            <Routes>
              <Route path="/map" element={<MapPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>,
    )

    expect(await screen.findByTestId('map-bus-card')).toHaveTextContent('M-500')
    expect(sessionStorage.getItem('iett:arac-return-bus')).toBeNull()
  })

  it('renders neutral ANA HAT badge and Dev Mode stop-pass diagnostic reason on MapPage (Madde 27 & 28)', async () => {
    const freshTs = new Date(Date.now() - 30_000).toISOString()
    vi.mocked(api.fleet.detail).mockResolvedValue({
      kapino: 'M-4013',
      plate: '34 HO 4013',
      latitude: 41.04,
      longitude: 29.01,
      speed: 25,
      operator: null,
      last_seen: freshTs,
      route_code: '15KB',
      route_variant: '15KB_G_D4013',
      is_true_depar: false,
      route_name: 'KAVACIK - KADIKÖY',
      direction: 'KADIKÖY',
      direction_letter: 'G',
      nearest_stop: null,
      stop_sequence: 4,
      last_stop_name: 'KAVACIK',
      last_stop_passed_at: null,
      resolved_route_code: '15KB',
      route_is_live: true,
      route_stops: [],
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/map?bus=M-4013']}>
          <Routes>
            <Route path="/map" element={<MapPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByTestId('map-bus-card')).toHaveTextContent('M-4013')
    // Normal mode: hides canonical-equivalent badge and hides SON GEÇİLEN DURAK when timestamp is null
    expect(screen.queryByTestId('map-depar-badge')).toBeNull()
    expect(screen.queryByTestId('map-main-variant-badge')).toBeNull()
    expect(screen.queryByTestId('map-bus-last-stop')).toBeNull()

    // Dev mode: shows neutral ANA HAT · D4013 badge + GECISZAMANI=null diagnostic reason
    setDevDiagnosticsEnabled(true)
    const mainBadge = await screen.findByTestId('map-main-variant-badge')
    expect(mainBadge).toHaveTextContent('Ana Hat · D4013')
    expect(mainBadge.className).toContain('bg-surface-muted/70')
    expect(mainBadge.className).toContain('before:-inset-y-2.5')
    expect(mainBadge.className).toContain('before:-left-2')
    expect(mainBadge.className).toContain('before:-right-1')
    expect(mainBadge.className).not.toContain('before:-inset-x-2')
    expect(mainBadge.closest('div.flex-1')?.className).toContain('overflow-hidden')
    expect(screen.queryByTestId('map-depar-badge')).toBeNull()
    expect(screen.getByTestId('map-dev-stop-pass-reason')).toHaveTextContent('GECISZAMANI=null · ham: KAVACIK (#4)')
  })

  it('hides SON GEÇİLEN DURAK in Normal Mode when route_is_live is false and shows not-live reason in Dev Mode (MEDIUM #2)', async () => {
    const freshTs = new Date(Date.now() - 20_000).toISOString()
    vi.mocked(api.fleet.detail).mockResolvedValue({
      kapino: 'M-777',
      plate: '34 HO 777',
      latitude: 41.04,
      longitude: 29.01,
      speed: 0,
      operator: null,
      last_seen: freshTs,
      route_code: '15TY',
      route_name: 'TOKATKÖY - ÜMRANİYE',
      direction: 'ÜMRANİYE',
      direction_letter: 'D',
      nearest_stop: null,
      stop_sequence: 5,
      last_stop_name: 'KAVACIK',
      last_stop_passed_at: '11:30:00',
      last_stop_passed_age_s: 2400,
      last_stop_distance_m: 6000,
      next_stop_segment_m: 450,
      resolved_route_code: '15TY',
      route_is_live: false,
      route_stops: [],
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/map?bus=M-777']}>
          <Routes>
            <Route path="/map" element={<MapPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByTestId('map-bus-card')).toHaveTextContent('M-777')
    // Normal mode: hides historical stop-pass telemetry when route_is_live is false
    expect(screen.queryByTestId('map-bus-last-stop')).toBeNull()
    expect(screen.queryByTestId('map-stop-pass-stale-note')).toBeNull()

    // Dev mode: shows exact route_is_live=false diagnostic reason without stale warning
    setDevDiagnosticsEnabled(true)
    expect(await screen.findByTestId('map-dev-stop-pass-reason')).toHaveTextContent(
      'aktif seferde değil (route_is_live=false)',
    )
    expect(screen.queryByTestId('map-stop-pass-stale-note')).toBeNull()
  })
})
