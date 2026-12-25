import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import SearchPage from '@/pages/SearchPage'

vi.mock('@/api/client', () => ({
  api: {
    routes: { search: vi.fn().mockResolvedValue([]) },
    stops: { search: vi.fn().mockResolvedValue([]) },
  },
}))

describe('SearchPage', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })

  it('renders muted advanced search footnote in empty-query view and hides it when searching', () => {
    render(
      <MemoryRouter>
        <SearchPage />
      </MemoryRouter>,
    )

    expect(
      screen.getByText(/plaka \(34 HO 1000\), kapı no \(C-233\), #durak_kodu veya iett\.istanbul/i),
    ).toBeInTheDocument()

    const input = screen.getByRole('searchbox')
    fireEvent.change(input, { target: { value: '500T' } })

    expect(
      screen.queryByText(/plaka \(34 HO 1000\), kapı no \(C-233\), #durak_kodu veya iett\.istanbul/i),
    ).toBeNull()
  })
})
