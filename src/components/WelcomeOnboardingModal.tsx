import { useEffect, useRef, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import AppLogo from '@/components/AppLogo'
import { setOnboardingPendingFlag } from '@/utils/startupFootprint'

interface WelcomeOnboardingModalProps {
  onGrantGps: () => void
  onUseMockLocation: () => void
  /** When provided (e.g. replaying from Settings), Escape on Step 1 and the close button dismiss without changing GPS consent. */
  onDismiss?: () => void
}

type GpsErrorKind = 'denied' | 'unavailable' | null

const MIN_DISPLAY_BUS_COUNT = 6957
const HEADER_VARIANT_COUNT = 4

function getVariantCopy(
  t: ReturnType<typeof useTranslation>['t'],
  idx: number,
): { title: string; subtitle: string } {
  switch (idx) {
    case 1:
      return {
        title: t('onboarding.variant1Title'),
        subtitle: t('onboarding.variant1Subtitle'),
      }
    case 2:
      return {
        title: t('onboarding.variant2Title'),
        subtitle: t('onboarding.variant2Subtitle'),
      }
    case 3:
      return {
        title: t('onboarding.variant3Title'),
        subtitle: t('onboarding.variant3Subtitle'),
      }
    default:
      return {
        title: t('onboarding.title'),
        subtitle: t('onboarding.subtitle'),
      }
  }
}

/**
 * Two-step first-visit onboarding screen:
 *   Step 1: Candid product overview with live fleet bus count (min 6957)
 *   Step 2: Honest location & KVKK privacy choice with Back navigation and direct GPS-free option
 */
export default function WelcomeOnboardingModal({
  onGrantGps,
  onUseMockLocation,
  onDismiss,
}: WelcomeOnboardingModalProps) {
  const { t, i18n } = useTranslation()
  const [step, setStep] = useState<1 | 2>(1)
  const [isLocating, setIsLocating] = useState(false)
  const [gpsError, setGpsError] = useState<GpsErrorKind>(null)
  const [busCount, setBusCount] = useState<number>(MIN_DISPLAY_BUS_COUNT)
  const [headerVariantIdx] = useState<number>(() =>
    Math.floor(Math.random() * HEADER_VARIANT_COUNT),
  )

  const step1HeadingRef = useRef<HTMLHeadingElement>(null)
  const step2HeadingRef = useRef<HTMLHeadingElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previouslyFocused = useRef<Element | null>(null)
  const isMountedRef = useRef(true)
  const gpsReqIdRef = useRef(0)
  const didNavigateBackRef = useRef(false)

  // Persist explicit pending-onboarding marker on initial first-visit onboarding (not Settings replay)
  // so interrupted onboarding cannot be misclassified as a returning user on reload.
  useEffect(() => {
    if (!onDismiss) {
      setOnboardingPendingFlag(true)
    }
  }, [onDismiss])

  // Fetch live fleet count for Step 1 copy, flooring at 6957
  useEffect(() => {
    if (!api.fleet?.meta) return
    const controller = new AbortController()
    api.fleet
      .meta({ signal: controller.signal })
      .then((meta) => {
        if (controller.signal.aborted || !isMountedRef.current) return
        if (meta && typeof meta.bus_count === 'number' && Number.isFinite(meta.bus_count)) {
          setBusCount(Math.max(MIN_DISPLAY_BUS_COUNT, Math.round(meta.bus_count)))
        }
      })
      .catch(() => {
        // Keep 6957 floor on offline/transient failure
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    isMountedRef.current = true
    previouslyFocused.current = document.activeElement
    step1HeadingRef.current?.focus()
    return () => {
      isMountedRef.current = false
      gpsReqIdRef.current += 1
      if (
        previouslyFocused.current instanceof HTMLElement &&
        document.contains(previouslyFocused.current)
      ) {
        previouslyFocused.current.focus()
      }
    }
  }, [])

  useEffect(() => {
    if (step === 2) {
      step2HeadingRef.current?.focus()
    } else if (didNavigateBackRef.current) {
      didNavigateBackRef.current = false
      step1HeadingRef.current?.focus()
    }
  }, [step])

  const handleBackToStep1 = useCallback(() => {
    // Invalidate any in-flight geolocation callback so a late result cannot override navigation
    gpsReqIdRef.current += 1
    setIsLocating(false)
    setGpsError(null)
    didNavigateBackRef.current = true
    setStep(1)
  }, [])

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (step === 2) {
          handleBackToStep1()
        } else if (onDismiss) {
          onDismiss()
        } else {
          onUseMockLocation()
        }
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
        if (
          document.activeElement === first ||
          !dialogRef.current.contains(document.activeElement)
        ) {
          e.preventDefault()
          last.focus()
        }
      } else if (
        document.activeElement === last ||
        !dialogRef.current.contains(document.activeElement)
      ) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKey, true)
    return () => document.removeEventListener('keydown', handleKey, true)
  }, [step, handleBackToStep1, onUseMockLocation, onDismiss])

  const handleRequestGps = () => {
    setGpsError(null)
    if (!navigator.geolocation) {
      setGpsError('unavailable')
      return
    }
    const reqId = ++gpsReqIdRef.current
    setIsLocating(true)
    navigator.geolocation.getCurrentPosition(
      () => {
        if (!isMountedRef.current || gpsReqIdRef.current !== reqId) return
        setIsLocating(false)
        onGrantGps()
      },
      (err) => {
        if (!isMountedRef.current || gpsReqIdRef.current !== reqId) return
        setIsLocating(false)
        setGpsError(err?.code === 1 ? 'denied' : 'unavailable')
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    )
  }

  const handleContinueWithoutGps = () => {
    gpsReqIdRef.current += 1
    setIsLocating(false)
    onUseMockLocation()
  }

  const formattedBusCount = Math.max(MIN_DISPLAY_BUS_COUNT, busCount).toLocaleString(
    i18n.language === 'en' ? 'en-US' : 'tr-TR',
  )
  const headerCopy = getVariantCopy(t, headerVariantIdx)

  const modalContent = (
    <div
      data-dpad-escape-trap="true"
      className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm px-4 pb-6 sm:pb-0"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-onboarding-title"
        data-testid="welcome-onboarding-modal"
        className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-md p-5 sm:p-6 flex flex-col gap-4 shadow-2xl max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-2">
          {step === 1 ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-tight px-2.5 py-0.5 rounded-full bg-brand-600/20 text-brand-400 border border-brand-500/30">
              <AppLogo className="w-4 h-4 shrink-0" /> {t('onboarding.badge')}
            </span>
          ) : (
            <button
              type="button"
              data-testid="onboarding-back-btn"
              onClick={handleBackToStep1}
              className="inline-flex items-center gap-1 text-xs font-semibold text-text-secondary hover:text-text-primary px-2 py-1 -ml-2 rounded-lg hover:bg-surface-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
            >
              <span aria-hidden="true">←</span> {t('common.back')}
            </button>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-text-muted">
              {t('onboarding.stepIndicator', { current: step, total: 2 })}
            </span>
            {onDismiss && (
              <button
                type="button"
                data-testid="onboarding-close-btn"
                onClick={onDismiss}
                aria-label={t('common.close')}
                className="w-6 h-6 inline-flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {step === 1 ? (
          <>
            <div>
              <h2
                ref={step1HeadingRef}
                tabIndex={-1}
                id="welcome-onboarding-title"
                className="text-lg font-bold text-text-primary leading-snug focus:outline-none"
              >
                {headerCopy.title}
              </h2>
              <p className="text-xs text-text-secondary mt-1.5 leading-relaxed">
                {headerCopy.subtitle}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-base leading-none shrink-0 mt-0.5" aria-hidden="true">⚡</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary">{t('onboarding.featurePwaTitle')}</p>
                  <p className="text-xs text-text-muted leading-snug mt-0.5">{t('onboarding.featurePwaDesc')}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-base leading-none shrink-0 mt-0.5" aria-hidden="true">🚌</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary" data-testid="onboarding-fleet-count">
                    {t('onboarding.featureFleetTitle', { count: formattedBusCount })}
                  </p>
                  <p className="text-xs text-text-muted leading-snug mt-0.5">{t('onboarding.featureFleetDesc')}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-base leading-none shrink-0 mt-0.5" aria-hidden="true">⏱️</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary">{t('onboarding.featureCleanTitle')}</p>
                  <p className="text-xs text-text-muted leading-snug mt-0.5 whitespace-pre-line">{t('onboarding.featureCleanDesc')}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-base leading-none shrink-0 mt-0.5" aria-hidden="true">🎛️</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary">{t('onboarding.featureTweakTitle')}</p>
                  <p className="text-xs text-text-muted leading-snug mt-0.5">{t('onboarding.featureTweakDesc')}</p>
                </div>
              </div>
            </div>

            <div className="pt-1">
              <button
                type="button"
                data-testid="onboarding-continue-btn"
                onClick={() => setStep(2)}
                className="w-full bg-brand-600 hover:bg-brand-500 text-white font-semibold py-3 rounded-xl text-sm transition-colors focus-visible:ring-2 focus-visible:ring-brand-400 focus:outline-none"
              >
                {t('common.continue')}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2 text-left">
              <h2
                ref={step2HeadingRef}
                tabIndex={-1}
                id="welcome-onboarding-title"
                className="text-base font-bold text-text-primary leading-snug focus:outline-none"
              >
                {t('onboarding.locationStepTitle')}
              </h2>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t('onboarding.locationStepDesc')}
              </p>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t('onboarding.locationStepMockNote')}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-surface-muted/40 border border-surface-border flex flex-col gap-1.5 text-left">
              <p className="text-xs font-semibold text-text-primary leading-snug">
                <span aria-hidden="true" className="mr-1">🔒</span>
                {t('onboarding.privacyHighlight')}
              </p>
              <p className="text-xs text-text-muted leading-relaxed">
                {t('onboarding.privacyLogsNote')}
              </p>
            </div>

            {gpsError && (
              <div
                role="status"
                aria-live="polite"
                data-testid="onboarding-gps-error"
                className="p-2.5 rounded-xl bg-surface-muted/70 border border-surface-border text-xs text-text-secondary leading-relaxed"
              >
                {gpsError === 'denied'
                  ? t('onboarding.gpsDeniedNote')
                  : t('onboarding.gpsUnavailableNote')}
              </div>
            )}

            <div className="flex flex-col gap-2 pt-0.5">
              <button
                type="button"
                disabled={isLocating}
                data-testid="onboarding-gps-btn"
                onClick={handleRequestGps}
                className="w-full bg-brand-600 hover:bg-brand-500 disabled:opacity-70 text-white font-semibold py-3 rounded-xl text-sm transition-colors focus-visible:ring-2 focus-visible:ring-brand-400 focus:outline-none flex items-center justify-center gap-2"
              >
                {isLocating ? t('nearby.waitingPermission') : t('onboarding.useMyLocation')}
              </button>
              <button
                type="button"
                disabled={isLocating}
                data-testid="onboarding-mock-btn"
                onClick={handleContinueWithoutGps}
                className="w-full bg-surface-muted hover:bg-surface-border disabled:opacity-50 text-text-secondary font-medium py-2.5 rounded-xl text-xs transition-colors focus-visible:ring-2 focus-visible:ring-brand-400 focus:outline-none"
              >
                {t('onboarding.continueWithoutGps')}
              </button>
              <a
                href="https://pcislocked.net/kvkk/#iett-pwa"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full text-center text-xs text-text-muted hover:text-brand-400 underline decoration-slate-600 underline-offset-2 transition-colors pt-1"
              >
                {t('settings.privacyPolicy')}
              </a>
            </div>
          </>
        )}
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent
}
