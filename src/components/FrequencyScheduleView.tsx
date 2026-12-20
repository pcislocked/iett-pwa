import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  formatFrequencyInterval,
  type FrequencyBand,
  type FrequencySummary,
} from '@/utils/scheduleFrequency'

export interface FrequencyTimeTag {
  label: string
  className?: string
  title?: string
}

interface FrequencyScheduleViewProps {
  summary: FrequencySummary
  accentColor?: string
  emptyMessage?: string
  /** Optional tag lookup per HH:MM departure (e.g. U→K / K→U tags on non-full-ring UK trips). */
  getTimeTag?: (time: string) => FrequencyTimeTag | null
}

/**
 * Native iett-pwa frequency-band schedule list for high-frequency routes (UK & 34xx).
 * Each contiguous interval row expands inline to inspect exact HH:MM departures.
 */
export default function FrequencyScheduleView({
  summary,
  accentColor,
  emptyMessage,
  getTimeTag,
}: FrequencyScheduleViewProps) {
  const { t, i18n } = useTranslation()
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null)

  if (summary.bands.length === 0) {
    return (
      <div className="text-center text-text-muted py-10 text-sm">
        {emptyMessage ?? t('routes.noSchedule', { defaultValue: 'Bu gün için sefer saati bulunamadı.' })}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Compact top summary strip */}
      <div className="card py-2.5 px-3 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-text-muted">
            {t('routes.serviceSpan', { defaultValue: 'Sefer aralığı' })}:
          </span>
          <span className="font-mono font-bold text-text-primary">
            {summary.firstDeparture} – {summary.lastDeparture}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {summary.nextDeparture && (
            <span className="font-mono font-bold text-amber-400">
              {t('routes.nextDeparture', { defaultValue: 'Sonraki' })}: {summary.nextDeparture}
            </span>
          )}
          <span className="text-[11px] font-mono text-text-muted">
            {t('routes.tripCount', { count: summary.totalDepartures, defaultValue: '{{count}} sefer' })}
          </span>
        </div>
      </div>

      {/* Grouped frequency bands */}
      <div className="flex flex-col border border-surface-border divide-y divide-surface-border bg-surface-card">
        {summary.bands.map((band: FrequencyBand, idx: number) => {
          const isOpen = expandedIdx === idx
          const intervalLabel =
            band.kind === 'interval'
              ? formatFrequencyInterval(band, i18n.language)
              : band.times.join(', ')

          return (
            <div key={`${band.startTime}-${band.endTime}-${idx}`}>
              <button
                type="button"
                onClick={() => setExpandedIdx(isOpen ? null : idx)}
                aria-expanded={isOpen}
                className={`w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors hover:bg-surface-muted/50 ${
                  band.isActiveNow ? 'bg-surface-muted/40' : ''
                }`}
                style={
                  band.isActiveNow
                    ? { borderLeft: `3px solid ${accentColor ?? 'var(--wp-accent)'}` }
                    : undefined
                }
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-sm font-bold text-text-primary tabular-nums">
                      {band.startTime === band.endTime
                        ? band.startTime
                        : `${band.startTime} – ${band.endTime}`}
                    </span>
                    {band.isActiveNow && (
                      <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 bg-amber-500/20 text-amber-400">
                        {t('routes.activeNow', { defaultValue: 'Şu an' })}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs">
                    {band.kind === 'interval' ? (
                      <span
                        className="font-semibold"
                        style={{ color: accentColor ?? 'var(--wp-accent)' }}
                      >
                        {intervalLabel}
                      </span>
                    ) : (
                      <span className="font-mono text-text-secondary truncate">{intervalLabel}</span>
                    )}
                    <span className="text-text-muted">·</span>
                    <span className="text-[11px] font-mono text-text-muted">
                      {t('routes.tripCount', { count: band.tripCount, defaultValue: '{{count}} sefer' })}
                    </span>
                  </div>
                </div>

                {band.times.length > 0 && (
                  <svg
                    className={`w-4 h-4 text-text-muted shrink-0 transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                    aria-hidden="true"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                  </svg>
                )}
              </button>

              {isOpen && band.times.length > 0 && (
                <div className="px-3.5 pb-3 pt-2 bg-[var(--color-bg)]/50 border-t border-surface-border/60">
                  <div className="flex flex-wrap gap-1.5">
                    {band.times.map((tm, i) => {
                      const tag = getTimeTag?.(tm) ?? null
                      return (
                        <span
                          key={`${tm}-${i}`}
                          title={tag?.title}
                          className="text-xs font-mono text-text-secondary bg-surface-card border border-surface-muted px-1.5 py-0.5 tabular-nums inline-flex items-center gap-1"
                        >
                          <span>{tm}</span>
                          {tag && (
                            <span className={`text-[9px] font-bold ${tag.className ?? 'text-[var(--wp-accent)]'}`}>
                              {tag.label}
                            </span>
                          )}
                        </span>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
