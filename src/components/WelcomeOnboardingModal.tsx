import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

interface WelcomeOnboardingModalProps {
  onGrantGps: () => void
  onUseMockLocation: () => void
}

/**
 * Two-step first-visit onboarding screen:
 *   Step 1: Concise product overview (live stops, fleet/door lookup, local-first privacy)
 *   Step 2: Calm location choice (GPS vs. customizable mock location)
 */
export default function WelcomeOnboardingModal({
  onGrantGps,
  onUseMockLocation,
}: WelcomeOnboardingModalProps) {
  const { t } = useTranslation()
  const [step, setStep] = useState<1 | 2>(1)
  const [isLocating, setIsLocating] = useState(false)
  const [locationFallback, setLocationFallback] = useState(false)
  const primaryBtnRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previouslyFocused = useRef<Element | null>(null)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    previouslyFocused.current = document.activeElement
    primaryBtnRef.current?.focus()
    return () => {
      isMountedRef.current = false
      if (previouslyFocused.current instanceof HTMLElement && document.contains(previouslyFocused.current)) {
        previouslyFocused.current.focus()
      }
    }
  }, [])

  useEffect(() => {
    primaryBtnRef.current?.focus()
  }, [step, locationFallback])

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onUseMockLocation()
        return
      }
      if (e.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault()
          last.focus()
        }
      } else if (document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [onUseMockLocation])

  const handleRequestGps = () => {
    if (!navigator.geolocation) {
      setLocationFallback(true)
      return
    }
    setIsLocating(true)
    navigator.geolocation.getCurrentPosition(
      () => {
        if (!isMountedRef.current) return
        setIsLocating(false)
        onGrantGps()
      },
      () => {
        if (!isMountedRef.current) return
        setIsLocating(false)
        setLocationFallback(true)
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    )
  }

  const modalContent = (
    <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm px-4 pb-6 sm:pb-0">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-onboarding-title"
        data-testid="welcome-onboarding-modal"
        className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-md p-5 sm:p-6 flex flex-col gap-4 shadow-2xl max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-brand-600/20 text-brand-400 border border-brand-500/30">
            🚌 {t('onboarding.badge')}
          </span>
          <span className="text-[11px] font-mono text-text-muted">
            {t('onboarding.stepIndicator', { current: step, total: 2 })}
          </span>
        </div>

        {step === 1 ? (
          <>
            <div>
              <h2 id="welcome-onboarding-title" className="text-lg font-bold text-text-primary leading-snug">
                {t('onboarding.title')}
              </h2>
              <p className="text-xs text-text-secondary mt-1 leading-relaxed">
                {t('onboarding.subtitle')}
              </p>
            </div>

            <div className="flex flex-col gap-2.5">
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-lg leading-none shrink-0 mt-0.5" aria-hidden="true">⏱️</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary">{t('onboarding.featureLiveTitle')}</p>
                  <p className="text-[11px] text-text-muted leading-snug mt-0.5">{t('onboarding.featureLiveDesc')}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-lg leading-none shrink-0 mt-0.5" aria-hidden="true">🗺️</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary">{t('onboarding.featureFleetTitle')}</p>
                  <p className="text-[11px] text-text-muted leading-snug mt-0.5">{t('onboarding.featureFleetDesc')}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-lg leading-none shrink-0 mt-0.5" aria-hidden="true">🔒</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary">{t('onboarding.featurePrivacyTitle')}</p>
                  <p className="text-[11px] text-text-muted leading-snug mt-0.5">{t('onboarding.featurePrivacyDesc')}</p>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                ref={primaryBtnRef}
                type="button"
                data-testid="onboarding-continue-btn"
                onClick={() => setStep(2)}
                className="w-full bg-brand-600 hover:bg-brand-500 text-white font-semibold py-3 rounded-xl text-sm transition-colors focus-visible:ring-2 focus-visible:ring-brand-400 focus:outline-none"
              >
                {t('common.continue')}
              </button>
              <button
                type="button"
                data-testid="onboarding-skip-btn"
                onClick={onUseMockLocation}
                className="w-full bg-surface-muted hover:bg-surface-border text-text-secondary font-medium py-2.5 rounded-xl text-xs transition-colors"
              >
                {t('onboarding.startWithMock')}
              </button>
            </div>
          </>
        ) : !locationFallback ? (
          <>
            <div className="flex items-center justify-center w-12 h-12 bg-brand-600/20 rounded-2xl mx-auto">
              <svg className="w-6 h-6 text-brand-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
              </svg>
            </div>
            <div className="text-center">
              <h2 id="welcome-onboarding-title" className="text-base font-bold text-text-primary mb-1">
                {t('onboarding.locationStepTitle')}
              </h2>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t('onboarding.locationStepDesc')}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <button
                ref={primaryBtnRef}
                type="button"
                disabled={isLocating}
                data-testid="onboarding-gps-btn"
                onClick={handleRequestGps}
                className="w-full bg-brand-600 hover:bg-brand-500 disabled:opacity-70 text-white font-semibold py-3 rounded-xl text-sm transition-colors focus-visible:ring-2 focus-visible:ring-brand-400 focus:outline-none flex items-center justify-center gap-2"
              >
                {isLocating ? t('nearby.waitingPermission') : t('nearby.useGps')}
              </button>
              <button
                type="button"
                disabled={isLocating}
                data-testid="onboarding-mock-btn"
                onClick={() => setLocationFallback(true)}
                className="w-full bg-surface-muted hover:bg-surface-border disabled:opacity-50 text-text-secondary font-medium py-2.5 rounded-xl text-xs transition-colors"
              >
                {t('onboarding.startWithMock')}
              </button>
              <a
                href="https://pcislocked.net/kvkk#iett-pwa"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full text-center text-xs text-text-muted hover:text-brand-400 underline decoration-slate-600 underline-offset-2 transition-colors pt-1"
              >
                {t('settings.privacyPolicy')}
              </a>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-center w-12 h-12 bg-amber-600/20 rounded-2xl mx-auto">
              <svg className="w-6 h-6 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div className="text-center">
              <h2 id="welcome-onboarding-title" className="text-base font-bold text-text-primary mb-1">
                {t('nearby.mockLocationTitle')}
              </h2>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t('nearby.mockLocationDesc')}
              </p>
            </div>
            <button
              ref={primaryBtnRef}
              type="button"
              data-testid="onboarding-done-mock-btn"
              onClick={onUseMockLocation}
              className="w-full bg-amber-600 hover:bg-amber-500 text-white font-semibold py-3 rounded-xl text-sm transition-colors focus-visible:ring-2 focus-visible:ring-amber-300 focus:outline-none"
            >
              {t('common.gotIt')}
            </button>
          </>
        )}
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent
}
