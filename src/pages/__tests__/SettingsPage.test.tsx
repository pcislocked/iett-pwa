import fs from 'node:fs'
import path from 'node:path'
import { render, screen, fireEvent, within, renderHook } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import SettingsPage from '@/pages/SettingsPage'
import AppBar from '@/components/AppBar'
import { api } from '@/api/client'
import { DEFAULT_MOCK_LOCATION, useLocationManager } from '@/hooks/useLocationManager'
import { DISMISSED_STORAGE_KEY, SEEN_SINGLE_STORAGE_KEY } from '@/hooks/usePwaAnnouncements'
import { LAST_SEEN_VERSION_KEY, PREVIOUS_VERSION_KEY } from '@/hooks/useVersionBanner'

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

    const input = screen.getByDisplayValue('20') as HTMLInputElement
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
})
