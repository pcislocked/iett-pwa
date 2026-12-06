import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, renderHook } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import fs from 'node:fs'
import path from 'node:path'
import AppBar from '@/components/AppBar'
import { useViewportLock } from '@/hooks/useViewportLock'
import * as platform from '@/utils/platform'

function LocationProbe() {
  const { pathname } = useLocation()
  return <div data-testid="pathname">{pathname}</div>
}

describe('iPad/iOS viewport lock and non-scrollable AppBar (BUG-04)', () => {
  const rawCss = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf-8')
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '')

  it('locks html, body, and #root with root background and standalone height', () => {
    expect(css).toMatch(/html\s*\{[^}]*background:\s*var\(--color-bg\);/)
    expect(css).toMatch(/body\s*\{[^}]*position:\s*fixed;/)
    expect(css).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overflow:\s*hidden;/)
    expect(css).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overscroll-behavior:\s*none;/)
    expect(css).toMatch(/@media\s*\(display-mode:\s*standalone\)[^}]*height:\s*100vh;/)
  })

  it('pins .app-shell via fixed inset edges without over-constraining height/width or 100dvh/100svh', () => {
    const shellMatch = css.match(/\.app-shell\s*\{([^}]*)\}/)
    expect(shellMatch).not.toBeNull()
    const block = shellMatch![1]
    expect(block).toContain('position: fixed;')
    expect(block).toContain('top: 0;')
    expect(block).toContain('right: 0;')
    expect(block).toContain('bottom: 0;')
    expect(block).toContain('left: 0;')
    expect(block).not.toContain('100dvh')
    expect(block).not.toContain('100svh')
    expect(block).not.toContain('height:')
    expect(block).not.toContain('width:')
  })

  it('marks AppBar root with touch-none, overscroll-none, safe-area-pb and keeps buttons clickable', () => {
    const { container, getByTestId } = render(
      <MemoryRouter initialEntries={['/']}>
        <LocationProbe />
        <AppBar />
      </MemoryRouter>,
    )
    const bar = container.querySelector('[data-dpad-bar]')
    expect(bar).not.toBeNull()
    expect(bar?.className).toContain('touch-none')
    expect(bar?.className).toContain('overscroll-none')
    expect(bar?.className).toContain('select-none')
    expect(bar?.className).toContain('safe-area-pb')

    const buttons = Array.from(container.querySelectorAll('button'))
    expect(buttons[0]).toBeDisabled() // Back disabled on /
    fireEvent.click(buttons[2]) // Search button
    expect(getByTestId('pathname').textContent).toBe('/search')
  })

  describe('useViewportLock hook', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    it('resets window scroll offset after iOS keyboard dismissal and cleans up listeners on unmount', () => {
      vi.spyOn(platform, 'isIOSDevice').mockReturnValue(true)
      const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      Object.defineProperty(window, 'scrollY', { value: 44, configurable: true })

      const vvListeners: Record<string, EventListener[]> = {}
      const fakeVV = {
        addEventListener: vi.fn((ev: string, cb: EventListener, opts?: AddEventListenerOptions) => {
          vvListeners[ev] = vvListeners[ev] || []
          vvListeners[ev].push(cb)
          opts?.signal?.addEventListener('abort', () => {
            vvListeners[ev] = (vvListeners[ev] || []).filter((fn) => fn !== cb)
          })
        }),
      }
      Object.defineProperty(window, 'visualViewport', { value: fakeVV, configurable: true })

      const { unmount } = renderHook(() => useViewportLock())

      window.dispatchEvent(new Event('focusout'))
      vi.advanceTimersByTime(60)
      expect(scrollToSpy).toHaveBeenCalledWith(0, 0)

      scrollToSpy.mockClear()
      vvListeners.resize?.forEach((fn) => fn(new Event('resize')))
      expect(scrollToSpy).toHaveBeenCalledWith(0, 0)

      unmount()
      scrollToSpy.mockClear()
      window.dispatchEvent(new Event('focusout'))
      vi.advanceTimersByTime(60)
      vvListeners.resize?.forEach((fn) => fn(new Event('resize')))
      expect(scrollToSpy).not.toHaveBeenCalled()
    })

    it('is a no-op on non-iOS devices', () => {
      vi.spyOn(platform, 'isIOSDevice').mockReturnValue(false)
      const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      Object.defineProperty(window, 'scrollY', { value: 20, configurable: true })

      renderHook(() => useViewportLock())
      window.dispatchEvent(new Event('focusout'))
      vi.advanceTimersByTime(60)
      expect(scrollToSpy).not.toHaveBeenCalled()
    })
  })

  it('defines pb-6-safe with a 1.5rem floor so bottom sheet CTAs never lose bottom padding', () => {
    const safeMatch = css.match(/\.pb-6-safe\s*\{([^}]*)\}/)
    expect(safeMatch).not.toBeNull()
    expect(safeMatch![1]).toContain('padding-bottom: 1.5rem')
    expect(safeMatch![1]).toContain('max(1.5rem, env(safe-area-inset-bottom, 0px))')
  })

  it('bounds AnimatedMain in-page fixed overlays above AppBar via a transform containing block', () => {
    const appTsx = fs.readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf-8')
    expect(appTsx).toContain("transform: 'translate3d(0, 0, 0)'")
  })
})
