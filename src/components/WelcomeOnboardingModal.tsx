import { useContext, useEffect, useRef, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import AppLogo from '@/components/AppLogo'
import MockLocationNotice from '@/components/MockLocationNotice'
import { useGeolocationRequest, type GpsErrorKind } from '@/hooks/useGeolocationRequest'
import { InstallPromptContext } from '@/hooks/useInstallPrompt'
import { useModalFocusTrap } from '@/hooks/useModalFocusTrap'

interface WelcomeOnboardingModalProps {
  onGrantGps: (position: GeolocationPosition) => boolean | void
  onUseMockLocation: () => void
  /** When provided (e.g. replaying from Settings), Escape on Step 1 and the close button dismiss without changing GPS consent. */
  onDismiss?: () => void
}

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
 *   Step 2: Location & KVKK privacy choice with a mock location acknowledgement
 */
export default function WelcomeOnboardingModal({
  onGrantGps,
  onUseMockLocation,
  onDismiss,
}: WelcomeOnboardingModalProps) {
  const { t, i18n } = useTranslation()
  const install = useContext(InstallPromptContext)
  const [showInstallHelp, setShowInstallHelp] = useState(false)
  const [step, setStep] = useState<1 | 2>(1)
  const [showMockNotice, setShowMockNotice] = useState(false)
  const { request, cancel: cancelPendingGeolocation, isLocating } = useGeolocationRequest()
  const [gpsError, setGpsError] = useState<GpsErrorKind | 'blocked' | null>(null)
  const [busCount, setBusCount] = useState<number>(MIN_DISPLAY_BUS_COUNT)
  const [headerVariantIdx] = useState<number>(() =>
    Math.floor(Math.random() * HEADER_VARIANT_COUNT),
  )

  const headingRef = useRef<HTMLHeadingElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)

  // Fetch live fleet count for Step 1 copy, flooring at 6957
  useEffect(() => {
    if (!api.fleet?.meta) return
    const controller = new AbortController()
    api.fleet
      .meta({ signal: controller.signal })
      .then((meta) => {
        if (controller.signal.aborted) return
        if (meta && typeof meta.bus_count === 'number' && Number.isFinite(meta.bus_count)) {
          setBusCount(Math.max(MIN_DISPLAY_BUS_COUNT, Math.round(meta.bus_count)))
        }
      })
      .catch(() => {
        // Keep 6957 floor on offline/transient failure
      })
    return () => controller.abort()
  }, [])

  const handleBack = useCallback(() => {
    cancelPendingGeolocation()
    if (showMockNotice) {
      setShowMockNotice(false)
    } else if (step === 2) {
      setGpsError(null)
      setStep(1)
    } else if (onDismiss) {
      onDismiss()
    } else {
      // Skipping first-run onboarding also requires acknowledging the GPS-free choice.
      setShowMockNotice(true)
    }
  }, [step, showMockNotice, onDismiss, cancelPendingGeolocation])

  useModalFocusTrap(dialogRef, true, {
    initialFocusRef: headingRef,
    focusKey: showMockNotice ? 'mock' : step,
    onEscape: handleBack,
  })

  useEffect(() => {
    if (dialogRef.current) dialogRef.current.scrollTop = 0
  }, [step, showMockNotice])

  const handleRequestGps = () => {
    setGpsError(null)
    request((position) => {
      if (onGrantGps(position) === false) setGpsError('blocked')
    }, setGpsError)
  }

  const handleContinueWithoutGps = () => {
    cancelPendingGeolocation()
    setShowMockNotice(true)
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
      className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-onboarding-title"
        data-testid="welcome-onboarding-modal"
        className="bg-surface-card border border-surface-border rounded-2xl w-full max-w-md p-5 sm:p-6 flex flex-col gap-4 shadow-2xl min-h-0 max-h-full overflow-y-auto overscroll-contain [&>*]:shrink-0 break-words"
      >
        <div className="flex items-center justify-between gap-2">
          {step === 1 && !showMockNotice ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-tight px-2.5 py-0.5 rounded-full bg-brand-100 text-brand-900 border border-brand-300 dark:bg-brand-600/20 dark:text-brand-300 dark:border-brand-500/30">
              <AppLogo className="w-4 h-4 shrink-0" /> {t('onboarding.badge')}
            </span>
          ) : (
            <button
              type="button"
              data-testid="onboarding-back-btn"
              onClick={handleBack}
              className="inline-flex items-center gap-1 text-xs font-semibold text-text-secondary hover:text-text-primary px-2 py-1 -ml-2 rounded-lg hover:bg-surface-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
            >
              <span aria-hidden="true">←</span> {t('common.back')}
            </button>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-text-secondary">
              {t('onboarding.stepIndicator', { current: showMockNotice ? 2 : step, total: 2 })}
            </span>
            {onDismiss && (
              <button
                type="button"
                data-testid="onboarding-close-btn"
                onClick={handleClose}
                aria-label={t('common.close')}
                className="w-6 h-6 inline-flex items-center justify-center rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {showMockNotice ? (
          <MockLocationNotice
            titleId="welcome-onboarding-title"
            titleRef={headingRef}
            onConfirm={onUseMockLocation}
          />
        ) : step === 1 ? (
          <>
            <div>
              <h2
                ref={headingRef}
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
              <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="row-span-2 text-base leading-none mt-0.5" aria-hidden="true">⚡</span>
                <p className="text-xs font-semibold text-text-primary">{t('onboarding.featurePwaTitle')}</p>
                <p className="text-xs text-text-secondary leading-snug mt-0.5">{t('onboarding.featurePwaDesc')}</p>
                {install && (
                  <button
                    type="button"
                    onClick={typeof install === 'function' ? install : () => setShowInstallHelp(open => !open)}
                    aria-expanded={typeof install === 'function' ? undefined : showInstallHelp}
                    title={t('common.install')}
                    className="col-span-2 justify-self-center mt-2 min-h-8 rounded-md border border-brand-300 bg-brand-100 px-2.5 py-1 text-xs font-semibold text-brand-900 dark:border-brand-500/30 dark:bg-brand-600/20 dark:text-brand-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                  >
                    {t('onboarding.installAction')}
                  </button>
                )}
                {showInstallHelp && install && typeof install !== 'function' && (
                  <p role="status" className="col-span-2 mt-2 text-sm text-text-secondary leading-snug">
                    {install === 'https' ? t('onboarding.installHttps')
                      : install === 'ios' ? t('onboarding.installIos') : t('onboarding.installMenu')}
                  </p>
                )}
              </div>
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-base leading-none shrink-0 mt-0.5" aria-hidden="true">🚌</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary" data-testid="onboarding-fleet-count">
                    {t('onboarding.featureFleetTitle', { count: formattedBusCount })}
                  </p>
                  <p className="text-xs text-text-secondary leading-snug mt-0.5">{t('onboarding.featureFleetDesc')}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-base leading-none shrink-0 mt-0.5" aria-hidden="true">⏱️</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary">{t('onboarding.featureCleanTitle')}</p>
                  <p className="text-xs text-text-secondary leading-snug mt-0.5 whitespace-pre-line">{t('onboarding.featureCleanDesc')}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-muted/40 border border-surface-border">
                <span className="text-base leading-none shrink-0 mt-0.5" aria-hidden="true">🎛️</span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-text-primary">{t('onboarding.featureTweakTitle')}</p>
                  <p className="text-xs text-text-secondary leading-snug mt-0.5">{t('onboarding.featureTweakDesc')}</p>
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
                ref={headingRef}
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
              <p className="text-xs text-text-secondary leading-relaxed">
                {t('onboarding.privacyLogsNote')}
              </p>
            </div>

            {gpsError && (
              <div
                role={gpsError === 'blocked' ? 'alert' : 'status'}
                data-testid="onboarding-gps-error"
                className="p-2.5 rounded-xl bg-surface-muted/70 border border-surface-border text-xs text-text-secondary leading-relaxed"
              >
                {gpsError === 'blocked'
                  ? t('settings.saveFailed')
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
                className="w-full text-center text-xs text-text-secondary hover:text-brand-400 underline decoration-slate-600 underline-offset-2 transition-colors pt-1"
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
