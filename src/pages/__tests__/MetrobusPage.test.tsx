import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { METROBUS_LINES, METROBUS_STATIONS } from '@/data/metrobusCorridor'
import MetrobusPage from '@/pages/MetrobusPage'

function Destination() {
  return <p>{useLocation().pathname}</p>
}

function renderCorridor(entry = '/metrobus') {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/metrobus" element={<MetrobusPage />} />
          <Route path="/stops/:dcode" element={<Destination />} />
          <Route path="/routes/:code" element={<Destination />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Metrobüs corridor', () => {
  beforeEach(() => {
    const names: Record<number, string> = {
      1: 'B.SONDURAK', 2: 'Beykent', 12: 'Avcılar Merkez', 38: '15 TEMMUZ ŞEHİTLER KÖPRÜSÜ', 44: 'SÖĞÜTLÜÇEŞME',
    }
    vi.spyOn(api.routes, 'stops').mockResolvedValue(METROBUS_STATIONS.map(({ index, platformCodes }) => ({
      route_code: '34G_G_D0', direction: 'G', sequence: index, stop_code: platformCodes[1],
      stop_name: names[index] ?? `Durak ${index}`, latitude: 41, longitude: 29, district: null,
    })))
  })
  afterEach(() => vi.restoreAllMocks())

  it('loads names once from 34G, including the complete name of the bridge stop', async () => {
    renderCorridor()
    expect(await screen.findByText('15 TEMMUZ ŞEHİTLER KÖPRÜSÜ')).toBeInTheDocument()
    expect(api.routes.stops).toHaveBeenCalledTimes(1)
    expect(api.routes.stops).toHaveBeenCalledWith('34G', expect.objectContaining({ signal: expect.anything() }))
  })

  it('keeps platforms available by code and retries a failed stop lookup', async () => {
    vi.mocked(api.routes.stops).mockRejectedValueOnce(new Error('offline'))
    renderCorridor()
    expect(await screen.findByText('900071 / 900072')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Tekrar Dene', { selector: 'button' }))
    expect(await screen.findByText('15 TEMMUZ ŞEHİTLER KÖPRÜSÜ')).toBeInTheDocument()
    expect(screen.queryByText('900071 / 900072')).toBeNull()
  })

  it('lists every route on the fourth tab independently of stop filters and timetable data', async () => {
    const summary = vi.spyOn(api.metrobus, 'summary')
    renderCorridor()
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual([
      'Duraklar', 'Sefer Sıklığı', 'Duyurular', 'Hatlar',
    ])
    expect(screen.getByRole('tab', { name: 'Duraklar' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('checkbox', { name: '34AS' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Hatlar' }))
    expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(
      METROBUS_LINES.map(line => `/routes/${line.code}`),
    )
    expect(summary).not.toHaveBeenCalled()
    const row = await screen.findByRole('link', { name: /34AS Avcılar Merkez ↔ SÖĞÜTLÜÇEŞME/ })
    fireEvent.click(row)
    expect(screen.getByText('/routes/34AS')).toBeInTheDocument()
  }, 15_000)

  it('still expands frequency windows into direct route links', async () => {
    vi.spyOn(api.metrobus, 'summary').mockResolvedValue({
      day_type: 'H', generated_at: '', server_time: '', lines: [], announcements: [],
      regimes: [{
        id: 'night', label: 'Gece işletmesi', start_time: '01:00', end_time: '05:00',
        active_lines: ['34G'], is_active_now: false, is_night: true,
        min_interval_min: 4, max_interval_min: 8,
        line_frequencies: [{ route_code: '34G', min_interval_min: 4, max_interval_min: 8, trip_count: 40 }],
      }],
    })
    renderCorridor('/metrobus?tab=frequency')
    fireEvent.click(await screen.findByRole('button', { name: /Gece İşletmesi/ }))
    const link = screen.getByRole('link', { name: /34G/ })
    expect(link).toHaveTextContent('4–8 dk')
    expect(link).toHaveAttribute('href', '/routes/34G')
  })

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
    fireEvent.click(await screen.findByText('Avcılar Merkez'))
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
      await screen.findByText('Beykent')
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

  it('uses tightened wide-screen corridor width across header, bridge, and station grid-cols-10 containers', async () => {
    renderCorridor()
    await screen.findByText('15 TEMMUZ ŞEHİTLER KÖPRÜSÜ')
    const grids = Array.from(document.querySelectorAll('.grid-cols-10'))
    // 1 sticky header + 1 bridge viaduct row + 44 station rows = 46 containers
    expect(grids.length).toBe(METROBUS_STATIONS.length + 2)
    for (const grid of grids) {
      expect(grid.className).toContain('w-[64%]')
      expect(grid.className).toContain('max-w-[240px]')
      expect(grid.className).toContain('sm:max-w-[260px]')
      expect(grid.className).not.toContain('w-[68%]')
      expect(grid.className).not.toContain('max-w-[420px]')
    }
  })
})
