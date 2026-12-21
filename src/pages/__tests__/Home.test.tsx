import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Home, { HOME_FAVORITES_LIMIT } from '@/pages/Home'
import FavoritesPage from '@/pages/FavoritesPage'
import type { Favorite } from '@/hooks/useFavorites'

const defaultFavorites: Favorite[] = [{ kind: 'stop', dcode: '1234', name: 'Fav Stop' }]
let mockFavorites: Favorite[] = defaultFavorites

vi.mock('@/hooks/useUserPrefs', () => ({
  useUserPrefs: () => ({
    prefs: {
      pinnedStops: [{ dcode: '1234', nick: 'Test Stop', order: 0 }],
      gpsConsent: 'pending',
    },
    setGpsConsent: vi.fn(),
  }),
  PINNED_STOPS_MAX: 5
}))
vi.mock('@/hooks/useFavorites', () => ({
  useFavorites: () => ({
    favorites: mockFavorites,
    toggle: vi.fn(),
    isFavorite: vi.fn(),
    reorder: vi.fn(),
  })
}))
vi.mock('@/hooks/useRecentSearches', () => ({
  getRecent: () => [{ kind: 'route', code: '15TY', name: '15TY', timestamp: 1234 }]
}))
vi.mock('@/api/client', () => ({
  api: {
    stops: {
      nearby: vi.fn().mockResolvedValue([]),
      detail: vi.fn().mockResolvedValue({ dcode: '1234', name: 'Test Stop', latitude: null, longitude: null }),
      arrivals: vi.fn().mockResolvedValue({ data: [], headers: new Headers() }),
    },
    routes: {
      scheduleLite: vi.fn().mockResolvedValue([]),
      metadata: vi.fn().mockResolvedValue([]),
    },
    notices: {
      global: vi.fn().mockResolvedValue([]),
      official: vi.fn().mockResolvedValue({
        page: 0,
        total_items: 2,
        items: [
          {
            id: '3344',
            title: 'E59 Numaralı Hattımız Hakkında',
            date: new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }),
            url: 'https://iett.istanbul/Announcement/Detail/3344',
          },
          {
            id: '3343',
            title: '29 Ekim Cumhuriyet Bayramında İETT Seferleri',
            date: new Date(Date.now() - 24 * 60 * 60 * 1000).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }),
            url: 'https://iett.istanbul/Announcement/Detail/3343',
          },
        ],
      }),
    },
  },
}))

describe('Home', () => {
  beforeEach(() => {
    mockFavorites = defaultFavorites
  })
  it('renders correctly with data', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expect(screen.getByText('Sabitlenmiş Duraklar')).toBeInTheDocument()
    const metrobus = screen.getByRole('link', { name: /^Metrobüs/ })
    expect(metrobus).toHaveAttribute('href', '/metrobus')
    expect(metrobus).toHaveTextContent('Metrobüs durakları ve sefer sıklıkları')
    expect(metrobus.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument()
    expect(metrobus).not.toHaveAccessibleName(/^34 /)
  })

  it('renders multiple active official announcements with İETT badge within 72h window', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>
    )

    // Wait for official announcements to be rendered
    expect(await screen.findByText('E59 Numaralı Hattımız Hakkında')).toBeInTheDocument()
    expect(await screen.findByText('29 Ekim Cumhuriyet Bayramında İETT Seferleri')).toBeInTheDocument()

    // Both announcements display the "İETT" badge
    const badges = screen.getAllByText('İETT')
    expect(badges.length).toBeGreaterThanOrEqual(2)
  })

  it('caps Home favorites at 20 and navigates to /favorites with all favorites via "Tüm Favoriler"', () => {
    mockFavorites = Array.from({ length: 25 }, (_, i): Favorite =>
      i % 2 === 0
        ? { kind: 'stop', dcode: String(300000 + i), name: `Favori Durak ${i + 1}` }
        : { kind: 'route', hat_kodu: `R${i + 1}`, name: `Favori Hat ${i + 1}` },
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/favorites" element={<FavoritesPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(HOME_FAVORITES_LIMIT).toBe(10)
    expect(screen.getByText('Favori Durak 1')).toBeInTheDocument()
    expect(screen.getByText('Favori Hat 10')).toBeInTheDocument()
    expect(screen.queryByText('Favori Durak 11')).not.toBeInTheDocument()
    expect(screen.queryByText('Favori Durak 25')).not.toBeInTheDocument()

    const headerLink = screen.getByTestId('home-favorites-header-link')
    expect(headerLink).toHaveAttribute('href', '/favorites')
    expect(headerLink).toHaveTextContent('Tüm Favoriler →')

    const overflowLink = screen.getByTestId('home-all-favorites-link')
    expect(overflowLink).toHaveAttribute('href', '/favorites')
    expect(overflowLink).toHaveTextContent('Tüm Favorileri Aç')
    expect(overflowLink).toHaveTextContent('+15 daha · 25 favori')

    fireEvent.click(overflowLink)
    expect(screen.getByText('Favorilerim')).toBeInTheDocument()
    expect(screen.getByText('Favori Durak 11')).toBeInTheDocument()
    expect(screen.getByText('Favori Durak 25')).toBeInTheDocument()
  })

  it('does not show the overflow link when there are 10 or fewer favorites', () => {
    mockFavorites = Array.from({ length: 10 }, (_, i): Favorite => ({
      kind: 'stop',
      dcode: String(310000 + i),
      name: `Favori Durak ${i + 1}`,
    }))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/']}>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(screen.getByText('Favori Durak 10')).toBeInTheDocument()
    expect(screen.getByTestId('home-favorites-header-link')).toHaveAttribute('href', '/favorites')
    expect(screen.queryByTestId('home-all-favorites-link')).not.toBeInTheDocument()
  })
})
