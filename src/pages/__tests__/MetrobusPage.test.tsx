import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import MetrobusPage from '@/pages/MetrobusPage'

function StopDestination() {
  return <p>{useLocation().pathname}</p>
}

function renderCorridor(entry = '/metrobus') {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/metrobus" element={<MetrobusPage />} />
          <Route path="/stops/:dcode" element={<StopDestination />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Metrobüs corridor', () => {
  afterEach(() => vi.restoreAllMocks())

  it('keeps timetable links out of the filters when toggling through one selected line', () => {
    renderCorridor()
    const all = screen.getByText('Tümü', { selector: 'button' })
    const line = screen.getByRole('checkbox', { name: '34AS' })
    fireEvent.click(all)
    expect(line).not.toBeChecked()
    fireEvent.click(line)
    expect(line).toBeChecked()
    expect(screen.queryByRole('link')).toBeNull()
    fireEvent.click(all)
    expect(all).toHaveAttribute('aria-pressed', 'true')
  })

  it('starts on all lines even when returning to an old 34G link', () => {
    renderCorridor('/metrobus?line=34G')
    expect(screen.getByText('Tümü', { selector: 'button' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('checkbox', { name: '34AS' })).toBeChecked()
  })

  it('shows plain route text and only fetches arrivals for the open station', async () => {
    const arrivals = vi.spyOn(api.stops, 'arrivals').mockImplementation(async (code) => ({
      headers: new Headers(),
      data: [{
        route_code: '34G', destination: code === '900331' ? 'Beylikdüzü' : 'Söğütlüçeşme',
        eta_minutes: code === '900331' ? 3 : 7, eta_raw: '', plate: null, kapino: null,
        lat: null, lon: null, speed_kmh: null, last_seen_ts: null, amenities: null,
      }],
    }))
    const detail = vi.spyOn(api.stops, 'detail')
    renderCorridor()
    fireEvent.click(screen.getByRole('checkbox', { name: '34AS' }))
    expect(arrivals).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Avcılar Merkez'))
    const station = within(screen.getByRole('group', { name: /Avcılar Merkez/ }))
    expect(station.getByText('34G · 34BZ · 34AS · 34C · 34B · 34 · 34T')).toBeInTheDocument()
    expect(station.queryByRole('link')).toBeNull()
    expect(station.getAllByRole('button')).toHaveLength(2)
    expect(arrivals.mock.calls.map(([code]) => code)).toEqual(['900331', '900332'])
    expect(detail).not.toHaveBeenCalled()
    await Promise.all([station.findByText('34G:3dk'), station.findByText('34G:7dk')])
    expect(station.getByRole('button', { name: /Beylikdüzü Yönü/ })).toHaveTextContent('34G:3dk')
    expect(station.getByRole('button', { name: /Söğütlüçeşme Yönü/ })).toHaveTextContent('34G:7dk')

    fireEvent.click(screen.getByText('Beykent'))
    expect(screen.queryByRole('group', { name: /Avcılar Merkez/ })).toBeNull()
    expect(arrivals.mock.calls.slice(2).map(([code]) => code)).toEqual(['900431', '900432'])
    fireEvent.click(screen.getByText('Beykent'))
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('only requests arrivals even with blank ku labels and cancels them on collapse', async () => {
    const arrivals = vi.spyOn(api.stops, 'arrivals').mockImplementation(() => new Promise<never>(() => {}))
    const detail = vi.spyOn(api.stops, 'detail')
    const previousLanguage = i18n.language
    await i18n.changeLanguage('ku')
    try {
      renderCorridor('/metrobus?station=2')
      expect(detail).not.toHaveBeenCalled()
      expect(arrivals).toHaveBeenCalledTimes(2)
      const signals = arrivals.mock.calls.map(([, , init]) => init?.signal)
      expect(signals.map((signal) => signal?.aborted)).toEqual([false, false])
      fireEvent.click(screen.getByText('Beykent'))
      expect(signals.map((signal) => signal?.aborted)).toEqual([true, true])
    } finally {
      cleanup()
      await i18n.changeLanguage(previousLanguage)
    }
  })

  it.each([
    ['Beylikdüzü Yönü', '900331'],
    ['Söğütlüçeşme Yönü', '900332'],
  ])('opens the correct stop for %s from a station link', (label, code) => {
    vi.spyOn(api.stops, 'arrivals').mockResolvedValue({ data: [], headers: new Headers() })
    renderCorridor('/metrobus?station=12')
    fireEvent.click(screen.getByText(label))
    expect(screen.getByText(`/stops/${code}`)).toBeInTheDocument()
  })
})
