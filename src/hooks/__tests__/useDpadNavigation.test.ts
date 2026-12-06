import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { handleDpadKey, pickCandidate, useDpadNavigation } from '@/hooks/useDpadNavigation'

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
    toJSON: () => ({}),
  } as DOMRect
}

function place(el: HTMLElement, r: DOMRect) {
  el.getBoundingClientRect = () => r
}

function press(key: string): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  handleDpadKey(e)
  return e
}

describe('pickCandidate', () => {
  it('prefers aligned candidates in the pressed direction', () => {
    const a = document.createElement('button')
    const b = document.createElement('button')
    const cur = rect(0, 0, 100, 40)
    const res = pickCandidate(cur, [
      { el: a, r: rect(150, 50, 50, 40) }, // diagonal, closer gap
      { el: b, r: rect(0, 100, 100, 40) }, // aligned below
    ], 'down')
    expect(res).toBe(b)
  })

  it('returns null when nothing lies in the direction', () => {
    const a = document.createElement('button')
    expect(pickCandidate(rect(0, 100, 100, 40), [{ el: a, r: rect(0, 0, 100, 40) }], 'down')).toBeNull()
  })
})

describe('handleDpadKey', () => {
  let b1: HTMLButtonElement, b2: HTMLButtonElement, b3: HTMLButtonElement, bar: HTMLButtonElement

  beforeEach(() => {
    document.body.innerHTML = `
      <main><button id="b1">1</button><button id="b2">2</button><button id="b3">3</button>
      <input id="txt" type="text" /></main>
      <div data-dpad-bar><button id="bar">bar</button></div>`
    b1 = document.getElementById('b1') as HTMLButtonElement
    b2 = document.getElementById('b2') as HTMLButtonElement
    b3 = document.getElementById('b3') as HTMLButtonElement
    bar = document.getElementById('bar') as HTMLButtonElement
    place(b1, rect(0, 0, 240, 40))
    place(b2, rect(0, 50, 240, 40))
    place(b3, rect(0, 100, 240, 40))
    place(document.getElementById('txt') as HTMLElement, rect(0, 150, 240, 30))
    place(bar, rect(0, 280, 46, 40))
  })

  it('focuses the first element when nothing is focused', () => {
    const e = press('ArrowDown')
    expect(document.activeElement).toBe(b1)
    expect(e.defaultPrevented).toBe(true)
  })

  it('moves focus down and up geometrically', () => {
    b1.focus()
    press('ArrowDown')
    expect(document.activeElement).toBe(b2)
    press('ArrowDown')
    expect(document.activeElement).toBe(b3)
    press('ArrowUp')
    expect(document.activeElement).toBe(b2)
  })

  it('does not hijack arrows inside text inputs', () => {
    const txt = document.getElementById('txt') as HTMLInputElement
    txt.focus()
    const ev = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
    txt.dispatchEvent(ev)
    expect(handleDpadKey(ev)).toBe(false)
    expect(document.activeElement).toBe(txt)
  })

  it('leaves the event alone when no candidate exists (native scroll)', () => {
    b1.focus()
    const e = press('ArrowUp')
    expect(e.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(b1)
  })

  it('scopes navigation to an open modal dialog', () => {
    const dlg = document.createElement('div')
    dlg.setAttribute('role', 'dialog')
    dlg.setAttribute('aria-modal', 'true')
    dlg.innerHTML = '<button id="d1">d1</button>'
    document.body.appendChild(dlg)
    place(dlg, rect(0, 0, 240, 200))
    place(document.getElementById('d1') as HTMLElement, rect(10, 10, 100, 40))
    b1.focus()
    press('ArrowDown')
    expect(document.activeElement?.id).toBe('d1')
  })

  it('ignores modifier keys and non-arrow keys', () => {
    b1.focus()
    const e = new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, cancelable: true })
    expect(handleDpadKey(e)).toBe(false)
    expect(handleDpadKey(new KeyboardEvent('keydown', { key: 'a' }))).toBe(false)
  })

  it('prevents sibling capture listeners from double-stepping (+2) through popup menu items', () => {
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    menu.setAttribute('data-dpad-escape-trap', 'true')
    const labels = ['Haritayı Gizle', 'Yol Tarifi Al', 'Durak Bilgisi', 'Favori', 'Sabitle', 'Yenile', 'Zaman Damgaları']
    const items = labels.map((label, idx) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.setAttribute('role', 'menuitem')
      btn.textContent = label
      menu.appendChild(btn)
      place(btn, rect(100, 50 + idx * 36, 200, 32))
      return btn
    })
    document.body.appendChild(menu)
    place(menu, rect(100, 44, 200, 300))

    let escapeSeenByMenu = false
    const menuDocCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        escapeSeenByMenu = true
        return
      }
      if (e.key === 'ArrowDown') {
        const cur = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(cur + 1) % items.length]?.focus()
      }
    }

    const { unmount } = renderHook(() => useDpadNavigation())
    document.addEventListener('keydown', menuDocCapture, true)

    try {
      items[0].focus()
      const visited: string[] = [document.activeElement?.textContent ?? '']
      for (let i = 0; i < 6; i++) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
        visited.push(document.activeElement?.textContent ?? '')
      }
      expect(visited).toEqual(labels)
      expect(visited[5]).toBe('Yenile')

      // Wraps cleanly at bottom edge and passes Escape through to the menu handler
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      expect(document.activeElement).toBe(items[0])

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(escapeSeenByMenu).toBe(true)
    } finally {
      document.removeEventListener('keydown', menuDocCapture, true)
      unmount()
    }
  })
})
