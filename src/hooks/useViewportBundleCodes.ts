import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export type BundleEntityKind = 'stop' | 'route'

const INITIAL_FALLBACK_VISIBLE_COUNT = 8
const SCROLL_DEBOUNCE_MS = 60

function makeKey(kind: BundleEntityKind, code: string): string {
  return `${kind}:${kind === 'route' ? code.trim().toUpperCase() : code.trim()}`
}

/**
 * Tracks which Home stop/route rows are currently within the viewport (+200px margin)
 * using a single shared IntersectionObserver.
 *
 * - Keeps initial Home requests bounded to on-screen rows (~5-8 items).
 * - Memoizes ref callbacks per entity key so progressive re-renders cause zero
 *   unobserve/observe churn.
 * - Batches newly revealed scroll rows with a 60ms debounce so scrolling produces
 *   compact delta requests instead of per-row bursts.
 * - Falls back cleanly in environments without IntersectionObserver (e.g. jsdom).
 */
export function useViewportBundleCodes(allStopCodes: string[], allRouteCodes: string[]) {
  const supportsObserver = typeof IntersectionObserver === 'function'
  const [visibleKeys, setVisibleKeys] = useState<Set<string>>(() => new Set())
  const [observerFired, setObserverFired] = useState(false)

  const observerRef = useRef<IntersectionObserver | null>(null)
  const elementsByKeyRef = useRef<Map<string, Set<Element>>>(new Map())
  const keyByElementRef = useRef<WeakMap<Element, string>>(new WeakMap())
  const intersectingElsByKeyRef = useRef<Map<string, Set<Element>>>(new Map())
  const callbackCacheRef = useRef<Map<string, (node: Element | null) => void>>(new Map())
  const currentElByCbKeyRef = useRef<Map<string, Element | null>>(new Map())
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hasCommittedFirstBatchRef = useRef(false)

  const flushVisibleKeys = useCallback(() => {
    const next = new Set<string>()
    for (const [key, els] of intersectingElsByKeyRef.current.entries()) {
      if (els.size > 0) next.add(key)
    }
    setObserverFired(true)
    setVisibleKeys((prev) => {
      if (prev.size === next.size) {
        let same = true
        for (const k of next) {
          if (!prev.has(k)) {
            same = false
            break
          }
        }
        if (same) return prev
      }
      return next
    })
  }, [])

  const scheduleFlush = useCallback(() => {
    if (!hasCommittedFirstBatchRef.current) {
      hasCommittedFirstBatchRef.current = true
      flushVisibleKeys()
      return
    }
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current)
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null
      flushVisibleKeys()
    }, SCROLL_DEBOUNCE_MS)
  }, [flushVisibleKeys])

  useEffect(() => {
    if (!supportsObserver) return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = keyByElementRef.current.get(entry.target)
          if (!key) continue
          let set = intersectingElsByKeyRef.current.get(key)
          if (entry.isIntersecting) {
            if (!set) {
              set = new Set<Element>()
              intersectingElsByKeyRef.current.set(key, set)
            }
            set.add(entry.target)
          } else if (set) {
            set.delete(entry.target)
            if (set.size === 0) {
              intersectingElsByKeyRef.current.delete(key)
            }
          }
        }
        scheduleFlush()
      },
      { root: null, rootMargin: '200px 0px', threshold: 0 },
    )
    observerRef.current = observer

    for (const els of elementsByKeyRef.current.values()) {
      for (const el of els) {
        observer.observe(el)
      }
    }

    return () => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
      observer.disconnect()
      observerRef.current = null
    }
  }, [supportsObserver, scheduleFlush])

  const registerRowRef = useCallback(
    (kind: BundleEntityKind, code: string, slotId?: string) => {
      const entityKey = makeKey(kind, code)
      const cbKey = slotId ? `${slotId}:${entityKey}` : entityKey
      const cached = callbackCacheRef.current.get(cbKey)
      if (cached) return cached

      const refFn = (node: Element | null) => {
        const prevEl = currentElByCbKeyRef.current.get(cbKey) ?? null
        if (prevEl === node) return

        if (prevEl) {
          observerRef.current?.unobserve(prevEl)
          keyByElementRef.current.delete(prevEl)
          const existingSet = elementsByKeyRef.current.get(entityKey)
          existingSet?.delete(prevEl)
          if (existingSet && existingSet.size === 0) {
            elementsByKeyRef.current.delete(entityKey)
          }
          const interSet = intersectingElsByKeyRef.current.get(entityKey)
          interSet?.delete(prevEl)
          if (interSet && interSet.size === 0) {
            intersectingElsByKeyRef.current.delete(entityKey)
          }
        }

        if (node) {
          currentElByCbKeyRef.current.set(cbKey, node)
          keyByElementRef.current.set(node, entityKey)
          let set = elementsByKeyRef.current.get(entityKey)
          if (!set) {
            set = new Set<Element>()
            elementsByKeyRef.current.set(entityKey, set)
          }
          set.add(node)
          observerRef.current?.observe(node)
        } else {
          currentElByCbKeyRef.current.delete(cbKey)
        }
      }

      callbackCacheRef.current.set(cbKey, refFn)
      return refFn
    },
    [],
  )

  const { visibleStopCodes, visibleRouteCodes } = useMemo(() => {
    if (!supportsObserver) {
      return {
        visibleStopCodes: allStopCodes,
        visibleRouteCodes: allRouteCodes,
      }
    }
    if (!observerFired) {
      // Before the first IntersectionObserver callback fires, seed with the top initial window
      // so the first stream opens immediately without waiting for layout paint.
      const stopsSeed = allStopCodes.slice(0, INITIAL_FALLBACK_VISIBLE_COUNT)
      const remaining = Math.max(0, INITIAL_FALLBACK_VISIBLE_COUNT - stopsSeed.length)
      const routesSeed = allRouteCodes.slice(0, remaining)
      return {
        visibleStopCodes: stopsSeed,
        visibleRouteCodes: routesSeed,
      }
    }
    const vStops = allStopCodes.filter((c) => visibleKeys.has(makeKey('stop', c)))
    const vRoutes = allRouteCodes.filter((c) => visibleKeys.has(makeKey('route', c)))
    return {
      visibleStopCodes: vStops,
      visibleRouteCodes: vRoutes,
    }
  }, [supportsObserver, observerFired, visibleKeys, allStopCodes, allRouteCodes])

  return {
    registerRowRef,
    visibleStopCodes,
    visibleRouteCodes,
    supportsObserver,
  }
}
