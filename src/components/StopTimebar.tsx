import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formatGpsTimestamp, isGpsStale } from '@/utils/dateUtils'
import { useNowTicker } from '@/hooks/useNowTicker'
import { useHorizontalScroll } from '@/hooks/useHorizontalScroll'

export interface StopTimebarProps {
  lastUpdated: Date | null
  iettUpdatedAt: string | null
  maxGpsTime: string | null
  timestampMode: 'relative' | 'absolute' | 'both'
  timebarFormat: 'standard' | 'compact' | 'emoji'
  showCurrentTime: boolean
  isKiosk?: boolean
  onShowInfo?: () => void
}

export const StopTimebar = memo(function StopTimebar({
  lastUpdated,
  iettUpdatedAt,
  maxGpsTime,
  timestampMode,
  timebarFormat,
  showCurrentTime,
  isKiosk,
  onShowInfo,
}: StopTimebarProps) {
  const { t } = useTranslation()
  const nowMs = useNowTicker(1000)
  const timebarScrollRef = useHorizontalScroll<HTMLDivElement>()

  const currentTimeClock = useMemo(() => {
    const d = new Date(nowMs)
    const pad = (n: number) => n.toString().padStart(2, '0')
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }, [nowMs])

  const kioskDate = useMemo(() => {
    const d = new Date(nowMs)
    const pad = (n: number) => n.toString().padStart(2, '0')
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`
  }, [nowMs])

  const kioskIettTime = useMemo(() => {
    if (!iettUpdatedAt) return '--:--:--'
    const d = new Date(iettUpdatedAt)
    if (isNaN(d.getTime())) return iettUpdatedAt
    const pad = (n: number) => n.toString().padStart(2, '0')
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }, [iettUpdatedAt])

  const hasGps = Boolean(maxGpsTime && maxGpsTime.trim())
  const hasServerCache = Boolean(iettUpdatedAt && iettUpdatedAt.trim())

  const serverTimeDisplay = useMemo(() => {
    if (!hasServerCache) return null
    return formatGpsTimestamp(iettUpdatedAt, timestampMode, t, nowMs, timebarFormat)
  }, [hasServerCache, iettUpdatedAt, timestampMode, timebarFormat, t, nowMs])

  const clientTimeDisplay = useMemo(() => {
    return lastUpdated
      ? formatGpsTimestamp(lastUpdated.toISOString(), timestampMode, t, nowMs, timebarFormat)
      : '--:--:--'
  }, [lastUpdated, timestampMode, timebarFormat, t, nowMs])

  const gpsTimeDisplay = useMemo(() => {
    if (!hasGps) return null
    return formatGpsTimestamp(maxGpsTime, timestampMode, t, nowMs, timebarFormat)
  }, [hasGps, maxGpsTime, timestampMode, timebarFormat, t, nowMs])

  const isSourceStale = useMemo(() => {
    if (hasGps) return isGpsStale(maxGpsTime, nowMs)
    if (hasServerCache) return isGpsStale(iettUpdatedAt, nowMs)
    return false
  }, [hasGps, maxGpsTime, hasServerCache, iettUpdatedAt, nowMs])

  if (isKiosk) {
    return (
      <div className="text-xs font-mono text-text-primary flex items-center justify-center gap-2 flex-1 py-1 font-semibold select-none">
        <span>{kioskDate}</span>
        <span className="text-text-muted">·</span>
        <span className="text-brand-400 font-bold">{currentTimeClock}</span>
        <span className="text-text-muted">·</span>
        <span>{t('stops.kioskLastUpdate', { time: kioskIettTime, defaultValue: `Son Güncelleme: ${kioskIettTime}` })}</span>
      </div>
    )
  }

  return (
    <div
      ref={timebarScrollRef}
      className="text-[11px] text-text-muted flex items-center gap-2 overflow-x-auto no-scrollbar whitespace-nowrap flex-1 mask-linear-fade cursor-grab"
    >
      {showCurrentTime && (
        <span className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded font-mono font-bold text-[10px] bg-brand-900/40 text-brand-200 border border-brand-500/30">
          🕒 {currentTimeClock}
        </span>
      )}
      {lastUpdated ? (
        <>
          <span className="shrink-0 font-medium">
            {timebarFormat === 'emoji' ? (
              `🔄 ${clientTimeDisplay}`
            ) : timebarFormat === 'compact' ? (
              clientTimeDisplay
            ) : (
              t('stops.lastUpdated', { time: clientTimeDisplay, defaultValue: 'güncelleme: {{time}}' })
            )}
          </span>
          {hasGps && gpsTimeDisplay ? (
            <span
              className={`shrink-0 inline-flex items-center px-1.5 py-0.5 rounded font-mono font-semibold text-[10px] transition-colors ${
                isSourceStale
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/40'
                  : 'bg-surface-muted text-text-secondary'
              }`}
              title={t('stops.cardGpsTitle', { defaultValue: 'Canlı GPS' })}
            >
              {timebarFormat === 'emoji' ? (
                `📡 ${gpsTimeDisplay}`
              ) : timebarFormat === 'compact' ? (
                gpsTimeDisplay
              ) : (
                t('stops.gpsUpdated', { time: gpsTimeDisplay, defaultValue: 'gps: {{time}}' })
              )}
            </span>
          ) : hasServerCache && serverTimeDisplay ? (
            <span
              className={`shrink-0 inline-flex items-center px-1.5 py-0.5 rounded font-mono font-semibold text-[10px] transition-colors ${
                isSourceStale
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/40'
                  : 'bg-surface-muted text-text-secondary'
              }`}
              title={t('stops.cardServerTitle', { defaultValue: 'Sunucu Önbelleği' })}
            >
              {timebarFormat === 'emoji' ? (
                `☁️ ${serverTimeDisplay}`
              ) : timebarFormat === 'compact' ? (
                serverTimeDisplay
              ) : (
                t('stops.cacheUpdated', { time: serverTimeDisplay, defaultValue: 'önbellek: {{time}}' })
              )}
            </span>
          ) : null}
        </>
      ) : (
        t('common.loading')
      )}
      {onShowInfo && (
        <button
          onClick={onShowInfo}
          aria-label={t('stops.lagExplanationAria', 'Neden iki farklı saat var?')}
          className="shrink-0 flex items-center justify-center w-4 h-4 rounded-full bg-surface-muted text-[10px] font-bold text-text-secondary hover:text-text-primary transition-colors"
        >
          i
        </button>
      )}
    </div>
  )
})
