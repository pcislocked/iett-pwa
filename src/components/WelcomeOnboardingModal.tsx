import { useEffect, useRef, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import AppLogo from '@/components/AppLogo'
import { useModalFocusTrap } from '@/hooks/useModalFocusTrap'
import { useUserPrefs, type ConsentMutationGuard } from '@/hooks/useUserPrefs'
import { getResetGeneration, subscribeAppReset } from '@/utils/appResetBus'
import { startGuardedGeolocation, type GuardedGeolocationHandle } from '@/utils/geolocationGuard'
import { setOnboardingPendingFlag } from '@/utils/startupFootprint'

interface WelcomeOnboardingModalProps {
  onGrantGps: (guard?: ConsentMutationGuard) => boolean | void
  onUseMockLocation: (guard?: ConsentMutationGuard) => void
  /** When provided (e.g. replaying from Settings), Escape on Step 1 and the close button dismiss without changing GPS consent. */
  onDismiss?: () => void
}

type GpsErrorKind = 'denied' | 'unavailable' | 'blocked' | null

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
  const { consentGeneration } = useUserPrefs()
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
  const isMountedRef = useRef(true)
  const gpsReqIdRef = useRef(0)
  const geoHandleRef = useRef<GuardedGeolocationHandle | null>(null)

  const cancelPendingGeolocation = useCallback(() => {
    gpsReqIdRef.current += 1
    geoHandleRef.current?.cancel()
    geoHandleRef.current = null
    setIsLocating(false)
  }, [])

  // Persist explicit pending-onboarding marker on initial first-visit onboarding (not Settings replay)
  // so interrupted onboarding cannot be misclassified as a returning user on reload.
  useEffect(() => {
    if (!onDismiss) {
      setOnboardingPendingFlag(true)
    }
  }, [onDismiss])

  // Recover busy state cleanly if consent generation changes in another tab while locating
  const prevConsentGenRef = useRef(consentGeneration)
  useEffect(() => {
    if (prevConsentGenRef.current !== consentGeneration) {
      prevConsentGenRef.current = consentGeneration
      cancelPendingGeolocation()
    }
  }, [consentGeneration, cancelPendingGeolocation])

  // Restart pending first-run onboarding and invalidate any in-flight permission request on app reset
  useEffect(() => {
    return subscribeAppReset(() => {
      cancelPendingGeolocation()
      setGpsError(null)
      setStep(1)
      if (!onDismiss) {
        setOnboardingPendingFlag(true)
      }
    })
  }, [cancelPendingGeolocation, onDismiss])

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
    return () => {
      isMountedRef.current = false
      gpsReqIdRef.current += 1
      geoHandleRef.current?.cancel()
      geoHandleRef.current = null
    }
  }, [])

  const handleBackToStep1 = useCallback(() => {
    // Invalidate any in-flight geolocation callback so a late result cannot override navigation
    cancelPendingGeolocation()
    setGpsError(null)
    setStep(1)
  }, [cancelPendingGeolocation])

  const handleEscape = useCallback(() => {
    if (step === 2) {
      handleBackToStep1()
    } else if (onDismiss) {
      cancelPendingGeolocation()
      onDismiss()
    } else {
      cancelPendingGeolocation()
      onUseMockLocation({ expectedResetGen: getResetGeneration() })
    }
  }, [step, handleBackToStep1, onDismiss, onUseMockLocation, cancelPendingGeolocation])

  useModalFocusTrap(dialogRef, true, {
    initialFocusRef: step === 1 ? step1HeadingRef : step2HeadingRef,
    focusKey: step,
    onEscape: handleEscape,
  })

  const handleRequestGps = () => {
    setGpsError(null)
    if (!navigator.geolocation) {
      setGpsError('unavailable')
      return
    }
    cancelPendingGeolocation()
    const reqId = ++gpsReqIdRef.current
    setIsLocating(true)
    geoHandleRef.current = startGuardedGeolocation({
      mode: 'reconsent',
      isStillValid: () => isMountedRef.current && gpsReqIdRef.current === reqId,
      onRejected: () => {
        if (!isMountedRef.current || gpsReqIdRef.current !== reqId) return
        geoHandleRef.current = null
        setIsLocating(false)
        setGpsError('blocked')
      },
      onSuccess: (_pos, guard) => {
        geoHandleRef.current = null
        setIsLocating(false)
        const granted = onGrantGps(guard)
        if (granted === false && isMountedRef.current) {
          setGpsError('blocked')
        }
      },
      onError: (err) => {
        geoHandleRef.current = null
        setIsLocating(false)
        setGpsError(err?.code === 1 ? 'denied' : 'unavailable')
      },
    })
  }

  const handleContinueWithoutGps = () => {
    cancelPendingGeolocation()
    onUseMockLocation({ expectedResetGen: getResetGeneration() })
  }

  const handleClose = () => {
    cancelPendingGeolocation()
    onDismiss?.()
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
            <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-tight px-2.5 py-0.5 rounded-full bg-brand-100 text-brand-900 border border-brand-300 dark:bg-brand-600/20 dark:text-brand-300 dark:border-brand-500/30">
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
                onClick={handleClose}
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
                role={gpsError === 'blocked' ? 'alert' : 'status'}
                aria-live={gpsError === 'blocked' ? 'assertive' : 'polite'}
                data-testid="onboarding-gps-error"
                className={
                  gpsError === 'blocked'
                    ? 'p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-800 dark:bg-red-950/60 dark:border-red-800/60 dark:text-red-200 text-xs leading-relaxed'
                    : 'p-2.5 rounded-xl bg-surface-muted/70 border border-surface-border text-xs text-text-secondary leading-relaxed'
                }
              >
                {gpsError === 'blocked'
                  ? t('nearby.locationAuthBlocked', {
                      defaultValue:
                        'Konum izni kaydedilemedi veya sunucu ayarı geçersiz. Depolama ve sunucu ayarlarını kontrol edip tekrar deneyin.',
                    })
                  : gpsError === 'denied'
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
