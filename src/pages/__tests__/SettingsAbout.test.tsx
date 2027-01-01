import fs from 'node:fs'
import path from 'node:path'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import SettingsPage from '@/pages/SettingsPage'
import en from '../../../public/locales/en.json'
import tr from '../../../public/locales/tr.json'
import ku from '../../../public/locales/ku.json'

function renderAt(initialEntry: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/:section" element={<SettingsPage />} />
          <Route path="/changelog" element={<div data-testid="changelog-route" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Settings → About (/settings/about)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('__APP_VERSION__', '9.8.7')
  })

  afterEach(async () => {
    await i18n.changeLanguage('tr')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('renders as a first-class section with header, back button and dynamic version badge', () => {
    renderAt('/settings/about')
    expect(screen.getByRole('heading', { level: 1, name: 'Hakkında' })).toBeInTheDocument()
    expect(screen.getByTestId('settings-sub-back-btn')).toBeInTheDocument()
    expect(screen.getByTestId('settings-about-page')).toBeInTheDocument()
    expect(screen.getByTestId('about-version-badge')).toHaveTextContent('v9.8.7')
    // Hub-only rows are not rendered on the About sub-page
    expect(screen.queryByTestId('settings-menu-appearance')).toBeNull()
  })

  it('renders the manifesto with all four pillars in Turkish', () => {
    renderAt('/settings/about')
    const manifesto = screen.getByTestId('about-manifesto')
    expect(within(manifesto).getByRole('heading', { name: 'Neden Var? & İlkeler' })).toBeInTheDocument()
    expect(manifesto).toHaveTextContent('Otobüsüm Nerede')
    for (const pillar of [
      'Sıfır Reklam & İzleyici',
      'Kamu Verisine Abonelik Duvarı Yok',
      'Sahte "Canlı" Simülasyon Yok',
      'Sıfır Şişkinlik',
    ]) {
      expect(manifesto).toHaveTextContent(pillar)
    }
    expect(within(manifesto).getAllByRole('listitem')).toHaveLength(4)
  })

  it('renders the data honesty guide with all four states', () => {
    renderAt('/settings/about')
    const honesty = screen.getByTestId('about-data-honesty')
    expect(within(honesty).getByRole('heading', { name: 'Veri Dürüstlüğü Rehberi' })).toBeInTheDocument()
    for (const state of [
      'Canlı GPS',
      'Tarife / Depardan Çıkmadı',
      'Yol Bilgisayarı Uyarısı',
      'Önbellek & Kesinti Bildirimi',
    ]) {
      expect(honesty).toHaveTextContent(state)
    }
    expect(within(honesty).getAllByRole('listitem')).toHaveLength(4)
  })

  it('renders English copy when the language is switched', async () => {
    await i18n.changeLanguage('en')
    renderAt('/settings/about')
    expect(screen.getByRole('heading', { level: 1, name: 'About' })).toBeInTheDocument()
    expect(screen.getByTestId('about-manifesto')).toHaveTextContent('No Paywalls on Public Data')
    expect(screen.getByTestId('about-data-honesty')).toHaveTextContent('Scheduled / Not Yet Departed')
    expect(screen.getByTestId('about-changelog-link')).toHaveTextContent('Release Notes')
  })

  it('navigates to /changelog via an internal link', () => {
    renderAt('/settings/about')
    const link = screen.getByTestId('about-changelog-link')
    expect(link).toHaveAttribute('href', '/changelog')
    expect(link).not.toHaveAttribute('target')
    fireEvent.click(link)
    expect(screen.getByTestId('changelog-route')).toBeInTheDocument()
  })

  it('opens every external link safely in a new tab without nested interactive elements', () => {
    renderAt('/settings/about')
    const expected: Record<string, string> = {
      'about-github-link': 'https://github.com/pcislocked/iett-pwa',
      'about-eco-pwa': 'https://github.com/pcislocked/iett-pwa',
      'about-eco-middle': 'https://github.com/pcislocked/iett-middle',
      'about-eco-hacs': 'https://github.com/pcislocked/iett-hacs',
    }
    for (const [testId, href] of Object.entries(expected)) {
      const link = screen.getByTestId(testId)
      expect(link).toHaveAttribute('href', href)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link.getAttribute('rel')).toContain('noopener')
      expect(link.getAttribute('rel')).toContain('noreferrer')
      expect(link.querySelector('a, button')).toBeNull()
    }
    const page = screen.getByTestId('settings-about-page')
    expect(page.querySelector('button')).toBeNull()
    for (const a of Array.from(page.querySelectorAll('a[target="_blank"]'))) {
      expect(a.getAttribute('rel')).toBe('noopener noreferrer')
    }
    expect(screen.getByTestId('about-ecosystem')).toHaveTextContent('/mcp')
  })

  it('is discoverable from the Settings hub and navigates to /settings/about', () => {
    renderAt('/settings')
    const row = screen.getByTestId('settings-menu-about')
    expect(row).toHaveAttribute('href', '/settings/about')
    expect(row).toHaveTextContent('Uygulama Hakkında')
    fireEvent.click(row)
    expect(screen.getByTestId('settings-about-page')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('settings-sub-back-btn'))
    expect(screen.getByTestId('settings-menu-about')).toBeInTheDocument()
  })

  it('keeps aboutPage keys in TR/EN/KU parity with Braille blanks in ku.json', () => {
    const trKeys = Object.keys(tr.aboutPage).sort()
    expect(Object.keys(en.aboutPage).sort()).toEqual(trKeys)
    expect(Object.keys(ku.aboutPage).sort()).toEqual(trKeys)
    for (const value of Object.values(ku.aboutPage)) expect(value).toBe('\u2800')
    for (const value of [...Object.values(tr.aboutPage), ...Object.values(en.aboutPage)]) {
      expect(value.trim().length).toBeGreaterThan(0)
    }
  })

  it('stays out of the Home critical path (imported only by lazily loaded SettingsPage)', () => {
    const srcRoot = path.resolve(__dirname, '../..')
    for (const file of ['App.tsx', 'pages/Home.tsx', 'main.tsx']) {
      const full = path.join(srcRoot, file)
      expect(fs.existsSync(full)).toBe(true)
      expect(fs.readFileSync(full, 'utf-8')).not.toContain('AboutSettingsSection')
    }
    const app = fs.readFileSync(path.join(srcRoot, 'App.tsx'), 'utf-8')
    expect(app).toMatch(/const SettingsPage = lazyWithRetry\(\(\) => import\('@\/pages\/SettingsPage'\)\)/)
    expect(app).not.toMatch(/import\s+SettingsPage\s+from/)
    expect(fs.readFileSync(path.join(srcRoot, 'pages/SettingsPage.tsx'), 'utf-8')).toContain(
      "import AboutSettingsSection from '@/components/AboutSettingsSection'",
    )
  })

  it('keeps Light-theme settings headings at >= 4.5:1 contrast on card surfaces (WCAG AA)', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../../index.css'), 'utf-8')
    expect(css).toMatch(/\.settings-heading \{[^}]*color: var\(--color-brand-text/)
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    const blocks = [
      css.match(/\[data-theme="light"\] \{([^}]*)\}/)?.[1],
      css.match(/:root:not\(\[data-theme\]\) \{([^}]*)\}/)?.[1],
      css.match(/\[data-theme="dark"\] \{([^}]*)\}/)?.[1],
      css.match(/\[data-theme="amoled"\] \{([^}]*)\}/)?.[1],
    ]
    for (const block of blocks) {
      expect(block).toBeDefined()
      const text = block!.match(/--color-brand-text:\s*(#[0-9a-fA-F]{6})/)?.[1]
      const card = block!.match(/--color-surface-card:\s*(#[0-9a-fA-F]{6})/)?.[1]
      expect(text).toBeDefined()
      expect(card).toBeDefined()
      expect(ratio(text!, card!)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('never lets prerelease tags implicitly publish :latest (docker metadata-action flavor)', () => {
    const workflow = fs.readFileSync(path.resolve(__dirname, '../../../.github/workflows/docker.yml'), 'utf-8')
    const steps = workflow.split(/\n\s*- name: /).filter((step) => step.includes('docker/metadata-action@'))
    expect(steps.length).toBe(3)
    for (const step of steps) {
      expect(step).toMatch(/flavor: \|\s*\n\s*latest=false/)
      expect(step).toContain("type=raw,value=latest,enable=${{ !contains(github.ref_name, '-') }}")
    }
  })
})
