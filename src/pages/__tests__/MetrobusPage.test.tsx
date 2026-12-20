import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import MetrobusPage from '@/pages/MetrobusPage'

function renderCorridor(entry = '/metrobus') {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <MetrobusPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Metrobüs corridor', () => {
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

  it('offers timetables only for lines serving the expanded station, independent of filters', () => {
    renderCorridor('/metrobus?line=34AS')
    expect(screen.queryByRole('link')).toBeNull()
    fireEvent.click(screen.getByText('Avcılar Merkez'))
    const times = screen.getByRole('group', { name: /Saatler/ })
    expect(within(times).getByRole('link', { name: '34AS' })).toHaveAttribute('href', '/routes/34AS')
    expect(within(times).getByRole('link', { name: '34G' })).toHaveAttribute('href', '/routes/34G')
    fireEvent.click(screen.getByText('Beykent'))
    expect(screen.queryByRole('link', { name: '34AS' })).toBeNull()
    fireEvent.click(screen.getByText('Beykent'))
    expect(screen.queryByRole('group', { name: /Saatler/ })).toBeNull()
  })
})
