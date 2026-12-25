import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import MapPage from '@/pages/MapPage'
import { api, type BusPosition } from '@/api/client'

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
})
