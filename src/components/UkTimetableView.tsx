import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScheduledDeparture } from '@/api/client'
import {
  classifyUkSchedule,
  getUkShortBadge,
  getUkTripLabel,
  type UkTripKind,
} from '@/utils/ukRouteRules'
import { groupDepartureFrequencies } from '@/utils/scheduleFrequency'
import { useSharedRouteTickerNowMs } from '@/hooks/useSharedRouteTickerClock'
import FrequencyScheduleView, { type FrequencyTimeTag } from '@/components/FrequencyScheduleView'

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

/**
 * Unified UK Ring timetable — combines all active variants chronologically with zero filter-chip clutter.
 * Short-turn trips (U→K, K→U) carry subtle inline tags inside expanded time bands and the raw hour grid.
 */
export default function UkTimetableView({
  schedule,
  scheduleError,
  onRetry,
}: UkTimetableViewProps) {
  const { t } = useTranslation()
  const istanbul = new Date(useSharedRouteTickerNowMs() + 3 * 3_600_000)
  const today = getDayType(istanbul.getUTCDay())
  const minuteOfDay = istanbul.getUTCHours() * 60 + istanbul.getUTCMinutes()
  const [selectedDay, setDayType] = useState<'H' | 'C' | 'P' | null>(null)
  const dayType = selectedDay ?? today
  const [viewMode, setViewMode] = useState<'frequency' | 'raw'>('frequency')

  const availableDays = useMemo(() => {
    if (!schedule) return new Set<string>()
    return new Set(schedule.map((d) => d.day_type))
  }, [schedule])

  const effectiveDayType = availableDays.size > 0 && !availableDays.has(dayType)
    ? (DAY_TYPES.find((d) => availableDays.has(d.key))?.key ?? dayType)
    : dayType

  const classified = useMemo(
    () => (schedule ? classifyUkSchedule(schedule, effectiveDayType, 'all') : []),
    [schedule, effectiveDayType],
  )

  // Track short-turn tags per HH:MM (only when a departure is U→K or K→U rather than full ring)
  const shortTripTagByTime = useMemo(() => {
    const kindsByTime = new Map<string, Set<Exclude<UkTripKind, 'ghost'>>>()
    for (const dep of classified) {
      const set = kindsByTime.get(dep.departure_time) ?? new Set<Exclude<UkTripKind, 'ghost'>>()
      set.add(dep.ukKind)
      kindsByTime.set(dep.departure_time, set)
    }
    const tags = new Map<string, FrequencyTimeTag>()
    for (const [tm, kinds] of kindsByTime.entries()) {
      // Tag departures that are U→K or K→U (if both full ring and short trip share the exact minute, still note the short trip)
      if (kinds.has('uzuncayir_to_kadikoy') && !kinds.has('kadikoy_to_uzuncayir')) {
        tags.set(tm, {
          label: getUkShortBadge('uzuncayir_to_kadikoy'),
          className: 'text-emerald-400',
          title: getUkTripLabel('uzuncayir_to_kadikoy'),
        })
      } else if (kinds.has('kadikoy_to_uzuncayir') && !kinds.has('uzuncayir_to_kadikoy')) {
        tags.set(tm, {
          label: getUkShortBadge('kadikoy_to_uzuncayir'),
          className: 'text-amber-400',
          title: getUkTripLabel('kadikoy_to_uzuncayir'),
        })
      } else if (kinds.has('uzuncayir_to_kadikoy') && kinds.has('kadikoy_to_uzuncayir')) {
        tags.set(tm, {
          label: 'U→K/K→U',
          className: 'text-amber-400',
          title: `${getUkTripLabel('uzuncayir_to_kadikoy')} / ${getUkTripLabel('kadikoy_to_uzuncayir')}`,
        })
      }
    }
    return tags
  }, [classified])

  const getTimeTag = useCallback(
    (tm: string): FrequencyTimeTag | null => shortTripTagByTime.get(tm) ?? null,
    [shortTripTagByTime],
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

  const hours = useMemo(() => Array.from(hourMap.keys()).sort((a, b) => a - b), [hourMap])

  const badgeTone = (kind: Exclude<UkTripKind, 'ghost'>) => {
    if (kind === 'uzuncayir_to_kadikoy') return 'text-emerald-400'
    return 'text-amber-400'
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

      {/* Compact Frequency / All-Times Mode Toggle */}
      <div className="flex items-center justify-end">
        <div className="flex border border-surface-border bg-surface-card">
          <button
            type="button"
            onClick={() => setViewMode('frequency')}
            className={`px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              viewMode === 'frequency'
                ? 'bg-surface-muted text-text-primary'
                : 'text-text-muted hover:text-text-secondary'
            }`}
          >
            {t('routes.frequencyView', { defaultValue: 'Sıklık Özeti' })}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('raw')}
            className={`px-2.5 py-1 text-[11px] font-semibold transition-colors border-l border-surface-border ${
              viewMode === 'raw'
                ? 'bg-surface-muted text-text-primary'
                : 'text-text-muted hover:text-text-secondary'
            }`}
          >
            {t('routes.allTimesView', { defaultValue: 'Tüm Saatler' })}
          </button>
        </div>
      </div>

      {/* Loading / Error */}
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
        <FrequencyScheduleView summary={frequencySummary} getTimeTag={getTimeTag} />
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
                  <span className="text-sm font-mono font-bold text-brand-400">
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
                        <span className={`text-[9px] font-bold ${badgeTone(kind)}`}>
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

      {/* Subtle inline tag legend for short-turn trips */}
      <div className="card py-2 px-3 text-[11px] text-text-muted flex flex-wrap gap-x-4 gap-y-1">
        <span>
          <strong className="text-emerald-400 font-mono">U→K:</strong> {getUkTripLabel('uzuncayir_to_kadikoy')}
        </span>
        <span>
          <strong className="text-amber-400 font-mono">K→U:</strong> {getUkTripLabel('kadikoy_to_uzuncayir')}
        </span>
      </div>
    </div>
  )
}
