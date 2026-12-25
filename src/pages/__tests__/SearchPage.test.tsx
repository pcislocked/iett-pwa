import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import SearchPage from '@/pages/SearchPage'
import { api } from '@/api/client'

vi.mock('@/api/client', () => ({
  api: {
    routes: { search: vi.fn().mockResolvedValue([]) },
    stops: { search: vi.fn().mockResolvedValue([]) },
    arac: { suggest: vi.fn().mockResolvedValue([]) },
  },
}))

function renderSearch() {
  return render(
    <MemoryRouter initialEntries={['/search']}>
      <Routes>
        <Route path="/search" element={<SearchPage />} />
        <Route path="/stops/:dcode" element={<div data-testid="stop-dest">Stop Page</div>} />
        <Route path="/routes/:hatKodu" element={<div data-testid="route-dest">Route Page</div>} />
        <Route path="/arac/bus/:kapino" element={<div data-testid="arac-dest">Arac Bus Page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('SearchPage', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(api.routes.search).mockResolvedValue([])
    vi.mocked(api.stops.search).mockResolvedValue([])
    vi.mocked(api.arac.suggest).mockResolvedValue([])
  })

  it('renders muted advanced search footnote in empty-query view and hides it when searching', () => {
    renderSearch()

    expect(
      screen.getByText(/plaka \(34 HO 1000\), kapı no \(C-233\), #durak_kodu veya iett\.istanbul/i),
    ).toBeInTheDocument()

    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: '500T' } })

    expect(
      screen.queryByText(/plaka \(34 HO 1000\), kapı no \(C-233\), #durak_kodu veya iett\.istanbul/i),
    ).toBeNull()
  })

  it('searches license plate without spaces (34ho1002) via normalized api.arac.suggest and navigates to /arac/bus/:kapino', async () => {
    vi.mocked(api.arac.suggest).mockResolvedValueOnce([
      { doorNumber: 'A-003', plate: '34 HO 1002', source: 'arac' },
    ])

    renderSearch()
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: '34ho1002' } })
    fireEvent.submit(input.closest('form')!)

    await waitFor(() => {
      expect(api.arac.suggest).toHaveBeenCalledWith('34 HO 1002', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    })

    const vehicleRow = await screen.findByTestId('search-vehicle-result')
    expect(vehicleRow).toHaveTextContent('A-003')
    expect(vehicleRow).toHaveTextContent('34 HO 1002')

    fireEvent.click(vehicleRow.closest('button')!)
    expect(await screen.findByTestId('arac-dest')).toBeInTheDocument()
  })

  it('supports kapı no queries (A-003 and C233) via api.arac.suggest', async () => {
    vi.mocked(api.arac.suggest).mockResolvedValueOnce([
      { doorNumber: 'C-233', plate: '34 TP 1234', source: 'cache' },
    ])

    renderSearch()
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: 'c233' } })
    fireEvent.submit(input.closest('form')!)

    await waitFor(() => {
      expect(api.arac.suggest).toHaveBeenCalledWith('C-233', expect.any(Object))
    })
    expect(await screen.findByTestId('search-vehicle-result')).toHaveTextContent('C-233')
  })

  it('supports #dcode stop shortcuts (#260211) and typed iett.istanbul URLs', async () => {
    renderSearch()
    const input = screen.getByRole('searchbox')

    fireEvent.change(input, { target: { value: '#260211' } })
    expect(await screen.findByText('#260211')).toBeInTheDocument()
    expect(screen.getByText('Durak sayfasına git')).toBeInTheDocument()

    // Typed iett.istanbul route URL
    fireEvent.change(input, { target: { value: 'https://iett.istanbul/RouteDetail?hkod=500T' } })
    expect(await screen.findByText('500T')).toBeInTheDocument()
    expect(screen.getByText('Hat sayfasına git')).toBeInTheDocument()
    fireEvent.submit(input.closest('form')!)
    expect(await screen.findByTestId('route-dest')).toBeInTheDocument()
  })
})
