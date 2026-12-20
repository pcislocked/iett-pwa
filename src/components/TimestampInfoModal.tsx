import { useEffect, useRef, useMemo, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import { formatGpsTimestamp } from '@/utils/dateUtils'
import { useNowTicker } from '@/hooks/useNowTicker'
import { syncServerTime, getServerOffsetMs } from '@/utils/timeSync'

export interface TimestampInfoModalProps {
  onClose: () => void
  onForceRefresh: () => void
  clientTime?: string
  serverTime?: string
  gpsTime?: string
  lastUpdated?: Date | string | null
  iettUpdatedAt?: string | null
  maxGpsTime?: string | null
  timestampMode?: 'relative' | 'absolute' | 'both'
  context?: 'stop' | 'vehicle'
}

export default function TimestampInfoModal({
  onClose,
  onForceRefresh,
  clientTime,
  serverTime,
  gpsTime,
  lastUpdated,
  iettUpdatedAt,
  maxGpsTime,
  timestampMode,
  context = 'stop',
}: TimestampInfoModalProps) {
  const { t } = useTranslation()
  const modalRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const nowMs = useNowTicker(1000)

  const [serverOffsetMs, setServerOffsetMs] = useState<number | null>(() => getServerOffsetMs())
  const [serverTimeLoading, setServerTimeLoading] = useState(() => getServerOffsetMs() === null)
  const [isWideScreen, setIsWideScreen] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 640px)').matches
      : false,
  )
  const isMountedRef = useRef(true)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(min-width: 640px)')
    const onChange = (e: MediaQueryListEvent) => setIsWideScreen(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const fetchServerClock = useCallback(async () => {
    try {
      const offset = await syncServerTime()
      if (!isMountedRef.current) return
      if (offset !== null) {
        setServerOffsetMs(offset)
      }
    } catch (err) {
      if (isMountedRef.current) {
        console.warn('Failed to fetch server time:', err)
      }
    } finally {
      if (isMountedRef.current) {
        setServerTimeLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void fetchServerClock()
    // Periodic synchronization while modal is open (every 10 seconds)
    const interval = setInterval(() => {
      void fetchServerClock()
    }, 10000)
    return () => clearInterval(interval)
  }, [fetchServerClock])

  const liveServerTimeFormatted = useMemo(() => {
    if (serverOffsetMs === null) {
      return serverTimeLoading ? '...' : '--:--:--'
    }
    const currentServerDate = new Date(nowMs + serverOffsetMs)
    const pad = (n: number) => n.toString().padStart(2, '0')
    return `${pad(currentServerDate.getHours())}:${pad(currentServerDate.getMinutes())}:${pad(currentServerDate.getSeconds())}`
  }, [serverOffsetMs, serverTimeLoading, nowMs])

  const currentTimeFormatted = useMemo(() => {
    const d = new Date(nowMs)
    const pad = (n: number) => n.toString().padStart(2, '0')
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }, [nowMs])

  const resolvedClientTime = useMemo(() => {
    if (lastUpdated !== undefined) {
      const ts = typeof lastUpdated === 'string' ? lastUpdated : lastUpdated?.toISOString() ?? null
      return formatGpsTimestamp(ts, timestampMode ?? 'relative', t, nowMs)
    }
    return clientTime ?? '--:--:--'
  }, [lastUpdated, timestampMode, t, nowMs, clientTime])

  const resolvedServerTime = useMemo(() => {
    if (iettUpdatedAt !== undefined) {
      return formatGpsTimestamp(iettUpdatedAt, timestampMode ?? 'relative', t, nowMs)
    }
    return serverTime ?? '--:--:--'
  }, [iettUpdatedAt, timestampMode, t, nowMs, serverTime])

  const resolvedGpsTime = useMemo(() => {
    if (maxGpsTime !== undefined) {
      return formatGpsTimestamp(maxGpsTime, timestampMode ?? 'relative', t, nowMs)
    }
    return gpsTime ?? '--:--:--'
  }, [maxGpsTime, timestampMode, t, nowMs, gpsTime])

  useEffect(() => {
    const previouslyFocused = document.activeElement
    btnRef.current?.focus()
    return () => {
      if (previouslyFocused instanceof HTMLElement && document.contains(previouslyFocused)) {
        previouslyFocused.focus()
      }
    }
  }, [])

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'Tab') {
        if (!modalRef.current) return
        const focusable = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
        if (focusable.length === 0) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]

        if (!modalRef.current.contains(document.activeElement)) {
          e.preventDefault()
          first.focus()
          return
        }

        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault()
            last.focus()
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault()
            first.focus()
          }
        }
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('keydown', handleKey)
    }
  }, [onClose])

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="info-title"
        initial={{ opacity: 0, scale: 0.94, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.94, y: 10 }}
        transition={{ type: 'spring', damping: 25, stiffness: 350 }}
        className="relative w-full max-w-sm sm:max-w-md bg-surface-card border border-surface-border rounded-2xl shadow-2xl p-4 sm:p-6 max-h-[92vh] flex flex-col"
      >
        <h2 id="info-title" className="text-base sm:text-lg font-bold text-text-primary mb-2 sm:mb-3 shrink-0">
          {t('stops.timestamps')}
        </h2>

        {isWideScreen ? (
          /* Classic spacious triangle architecture diagram on wider viewports (>= 640px) */
          <div
            data-testid="timestamp-flow-wide"
            className="flex flex-col items-center p-3 mb-3.5 bg-surface-muted/30 border border-surface-border rounded-xl shrink-0"
          >
            <div className="flex flex-col items-center text-center">
              <span className="text-2xl leading-none" aria-hidden="true">☁️</span>
              <span className="text-[11px] font-bold text-brand-400 font-mono mt-1">iett-middle</span>
              <span className="text-[9.5px] text-text-muted leading-tight">{t('stops.serverNodeSub')}</span>
            </div>
            <div className="w-full flex items-center justify-around px-10 my-1 text-text-muted text-sm font-mono" aria-hidden="true">
              <span>↙</span>
              <span>↖</span>
            </div>
            <div className="w-full flex items-center justify-between px-4">
              <div className="flex flex-col items-center text-center max-w-[120px]">
                <span className="text-xl leading-none" aria-hidden="true">📱</span>
                <span className="text-[11px] font-bold text-text-primary font-mono mt-0.5">iett-pwa</span>
                <span className="text-[9.5px] text-text-muted leading-tight">{t('stops.clientNodeSub')}</span>
              </div>
              <div className="flex flex-col items-center text-center max-w-[120px]">
                <span className="text-xl leading-none" aria-hidden="true">🚌</span>
                <span className="text-[11px] font-bold text-text-primary font-mono mt-0.5">iett.istanbul</span>
                <span className="text-[9.5px] text-text-muted leading-tight">{t('stops.fieldNodeSub')}</span>
              </div>
            </div>
          </div>
        ) : (
          /* Compact horizontal architecture flow strip on small screens */
          <div className="px-2.5 py-2 mb-2.5 bg-surface-muted/30 border border-surface-border rounded-xl shrink-0">
            <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-1 text-center">
              <div className="flex flex-col items-center min-w-0">
                <span className="text-base leading-none" aria-hidden="true">🚌</span>
                <span className="text-[10px] font-bold text-text-primary font-mono truncate w-full mt-0.5">iett.istanbul</span>
                <span className="text-[8.5px] text-text-muted leading-tight truncate w-full">{t('stops.fieldNodeSub')}</span>
              </div>
              <span className="text-text-muted text-xs font-mono shrink-0" aria-hidden="true">→</span>
              <div className="flex flex-col items-center min-w-0">
                <span className="text-base leading-none" aria-hidden="true">☁️</span>
                <span className="text-[10px] font-bold text-brand-400 font-mono truncate w-full mt-0.5">iett-middle</span>
                <span className="text-[8.5px] text-text-muted leading-tight truncate w-full">{t('stops.serverNodeSub')}</span>
              </div>
              <span className="text-text-muted text-xs font-mono shrink-0" aria-hidden="true">→</span>
              <div className="flex flex-col items-center min-w-0">
                <span className="text-base leading-none" aria-hidden="true">📱</span>
                <span className="text-[10px] font-bold text-text-primary font-mono truncate w-full mt-0.5">iett-pwa</span>
                <span className="text-[8.5px] text-text-muted leading-tight truncate w-full">{t('stops.clientNodeSub')}</span>
              </div>
            </div>
          </div>
        )}

        <div tabIndex={0} className="text-[11px] text-text-secondary space-y-2 mb-3 overflow-y-auto min-h-0 flex-1 pr-0.5">
          {/* Live current device clock & Server clock */}
          <div className="p-2.5 bg-brand-500/10 rounded-xl border border-brand-500/20 space-y-1.5">
            <div className="flex items-center justify-between gap-2 font-semibold text-text-primary">
              <span className="flex items-center gap-1 min-w-0 truncate">
                <span aria-hidden="true">🕒</span>
                <span className="truncate">{t('stops.cardNowTitle')}</span>
              </span>
              <span className="font-mono text-brand-400 font-bold text-xs tracking-wider shrink-0">{currentTimeFormatted}</span>
            </div>

            <div className="flex items-center justify-between gap-2 font-semibold text-text-primary pt-1 border-t border-brand-500/20">
              <span className="flex items-center gap-1 min-w-0 truncate">
                <span aria-hidden="true">☁️</span>
                <span className="truncate">{t('stops.cardServerNowTitle', { defaultValue: 'Sunucu Saati' })}</span>
              </span>
              <span className="font-mono text-brand-400 font-bold text-xs tracking-wider shrink-0">{liveServerTimeFormatted}</span>
            </div>

            <p className="text-[10px] text-text-muted leading-snug">
              {t('stops.serverNtpDesc', { defaultValue: "Sunucularımızda zaman senkronizasyonu için TÜBİTAK Ulusal Metroloji Enstitüsü'nün zaman sunucusu kullanılmaktadır." })}
            </p>
          </div>

          <div className="p-2.5 bg-surface-muted/50 rounded-xl border border-surface-border space-y-0.5">
            <div className="flex items-center justify-between gap-2 font-semibold text-text-primary">
              <span className="truncate">📱 {t('stops.cardClientTitle')}</span>
              <span className="font-mono text-brand-400 shrink-0">{resolvedClientTime}</span>
            </div>
            <p className="text-[10px] text-text-muted leading-snug">
              {t('stops.timestampDescUpdate')}
            </p>
          </div>

          <div className="p-2.5 bg-surface-muted/50 rounded-xl border border-surface-border space-y-0.5">
            <div className="flex items-center justify-between gap-2 font-semibold text-text-primary">
              <span className="truncate">☁️ {t('stops.cardServerTitle')}</span>
              <span className="font-mono text-brand-400 shrink-0">{resolvedServerTime}</span>
            </div>
            <p className="text-[10px] text-text-muted leading-snug">
              {t('stops.timestampDescIett')}
            </p>
          </div>

          <div className="p-2.5 bg-surface-muted/50 rounded-xl border border-surface-border space-y-0.5">
            <div className="flex items-center justify-between gap-2 font-semibold text-text-primary">
              <span className="truncate">🛰️ {t('stops.cardGpsTitle')}</span>
              <span className="font-mono text-brand-400 shrink-0">{resolvedGpsTime}</span>
            </div>
            <p className="text-[10px] text-text-muted leading-snug">
              {context === 'vehicle' ? t('arac.gpsTimeDesc') : t('stops.gpsTimeDesc')}
              {(resolvedGpsTime === '--:--:--' || resolvedGpsTime === '-' || !resolvedGpsTime) && (
                <span className="block mt-1 text-amber-400/90 font-medium">
                  {context === 'vehicle' ? t('arac.gpsTimeEmptyNote') : t('stops.gpsTimeNoBusesNote')}
                </span>
              )}
            </p>
          </div>

          <p className="text-[10px] text-amber-400/90 leading-snug px-0.5">
            {t('stops.timestampLagWarning')}
          </p>
        </div>

        <div className="flex gap-2">
          <button
            ref={btnRef}
            onClick={() => {
              fetchServerClock()
              onClose()
              onForceRefresh()
            }}
            className="flex-1 py-2.5 bg-brand-500 hover:bg-brand-600 text-white font-semibold text-xs rounded-xl shadow-lg shadow-brand-500/20 active:scale-[0.98] transition-all"
          >
            {t('stops.forceRefresh')}
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2.5 bg-surface-muted hover:bg-surface-border text-text-secondary font-medium text-xs rounded-xl transition-colors"
          >
            {t('common.close')}
          </button>
        </div>
      </motion.div>
    </div>,
    document.body
  )
}
