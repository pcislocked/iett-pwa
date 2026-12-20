import { useTranslation } from 'react-i18next'
import { formatCompactHeadway, type FrequencySummary } from '@/utils/scheduleFrequency'

export default function FrequencyScheduleView({ summary }: { summary: FrequencySummary }) {
  const { t, i18n } = useTranslation()

  if (!summary.bands.length) {
    return <p className="text-center text-text-muted py-10 text-sm">{t('routes.noSchedule')}</p>
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-text-secondary tabular-nums">
        <span>{summary.firstDeparture} – {summary.lastDeparture} · {t('routes.tripCount', { count: summary.totalDepartures })}</span>
        {summary.nextDeparture && (
          <span className="font-semibold text-sky-700 dark:text-[var(--wp-accent)]">
            {t('routes.nextDeparture')} {summary.nextDeparture}
          </span>
        )}
      </div>
      <ul className="border border-surface-border divide-y divide-surface-border bg-surface-card">
        {summary.bands.map((band) => (
          <li
            key={band.startMinute}
            aria-current={band.isActiveNow ? 'time' : undefined}
            className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-3 text-sm tabular-nums ${band.isActiveNow ? 'bg-surface-muted/40' : ''}`}
          >
            <span className="font-mono font-semibold text-text-primary">
              {band.kind === 'interval' ? `${band.startTime} – ${band.endTime}` : band.times.join(' · ')}
            </span>
            {band.isActiveNow && (
              <span className="text-xs font-semibold text-text-secondary">{t('routes.activeNow')}</span>
            )}
            {band.kind === 'interval' && (
              <span className="ml-auto font-mono font-bold text-sky-700 dark:text-[var(--wp-accent)]">
                {formatCompactHeadway(band.minIntervalMin, band.maxIntervalMin, i18n.language)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
