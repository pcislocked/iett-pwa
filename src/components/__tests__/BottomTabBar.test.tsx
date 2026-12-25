import { useMemo, type ReactNode } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import BottomTabBar from '../BottomTabBar'
import { BottomBarContext, useBottomBar, useBottomBarState } from '@/hooks/useBottomBar'

function BottomBarProvider({ children }: { children: ReactNode }) {
  const value = useBottomBarState()
  return <BottomBarContext.Provider value={value}>{children}</BottomBarContext.Provider>
}

function CustomTabsHarness({ onAction }: { onAction: () => void }) {
  const tabs = useMemo(
    () => [
      { label: 'Durak', icon: <span>S</span>, active: true, onPress: onAction },
      { label: 'Harita', icon: <span>M</span>, active: false, onPress: onAction },
    ],
    [onAction],
  )
  useBottomBar(tabs)
  return <BottomTabBar />
}

describe('BottomTabBar and MenuSheet', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders default 4 tabs, opens MenuSheet, traps focus, handles Escape, and navigates/opens external links', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)

    render(
      <BottomBarProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<BottomTabBar />} />
            <Route path="/favorites" element={<div data-testid="fav-page">Favorites</div>} />
            <Route path="/map" element={<div data-testid="map-page">Map</div>} />
            <Route path="/announcements" element={<div data-testid="ann-page">Announcements</div>} />
            <Route path="/settings" element={<div data-testid="settings-page">Settings</div>} />
          </Routes>
        </MemoryRouter>
      </BottomBarProvider>,
    )

    const menuBtn = screen.getByRole('button', { name: /Menü/i })
    fireEvent.click(menuBtn)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()

    // Shift+Tab from first item wraps to last item; Tab from last wraps to first
    const buttons = dialog.querySelectorAll('button')
    expect(buttons.length).toBeGreaterThanOrEqual(6)
    buttons[0].focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(buttons[buttons.length - 1])
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: false })
    expect(document.activeElement).toBe(buttons[0])

    // Escape closes sheet
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    // Reopen and click external Fare Tariff link
    fireEvent.click(menuBtn)
    fireEvent.click(screen.getByRole('button', { name: /Ücret Tarifesi/i }))
    expect(openSpy).toHaveBeenCalledWith(
      'https://iett.istanbul/icerik/IETT-Toplu-Ulasim-ucret-Tarifesi',
      '_blank',
      'noopener,noreferrer',
    )
    expect(screen.queryByRole('dialog')).toBeNull()

    // Reopen and click GitHub link
    fireEvent.click(menuBtn)
    fireEvent.click(screen.getByRole('button', { name: /GitHub/i }))
    expect(openSpy).toHaveBeenCalledWith(
      'https://github.com/pcislocked/iett-pwa',
      '_blank',
      'noopener,noreferrer',
    )

    // Reopen and navigate to Favorites
    fireEvent.click(menuBtn)
    fireEvent.click(screen.getByRole('button', { name: /Favoriler/i }))
    expect(screen.getByTestId('fav-page')).toBeInTheDocument()
  })

  it('navigates to map, announcements, and settings from MenuSheet', () => {
    for (const [labelRegex, destTestId] of [
      [/Filo Haritası|Harita/i, 'map-page'],
      [/Duyurular/i, 'ann-page'],
      [/Ayarlar/i, 'settings-page'],
    ] as const) {
      const { unmount } = render(
        <BottomBarProvider>
          <MemoryRouter initialEntries={['/']}>
            <Routes>
              <Route path="/" element={<BottomTabBar />} />
              <Route path="/map" element={<div data-testid="map-page">Map</div>} />
              <Route path="/announcements" element={<div data-testid="ann-page">Announcements</div>} />
              <Route path="/settings" element={<div data-testid="settings-page">Settings</div>} />
            </Routes>
          </MemoryRouter>
        </BottomBarProvider>,
      )

      fireEvent.click(screen.getByRole('button', { name: /Menü/i }))
      fireEvent.click(screen.getByRole('button', { name: labelRegex }))
      expect(screen.getByTestId(destTestId)).toBeInTheDocument()
      unmount()
    }
  })

  it('renders custom context-aware tabs when overridden via useBottomBar', () => {
    const onAction = vi.fn()
    render(
      <BottomBarProvider>
        <MemoryRouter initialEntries={['/stops/301341']}>
          <CustomTabsHarness onAction={onAction} />
        </MemoryRouter>
      </BottomBarProvider>,
    )

    const stopBtn = screen.getByRole('button', { name: /Durak/i })
    expect(stopBtn).toBeInTheDocument()
    fireEvent.click(stopBtn)
    expect(onAction).toHaveBeenCalledTimes(1)
  })
})
