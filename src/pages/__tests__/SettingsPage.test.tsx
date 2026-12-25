import fs from 'node:fs'
import path from 'node:path'
import { render, screen, fireEvent, within, renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import SettingsPage from '@/pages/SettingsPage'
import AppBar from '@/components/AppBar'
import { api } from '@/api/client'
import { DEFAULT_MOCK_LOCATION, useLocationManager } from '@/hooks/useLocationManager'
import { DISMISSED_STORAGE_KEY, SEEN_SINGLE_STORAGE_KEY } from '@/hooks/usePwaAnnouncements'
import { LAST_SEEN_VERSION_KEY, PREVIOUS_VERSION_KEY } from '@/hooks/useVersionBanner'
import {
  completeStartupColdBatch,
  markStartupSpan,
  registerStartupColdBatches,
  resetStartupTraceForTests,
} from '@/utils/startupTrace'

function renderSettings(initialEntry = '/settings') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/:section" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('SettingsPage', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('__APP_VERSION__', '1.0.0')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('preserves consent when closing the welcome replay and saves an explicit GPS-free choice', () => {
    vi.spyOn(api.fleet, 'meta').mockResolvedValue({ bus_count: 7000, updated_at: null })
    const saved = JSON.stringify({ gpsConsent: 'granted', onboardingSeen: true })
    localStorage.setItem('iett-prefs', saved)
    renderSettings('/settings/advanced')
    const replay = screen.getByTestId('replay-welcome-btn')
    replay.focus()
    fireEvent.click(replay)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(replay).toHaveFocus()
    expect(localStorage.getItem('iett-prefs')).toBe(saved)
    fireEvent.click(replay)
    fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
    fireEvent.click(screen.getByTestId('onboarding-mock-btn'))
    fireEvent.click(screen.getByTestId('onboarding-close-btn'))
    expect(localStorage.getItem('iett-prefs')).toBe(saved)
    fireEvent.click(replay)
    fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
    fireEvent.click(screen.getByTestId('onboarding-mock-btn'))
    expect(localStorage.getItem('iett-prefs')).toBe(saved)
    fireEvent.click(screen.getByRole('button', { name: 'Anladım' }))
    expect(screen.queryByTestId('welcome-onboarding-modal')).toBeNull()
    expect(JSON.parse(localStorage.getItem('iett-prefs')!)).toMatchObject({
      gpsConsent: 'denied', onboardingSeen: true,
    })
  })

  it('warns and keeps GPS off across remounts if replay cannot overwrite a stored grant', () => {
    vi.spyOn(api.fleet, 'meta').mockResolvedValue({ bus_count: 7000, updated_at: null })
    const saved = JSON.stringify({ gpsConsent: 'granted', onboardingSeen: true })
    localStorage.setItem('iett-prefs', saved)
    const first = renderSettings('/settings/advanced')
    function chooseGpsFree() {
      fireEvent.click(screen.getByTestId('replay-welcome-btn'))
      fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
      fireEvent.click(screen.getByTestId('onboarding-mock-btn'))
      fireEvent.click(screen.getByRole('button', { name: 'Anladım' }))
    }

    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })
    chooseGpsFree()
    expect(screen.getByRole('alert')).toHaveTextContent('tarayıcı depolamasına kaydedilemedi')
    expect(localStorage.getItem('iett-prefs')).toBe(saved)
    first.unmount()
    const { result } = renderHook(() => useLocationManager())
    expect(result.current.location).toEqual(DEFAULT_MOCK_LOCATION)
    expect(result.current.loading).toBe(false)

    write.mockRestore()
    renderSettings('/settings/advanced')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    chooseGpsFree()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(JSON.parse(localStorage.getItem('iett-prefs')!).gpsConsent).toBe('denied')
  })

  it('renders the categorized settings hub and navigates cleanly into sub-menus', () => {
    localStorage.setItem('iett-prefs', JSON.stringify({ gpsConsent: 'denied' }))
    renderSettings('/settings')
    expect(screen.getByRole('heading', { name: 'Ayarlar' })).toBeInTheDocument()
    expect(screen.getByText('iett-pwa · v1.0.0')).toBeInTheDocument()
    for (const section of ['appearance', 'stop', 'map', 'advanced', 'language']) {
      expect(screen.getByTestId(`settings-menu-${section}`)).toHaveAttribute('href', `/settings/${section}`)
    }
    expect(screen.getByTestId('settings-menu-language')).toHaveTextContent('Türkçe')
    expect(screen.getByTestId('settings-menu-map')).toHaveTextContent('Sahte konum')
    expect(screen.getByTestId('settings-changelog-link')).toHaveAttribute('href', '/changelog')
    expect(screen.getByRole('link', { name: /Gizlilik Politikası/ })).toHaveAttribute('href', '/privacy')
    expect(screen.getByRole('link', { name: /GitHub/ })).toHaveAttribute('href', 'https://github.com/pcislocked/iett-pwa')
    expect(screen.getByRole('link', { name: /CC BY 4.0/ })).toHaveAttribute('href', 'https://data.ibb.gov.tr/license')
    // Sub-menu controls are not dumped onto the root hub
    expect(screen.queryByTestId('factory-reset-btn')).toBeNull()

    // Navigate into Appearance sub-menu and back to hub
    fireEvent.click(screen.getByTestId('settings-menu-appearance'))
    expect(screen.getByTestId('toggle-home-compact-rows')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('settings-sub-back-btn'))
    expect(screen.getByTestId('settings-menu-language')).toBeInTheDocument()
  })

  it.each([false, true])('keeps the hub back button and scroll allowance with hideBottomBar=%s', (hideBottomBar) => {
    localStorage.setItem('iett-prefs', JSON.stringify({ hideBottomBar }))
    const { container } = renderSettings()
    const back = screen.getByTestId('settings-back-btn')
    expect(back).toHaveAccessibleName('Geri')
    expect(container.querySelector('.settings-page')).toHaveClass('min-h-[calc(100%+1.5rem)]')

    fireEvent.click(screen.getByTestId('settings-menu-map'))
    const sectionBack = screen.getByTestId('settings-sub-back-btn')
    expect(sectionBack).toHaveAccessibleName('Geri')
    expect(sectionBack.querySelector('svg')?.outerHTML).toEqual(back.querySelector('svg')?.outerHTML)
    expect(container.querySelector('.settings-page')).toHaveClass('min-h-full')
  })

  it.each(['header', 'bar', 'settings'])('returns through the hub only once using %s navigation', (source) => {
    const historyState = vi.spyOn(window.history, 'state', 'get').mockReturnValue({ idx: 1 })
    try {
      const { container } = render(
        <MemoryRouter initialEntries={['/search', '/settings']}>
          <Routes>
            <Route path="/search" element={<p>Previous screen</p>} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/settings/:section" element={<SettingsPage />} />
          </Routes>
          <AppBar />
        </MemoryRouter>,
      )
      const bar = within(container.querySelector<HTMLElement>('[data-dpad-bar]')!)
      expect(screen.getByTestId('settings-back-btn')).toBeVisible()
      fireEvent.click(screen.getByTestId('settings-menu-language'))
      fireEvent.click(source === 'header'
        ? screen.getByTestId('settings-sub-back-btn')
        : bar.getByRole('button', { name: source === 'bar' ? 'Geri' : 'Ayarlar' }))
      fireEvent.click(screen.getByTestId('settings-back-btn'))
      expect(screen.getByText('Previous screen')).toBeInTheDocument()
    } finally {
      historyState.mockRestore()
    }
  })

  it.each(['/settings/language', '/settings/'])('goes home via the hub on direct entry at %s', (path) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={<p>Home screen</p>} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/:section" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    )
    if (path === '/settings/language') fireEvent.click(screen.getByTestId('settings-sub-back-btn'))
    fireEvent.click(screen.getByTestId('settings-back-btn'))
    expect(screen.getByText('Home screen')).toBeInTheDocument()
  })

  it('shows a previously hidden bottom bar as off and preserves the saved preference format', () => {
    localStorage.setItem('iett-prefs', JSON.stringify({ hideBottomBar: true, showUpdateBanner: true }))
    renderSettings('/settings/appearance')

    const bar = screen.getByRole('switch', { name: 'Alt Gezinme Çubuğunu Göster' })
    expect(bar).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('switch', { name: 'Güncelleme Bildirimini Göster' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(bar)
    expect(bar).toHaveAttribute('aria-checked', 'true')
    expect(JSON.parse(localStorage.getItem('iett-prefs') || '{}').hideBottomBar).toBe(false)
  })

  it('reflects the saved visibility of the route filter, time bar and clock', () => {
    localStorage.setItem('iett-prefs', JSON.stringify({ showRouteRibbon: false, showTimebar: true, showCurrentTime: true }))
    renderSettings('/settings/stop')

    expect(screen.getByRole('switch', { name: 'Hat Filtresini Göster' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('switch', { name: 'Zaman Çubuğunu Göster' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('switch', { name: 'Canlı Saati Göster' })).toHaveAttribute('aria-checked', 'true')
  })

  it('resets hidden announcements without rewinding the version banner (BUG-1)', () => {
    localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify([1, 2]))
    localStorage.setItem(SEEN_SINGLE_STORAGE_KEY, JSON.stringify([3]))
    localStorage.setItem(PREVIOUS_VERSION_KEY, '0.5.0')
    localStorage.setItem(LAST_SEEN_VERSION_KEY, '1.0.0')

    renderSettings('/settings/appearance')

    const resetBtn = screen.getByTestId('reset-hidden-announcements-btn')
    expect(resetBtn).toBeInTheDocument()

    fireEvent.click(resetBtn)

    expect(localStorage.getItem(DISMISSED_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(SEEN_SINGLE_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe('1.0.0')
    expect(screen.getByText('✓ Sıfırlandı')).toBeInTheDocument()
  })

  it('allows clearing refreshInterval input without snapping back and clamps on blur', () => {
    renderSettings('/settings/advanced')

    const input = screen.getByDisplayValue('30') as HTMLInputElement
    fireEvent.change(input, { target: { value: '' } })
    expect(input.value).toBe('')

    fireEvent.change(input, { target: { value: '2' } })
    expect(input.value).toBe('2')
    fireEvent.blur(input)
    expect(input.value).toBe('5')
    expect(JSON.parse(localStorage.getItem('iett_settings') || '{}').refreshInterval).toBe(5)
  })

  it('opens factory reset confirmation modal in Advanced sub-menu', () => {
    renderSettings('/settings/advanced')
    fireEvent.click(screen.getByTestId('factory-reset-btn'))
    expect(screen.getByTestId('factory-reset-dialog')).toBeInTheDocument()
  })

  it('traps focus and closes factory reset confirmation with Escape', () => {
    renderSettings('/settings/advanced')
    const opener = screen.getByTestId('factory-reset-btn')
    fireEvent.click(opener)
    const dialog = screen.getByTestId('factory-reset-dialog')
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('factory-reset-dialog')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('inherits shared app theme palette in .settings-page without separate dark/light overrides', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../../index.css'), 'utf-8')
    expect(css).toContain('--settings-accent: var(--color-brand);')
    expect(css).not.toContain('[data-theme="dark"] .settings-page')
    expect(css).not.toContain('[data-theme="light"] .settings-page')
    expect(css).not.toContain('#151e27')
    expect(css).not.toContain('#1d2733')
  })

  it('renders non-clickable Help & Tips (Soon) row inside About section instead of Tips accordion', () => {
    renderSettings('/settings')
    expect(screen.queryByTestId('settings-tips-toggle')).toBeNull()
    expect(screen.queryByTestId('settings-tips-list')).toBeNull()

    const helpRow = screen.getByTestId('settings-help-soon-row')
    expect(helpRow).toHaveAttribute('aria-disabled', 'true')
    expect(helpRow).toHaveTextContent('Yardım & İpuçları (Yakında)')
    expect(helpRow).toHaveTextContent('Ekran görüntülü kullanım rehberi yakında eklenecek')
    expect(helpRow.closest('a')).toBeNull()
    expect(helpRow.closest('button')).toBeNull()
  })

  it('hides StartupTracePanel from Advanced behind Developer Diagnostics toggle and opens /settings/diagnostics', async () => {
    resetStartupTraceForTests({ initialHome: true })
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([])
    renderSettings('/settings/advanced')

    // StartupTracePanel is no longer dumped into /settings/advanced
    expect(screen.queryByTestId('startup-trace-panel')).toBeNull()
    expect(screen.queryByTestId('open-diagnostics-link')).toBeNull()

    const toggle = screen.getByTestId('toggle-dev-diagnostics')
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    // Madde 19: zero explanatory description on Developer Diagnostics toggle
    expect(toggle.getAttribute('aria-describedby')).toBeNull()
    expect(document.getElementById('devDiagnosticsMode-desc')).toBeNull()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(localStorage.getItem('iett:dev-diagnostics')).toBe('true')

    const openLink = screen.getByTestId('open-diagnostics-link')
    expect(openLink).toHaveAttribute('href', '/settings/diagnostics')
    expect(openLink).toHaveTextContent('Açılış Tanılama Ekranını Aç →')

    fireEvent.click(openLink)
    expect(await screen.findByTestId('startup-trace-panel')).toBeInTheDocument()
    expect(screen.queryByText(/milisaniye bazında aşama süreleri/i)).toBeNull()
    expect(screen.getByTestId('startup-trace-empty')).toHaveTextContent('açılış izi kaydı bulunamadı')
    expect(screen.queryByTestId('startup-trace-waterfall')).toBeNull()
  })

  it('redirects direct /settings/diagnostics to /settings/advanced when Developer Diagnostics toggle is disabled (MEDIUM #7)', async () => {
    localStorage.removeItem('iett:dev-diagnostics')
    renderSettings('/settings/diagnostics')

    // Redirected to Advanced section without mounting StartupTracePanel
    expect(await screen.findByTestId('toggle-dev-diagnostics')).toBeInTheDocument()
    expect(screen.queryByTestId('startup-trace-panel')).toBeNull()
  })

  it('renders deep diagnostics waterfall, paint timings, resources, CacheStorage, and copy/download JSON on /settings/diagnostics', async () => {
    localStorage.setItem('iett:dev-diagnostics', 'true')
    resetStartupTraceForTests({ initialHome: true })
    vi.spyOn(performance, 'getEntriesByType').mockImplementation((type: string) => {
      if (type === 'navigation') {
        return [
          {
            workerStart: 12.4,
            fetchStart: 18.0,
            domainLookupStart: 18.0,
            domainLookupEnd: 21.5,
            connectStart: 21.5,
            connectEnd: 30.0,
            requestStart: 30.0,
            responseStart: 40.0,
            responseEnd: 45.2,
            domInteractive: 88.6,
            domComplete: 140.2,
            domContentLoadedEventEnd: 95.1,
          } as unknown as PerformanceEntry,
        ]
      }
      if (type === 'paint') {
        return [
          { name: 'first-paint', startTime: 72.5 } as PerformanceEntry,
          { name: 'first-contentful-paint', startTime: 91.3 } as PerformanceEntry,
        ]
      }
      if (type === 'resource') {
        return [
          {
            name: 'https://iett.example/runtime-config.js',
            initiatorType: 'script',
            duration: 14.2,
            transferSize: 0,
            decodedBodySize: 512,
            encodedBodySize: 512,
          } as unknown as PerformanceEntry,
          {
            name: 'https://iett.example/v1/home/bundle/stream',
            initiatorType: 'fetch',
            duration: 120.5,
            transferSize: 4096,
            decodedBodySize: 8192,
            encodedBodySize: 4096,
          } as unknown as PerformanceEntry,
        ]
      }
      return []
    })

    const mockCaches = {
      keys: vi.fn().mockResolvedValue(['iett-api', 'map-tiles-v3']),
      open: vi.fn().mockImplementation(async (name: string) => ({
        keys: vi.fn().mockResolvedValue(name === 'iett-api' ? [{}, {}, {}] : [{}]),
      })),
    }
    vi.stubGlobal('caches', mockCaches)

    const nowSpy = vi.spyOn(performance, 'now')
    nowSpy.mockReturnValueOnce(50).mockReturnValueOnce(110).mockReturnValueOnce(185).mockReturnValueOnce(185)
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
    markStartupSpan('boot:first-row', { kind: 'stop', code: '301341' })
    completeStartupColdBatch({ ok: true })

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const createObjectURL = vi.fn().mockReturnValue('blob:mock-trace')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }))
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    renderSettings('/settings/diagnostics')

    expect(await screen.findByTestId('startup-trace-ready-value')).toHaveTextContent('0.185s (185 ms)')
    expect(screen.getByTestId('startup-trace-phase-badge')).toHaveTextContent('ready')
    expect(screen.getByTestId('startup-trace-transport-value')).toHaveTextContent('stream')

    const navMilestones = screen.getByTestId('startup-trace-nav-milestones')
    expect(navMilestones).toHaveTextContent('workerStart:')
    expect(navMilestones).toHaveTextContent('12.4 ms')
    expect(navMilestones).toHaveTextContent('TTFB:')
    expect(navMilestones).toHaveTextContent('HTML responseEnd:')
    expect(navMilestones).toHaveTextContent('45.2 ms')
    expect(navMilestones).toHaveTextContent('domInteractive:')
    expect(navMilestones).toHaveTextContent('88.6 ms')
    expect(navMilestones).toHaveTextContent('first-contentful-paint (FCP):')
    expect(navMilestones).toHaveTextContent('91.3 ms')

    const resourceRows = screen.getAllByTestId('startup-trace-resource-row')
    expect(resourceRows).toHaveLength(2)
    expect(resourceRows[0]).toHaveTextContent('/runtime-config.js')
    expect(resourceRows[0]).toHaveTextContent('SW / Önbellek')
    expect(resourceRows[1]).toHaveTextContent('/v1/home/bundle/stream')
    expect(resourceRows[1]).toHaveTextContent('Ağ 4.0 KB')

    const cacheChips = await screen.findAllByTestId('startup-trace-cache-chip')
    expect(cacheChips).toHaveLength(2)
    expect(cacheChips[0]).toHaveTextContent('iett-api')
    expect(cacheChips[0]).toHaveTextContent('3 kayıt')

    const spanRows = screen.getAllByTestId('startup-trace-span-row')
    expect(spanRows.length).toBeGreaterThanOrEqual(3)
    expect(screen.getByTestId('startup-trace-waterfall')).toHaveTextContent('boot:bundle-open')
    expect(screen.getByTestId('startup-trace-waterfall')).toHaveTextContent('boot:first-row')
    expect(screen.getByTestId('startup-trace-waterfall')).toHaveTextContent('boot:ready')

    // Copy JSON
    fireEvent.click(screen.getByTestId('startup-trace-copy-btn'))
    expect(writeText).toHaveBeenCalledTimes(1)
    const copiedPayload = JSON.parse(writeText.mock.calls[0][0] as string)
    expect(copiedPayload.status.readyMs).toBe(185)
    expect(copiedPayload.transport).toBe('stream')
    expect(copiedPayload.spans.length).toBeGreaterThanOrEqual(3)
    expect(copiedPayload.resources).toHaveLength(2)
    expect(await screen.findByText('✓ JSON Kopyalandı')).toBeInTheDocument()

    // Download JSON
    fireEvent.click(screen.getByTestId('startup-trace-download-btn'))
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(anchorClick).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-trace')
    })
  })
})
