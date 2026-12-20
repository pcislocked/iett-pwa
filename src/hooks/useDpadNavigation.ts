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
  `${EDITABLE_TARGET}, input[type="radio"], [role="slider"], [data-dpad-ignore]`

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

function findOpenPopup(doc: Document): HTMLElement | null {
  const popups = doc.querySelectorAll<HTMLElement>(
    '[role="listbox"][data-dpad-escape-trap="true"], [role="menu"][data-dpad-escape-trap="true"]',
  )
  for (let i = popups.length - 1; i >= 0; i--) {
    if (isVisible(popups[i])) return popups[i]
  }
  return null
}

function hasVisibleEscapeTrap(doc: Document, targetEl: Element | null): boolean {
  const activeEl = doc.activeElement instanceof Element ? doc.activeElement : null
  if (
    targetEl?.closest('[data-dpad-escape-trap="true"]') ||
    activeEl?.closest('[data-dpad-escape-trap="true"]')
  ) {
    return true
  }
  const traps = doc.querySelectorAll<HTMLElement>('[data-dpad-escape-trap="true"]')
  for (let i = traps.length - 1; i >= 0; i--) {
    const trap = traps[i]
    if (trap.closest('[inert], [aria-hidden="true"], [data-dpad-exiting="true"]')) continue
    const cs = window.getComputedStyle(trap)
    if (cs.visibility !== 'hidden' && cs.display !== 'none') return true
  }
  return false
}

function getScope(doc: Document): ParentNode {
  return findOpenPopup(doc) ?? findOpenModal(doc) ?? doc
}

function canScrollInDir(el: HTMLElement, dir: 'up' | 'down'): boolean {
  if (el.clientHeight <= 0 || el.scrollHeight <= el.clientHeight + 2) return false
  return dir === 'down'
    ? el.scrollTop + el.clientHeight < el.scrollHeight - 2
    : el.scrollTop > 2
}

function isScrollableElement(el: HTMLElement): boolean {
  if (el.scrollHeight <= el.clientHeight + 2) return false
  const oy = window.getComputedStyle(el).overflowY
  return oy === 'auto' || oy === 'scroll' || oy === 'overlay'
}

function findVerticalScroller(
  active: HTMLElement | null,
  scope: ParentNode,
  dir: 'up' | 'down',
): HTMLElement | null {
  let node: HTMLElement | null = active?.parentElement ?? null
  const scopeEl = scope instanceof Element ? scope : null
  while (node && node !== document.body && node !== document.documentElement) {
    if (!node.closest(BAR_SELECTOR) && isScrollableElement(node) && canScrollInDir(node, dir)) {
      return node
    }
    if (scopeEl && node === scopeEl) break
    node = node.parentElement
  }

  // Fallback for fixed sticky headers whose focus is outside the scrollable body container
  const rootEl = scope instanceof Element ? scope : document.body
  if (!rootEl) return null
  let best: HTMLElement | null = null
  let bestHeight = 0
  const candidates = rootEl.querySelectorAll<HTMLElement>('div, main, section')
  for (const el of candidates) {
    if (el.closest('[inert], [aria-hidden="true"], [data-dpad-exiting="true"], [data-dpad-bar], [role="menu"], [role="listbox"]')) {
      continue
    }
    if (el.classList.contains('leaflet-container')) continue
    if (!isScrollableElement(el) || !canScrollInDir(el, dir)) continue
    const r = el.getBoundingClientRect()
    if (r.height > bestHeight && r.width > 0) {
      bestHeight = r.height
      best = el
    }
  }
  return best
}

