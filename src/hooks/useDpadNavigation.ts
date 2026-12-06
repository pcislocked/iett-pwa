import { useEffect, useRef } from 'react'

/**
 * Hardware D-pad / arrow-key spatial navigation (keypad phones such as the Qin F22
 * and smartwatch browsers).
 *
 * - Arrow keys move focus to the geometrically nearest focusable element in that direction.
 * - ArrowDown from single-line search/text inputs moves focus down to results.
 * - Enter activates native controls (buttons/links) and custom ARIA interactive roles.
 * - Escape / GoBack / BrowserBack (and Backspace outside editable inputs) triggers onBack
 *   when no modal dialog is open.
 * - Never hijacks arrows inside selects, textareas, sliders, or the Leaflet map.
 */

export type DpadDir = 'up' | 'down' | 'left' | 'right'

export interface DpadNavigationOptions {
  onBack?: () => void
}

const KEY_DIR: Record<string, DpadDir> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const EDITABLE_TARGET =
  'input:not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="reset"]), ' +
  'textarea, select, [contenteditable=""], [contenteditable="true"]'

const IGNORE_ARROW_TARGET =
  `${EDITABLE_TARGET}, [role="slider"], .leaflet-container, [data-dpad-ignore]`

const CUSTOM_ACTIVATABLE = '[role="button"], [role="tab"], [role="switch"]'
const NATIVE_ACTIVATABLE = 'button, a[href], input, select, textarea'

const BAR_SELECTOR = '[data-dpad-bar]'
const TOL = 1

export interface DpadCandidate {
  el: HTMLElement
  r: DOMRect
}

function isVisible(el: HTMLElement): boolean {
  if (el.closest('[inert], [aria-hidden="true"], [data-dpad-exiting="true"]')) return false
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return false
  const cs = window.getComputedStyle(el)
  return cs.visibility !== 'hidden' && cs.display !== 'none'
}

function findOpenModal(doc: Document): HTMLElement | null {
  const dialogs = doc.querySelectorAll<HTMLElement>(
    '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]',
  )
  for (let i = dialogs.length - 1; i >= 0; i--) {
    if (isVisible(dialogs[i])) return dialogs[i]
  }
  return null
}

function hasVisibleEscapeTrap(doc: Document): boolean {
  const traps = doc.querySelectorAll<HTMLElement>('[data-dpad-escape-trap="true"]')
  for (let i = traps.length - 1; i >= 0; i--) {
    if (isVisible(traps[i])) return true
  }
  return false
}

function getScope(doc: Document): ParentNode {
  return findOpenModal(doc) ?? doc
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

/** Returns true when the key was handled (focus moved, control activated, or back navigated). */
export function handleDpadKey(
  e: KeyboardEvent,
  doc: Document = document,
  options?: DpadNavigationOptions,
): boolean {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) {
    return false
  }

  const path = typeof e.composedPath === 'function' ? e.composedPath() : []
  const target = (path[0] ?? e.target) as EventTarget | null
  const targetEl = target instanceof Element ? target : null
  const isEditable = Boolean(targetEl && targetEl.closest(EDITABLE_TARGET))

  // 1. Back navigation: Escape / GoBack / BrowserBack / non-input Backspace
  if (
    options?.onBack &&
    (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack' || e.key === 'Backspace')
  ) {
    // Let open modal dialogs or dismissible overlays (e.g. MapStopCard) handle Escape/Back themselves
    if (findOpenModal(doc) !== null || hasVisibleEscapeTrap(doc)) return false

    // Never hijack Backspace inside editable controls
    if (e.key === 'Backspace' && isEditable) return false

    // Inside a non-empty search input, let Escape clear/stay on first press
    if (
      e.key === 'Escape' &&
      targetEl instanceof HTMLInputElement &&
      targetEl.type === 'search' &&
      targetEl.value.length > 0
    ) {
      return false
    }

    if (targetEl instanceof HTMLElement && isEditable) {
      targetEl.blur()
    }
    e.preventDefault()
    options.onBack()
    return true
  }

  // 2. Enter (OK) on non-native custom ARIA interactive elements
  if (e.key === 'Enter' && targetEl instanceof HTMLElement) {
    if (
      !targetEl.matches(NATIVE_ACTIVATABLE) &&
      targetEl.matches(CUSTOM_ACTIVATABLE) &&
      targetEl.getAttribute('aria-disabled') !== 'true'
    ) {
      e.preventDefault()
      targetEl.click()
      return true
    }
    return false
  }

  // 3. Spatial arrow navigation
  const dir = KEY_DIR[e.key]
  if (!dir) return false

  // Allow ArrowDown from single-line search/text inputs to jump into results below
  const allowDownFromSingleLineInput =
    dir === 'down' &&
    targetEl instanceof HTMLInputElement &&
    (targetEl.type === 'search' || targetEl.type === 'text')

  if (!allowDownFromSingleLineInput && targetEl && targetEl.closest(IGNORE_ARROW_TARGET)) {
    return false
  }

  const scope = getScope(doc)
  const els = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible)
  if (els.length === 0) return false

  const active = doc.activeElement as HTMLElement | null
  let next: HTMLElement | null = null
  if (!active || active === doc.body || !els.includes(active)) {
    next = els[0]
  } else {
    const cur = active.getBoundingClientRect()
    const cands = els.filter((x) => x !== active).map((el) => ({ el, r: el.getBoundingClientRect() }))
    const activeInBar = !!active.closest(BAR_SELECTOR)
    if (!activeInBar) {
      // Prefer page content; the bottom app bar is only reached when content runs out.
      const content = cands.filter((c) => !c.el.closest(BAR_SELECTOR))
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

export function useDpadNavigation(options?: DpadNavigationOptions): void {
  const onBack = options?.onBack
  const onBackRef = useRef(onBack)

  useEffect(() => {
    onBackRef.current = onBack
  }, [onBack])

  useEffect(() => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const onKey = (e: KeyboardEvent) => {
      handleDpadKey(e, document, onBackRef.current ? { onBack: onBackRef.current } : undefined)
    }
    if (controller) {
      document.addEventListener('keydown', onKey, { signal: controller.signal })
    } else {
      document.addEventListener('keydown', onKey)
    }
    return () => {
      controller?.abort()
      // Always remove explicitly as fallback for legacy Android WebViews (Chromium < 90)
      document.removeEventListener('keydown', onKey)
    }
  }, [])
}
