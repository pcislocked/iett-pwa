import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from 'i18next'
import ChangelogPage from '../ChangelogPage'
import { LAST_SEEN_VERSION_KEY } from '@/hooks/useVersionBanner'
import { getCurrentAppVersion } from '@/utils/appUpdate'

describe('ChangelogPage Component', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  afterEach(async () => {
    await i18n.changeLanguage('tr')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('renders changelog title and fallback releases', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    render(
      <MemoryRouter>
        <ChangelogPage />
      </MemoryRouter>
    )

    const title = screen.getByRole('heading', { level: 1 })
    expect(title).toHaveTextContent(/Sürüm Geçmişi|Changelog/i)

    await waitFor(() => {
      expect(screen.getByTestId('changelog-item-0.4.11')).toBeInTheDocument()
    })
  })

  it('ensures current version is stored in localStorage when visited', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBeNull()

    render(
      <MemoryRouter>
        <ChangelogPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBeTruthy()
    })
  })

  it('updates localStorage to current version when visited with an older version present', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))
    localStorage.setItem(LAST_SEEN_VERSION_KEY, '0.4.11')

    render(
      <MemoryRouter>
        <ChangelogPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe(getCurrentAppVersion())
    })
  })

  it('fetches and renders releases from changelog.json in TR and EN, highlights active version, and filters unsafe URLs', async () => {
    vi.stubGlobal('__APP_VERSION__', '0.5.3')
    const mockPayload = {
      releases: [
        {
          version: '0.5.3',
          date: '2026-12-25',
          title: { tr: 'Özel Test Sürümü', en: 'Custom Test Release' },
          changes: { tr: ['Yenilik 1', 'Düzeltme 2'], en: ['Feature 1', 'Fix 2'] },
          url: 'https://github.com/pcislocked/iett-pwa/releases/tag/v0.5.3',
        },
        {
          version: '0.5.2',
          date: 'Aralık 2026',
          changes: { tr: ['Sadece TR notu'], en: ['English note'] },
          url: 'javascript:alert(1)',
        },
      ],
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('changelog.json')) {
        return Promise.resolve(new Response(JSON.stringify(mockPayload), { status: 200 }))
      }
      return Promise.reject(new Error('Network error'))
    })

    const { unmount } = render(
      <MemoryRouter>
        <ChangelogPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByTestId('changelog-item-0.5.3')).toBeInTheDocument()
      expect(screen.getByText('Özel Test Sürümü')).toBeInTheDocument()
      expect(screen.getByText('25/12/2026')).toBeInTheDocument()
      expect(screen.getByText('Aktif Sürüm')).toBeInTheDocument()
      expect(screen.getByText('Aralık 2026')).toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 2, name: 'v0.5.2' })).toBeInTheDocument()
    })

    // Valid https link rendered once; unsafe javascript: URL blocked
    const ghLinks = screen.getAllByRole('link', { name: /GitHub/i })
    expect(ghLinks.some((a) => a.getAttribute('href') === 'javascript:alert(1)')).toBe(false)
    expect(
      ghLinks.some((a) => a.getAttribute('href') === 'https://github.com/pcislocked/iett-pwa/releases/tag/v0.5.3'),
    ).toBe(true)

    unmount()

    // Switch to English and verify localized entries render
    await i18n.changeLanguage('en')
    render(
      <MemoryRouter>
        <ChangelogPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText('Custom Test Release')).toBeInTheDocument()
      expect(screen.getByText('Feature 1')).toBeInTheDocument()
      expect(screen.getByText('English note')).toBeInTheDocument()
    })
  })

  it('merges GitHub releases on cache miss, deduplicates existing versions, and caches in sessionStorage', async () => {
    const changelogPayload = {
      releases: [
        {
          version: '0.5.3',
          date: '2026-12-25',
          title: { tr: 'Yerel 0.5.3', en: 'Local 0.5.3' },
          changes: { tr: ['Yerel değişiklik'], en: ['Local change'] },
        },
      ],
    }

    const ghReleases = [
      {
        tag_name: 'v0.5.3',
        name: 'Duplicate 0.5.3',
        body: '- Should be deduplicated',
        published_at: '2026-12-25T10:00:00Z',
      },
      {
        tag_name: 'v0.5.2',
        name: 'GitHub Release 0.5.2',
        body: 'Intro line\n- Bullet one\n* Bullet two',
        published_at: '2026-12-20T10:00:00Z',
        html_url: 'https://github.com/pcislocked/iett-pwa/releases/tag/v0.5.2',
      },
      {
        tag_name: 'v0.5.1',
        name: '',
        body: 'No bullet lines here',
        published_at: '',
      },
    ]

    vi.spyOn(globalThis, 'fetch').mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('changelog.json')) {
        return Promise.resolve(new Response(JSON.stringify(changelogPayload), { status: 200 }))
      }
      if (new URL(url, 'https://iett.example').hostname === 'api.github.com') {
        return Promise.resolve(new Response(JSON.stringify(ghReleases), { status: 200 }))
      }
      return Promise.reject(new Error('Unexpected URL'))
    })

    render(
      <MemoryRouter>
        <ChangelogPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByTestId('changelog-item-0.5.3')).toBeInTheDocument()
      expect(screen.getByTestId('changelog-item-0.5.2')).toBeInTheDocument()
      expect(screen.getByTestId('changelog-item-0.5.1')).toBeInTheDocument()
    })

    // Local 0.5.3 wins over duplicate GitHub entry
    expect(screen.getByText('Yerel 0.5.3')).toBeInTheDocument()
    expect(screen.queryByText('Duplicate 0.5.3')).not.toBeInTheDocument()
    expect(screen.getByText('Bullet one')).toBeInTheDocument()
    expect(screen.getByText('Bullet two')).toBeInTheDocument()
    expect(screen.getByText('Sürüm v0.5.1')).toBeInTheDocument()
    expect(sessionStorage.getItem('iett:github-releases-cache')).toContain('0.5.2')
  })

  it('uses cached GitHub releases from sessionStorage without hitting api.github.com and tolerates cache quota errors', async () => {
    sessionStorage.setItem(
      'iett:github-releases-cache',
      JSON.stringify([
        {
          version: '0.4.10',
          date: '2026-10-20',
          title: { tr: 'Önbellek Sürümü', en: 'Cached Release' },
          changes: { tr: ['Önbellekten geldi'], en: ['From cache'] },
        },
      ]),
    )

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('changelog.json')) {
        return Promise.resolve(new Response('Server error', { status: 500 }))
      }
      return Promise.reject(new Error('Should not call GitHub API when cached'))
    })

    render(
      <MemoryRouter>
        <ChangelogPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByTestId('changelog-item-0.4.10')).toBeInTheDocument()
      expect(screen.getByText('Önbellek Sürümü')).toBeInTheDocument()
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('handles storage quota errors when caching GitHub releases and navigates back via back button', async () => {
    vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('changelog.json')) {
        return Promise.resolve(new Response(JSON.stringify({ releases: [] }), { status: 200 }))
      }
      if (new URL(url, 'https://iett.example').hostname === 'api.github.com') {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                tag_name: 'v0.4.11',
                name: 'Already in fallback',
                body: '- Existing',
                published_at: '2026-10-25T00:00:00Z',
              },
            ]),
            { status: 200 },
          ),
        )
      }
      return Promise.reject(new Error('Unexpected'))
    })

    const historyState = vi.spyOn(window.history, 'state', 'get').mockReturnValue({ idx: 1 })
    try {
      render(
        <MemoryRouter initialEntries={['/settings', '/changelog']}>
          <Routes>
            <Route path="/settings" element={<div data-testid="settings-dest">Settings</div>} />
            <Route path="/changelog" element={<ChangelogPage />} />
          </Routes>
        </MemoryRouter>,
      )

      await waitFor(() => {
        expect(screen.getByTestId('changelog-item-0.4.11')).toBeInTheDocument()
      })

      fireEvent.click(screen.getByTestId('changelog-back-btn'))
      expect(screen.getByTestId('settings-dest')).toBeInTheDocument()
    } finally {
      historyState.mockRestore()
    }
  })

  it('handles fetch failure and offline mode gracefully with fallback data', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Failed to fetch'))

    render(
      <MemoryRouter>
        <ChangelogPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByTestId('changelog-item-0.4.11')).toBeInTheDocument()
    })
  })
})