function scrollVertically(scroller: HTMLElement, dir: 'up' | 'down'): void {
  const step = Math.max(80, Math.round(scroller.clientHeight * 0.4))
  const delta = dir === 'down' ? step : -step
  if (typeof scroller.scrollBy === 'function') {
    scroller.scrollBy({ top: delta, behavior: 'auto' })
  } else {
    scroller.scrollTop += delta
  }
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

  // 1. Back navigation: Escape / GoBack / BrowserBack / XF86Back / non-input Backspace
  if (
    options?.onBack &&
    (e.key === 'Escape' ||
      e.key === 'GoBack' ||
      e.key === 'BrowserBack' ||
      e.key === 'XF86Back' ||
      e.key === 'Backspace')
  ) {
    // Let open modal dialogs or dismissible overlays (e.g. MapStopCard, MapDpadControls) handle Escape/Back themselves
    if (findOpenModal(doc) !== null || hasVisibleEscapeTrap(doc, targetEl)) return false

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

  // 2. Enter (OK) on native radios (hardware OK key) and non-native custom ARIA interactive elements
  if (e.key === 'Enter' && targetEl instanceof HTMLElement) {
    if (
      targetEl instanceof HTMLInputElement &&
      targetEl.type === 'radio' &&
      !targetEl.disabled
    ) {
      e.preventDefault()
      targetEl.click()
      return true
    }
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

  // Allow vertical D-pad movement from:
  // - ArrowDown from single-line search/text/url inputs (keeps ArrowUp/Left/Right native)
  // - ArrowUp/ArrowDown from <input type="number"> and closed <select> controls so keys
  //   navigate Settings rows instead of spinning numbers or silently changing options.
  const allowVerticalNavFromControl =
    (targetEl instanceof HTMLSelectElement && (dir === 'down' || dir === 'up')) ||
    (targetEl instanceof HTMLInputElement &&
      ((targetEl.type === 'number' && (dir === 'down' || dir === 'up')) ||
        ((targetEl.type === 'search' || targetEl.type === 'text' || targetEl.type === 'url') &&
          dir === 'down')))

  if (!allowVerticalNavFromControl && targetEl && targetEl.closest(IGNORE_ARROW_TARGET)) {
    return false
  }

  const scope = getScope(doc)
  // Completely skip maps (.leaflet-container and all inner controls/markers/blips) in
  // spatial D-pad navigation for v0.5.0 so arrows hop cleanly over maps to UI controls.
  const els = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('.leaflet-container') && isVisible(el),
  )

  const active = doc.activeElement as HTMLElement | null
  const activeInBar = Boolean(active?.closest(BAR_SELECTOR))
  let next: HTMLElement | null = null
  let contentNext: HTMLElement | null = null

  if (els.length > 0) {
    if (!active || active === doc.body || (!els.includes(active) && !active.closest('.leaflet-container'))) {
      next = els[0]
      contentNext = next
    } else {
      const cur = active.getBoundingClientRect()
      const cands = els.filter((x) => x !== active).map((el) => ({ el, r: el.getBoundingClientRect() }))
      if (!activeInBar) {
        // Prefer page content; the bottom app bar is only reached when content runs out.
        const content = cands.filter((c) => !c.el.closest(BAR_SELECTOR))
        contentNext = pickCandidate(cur, content, dir)
        next = contentNext
        if (!next && dir === 'down') next = pickCandidate(cur, cands, dir)
      } else {
        next = pickCandidate(cur, cands, dir)
      }
    }
  }

  if ((dir === 'down' || dir === 'up') && !activeInBar) {
    const scroller = findVerticalScroller(active, scope, dir)
    if (scroller) {
      const vr = scroller.getBoundingClientRect()
      const nextIsOffscreen = (() => {
        if (!contentNext) return true
        if (vr.height <= 0) return false
        const nr = contentNext.getBoundingClientRect()
        return dir === 'down' ? nr.top > vr.bottom - 16 : nr.bottom < vr.top + 16
      })()
      if (nextIsOffscreen) {
        e.preventDefault()
        scrollVertically(scroller, dir)
        return true
      }
    }
  }

  if (!next) {
    const pullHost = active?.closest('[data-dpad-pull-refresh="true"]') as HTMLElement | null
    if (dir === 'up' && !activeInBar && pullHost && pullHost.scrollTop <= 2) {
      const pullEvent = new CustomEvent('iett:dpad-pull-refresh', { cancelable: true })
      if (!pullHost.dispatchEvent(pullEvent)) {
        e.preventDefault()
        return true
      }
    }
    if (targetEl?.closest('.leaflet-container')) {
      e.preventDefault()
      return true
    }
    return false
  }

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
      if (handleDpadKey(e, document, onBackRef.current ? { onBack: onBackRef.current } : undefined)) {
        e.stopPropagation()
        e.stopImmediatePropagation?.()
      }
    }
    if (controller) {
      document.addEventListener('keydown', onKey, { capture: true, signal: controller.signal })
    } else {
      document.addEventListener('keydown', onKey, { capture: true })
    }
    return () => {
      controller?.abort()
      // Always remove explicitly as fallback for legacy Android WebViews (Chromium < 90)
      document.removeEventListener('keydown', onKey, { capture: true })
    }
  }, [])
}
