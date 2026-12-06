import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import fs from 'node:fs'
import path from 'node:path'
import AnnouncementsPage from '@/pages/AnnouncementsPage'
import { api } from '@/api/client'

vi.mock('@/api/client', () => ({
  api: {
    notices: {
      official: vi.fn(),
      global: vi.fn(),
    },
  },
}))

describe('AnnouncementsPage Component', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
      },
    })
  })

  function renderPage() {
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <AnnouncementsPage />
        </MemoryRouter>
      </QueryClientProvider>
    )
  }

  it('omits misleading page-0 counts from Tümü and Genel tabs while keeping finite Sefer count (BUG-11)', async () => {
    const eightOfficial = Array.from({ length: 8 }, (_, idx) => ({
      id: String(idx + 1),
      title: `Duyuru #${idx + 1}`,
      date: '18.10.2026',
      url: `https://iett.istanbul/duyuru-${idx + 1}`,
    }))
    vi.mocked(api.notices.official).mockResolvedValue({
      page: 0,
      total_items: 8,
      items: eightOfficial,
    })
    vi.mocked(api.notices.global).mockResolvedValue([
      {
        notice_noticeid: '99',
        notice_title: 'Sistem Bakımı',
        notice_body: 'Gece saatlerinde sunucu bakımı yapılacaktır.',
        notice_starttime: 1700000000,
        notice_endtime: 1800000000,
        notice_imageid: null,
        page_name: 'home',
        page_pageid: '1',
      },
    ])

    renderPage()

    await waitFor(() => {
      expect(screen.getByText('Duyuru #1')).toBeInTheDocument()
      expect(screen.getByText('Sistem Bakımı')).toBeInTheDocument()
    })

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(4)
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    // Tümü and Genel must NOT render misleading counts like (8) or (9)
    expect(tabs[0].textContent?.trim()).toBe('Tümü')
    expect(tabs[1].textContent?.trim()).toBe('Genel')
    // Sefer shows real finite active alert count
    expect(tabs[2].textContent?.trim()).toBe('Sefer (1)')
    expect(tabs[3].textContent).toContain('Geliştiriciden')

    // Section headings & unified resource cards in Tümü tab
    expect(screen.getByText('Sefer Uyarıları')).toBeInTheDocument()
    expect(screen.getByText('Son İETT Duyuruları')).toBeInTheDocument()
    expect(screen.getByText('Kaynaklar')).toBeInTheDocument()

    // External link in header row
    const allOfficialLink = screen.getByText('Tüm Duyurular (İETT)').closest('a')
    expect(allOfficialLink).toHaveAttribute('href', 'https://iett.istanbul/announcement/Index')

    // Resource cards use unified rounded-xl bg-surface-card styling (no mismatched gradients)
    const fareCard = screen.getByText(/ücret tarifesi/i).closest('a')
    const changelogCard = screen.getByText(/sürüm geçmişi/i).closest('a')
    expect(fareCard).toHaveAttribute('href', 'https://iett.istanbul/icerik/IETT-Toplu-Ulasim-ucret-Tarifesi')
    expect(changelogCard).toHaveAttribute('href', '/changelog')
    expect(fareCard?.className).toContain('rounded-xl')
    expect(changelogCard?.className).toContain('rounded-xl')
    expect(fareCard?.className).not.toContain('bg-gradient-to-r')
    expect(changelogCard?.className).not.toContain('bg-gradient-to-r')
  })

  it('does not use undefined bg-surface-elevated Tailwind token in AnnouncementCard (BUG-11)', () => {
    const cardSrc = fs.readFileSync(
      path.resolve(__dirname, '../../components/AnnouncementCard.tsx'),
      'utf-8'
    )
    expect(cardSrc).not.toContain('bg-surface-elevated')
  })

  it('switches to official (Genel) tab', async () => {
    vi.mocked(api.notices.official).mockResolvedValue({
      page: 0,
      total_items: 1,
      items: [
        {
          id: '1',
          title: '500T Güzergah Değişikliği',
          date: '18.10.2026',
          url: 'https://iett.istanbul/duyuru-1',
        },
      ],
    })
    vi.mocked(api.notices.global).mockResolvedValue([
      {
        notice_noticeid: '99',
        notice_title: 'Sistem Bakımı',
        notice_body: 'Gece saatlerinde sunucu bakımı yapılacaktır.',
        notice_starttime: 1700000000,
        notice_endtime: 1800000000,
        notice_imageid: null,
        page_name: 'home',
        page_pageid: '1',
      },
    ])

    renderPage()

    const tabs = screen.getAllByRole('tab')
    const genelTab = tabs[1]
    fireEvent.click(genelTab)

    expect(genelTab).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => {
      expect(screen.getByText('500T Güzergah Değişikliği')).toBeInTheDocument()
      expect(screen.queryByText('Sistem Bakımı')).not.toBeInTheDocument()
    })
  })

  it('switches to system (Sefer) tab and shows global notices', async () => {
    vi.mocked(api.notices.official).mockResolvedValue({ page: 0, total_items: 0, items: [] })
    vi.mocked(api.notices.global).mockResolvedValue([
      {
        notice_noticeid: '1',
        notice_title: 'Sistem Bakımı',
        notice_body: 'Gece saatlerinde sunucu bakımı yapılacaktır.',
        notice_starttime: 1700000000,
        notice_endtime: 1800000000,
        notice_imageid: null,
        page_name: 'home',
        page_pageid: '1',
      },
    ])

    renderPage()

    const tabs = screen.getAllByRole('tab')
    const seferTab = tabs[2]
    fireEvent.click(seferTab)

    expect(seferTab).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => {
      expect(screen.getByText(/Sistem Bakımı/i)).toBeInTheDocument()
    })
  })

  it('switches to developer (Geliştiriciden) tab and displays changelog card', async () => {
    vi.mocked(api.notices.official).mockResolvedValue({ page: 0, total_items: 0, items: [] })
    vi.mocked(api.notices.global).mockResolvedValue([])

    renderPage()

    const tabs = screen.getAllByRole('tab')
    const pwaTab = tabs[3]
    fireEvent.click(pwaTab)

    expect(pwaTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText(/sürüm geçmişi/i).closest('a')).toHaveAttribute('href', '/changelog')
  })
})
