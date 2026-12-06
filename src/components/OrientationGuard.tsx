import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useKioskMode } from '@/hooks/useKioskMode'

const DISMISS_STORAGE_KEY = 'iett_orientation_guard_dismissed'

function readHardwarePortrait(): boolean {
  if (typeof window === 'undefined' || !('screen' in window)) return false
  const orientType = window.screen?.orientation?.type
  return typeof orientType === 'string' && orientType.startsWith('portrait')
}

export default function OrientationGuard() {
  const { t } = useTranslation()
  const isKiosk = useKioskMode()
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(DISMISS_STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })
  const [isHardwarePortrait, setIsHardwarePortrait] = useState<boolean>(readHardwarePortrait)
  const [isViewportLandscape, setIsViewportLandscape] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(min-aspect-ratio: 3/2) and (max-height: 450px)').matches
  })
  const continueBtnRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    const orient = typeof window !== 'undefined' && 'screen' in window ? window.screen?.orientation : undefined
    if (!orient) return
    const syncOrient = () => setIsHardwarePortrait(readHardwarePortrait())
    syncOrient()
    orient.addEventListener?.('change', syncOrient)
    return () => {
      orient.removeEventListener?.('change', syncOrient)
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(min-aspect-ratio: 3/2) and (max-height: 450px)')
    const syncMatch = () => setIsViewportLandscape(mq.matches)
    syncMatch()
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', syncMatch)
      return () => mq.removeEventListener('change', syncMatch)
    }
    mq.addListener?.(syncMatch)
    return () => mq.removeListener?.(syncMatch)
  }, [])

  const isOverlayActive = !isKiosk && !dismissed && !isHardwarePortrait && isViewportLandscape

  useEffect(() => {
    if (!isOverlayActive) return
    const prev = document.activeElement
    continueBtnRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        e.preventDefault()
        continueBtnRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      if (prev instanceof HTMLElement && document.contains(prev)) {
        prev.focus()
      }
    }
  }, [isOverlayActive])

  useEffect(() => {
    // Kiosk / display ekranları kendi yönlendirmesine sahip olabilir; kilitlemiyoruz
    if (isKiosk) return

    // Attempt hardware orientation lock to portrait on supported PWA environments
    if (typeof window !== 'undefined' && 'screen' in window && screen.orientation && 'lock' in screen.orientation) {
      (screen.orientation.lock as (orientation: string) => Promise<void>)('portrait-primary').catch(() => {
        // Silently ignored if browser does not permit orientation lock
      })
    }

    return () => {
      try {
        screen.orientation?.unlock?.()
      } catch {
        // ignore
      }
    }
  }, [isKiosk])

  // Kiosk ekranlarında, oturum bazlı kapatıldıysa veya cihaz donanımsal olarak dikey bildiriyorsa engelleme
  if (isKiosk || dismissed || isHardwarePortrait) return null

  const handleDismiss = () => {
    setDismissed(true)
    try {
      sessionStorage.setItem(DISMISS_STORAGE_KEY, '1')
    } catch {
      // ignore storage errors
    }
  }

  return (
    <div
      className="orientation-guard-overlay fixed inset-0 z-[99999] flex-col items-center justify-center p-6 text-center select-none bg-[var(--color-bg)] text-[var(--color-text-1)] backdrop-blur-md"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="orientation-guard-title"
      aria-describedby="orientation-guard-desc"
      tabIndex={-1}
    >
      <div className="relative mb-5 flex items-center justify-center">
        <div className="animate-phone-rotate text-[var(--color-brand)]">
          <svg
            className="w-16 h-16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="5" y="2" width="14" height="20" rx="3" ry="3" />
            <line x1="12" y1="18" x2="12.01" y2="18" />
          </svg>
        </div>
      </div>
      <h2 id="orientation-guard-title" className="text-base font-bold tracking-tight mb-2">
        {t('orientation.title', 'Lütfen Cihazınızı Dikey Konuma Getirin')}
      </h2>
      <p id="orientation-guard-desc" className="text-xs text-[var(--color-text-2)] max-w-xs leading-relaxed">
        {t('orientation.desc', 'Bu uygulama yalnızca dikey kullanım için optimize edilmiştir.')}
      </p>
      <button
        ref={continueBtnRef}
        type="button"
        onClick={handleDismiss}
        className="mt-5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-text-muted hover:text-text-primary border border-surface-border bg-surface-card/60 transition-colors"
      >
        {t('orientation.continueAnyway', 'Yine de devam et')}
      </button>
    </div>
  )
}
