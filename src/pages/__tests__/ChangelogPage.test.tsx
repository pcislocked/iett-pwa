import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from 'i18next'
import ChangelogPage, { type ChangelogCategory } from '../ChangelogPage'
import { LAST_SEEN_VERSION_KEY } from '@/hooks/useVersionBanner'
import { getCurrentAppVersion } from '@/utils/appUpdate'

const CHANGELOG_CATEGORIES: readonly ChangelogCategory[] = [
  'added',
  'changed',
  'deprecated',
  'removed',
  'fixed',
  'security',
] as const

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
      expect(screen.getByTestId('changelog-item-0.5.2.3')).toBeInTheDocument()
      expect(screen.getByTestId('changelog-full-github-link')).toHaveAttribute(
        'href',
        'https://github.com/pcislocked/iett-pwa/blob/master/CHANGELOG.md',
      )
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

  it('fetches and renders categorized releases from changelog.json in TR and EN, highlights active version, and filters unsafe URLs', async () => {
    vi.stubGlobal('__APP_VERSION__', '0.5.3')
    const mockPayload = {
      releases: [
        {
          version: '0.5.3',
          date: '2026-12-25',
          title: { tr: 'Özel Test Sürümü', en: 'Custom Test Release' },
          changes: {
            tr: {
              added: ['Yenilik 1'],
              changed: ['Değişiklik 1'],
              deprecated: ['Eski Özellik 1'],
              removed: ['Kaldırılan 1'],
              fixed: ['Düzeltme 2'],
              security: ['Güvenlik 1'],
            },
            en: {
              added: ['Feature 1'],
              changed: ['Change 1'],
              deprecated: ['Deprecated 1'],
              removed: ['Removed 1'],
              fixed: ['Fix 2'],
              security: ['Security 1'],
            },
          },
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
      expect(screen.getByTestId('changelog-cat-0.5.3-added')).toHaveTextContent('Yeni')
      expect(screen.getByTestId('changelog-cat-0.5.3-changed')).toHaveTextContent('Değişti')
      expect(screen.getByTestId('changelog-cat-0.5.3-deprecated')).toHaveTextContent('Kullanımdan Kaldırılacak')
      expect(screen.getByTestId('changelog-cat-0.5.3-removed')).toHaveTextContent('Kaldırıldı')
      expect(screen.getByTestId('changelog-cat-0.5.3-fixed')).toHaveTextContent('Düzeltildi')
      expect(screen.getByTestId('changelog-cat-0.5.3-security')).toHaveTextContent('Güvenlik')
      expect(screen.getByText('Aralık 2026')).toBeInTheDocument()
      expect(screen.queryByRole('heading', { level: 2, name: 'v0.5.2' })).toBeNull()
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
      expect(screen.getByTestId('changelog-cat-0.5.3-added')).toHaveTextContent('New')
      expect(screen.getByTestId('changelog-cat-0.5.3-fixed')).toHaveTextContent('Fixed')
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
        body: '### Added\n- Bullet one\n### Fixed\n* Bullet two',
        published_at: '2026-12-20T10:00:00Z',
        html_url: 'https://github.com/pcislocked/iett-pwa/releases/tag/v0.5.2',
      },
      {
        tag_name: 'v0.4.13',
        name: 'Pre-0.5.x release',
        body: '- Should be filtered out',
        published_at: '2026-12-01T10:00:00Z',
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
    expect(screen.queryByTestId('changelog-item-0.4.13')).not.toBeInTheDocument()
    expect(sessionStorage.getItem('iett:github-releases-cache:v2')).toContain('0.5.2')
  })

  it('uses cached GitHub releases from sessionStorage without hitting api.github.com and purges legacy v1 cache', async () => {
    sessionStorage.setItem('iett:github-releases-cache', '[{"version":"0.5.9"}]')
    sessionStorage.setItem(
      'iett:github-releases-cache:v2',
      JSON.stringify([
        {
          version: '0.5.0',
          date: '2026-12-06',
          title: { tr: 'Önbellek Sürümü', en: 'Cached Release' },
          changes: { tr: ['Önbellekten **kalın** ve `kod` geldi'], en: ['From cache'] },
        },
        {
          version: '0.4.10',
          date: '2026-10-20',
          title: { tr: 'Eski Sürüm', en: 'Legacy Release' },
          changes: { tr: ['Gizlenmeli'], en: ['Should be hidden'] },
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
      expect(screen.getByTestId('changelog-item-0.5.0')).toBeInTheDocument()
      expect(screen.getByText('Önbellek Sürümü')).toBeInTheDocument()
      expect(screen.getByText('kalın').tagName).toBe('STRONG')
      expect(screen.getByText('kod').tagName).toBe('CODE')
      expect(screen.queryByTestId('changelog-item-0.4.10')).not.toBeInTheDocument()
    })
    expect(sessionStorage.getItem('iett:github-releases-cache')).toBeNull()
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
                tag_name: 'v0.5.2.3',
                name: 'Already in fallback',
                body: '- Existing',
                published_at: '2026-12-21T00:00:00Z',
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
        expect(screen.getByTestId('changelog-item-0.5.2.3')).toBeInTheDocument()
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
      expect(screen.getByTestId('changelog-item-0.5.2.3')).toBeInTheDocument()
    })
  })

  it('renders top rollback warning banner, Rolled Back badge, suppresses duplicate version subheadings, and parses nested inline Markdown', async () => {
    vi.stubGlobal('__APP_VERSION__', '0.5.2.3')
    const mockPayload = {
      releases: [
        {
          version: '0.5.3',
          date: '2026-12-25',
          title: { tr: 'v0.5.3', en: 'v0.5.3' },
          changes: {
            tr: ['**Başlık (`iç-kod`):** `kod` ve [Detay](https://github.com/pcislocked/iett-pwa) ile *italik*'],
            en: ['**Heading (`inner-code`):** `code` and [Details](https://github.com/pcislocked/iett-pwa) with *italic*'],
          },
        },
        {
          version: '0.5.2.3',
          date: '2026-12-21',
          title: { tr: 'Açılış İyileştirmeleri', en: 'Startup Improvements' },
          changes: { tr: { changed: ['Hızlandı'] }, en: { changed: ['Faster'] } },
        },
      ],
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('changelog.json')) {
        return Promise.resolve(new Response(JSON.stringify(mockPayload), { status: 200 }))
      }
      return Promise.reject(new Error('offline'))
    })

    render(
      <MemoryRouter>
        <ChangelogPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('changelog-rollback-notice')).toHaveTextContent('v0.5.2.3')
      expect(screen.getByTestId('changelog-rollback-notice')).toHaveTextContent('v0.5.3')
      expect(screen.getByTestId('changelog-rolled-back-0.5.3')).toHaveTextContent('Geri Çekildi')
      expect(screen.getByText('Aktif Sürüm')).toBeInTheDocument()
    })
    // Redundant "v0.5.3" h2 heading suppressed
    expect(screen.queryByRole('heading', { level: 2, name: 'v0.5.3' })).toBeNull()
    expect(screen.getByText('iç-kod').tagName).toBe('CODE')
    expect(screen.getByText('kod').tagName).toBe('CODE')
    expect(screen.getByText('italik').tagName).toBe('EM')
    expect(screen.getByRole('link', { name: /Detay/ })).toHaveAttribute(
      'href',
      'https://github.com/pcislocked/iett-pwa',
    )
  })

  it('enforces categorized Keep a Changelog 1.1.0 schema and >=0.5.0 scope across public/changelog.json (Rule 0.6)', () => {
    const changelogPath = path.resolve(__dirname, '../../../public/changelog.json')
    const raw = JSON.parse(fs.readFileSync(changelogPath, 'utf-8')) as {
      releases: Array<{
        version: string
        date: string
        changes: { tr: Record<string, unknown>; en: Record<string, unknown> }
      }>
    }
    const allowedSet = new Set<string>(CHANGELOG_CATEGORIES)

    expect(Array.isArray(raw.releases)).toBe(true)
    expect(raw.releases.length).toBeGreaterThan(0)

    for (const rel of raw.releases) {
      expect(rel.version.startsWith('0.4.') || rel.version.startsWith('0.3.'), `v${rel.version} must be >=0.5.0`).toBe(false)
      expect(Array.isArray(rel.changes.tr), `v${rel.version} tr must be categorized object`).toBe(false)
      expect(Array.isArray(rel.changes.en), `v${rel.version} en must be categorized object`).toBe(false)

      const trKeys = Object.keys(rel.changes.tr)
      const enKeys = Object.keys(rel.changes.en)
      expect(trKeys.length, `v${rel.version} must have >=1 category`).toBeGreaterThan(0)
      expect(enKeys, `v${rel.version} tr/en category keys must align 1:1`).toEqual(trKeys)

      const canonicalFiltered = CHANGELOG_CATEGORIES.filter((k) => trKeys.includes(k))
      expect(trKeys, `v${rel.version} categories must follow Keep a Changelog order`).toEqual(canonicalFiltered)

      for (const k of trKeys) {
        expect(allowedSet.has(k), `v${rel.version} invalid category ${k}`).toBe(true)
        const trArr = rel.changes.tr[k] as string[]
        const enArr = rel.changes.en[k] as string[]
        expect(Array.isArray(trArr) && trArr.length > 0).toBe(true)
        expect(Array.isArray(enArr) && enArr.length === trArr.length).toBe(true)
      }
    }
  })
})
