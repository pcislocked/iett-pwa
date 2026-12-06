import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AnnouncementsPage from '@/pages/AnnouncementsPage'
import { api } from '@/api/client'
import { usePwaAnnouncements } from '@/hooks/usePwaAnnouncements'

vi.mock('@/api/client', () => ({
  api: {
    notices: {
      official: vi.fn(),
      global: vi.fn(),
    },
  },
}))

vi.mock('@/hooks/usePwaAnnouncements', () => ({
  usePwaAnnouncements: vi.fn(),
}))

describe('AnnouncementsPage Component', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(usePwaAnnouncements).mockReturnValue({
      announcements: [],
      dismissAnnouncement: vi.fn(),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    })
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

  it('omits misleading page-0 counts from Tümü and Genel tabs while keeping finite Sefer count and valid official card tokens (BUG-11)', async () => {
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
    // Sefer shows real finite active alert count; Geliştiriciden omits (0)
    expect(tabs[2].textContent?.trim()).toBe('Sefer (1)')
    expect(tabs[3].textContent?.trim()).toBe('Geliştiriciden')

    // Rendered DOM verification for official AnnouncementCard theme tokens
    const officialCard = screen.getByTestId('official-announcement-1')
    expect(officialCard.className).toContain('bg-surface-card')
    expect(officialCard.className).toContain('border-surface-border')
    expect(officialCard.className).toContain('hover:border-brand-500/40')
    expect(officialCard.className).not.toContain('bg-surface-elevated')

    // Section headings & unified resource cards in Tümü tab
    expect(screen.getByText('Sefer Uyarıları')).toBeInTheDocument()
    expect(screen.getByText('Son İETT Duyuruları')).toBeInTheDocument()
    expect(screen.getByText('Kaynaklar')).toBeInTheDocument()

    // External link in header row
    const allOfficialLink = screen.getByText('Tüm Duyurular (İETT)').closest('a')
    expect(allOfficialLink).toHaveAttribute('href', 'https://iett.istanbul/announcement/Index')

    // Resource cards use unified rounded-xl bg-surface-card styling (no mismatched gradients) and h3 headings
    const fareCard = screen.getByText(/ücret tarifesi/i).closest('a')
    const changelogCard = screen.getByText(/sürüm geçmişi/i).closest('a')
    expect(fareCard).toHaveAttribute('href', 'https://iett.istanbul/icerik/IETT-Toplu-Ulasim-ucret-Tarifesi')
    expect(changelogCard).toHaveAttribute('href', '/changelog')
    expect(fareCard?.className).toContain('rounded-xl')
    expect(changelogCard?.className).toContain('rounded-xl')
    expect(fareCard?.className).not.toContain('bg-gradient-to-r')
    expect(changelogCard?.className).not.toContain('bg-gradient-to-r')
    expect(screen.getByRole('heading', { level: 3, name: /ücret tarifesi/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: /sürüm geçmişi/i })).toBeInTheDocument()
  })

  it('renders finite Geliştiriciden (N) count and section in Tümü, and omits zero counts when empty', async () => {
    vi.mocked(api.notices.official).mockResolvedValue({ page: 0, total_items: 0, items: [] })
    vi.mocked(api.notices.global).mockResolvedValue([])
    vi.mocked(usePwaAnnouncements).mockReturnValue({
      announcements: [
        { id: 1, title: 'Sürüm Notu 1', content: 'Detay 1', date: '06.12.2026', startDate: '2026-12-01', endDate: '2026-12-31', isSingleShow: false, isIgnorable: true },
        { id: 2, title: 'Sürüm Notu 2', content: 'Detay 2', date: '06.12.2026', startDate: '2026-12-01', endDate: '2026-12-31', isSingleShow: false, isIgnorable: true },
      ],
      dismissAnnouncement: vi.fn(),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    })

    renderPage()

    await waitFor(() => {
      expect(screen.getByText('Sürüm Notu 1')).toBeInTheDocument()
    })

    const tabs = screen.getAllByRole('tab')
    expect(tabs[2].textContent?.trim()).toBe('Sefer')
    expect(tabs[3].textContent?.trim()).toBe('Geliştiriciden (2)')
    expect(screen.getByRole('heading', { level: 2, name: 'Geliştiriciden' })).toBeInTheDocument()
  })

  it('shows official error retry card without contradictory empty state in Tümü when official fetch fails', async () => {
    vi.mocked(api.notices.official).mockRejectedValue(new Error('Network error'))
    vi.mocked(api.notices.global).mockResolvedValue([])

    renderPage()

    await waitFor(() => {
      expect(screen.getByText('Resmi duyurular yüklenemedi.')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Tekrar Dene' })).toBeInTheDocument()
    expect(screen.queryByText('Aktif bir duyuru bulunmuyor.')).not.toBeInTheDocument()
  })

  it('renders only per-section skeletons (no duplicate orphan skeletons) while loading Tümü', () => {
    vi.mocked(api.notices.official).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.notices.global).mockReturnValue(new Promise(() => {}))

    const { container } = renderPage()
    const skeletons = container.querySelectorAll('.animate-pulse')
    // 2 for Sefer Uyarıları + 3 for Son İETT Duyuruları = 5 (never 9)
    expect(skeletons).toHaveLength(5)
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
