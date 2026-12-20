import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import FavoritesPage from '@/pages/FavoritesPage'
import * as useFavoritesModule from '@/hooks/useFavorites'
import { useDpadNavigation } from '@/hooks/useDpadNavigation'
import { useAppBack } from '@/hooks/useAppBack'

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

function FavoritesWithDpadBack() {
  const goBack = useAppBack()
  useDpadNavigation({ onBack: goBack })
  return <FavoritesPage />
}

const realFavorites: useFavoritesModule.Favorite[] = [
  {
    kind: 'stop',
    dcode: '225652',
    name: 'KAVACIK AKTARMA',
  },
  {
    kind: 'route',
    hat_kodu: '500T',
    name: 'TUZLA - CEVİZLİBAĞ',
  },
]

describe('FavoritesPage Component', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  })

  it('renders empty state when favorites list is empty', () => {
    vi.spyOn(useFavoritesModule, 'useFavorites').mockReturnValue({
      favorites: [],
      toggle: vi.fn(),
      isFavorite: vi.fn().mockReturnValue(false),
      reorder: vi.fn(),
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <FavoritesPage />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(screen.getByText('Favorilerim')).toBeInTheDocument()
    expect(screen.getByText('Henüz favori eklemediniz')).toBeInTheDocument()
  })

  it('renders favorite stops and routes and handles removal', () => {
    const mockToggle = vi.fn()
    vi.spyOn(useFavoritesModule, 'useFavorites').mockReturnValue({
      favorites: realFavorites,
      toggle: mockToggle,
      isFavorite: vi.fn().mockReturnValue(true),
      reorder: vi.fn(),
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <FavoritesPage />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(screen.getByText('KAVACIK AKTARMA')).toBeInTheDocument()
    expect(screen.getByText('225652')).toBeInTheDocument()
    expect(screen.getByText('TUZLA - CEVİZLİBAĞ')).toBeInTheDocument()
    expect(screen.getByText('500T')).toBeInTheDocument()

    // Remove first favorite
    const removeButtons = screen.getAllByLabelText(/Favoriden kaldır|Remove/i)
    fireEvent.click(removeButtons[0])

    expect(mockToggle).toHaveBeenCalledWith(realFavorites[0])
  })

  it('lists more than 20 favorites without truncation and supports header + D-pad back navigation', () => {
    const manyFavorites: useFavoritesModule.Favorite[] = Array.from({ length: 25 }, (_, idx) =>
      idx % 2 === 0
        ? { kind: 'stop', dcode: String(400000 + idx), name: `Durak ${idx + 1}` }
        : { kind: 'route', hat_kodu: `H${idx + 1}`, name: `Hat ${idx + 1}` },
    )
    vi.spyOn(useFavoritesModule, 'useFavorites').mockReturnValue({
      favorites: manyFavorites,
      toggle: vi.fn(),
      isFavorite: vi.fn().mockReturnValue(true),
      reorder: vi.fn(),
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/', '/favorites']} initialIndex={1}>
          <Routes>
            <Route path="/" element={<div data-testid="home-marker">Home</div>} />
            <Route path="/favorites" element={<FavoritesWithDpadBack />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(screen.getByText('25 kayıtlı öğe')).toBeInTheDocument()
    expect(screen.getByText('Durak 1')).toBeInTheDocument()
    expect(screen.getByText('Durak 21')).toBeInTheDocument()
    expect(screen.getByText('Durak 25')).toBeInTheDocument()

    // D-pad ArrowDown moves focus from header back button into the favorites list
    const backBtn = screen.getByTestId('favorites-back-btn')
    const firstFavLink = screen.getByText('Durak 1').closest('a') as HTMLAnchorElement
    backBtn.getBoundingClientRect = () => rect(16, 12, 44, 44)
    firstFavLink.getBoundingClientRect = () => rect(16, 80, 220, 44)

    backBtn.focus()
    fireEvent.keyDown(backBtn, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(firstFavLink)

    // Hardware Escape / Back navigates cleanly back to Home
    fireEvent.keyDown(firstFavLink, { key: 'Escape' })
    expect(screen.getByTestId('home-marker')).toBeInTheDocument()
  })

  it('navigates back to Home when clicking the header back button', () => {
    vi.spyOn(useFavoritesModule, 'useFavorites').mockReturnValue({
      favorites: realFavorites,
      toggle: vi.fn(),
      isFavorite: vi.fn().mockReturnValue(true),
      reorder: vi.fn(),
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/', '/favorites']} initialIndex={1}>
          <Routes>
            <Route path="/" element={<div data-testid="home-marker">Home</div>} />
            <Route path="/favorites" element={<FavoritesPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )

    fireEvent.click(screen.getByTestId('favorites-back-btn'))
    expect(screen.getByTestId('home-marker')).toBeInTheDocument()
  })

  it('preserves embed board parameters on favorite links', () => {
    vi.spyOn(useFavoritesModule, 'useFavorites').mockReturnValue({
      favorites: realFavorites,
      toggle: vi.fn(),
      isFavorite: vi.fn().mockReturnValue(true),
      reorder: vi.fn(),
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/favorites?embed=1&interactive=1']}>
          <FavoritesPage />
        </MemoryRouter>
      </QueryClientProvider>
    )

    const stopLink = screen.getByText('KAVACIK AKTARMA').closest('a')
    const routeLink = screen.getByText('TUZLA - CEVİZLİBAĞ').closest('a')
    expect(stopLink).toHaveAttribute('href', '/embed/stops/225652?embed=1&interactive=1')
    expect(routeLink).toHaveAttribute('href', '/embed/routes/500T?embed=1&interactive=1')
  })
})
