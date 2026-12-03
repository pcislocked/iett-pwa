import { useEffect } from 'react'

/**
 * Hardware D-pad / arrow-key spatial navigation (keypad phones such as the Qin F22).
 *
 * - Arrow keys move focus to the geometrically nearest focusable element in that direction.
 * - Enter activates natively (buttons / links).
 * - Never hijacks arrows inside text fields, selects, sliders or the Leaflet map.
 * - If no candidate exists in the pressed direction, the event is left alone so the
 *   browser can scroll natively.
 */

export type DpadDir = 'up' | 'down' | 'left' | 'right'

const KEY_DIR: Record<string, DpadDir> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const IGNORE_TARGET =
  'input:not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="reset"]), ' +
  'textarea, select, [contenteditable=""], [contenteditable="true"], [role="slider"], ' +
  '.leaflet-container, [data-dpad-ignore]'

const BAR_SELECTOR = '[data-dpad-bar]'
const TOL = 1

export interface DpadCandidate {
  el: HTMLElement
  r: DOMRect
}

function isVisible(el: HTMLElement): boolean {
  if (el.closest('[inert], [aria-hidden="true"]')) return false
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return false
  const cs = window.getComputedStyle(el)
  return cs.visibility !== 'hidden' && cs.display !== 'none'
}

function getScope(doc: Document): ParentNode {
  const dialogs = doc.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')
  for (let i = dialogs.length - 1; i >= 0; i--) {
    if (isVisible(dialogs[i])) return dialogs[i]
  }
  return doc
}

/** Edge-based direction filter, aligned candidates first, then weighted fallback. */
export function pickCandidate(cur: DOMRect, cands: DpadCandidate[], dir: DpadDir): HTMLElement | null {
  let best: HTMLElement | null = null
  let bestAligned = false
  let bestScore = Infinity
  const curCx = cur.left + cur.width / 2
  const curCy = cur.top + cur.height / 2

  for (const { el, r } of cands) {
    let gap: number
    if (dir === 'down') {
      if (r.top < cur.bottom - TOL) continue
      gap = r.top - cur.bottom
    } else if (dir === 'up') {
      if (r.bottom > cur.top + TOL) continue
      gap = cur.top - r.bottom
    } else if (dir === 'right') {
      if (r.left < cur.right - TOL) continue
      gap = r.left - cur.right
    } else {
      if (r.right > cur.left + TOL) continue
      gap = cur.left - r.right
    }
    const vertical = dir === 'up' || dir === 'down'
    const aligned = vertical
      ? r.left < cur.right && r.right > cur.left
      : r.top < cur.bottom && r.bottom > cur.top
    const offset = vertical
      ? Math.abs(r.left + r.width / 2 - curCx)
      : Math.abs(r.top + r.height / 2 - curCy)
    const score = aligned ? gap + offset * 0.001 : gap + 2 * offset

    if ((aligned && !bestAligned) || (aligned === bestAligned && score < bestScore)) {
      best = el
      bestAligned = aligned
      bestScore = score
    }
  }
  return best
}

/** Returns true when focus was moved (and the event default prevented). */
export function handleDpadKey(e: KeyboardEvent, doc: Document = document): boolean {
  const dir = KEY_DIR[e.key]
  if (!dir) return false
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return false

  const path = typeof e.composedPath === 'function' ? e.composedPath() : []
  const target = (path[0] ?? e.target) as EventTarget | null
  if (target instanceof Element && target.closest(IGNORE_TARGET)) return false

  const scope = getScope(doc)
  const els = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible)
  if (els.length === 0) return false

  const active = doc.activeElement as HTMLElement | null
  let next: HTMLElement | null = null
  if (!active || active === doc.body || !els.includes(active)) {
    next = els[0]
  } else {
    const cur = active.getBoundingClientRect()
    const cands = els.filter(x => x !== active).map(el => ({ el, r: el.getBoundingClientRect() }))
    const activeInBar = !!active.closest(BAR_SELECTOR)
    if (!activeInBar) {
      // Prefer page content; the bottom app bar is only reached when content runs out.
      const content = cands.filter(c => !c.el.closest(BAR_SELECTOR))
      next = pickCandidate(cur, content, dir)
      if (!next && dir === 'down') next = pickCandidate(cur, cands, dir)
    } else {
      next = pickCandidate(cur, cands, dir)
    }
  }
  if (!next) return false

  e.preventDefault()
  next.focus()
  if (typeof next.scrollIntoView === 'function') {
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  return true
}

export function useDpadNavigation(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { handleDpadKey(e) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
