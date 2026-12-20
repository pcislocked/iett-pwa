import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScheduledDeparture } from '@/api/client'
import {
  classifyUkSchedule,
  classifyUkVariant,
  getUkShortBadge,
  getUkTripLabel,
  type UkTripKind,
} from '@/utils/ukRouteRules'
import { groupDepartureFrequencies, toUkServiceMinute, UK_SERVICE_DAY_START_HOUR } from '@/utils/scheduleFrequency'
import { useSharedRouteTickerNowMs } from '@/hooks/useSharedRouteTickerClock'
import FrequencyScheduleView from '@/components/FrequencyScheduleView'

const DAY_TYPES = [
  { key: 'H', label: 'Hafta İçi' },
  { key: 'C', label: 'Cumartesi' },
  { key: 'P', label: 'Pazar' },
] as const

function getDayType(day: number): 'H' | 'C' | 'P' {
  if (day === 0) return 'P'
  if (day === 6) return 'C'
  return 'H'
}

interface UkTimetableViewProps {
  schedule: ScheduledDeparture[] | null
  scheduleError: string | null
  onRetry: () => void
}

/** Show short-turn tags only on the individual departures in All Times. */
export default function UkTimetableView({
  schedule,
  scheduleError,
  onRetry,
}: UkTimetableViewProps) {
  const { t } = useTranslation()
  const istanbul = new Date(useSharedRouteTickerNowMs() + 3 * 3_600_000)
  const minuteOfDay = istanbul.getUTCHours() * 60 + istanbul.getUTCMinutes()
  // Post-midnight UK departures belong to the previous service day's timetable.
  const today = getDayType((istanbul.getUTCDay() + (istanbul.getUTCHours() < UK_SERVICE_DAY_START_HOUR ? 6 : 0)) % 7)
  const [selectedDay, setDayType] = useState<'H' | 'C' | 'P' | null>(null)
  const dayType = selectedDay ?? today
  const [viewMode, setViewMode] = useState<'frequency' | 'raw'>('frequency')

  const availableDays = useMemo(() => {
    if (!schedule) return new Set<string>()
    return new Set(schedule.filter((d) => classifyUkVariant(d.route_variant, d.direction) !== 'ghost').map((d) => d.day_type))
  }, [schedule])

  const effectiveDayType = availableDays.size > 0 && !availableDays.has(dayType)
    ? (DAY_TYPES.find((d) => availableDays.has(d.key))?.key ?? dayType)
    : dayType

  const classified = useMemo(
    () => (schedule ? classifyUkSchedule(schedule, effectiveDayType, 'all') : []),
    [schedule, effectiveDayType],
  )

  const nowMinutes = effectiveDayType === today ? minuteOfDay : null
  const frequencySummary = useMemo(() => {
    return groupDepartureFrequencies(
      classified.map((d) => d.departure_time),
      nowMinutes,
    )
  }, [classified, nowMinutes])

  const hourMap = useMemo(() => {
    const map = new Map<number, Array<{ m: number; kind: Exclude<UkTripKind, 'ghost'> }>>()
    for (const dep of classified) {
      const [h, m] = dep.departure_time.split(':').map(Number)
      if (!Number.isFinite(h) || !Number.isFinite(m)) continue
      const bucket = map.get(h) ?? []
      bucket.push({ m, kind: dep.ukKind })
      map.set(h, bucket)
    }
    for (const list of map.values()) list.sort((a, b) => a.m - b.m)
    return map
  }, [classified])

  const hours = useMemo(
    () => Array.from(hourMap.keys()).sort((a, b) => toUkServiceMinute(a * 60) - toUkServiceMinute(b * 60)),
    [hourMap],
  )

  const badgeTone = (kind: Exclude<UkTripKind, 'ghost'>) => {
    if (kind === 'uzuncayir_to_kadikoy') return 'text-emerald-700 dark:text-emerald-400'
    return 'text-amber-800 dark:text-amber-400'
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Day Tabs (identical to standard RoutePage) */}
      <div className="-mx-4 px-4">
        <div role="tablist" aria-label={t('routes.daySelect', 'Gün seçimi')} className="flex border-b border-surface-border">
          {DAY_TYPES.map(({ key, label }) => (
            <button
              key={key}
              role="tab"
              aria-selected={effectiveDayType === key}
              disabled={availableDays.size > 0 && !availableDays.has(key)}
              onClick={() => setDayType(key)}
              className={`flex-1 text-sm py-2.5 font-medium transition-colors disabled:opacity-25 border-b-2 -mb-px ${
                effectiveDayType === key
                  ? 'border-text-primary text-text-primary'
                  : 'border-transparent text-text-muted hover:text-text-secondary'
              }`}
            >
              {t(`routes.dayType.${key}`, label)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex border border-surface-border bg-surface-card">
        {(['frequency', 'raw'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={viewMode === mode}
            onClick={() => setViewMode(mode)}
            className={`flex-1 py-2.5 text-sm font-medium transition-colors ${viewMode === mode
              ? 'bg-surface-muted text-text-primary'
              : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {mode === 'frequency' ? t('routes.frequencyView') : t('routes.allTimesView')}
          </button>
        ))}
      </div>
      {!schedule && !scheduleError && (
        <div className="flex flex-col gap-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 bg-surface-muted animate-pulse" />
          ))}
        </div>
      )}

      {!schedule && scheduleError && (
        <div className="flex flex-col items-center py-12 gap-3 text-text-muted">
          <p className="text-sm text-red-400">
            {t('routes.failedToLoadSchedule', 'Sefer saatleri yüklenemedi')}
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="px-4 py-2 bg-surface-muted text-sm text-text-secondary hover:text-text-primary"
          >
            {t('common.retry')}
          </button>
        </div>
      )}

      {schedule && viewMode === 'frequency' && (
        <FrequencyScheduleView summary={frequencySummary} />
      )}

      {schedule && viewMode === 'raw' && (
        <div className="flex flex-col gap-3">
          {hours.length === 0 ? (
            <div className="text-center text-text-muted py-10 text-sm">
              {t('routes.noSchedule')}
            </div>
          ) : (
            hours.map((h) => (
              <div key={h} className="flex items-start gap-3">
                <div className="w-10 shrink-0 text-right">
                  <span className="text-sm font-mono font-bold text-sky-700 dark:text-brand-400">
                    {String(h).padStart(2, '0')}
                  </span>
                </div>
                <div className="flex-1 flex flex-wrap gap-1.5 pb-2 border-b border-surface-muted/50">
                  {hourMap.get(h)!.map(({ m, kind }, idx) => (
                    <span
                      key={`${m}-${kind}-${idx}`}
                      title={getUkTripLabel(kind)}
                      className="text-xs font-mono text-text-secondary bg-surface-card border border-surface-muted rounded-md px-1.5 py-0.5 inline-flex items-center gap-1"
                    >
                      {String(m).padStart(2, '0')}
                      {kind !== 'full_ring' && (
                        <span className={`text-[11px] font-bold ${badgeTone(kind)}`}>
                          {getUkShortBadge(kind)}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {viewMode === 'raw' && classified.some((dep) => dep.ukKind !== 'full_ring') && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
          {(['uzuncayir_to_kadikoy', 'kadikoy_to_uzuncayir'] as const).map((kind) =>
            classified.some((dep) => dep.ukKind === kind) && (
              <span key={kind}>
                <strong className={`font-mono ${badgeTone(kind)}`}>{getUkShortBadge(kind)}</strong>
                {' '}{getUkTripLabel(kind)}
              </span>
            ),
          )}
        </div>
      )}
    </div>
  )
}
