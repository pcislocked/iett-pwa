import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useModalFocusTrap } from '@/hooks/useModalFocusTrap'
import { useUserPrefs, type ConsentMutationGuard } from '@/hooks/useUserPrefs'
import { getResetGeneration, subscribeAppReset } from '@/utils/appResetBus'
import { startGuardedGeolocation, type GuardedGeolocationHandle } from '@/utils/geolocationGuard'

interface Props {
  onConfirm: (guard?: ConsentMutationGuard) => boolean | void
  onDismiss: (guard?: ConsentMutationGuard) => void
}

export default function LocationConsentModal({ onConfirm, onDismiss }: Props) {
  const { t } = useTranslation()
  const { consentGeneration } = useUserPrefs()
  const confirmRef = useRef<HTMLButtonElement>(null)
  const ackRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const isMountedRef = useRef(true)
  const reqIdRef = useRef(0)
  const geoHandleRef = useRef<GuardedGeolocationHandle | null>(null)
  const [deniedState, setDeniedState] = useState(false)
  const [authError, setAuthError] = useState(false)
  const [isLocating, setIsLocating] = useState(false)

  const cancelPendingGeolocation = useCallback(() => {
    reqIdRef.current += 1
    geoHandleRef.current?.cancel()
    geoHandleRef.current = null
    setIsLocating(false)
  }, [])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      reqIdRef.current += 1
      geoHandleRef.current?.cancel()
      geoHandleRef.current = null
    }
  }, [])

  const prevConsentGenRef = useRef(consentGeneration)
  useEffect(() => {
    if (prevConsentGenRef.current !== consentGeneration) {
      prevConsentGenRef.current = consentGeneration
      cancelPendingGeolocation()
    }
  }, [consentGeneration, cancelPendingGeolocation])

  useEffect(() => {
    return subscribeAppReset(() => {
      cancelPendingGeolocation()
      setDeniedState(false)
    })
  }, [cancelPendingGeolocation])

  const handleDismiss = useCallback(() => {
    cancelPendingGeolocation()
    onDismiss({ expectedResetGen: getResetGeneration() })
  }, [cancelPendingGeolocation, onDismiss])

  useModalFocusTrap(dialogRef, true, {
    initialFocusRef: deniedState ? ackRef : confirmRef,
    focusKey: deniedState ? 'denied' : 'prompt',
    onEscape: handleDismiss,
  })

  const handleRequestGps = () => {
    setAuthError(false)
    if (!navigator.geolocation) {
      setDeniedState(true)
      return
    }
    cancelPendingGeolocation()
    const reqId = ++reqIdRef.current
    setIsLocating(true)
    geoHandleRef.current = startGuardedGeolocation({
      mode: 'reconsent',
      isStillValid: () => isMountedRef.current && reqIdRef.current === reqId,
      onRejected: () => {
        if (!isMountedRef.current || reqIdRef.current !== reqId) return
        geoHandleRef.current = null
        setIsLocating(false)
        setAuthError(true)
      },
      onSuccess: (_pos, guard) => {
        geoHandleRef.current = null
        setIsLocating(false)
        const confirmed = onConfirm(guard)
        if (confirmed === false && isMountedRef.current) {
          setAuthError(true)
        }
      },
      onError: () => {
        geoHandleRef.current = null
        setIsLocating(false)
        setDeniedState(true)
      },
    })
  }

  const modalContent = (
    <div
      data-dpad-escape-trap="true"
      className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm px-4 pb-6 sm:pb-0"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="consent-title"
        className="bg-surface-card border border-surface-muted rounded-2xl w-full max-w-sm max-h-[90vh] overflow-y-auto p-5 flex flex-col gap-4 shadow-xl focus:outline-none"
      >
        {!deniedState ? (
          <>
            <div className="flex items-center justify-center w-12 h-12 bg-brand-600/20 rounded-2xl mx-auto">
              <svg className="w-6 h-6 text-brand-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
              </svg>
            </div>
            <div className="text-center">
              <h2 id="consent-title" className="text-base font-bold text-text-primary mb-1">{t('nearby.locationPermission')}</h2>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t('nearby.locationPermissionDesc')}
              </p>
            </div>
            {authError && (
              <div
                role="alert"
                aria-live="assertive"
                data-testid="consent-auth-error"
                className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-800 dark:bg-red-950/60 dark:border-red-800/60 dark:text-red-200 text-xs leading-relaxed text-left"
              >
                {t('nearby.locationAuthBlocked', {
                  defaultValue:
                    'Konum izni kaydedilemedi veya sunucu ayarı geçersiz. Depolama ve sunucu ayarlarını kontrol edip tekrar deneyin.',
                })}
              </div>
            )}
            <div className="flex flex-col gap-2">
              <button
                ref={confirmRef}
                type="button"
                disabled={isLocating}
                onClick={handleRequestGps}
                className="w-full bg-brand-600 hover:bg-brand-500 disabled:opacity-70 text-white font-semibold py-3 rounded-xl text-sm transition-colors focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus:outline-none flex items-center justify-center gap-2"
              >
                {isLocating && (
                  <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                )}
                {isLocating ? t('nearby.waitingPermission') : t('nearby.useGps')}
              </button>
              <button
                type="button"
                onClick={() => {
                  cancelPendingGeolocation()
                  setDeniedState(true)
                }}
                disabled={isLocating}
                className="w-full bg-surface-muted hover:bg-slate-600 disabled:opacity-50 text-text-secondary font-medium py-3 rounded-xl text-sm transition-colors"
              >
                {t('nearby.denyPermission')}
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
              <svg className="w-6 h-6 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div className="text-center">
              <h2 id="consent-title" className="text-base font-bold text-text-primary mb-1">{t('nearby.mockLocationTitle')}</h2>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t('nearby.mockLocationDesc')}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <button
                ref={ackRef}
                type="button"
                onClick={handleDismiss}
                className="w-full bg-amber-600 hover:bg-amber-500 text-white font-semibold py-3 rounded-xl text-sm transition-colors focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus:outline-none"
              >
                {t('common.gotIt')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent
}
