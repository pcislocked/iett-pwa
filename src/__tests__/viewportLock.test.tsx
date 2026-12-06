import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import fs from 'node:fs'
import path from 'node:path'
import AppBar from '@/components/AppBar'

describe('iPad/iOS viewport lock and non-scrollable AppBar (BUG-04)', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf-8')

  it('locks html, body, and #root against root scrolling and rubber-banding', () => {
    expect(css).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overflow:\s*hidden;/)
    expect(css).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overscroll-behavior:\s*none;/)
  })

  it('pins .app-shell to viewport edges with 100% and 100dvh cascade', () => {
    const shellMatch = css.match(/\.app-shell\s*\{([^}]*)\}/)
    expect(shellMatch).not.toBeNull()
    const block = shellMatch![1]
    expect(block).toContain('position: fixed;')
    expect(block).toContain('top: 0;')
    expect(block).toContain('right: 0;')
    expect(block).toContain('bottom: 0;')
    expect(block).toContain('left: 0;')
    expect(block).toContain('height: 100%;')
    expect(block).toContain('height: 100dvh;')
    expect(block).not.toContain('100svh')
  })

  it('marks AppBar root with touch-none and overscroll-none so dragging cannot scroll viewport', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppBar />
      </MemoryRouter>,
    )
    const bar = container.querySelector('[data-dpad-bar]')
    expect(bar).not.toBeNull()
    expect(bar?.className).toContain('touch-none')
    expect(bar?.className).toContain('overscroll-none')
    expect(bar?.className).toContain('select-none')
  })
})
