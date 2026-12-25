import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import SearchBar from '../SearchBar'
import { api, type RouteSearchResult, type StopSearchResult } from '@/api/client'
import { getRecent } from '@/hooks/useRecentSearches'

const mockRoutes: RouteSearchResult[] = [
  { hat_kodu: '500T', name: 'TUZLA - CEVİZLİBAĞ' },
  { hat_kodu: '19F', name: 'YEDİTEPE - KADIKÖY' },
]

const mockStops: StopSearchResult[] = [
  { dcode: '220602', name: 'AHMET MİTHAT EFENDİ', path: null, direction: 'KADIKÖY' },
  { dcode: '301341', name: 'KADIKÖY İSKELE', path: null, direction: null },
]

function renderSearchBar(props: { placeholder?: string; autoFocus?: boolean } = {}) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<SearchBar {...props} />} />
        <Route path="/routes/:code" element={<div data-testid="route-dest">Route Page</div>} />
        <Route path="/stops/:dcode" element={<div data-testid="stop-dest">Stop Page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('SearchBar Component', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.spyOn(api.routes, 'search').mockResolvedValue(mockRoutes)
    vi.spyOn(api.stops, 'search').mockResolvedValue(mockStops)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('renders input with default or custom placeholder and honors autoFocus', () => {
    renderSearchBar({ placeholder: 'Özel yer tutucu...', autoFocus: true })
    const input = screen.getByPlaceholderText('Özel yer tutucu...')
    expect(input).toBeInTheDocument()
    expect(input).toHaveFocus()
  })

  it('uses 700ms debounce for 1-char queries and only searches routes', async () => {
    renderSearchBar()
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: 'a' } })

    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(api.routes.search).not.toHaveBeenCalled()
    expect(api.stops.search).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250)
    })
    expect(api.routes.search).toHaveBeenCalledWith('a', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(api.stops.search).not.toHaveBeenCalled()
    expect(screen.getByText('500T')).toBeInTheDocument()
  })

  it('uses 300ms debounce for 2-3 char queries and 150ms debounce for 4+ char queries', async () => {
    renderSearchBar()
    const input = screen.getByRole('searchbox')

    fireEvent.change(input, { target: { value: '19F' } })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(api.routes.search).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(110)
    })
    expect(api.routes.search).toHaveBeenCalledTimes(1)
    expect(api.stops.search).toHaveBeenCalledTimes(1)

    vi.clearAllMocks()
    fireEvent.change(input, { target: { value: 'kadikoy' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(160)
    })
    expect(api.routes.search).toHaveBeenCalledTimes(1)
    expect(api.stops.search).toHaveBeenCalledTimes(1)
  })

  it('shows direct stop shortcut for pure 4+ digit numeric input without calling API and navigates on click', () => {
    renderSearchBar()
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: '220602' } })

    expect(screen.getByText('#220602')).toBeInTheDocument()
    expect(api.routes.search).not.toHaveBeenCalled()
    expect(api.stops.search).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('#220602'))
    expect(screen.getByTestId('stop-dest')).toBeInTheDocument()
    expect(getRecent()).toEqual([
      expect.objectContaining({ kind: 'stop', code: '220602' }),
    ])
  })

  it('runs instant search on Enter keydown and form submit, and clears dropdown on empty input', async () => {
    renderSearchBar()
    const input = screen.getByRole('searchbox')

    // Empty Enter does nothing
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(api.routes.search).not.toHaveBeenCalled()

    // Text + Enter runs search immediately without waiting for debounce
    fireEvent.change(input, { target: { value: '500T' } })
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
      await Promise.resolve()
    })
    expect(api.routes.search).toHaveBeenCalledWith('500T', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(screen.getByText('500T')).toBeInTheDocument()

    // Clearing input closes dropdown and cancels timers
    fireEvent.change(input, { target: { value: '   ' } })
    expect(screen.queryByRole('list')).not.toBeInTheDocument()

    // Form submit with 4+ digits triggers stop-direct immediately
    fireEvent.change(input, { target: { value: '301341' } })
    fireEvent.submit(input.closest('form')!)
    expect(screen.getByText('#301341')).toBeInTheDocument()
  })

  it('orders routes first and stops second, and navigates + saves recent on route/stop selection', async () => {
    vi.useRealTimers()
    renderSearchBar()
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: 'kadikoy' } })

    await waitFor(() => {
      expect(screen.getByText('500T')).toBeInTheDocument()
      expect(screen.getByText('AHMET MİTHAT EFENDİ')).toBeInTheDocument()
      expect(screen.getByText(/🧭 KADIKÖY/)).toBeInTheDocument()
      expect(screen.getByText('KADIKÖY İSKELE')).toBeInTheDocument()
    })

    // Click route item
    fireEvent.click(screen.getByText('500T'))
    expect(screen.getByTestId('route-dest')).toBeInTheDocument()
    expect(getRecent()[0]).toMatchObject({ kind: 'route', code: '500T', name: 'TUZLA - CEVİZLİBAĞ' })
  })

  it('navigates and records stop recent when selecting a stop result', async () => {
    vi.useRealTimers()
    renderSearchBar()
    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: 'ahmet' } })

    await waitFor(() => {
      expect(screen.getByText('AHMET MİTHAT EFENDİ')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('AHMET MİTHAT EFENDİ'))
    expect(screen.getByTestId('stop-dest')).toBeInTheDocument()
    expect(getRecent()[0]).toMatchObject({
      kind: 'stop',
      code: '220602',
      name: 'AHMET MİTHAT EFENDİ',
      direction: 'KADIKÖY',
    })
  })

  it('handles partial API rejection, empty results, generic errors, AbortError, and blur close', async () => {
    // Partial failure: stops rejects, routes succeeds
    vi.spyOn(api.stops, 'search').mockRejectedValueOnce(new Error('Stops down'))
    renderSearchBar()
    const input = screen.getByRole('searchbox')

    fireEvent.change(input, { target: { value: '500T' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(screen.getByText('500T')).toBeInTheDocument()

    // Blur closes dropdown after 150ms
    fireEvent.blur(input)
    act(() => {
      vi.advanceTimersByTime(160)
    })
    expect(screen.queryByRole('list')).not.toBeInTheDocument()

    // Empty results keep dropdown closed
    vi.spyOn(api.routes, 'search').mockResolvedValueOnce([])
    vi.spyOn(api.stops, 'search').mockResolvedValueOnce([])
    fireEvent.change(input, { target: { value: 'zzzzz' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(screen.queryByRole('list')).not.toBeInTheDocument()

    // 1-char search error clears results gracefully
    vi.spyOn(api.routes, 'search').mockRejectedValueOnce(new Error('500'))
    fireEvent.change(input, { target: { value: 'x' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })
    expect(screen.queryByRole('list')).not.toBeInTheDocument()

    // 1-char search AbortError returns quietly
    const abortErr = new Error('Aborted')
    abortErr.name = 'AbortError'
    vi.spyOn(api.routes, 'search').mockRejectedValueOnce(abortErr)
    fireEvent.change(input, { target: { value: 'y' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(750)
    })
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('resolves pasted iett.istanbul route and stop share URLs and ignores plain text pastes', () => {
    const first = renderSearchBar()
    const input = screen.getByRole('searchbox')

    // Plain text paste does not navigate
    fireEvent.paste(input, {
      clipboardData: { getData: () => 'kadikoy durak' },
    })
    expect(screen.queryByTestId('route-dest')).not.toBeInTheDocument()
    expect(screen.queryByTestId('stop-dest')).not.toBeInTheDocument()

    // Route share URL paste navigates to /routes/:code
    fireEvent.paste(input, {
      clipboardData: { getData: () => 'https://iett.istanbul/RouteDetail?hkod=14M' },
    })
    expect(screen.getByTestId('route-dest')).toBeInTheDocument()
    expect(getRecent()[0]).toMatchObject({ kind: 'route', code: '14M' })
    first.unmount()

    // Stop share URL paste navigates to /stops/:dcode
    renderSearchBar()
    const input2 = screen.getByRole('searchbox')
    fireEvent.paste(input2, {
      clipboardData: { getData: () => 'https://iett.istanbul/StationDetail?dkod=259631' },
    })
    expect(screen.getByTestId('stop-dest')).toBeInTheDocument()
    expect(getRecent()[0]).toMatchObject({ kind: 'stop', code: '259631' })
  })
})
