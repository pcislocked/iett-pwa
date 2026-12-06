import { useState, useRef, useEffect, useCallback, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

interface PullToRefreshProps {
  onRefresh: () => Promise<void>
  children: ReactNode
  onScroll?: React.UIEventHandler<HTMLDivElement>
  innerRef?: React.RefObject<HTMLDivElement | null>
}

export default function PullToRefresh({ onRefresh, children, onScroll, innerRef }: PullToRefreshProps) {
  const { t } = useTranslation()
  const defaultRef = useRef<HTMLDivElement>(null)
  const containerRef = innerRef || defaultRef
  const dpadBtnRef = useRef<HTMLButtonElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const [pullDistance, setPullDistance] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [dpadPromptOpen, setDpadPromptOpen] = useState(false)
  const pullDistanceRef = useRef(0)
  const refreshingRef = useRef(false)
  const onRefreshRef = useRef(onRefresh)
  onRefreshRef.current = onRefresh
  const isMountedRef = useRef(true)
  const startY = useRef(0)
  const currentY = useRef(0)
  const isPulling = useRef(false)
  const maxPull = 120
  const threshold = 60

  const handleDpadRefresh = useCallback(async () => {
    if (refreshingRef.current) return
    refreshingRef.current = true
    if (isMountedRef.current) setRefreshing(true)
    try {
      await onRefreshRef.current()
    } finally {
      refreshingRef.current = false
      if (isMountedRef.current) {
        setRefreshing(false)
        setDpadPromptOpen(false)
      }
      if (returnFocusRef.current && returnFocusRef.current.isConnected) {
        returnFocusRef.current.focus()
      }
    }
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onDpadPrompt = (ev: Event) => {
      ev.preventDefault()
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setDpadPromptOpen(true)
      window.requestAnimationFrame(() => {
        dpadBtnRef.current?.focus()
      })
    }
    el.addEventListener('iett:dpad-pull-refresh', onDpadPrompt)
    return () => el.removeEventListener('iett:dpad-pull-refresh', onDpadPrompt)
  }, [containerRef])

  useEffect(() => {
    isMountedRef.current = true
    const el = containerRef.current
    if (!el) return

    const updatePullDistance = (val: number) => {
      pullDistanceRef.current = val
      if (isMountedRef.current) setPullDistance(val)
    }

    const updateRefreshing = (val: boolean) => {
      refreshingRef.current = val
      if (isMountedRef.current) setRefreshing(val)
    }

    const onTouchStart = (e: TouchEvent) => {
      // Only pull if we are at the very top of the scroll container
      if (el.scrollTop > 0) return
      startY.current = e.touches[0].clientY
      isPulling.current = true
    }

    const onTouchMove = (e: TouchEvent) => {
      if (!isPulling.current || refreshingRef.current) return
      currentY.current = e.touches[0].clientY
      const dy = currentY.current - startY.current
      if (dy > 0 && el.scrollTop <= 0) {
        // Prevent default scroll behavior
        if (e.cancelable) e.preventDefault()
        // Dampen the pull
        const pull = Math.min(dy * 0.5, maxPull)
        updatePullDistance(pull)
      }
    }

    const onTouchCancel = () => {
      if (!isPulling.current) return
      isPulling.current = false
      if (!refreshingRef.current) {
        updatePullDistance(0)
      }
    }

    const onTouchEnd = async () => {
      if (!isPulling.current) return
      isPulling.current = false

      if (pullDistanceRef.current > threshold && !refreshingRef.current) {
        updateRefreshing(true)
        updatePullDistance(50) // hold at 50px
        try {
          await onRefreshRef.current()
        } finally {
          updateRefreshing(false)
          updatePullDistance(0)
        }
      } else {
        updatePullDistance(0)
      }
    }

    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchCancel, { passive: true })

    return () => {
      isMountedRef.current = false
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchCancel)
    }
  }, [containerRef])

  return (
    <div
      ref={containerRef as React.RefObject<HTMLDivElement>}
      data-dpad-pull-refresh="true"
      onScroll={onScroll}
      className="flex-1 overflow-y-auto overscroll-none relative"
      style={{ WebkitOverflowScrolling: 'touch' }}
    >
      <div
        className="absolute top-0 left-0 w-full flex justify-center items-center pointer-events-none transition-transform duration-200 z-50"
        style={{
          height: '60px',
          transform: `translateY(${pullDistance > 0 ? pullDistance - 60 : -60}px)`,
          opacity: pullDistance / threshold
        }}
      >
        {refreshing ? (
          <div className="bg-surface-card shadow-lg rounded-full p-2 flex items-center justify-center">
            <svg className="w-5 h-5 text-[var(--wp-accent)] animate-spin" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" className="opacity-25" />
              <path fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" className="opacity-75" />
            </svg>
          </div>
        ) : (
          <div
            className="bg-surface-card shadow-lg rounded-full p-2 flex items-center justify-center transition-transform"
            style={{ transform: `rotate(${pullDistance * 3}deg)` }}
          >
            <svg
              className="w-5 h-5 text-text-muted"
              fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </div>
        )}
      </div>

      <div
        style={{
          transform: `translateY(${pullDistance}px)`,
          transition: isPulling.current ? 'none' : 'transform 0.2s cubic-bezier(0.25, 0.46, 0.45, 0.94)'
        }}
      >
        {dpadPromptOpen && (
          <div className="px-4 py-2 bg-surface-card border-b border-surface-border flex justify-center">
            <button
              ref={dpadBtnRef}
              type="button"
              data-testid="dpad-refresh-btn"
              disabled={refreshing}
              onClick={() => { void handleDpadRefresh() }}
              onBlur={(ev) => {
                if (!refreshing && !ev.currentTarget.contains(ev.relatedTarget as Node)) {
                  setDpadPromptOpen(false)
                }
              }}
              onKeyDown={(ev) => {
                if (ev.key === 'Escape' || ev.key === 'GoBack' || ev.key === 'BrowserBack') {
                  ev.preventDefault()
                  ev.stopPropagation()
                  setDpadPromptOpen(false)
                  if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus()
                }
              }}
              className="w-full max-w-2xl py-2 px-3 rounded-xl bg-brand-600/15 border border-brand-500/40 text-brand-400 text-xs font-semibold flex items-center justify-center gap-2 hover:bg-brand-600/25 disabled:opacity-60"
            >
              <svg
                className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
                aria-hidden="true"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>{refreshing ? t('common.loading', { defaultValue: 'Yükleniyor…' }) : t('common.refreshPrompt', { defaultValue: 'Yenile?' })}</span>
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  )
}
