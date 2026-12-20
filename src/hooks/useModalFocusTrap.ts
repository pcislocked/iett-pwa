import { useEffect, useRef, type RefObject } from 'react'

const MODAL_FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function getVisibleFocusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.closest('[inert], [aria-hidden="true"]')) return false
    const cs = window.getComputedStyle(el)
    return cs.display !== 'none' && cs.visibility !== 'hidden'
  })
}

const MODAL_BACK_KEYS = new Set(['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'XF86Back'])

export interface UseModalFocusTrapOptions {
  /** Element to receive initial focus (supports tabIndex={-1} headings). */
  initialFocusRef?: RefObject<HTMLElement | null>
  /** Optional explicit element to restore focus to on close/unmount (preferred over stale/unmounted activeElement). */
  restoreFocusRef?: RefObject<HTMLElement | null>
  /** Called when Escape / hardware Back is pressed and no nested escape trap consumes it first. */
  onEscape?: () => void
  /** Re-apply initialFocusRef whenever this value changes (e.g. step transitions). */
  focusKey?: string | number
  /** Restore focus to the element that triggered the modal on unmount/close. */
  restoreFocus?: boolean
}

/**
 * Shared accessible modal focus manager:
 * - Moves focus into the dialog on open (including programmatic headings)
 * - Contains Tab and Shift+Tab cleanly even when a non-tabbable heading/container holds focus
 * - Respects nested `[data-dpad-escape-trap="true"]` widgets before handling Back/Escape
 * - Restores focus to the opener element (or explicit restoreFocusRef) on close/unmount
 */
export function useModalFocusTrap(
  dialogRef: RefObject<HTMLElement | null>,
  isOpen = true,
  options?: UseModalFocusTrapOptions,
): void {
  const { initialFocusRef, restoreFocusRef, onEscape, focusKey, restoreFocus = true } = options ?? {}
  const onEscapeRef = useRef(onEscape)
  const initialFocusRefRef = useRef(initialFocusRef)
  const restoreFocusRefRef = useRef(restoreFocusRef)

  useEffect(() => {
    onEscapeRef.current = onEscape
  }, [onEscape])

  useEffect(() => {
    initialFocusRefRef.current = initialFocusRef
  }, [initialFocusRef])

  useEffect(() => {
    restoreFocusRefRef.current = restoreFocusRef
  }, [restoreFocusRef])

  // Save & restore opener focus across open/close lifecycle
  useEffect(() => {
    if (!isOpen) return
    const prev = document.activeElement
    const dialog = dialogRef.current
    const target =
      initialFocusRefRef.current?.current ??
      (dialog ? getVisibleFocusables(dialog)[0] ?? dialog : null)
    target?.focus()

    return () => {
      if (!restoreFocus) return
      const explicitTarget = restoreFocusRefRef.current?.current
      const fallbackTarget =
        explicitTarget && document.contains(explicitTarget) && explicitTarget !== document.body
          ? explicitTarget
          : prev instanceof HTMLElement && document.contains(prev) && prev !== document.body
            ? prev
            : null
      fallbackTarget?.focus()
    }
  }, [dialogRef, isOpen, restoreFocus])

  // Re-focus when focusKey changes (e.g., multi-step modals)
  const prevFocusKeyRef = useRef(focusKey)
  useEffect(() => {
    if (!isOpen) return
    if (prevFocusKeyRef.current === focusKey) return
    prevFocusKeyRef.current = focusKey
    const dialog = dialogRef.current
    const target =
      initialFocusRefRef.current?.current ??
      (dialog ? getVisibleFocusables(dialog)[0] ?? dialog : null)
    target?.focus()
  }, [dialogRef, focusKey, isOpen])

  // Capture-phase keyboard handler for focus containment & Back/Escape keys
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      const dialog = dialogRef.current
      if (!dialog) return

      if (MODAL_BACK_KEYS.has(e.key)) {
        if (e.defaultPrevented) return
        const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null
        if (
          e.key === 'Backspace' &&
          activeEl &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            activeEl.isContentEditable)
        ) {
          return
        }
        // Yield to nested interactive escape traps inside the dialog (e.g. MockLocationPicker D-pad pan)
        const targetEl = e.target instanceof Element ? e.target : null
        const innerTrap =
          (activeEl?.closest('[data-dpad-escape-trap="true"]') ??
            targetEl?.closest('[data-dpad-escape-trap="true"]')) ||
          null
        if (innerTrap && innerTrap !== dialog && dialog.contains(innerTrap)) {
          return
        }
        if (onEscapeRef.current) {
          e.preventDefault()
          e.stopPropagation()
          onEscapeRef.current()
        }
        return
      }

      if (e.key !== 'Tab') return
      const focusables = getVisibleFocusables(dialog)
      if (focusables.length === 0) {
        e.preventDefault()
        dialog.focus()
        return
      }

      const active = document.activeElement as HTMLElement | null
      const activeIdx = active ? focusables.indexOf(active) : -1

      if (e.shiftKey) {
        // Covers first focusable, tabIndex=-1 heading/container, or focus outside dialog
        if (activeIdx <= 0) {
          e.preventDefault()
          focusables[focusables.length - 1].focus()
        }
      } else {
        if (activeIdx === -1 || activeIdx === focusables.length - 1) {
          e.preventDefault()
          focusables[0].focus()
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [dialogRef, isOpen])
}
