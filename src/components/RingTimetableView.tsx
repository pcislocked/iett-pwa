import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScheduledDeparture } from '@/api/client'
import {
  classifyRouteSchedule,
  classifyRouteVariant,
  type RouteRule,
  type RouteTripKindRule,
} from '@/utils/routeRulesEngine'
import {
  groupDepartureFrequencies,
  toUkServiceMinute,
  UK_SERVICE_DAY_START_HOUR,
} from '@/utils/scheduleFrequency'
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

export interface RingTimetableViewProps {
  rule: RouteRule
  routeCode: string
  schedule: ScheduledDeparture[] | null
  scheduleError: string | null
  onRetry: () => void
}

function getTripBadgeToneClass(kind: RouteTripKindRule): string {
  if (kind.tone === 'emerald') return 'text-emerald-700 dark:text-emerald-400'
  if (kind.tone === 'sky') return 'text-sky-700 dark:text-sky-400'
  return 'text-amber-800 dark:text-amber-400'
}

/**
 * Unified ring timetable supporting both Frequency Summary and All Times views,
 * declarative short-trip filter chips (in All Times view), and short-trip footnotes.
 */
export default function RingTimetableView({
  rule,
  routeCode,
  schedule,
  scheduleError,
  onRetry,
}: RingTimetableViewProps) {
  const { t } = useTranslation()
  const istanbul = new Date(useSharedRouteTickerNowMs() + 3 * 3_600_000)
  const minuteOfDay = istanbul.getUTCHours() * 60 + istanbul.getUTCMinutes()
  // Post-midnight ring departures belong to the previous service day's timetable.
  const today = getDayType(
    (istanbul.getUTCDay() + (istanbul.getUTCHours() < UK_SERVICE_DAY_START_HOUR ? 6 : 0)) % 7,
  )
  const [selectedDay, setDayType] = useState<'H' | 'C' | 'P' | null>(null)
  const dayType = selectedDay ?? today
  const defaultView = rule.defaultTimetableView ?? 'frequency'
  const [viewMode, setViewMode] = useState<'frequency' | 'raw'>(defaultView)
  const [tripFilter, setTripFilter] = useState<string>('all')

  useEffect(() => {
    setViewMode(defaultView)
    setTripFilter('all')
    setDayType(null)
  }, [routeCode, defaultView])

  const availableDays = useMemo(() => {
    if (!schedule) return new Set<string>()
    return new Set(
      schedule
        .filter((d) => {
          const kind = classifyRouteVariant(rule, d.route_variant, d.direction)
          return kind !== null && kind !== 'ghost'
        })
        .map((d) => d.day_type),
    )
  }, [schedule, rule])

  const effectiveDayType =
    availableDays.size > 0 && !availableDays.has(dayType)
      ? (DAY_TYPES.find((d) => availableDays.has(d.key))?.key ?? dayType)
      : dayType

  const allClassified = useMemo(
    () => (schedule ? classifyRouteSchedule(rule, schedule, effectiveDayType, 'all') : []),
    [rule, schedule, effectiveDayType],
  )

  // Present trip kinds in rule order with per-kind counts
  const presentKinds = useMemo(() => {
    const counts = new Map<string, number>()
    const byId = new Map<string, RouteTripKindRule>()
    for (const dep of allClassified) {
      counts.set(dep.tripKindId, (counts.get(dep.tripKindId) ?? 0) + 1)
      if (!byId.has(dep.tripKindId)) byId.set(dep.tripKindId, dep.tripKind)
    }
    const ordered: Array<{ kind: RouteTripKindRule; count: number }> = []
    for (const k of rule.tripKinds ?? []) {
      const count = counts.get(k.id) ?? 0
      if (count > 0) ordered.push({ kind: k, count })
    }
    for (const [id, count] of counts.entries()) {
      if (!ordered.some((o) => o.kind.id === id)) {
        const kind = byId.get(id)
        if (kind) ordered.push({ kind, count })
      }
    }
    return ordered
  }, [allClassified, rule.tripKinds])

  const effectiveFilter =
    tripFilter === 'all' || presentKinds.some((p) => p.kind.id === tripFilter)
      ? tripFilter
      : 'all'

  const filteredClassified = useMemo(
    () =>
      effectiveFilter === 'all'
        ? allClassified
        : allClassified.filter((dep) => dep.tripKindId === effectiveFilter),
    [allClassified, effectiveFilter],
  )

  const hasSustainedHighFrequency = useMemo(() => {
    const countsByHour = new Map<number, number>()
    for (const dep of allClassified) {
      const [h, m] = dep.departure_time.split(':').map(Number)
      if (!Number.isFinite(h) || !Number.isFinite(m)) continue
      countsByHour.set(h, (countsByHour.get(h) ?? 0) + 1)
    }
    let highFreqHourCount = 0
    for (const count of countsByHour.values()) {
      if (count > 8) highFreqHourCount += 1
    }
    return highFreqHourCount >= 3
  }, [allClassified])

  const effectiveViewMode: 'frequency' | 'raw' = hasSustainedHighFrequency ? viewMode : 'raw'

  const nowMinutes = effectiveDayType === today ? minuteOfDay : null
  const frequencySummary = useMemo(() => {
    return groupDepartureFrequencies(
      allClassified.map((d) => d.departure_time),
      nowMinutes,
    )
  }, [allClassified, nowMinutes])

  const hourMap = useMemo(() => {
    const map = new Map<number, Array<{ m: number; kind: RouteTripKindRule }>>()
    for (const dep of filteredClassified) {
      const [h, m] = dep.departure_time.split(':').map(Number)
      if (!Number.isFinite(h) || !Number.isFinite(m)) continue
      const bucket = map.get(h) ?? []
      bucket.push({ m, kind: dep.tripKind })
      map.set(h, bucket)
    }
    for (const list of map.values()) list.sort((a, b) => a.m - b.m)
    return map
  }, [filteredClassified])

  const hours = useMemo(
    () =>
      Array.from(hourMap.keys()).sort((a, b) => toUkServiceMinute(a * 60) - toUkServiceMinute(b * 60)),
    [hourMap],
  )

  const nonPrimaryPresentKinds = useMemo(
    () => presentKinds.filter(({ kind }) => !kind.isPrimaryRing),
    [presentKinds],
  )

  return (
    <div className="flex flex-col gap-3">
      {/* Day Tabs (identical to standard RoutePage) */}
      <div className="-mx-4 px-4">
        <div
          role="tablist"
          aria-label={t('routes.daySelect', 'Gün seçimi')}
          className="flex border-b border-surface-border"
        >
          {DAY_TYPES.map(({ key, label }) => (
            <button
              key={key}
              role="tab"
              aria-selected={effectiveDayType === key}
              disabled={availableDays.size > 0 && !availableDays.has(key)}
              onClick={() => {
                setDayType(key)
                setTripFilter('all')
              }}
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

      {hasSustainedHighFrequency && (
        <div className="-mx-4 px-4">
          <div className="flex border-b border-surface-border">
            {(['frequency', 'raw'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={effectiveViewMode === mode}
                onClick={() => setViewMode(mode)}
                className={`flex-1 py-2 text-xs font-semibold border-b-2 -mb-px transition-colors ${
                  effectiveViewMode === mode
                    ? 'border-brand-primary text-brand-primary'
                    : 'border-transparent text-text-muted hover:text-text-secondary'
                }`}
              >
                {mode === 'frequency' ? t('routes.frequencyView') : t('routes.allTimesView')}
              </button>
            ))}
          </div>
        </div>
      )}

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

      {schedule && effectiveViewMode === 'frequency' && (
        <FrequencyScheduleView summary={frequencySummary} />
      )}

      {schedule && effectiveViewMode === 'raw' && (
        <div className="flex flex-col gap-3">
          {presentKinds.length > 1 && (
            <div
              data-testid="ring-trip-kind-filters"
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label={t('routes.variant', 'Varyant')}
            >
              <button
                type="button"
                aria-pressed={effectiveFilter === 'all'}
                onClick={() => setTripFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                  effectiveFilter === 'all'
                    ? 'bg-brand-600 text-white border-brand-500'
                    : 'bg-surface-card text-text-secondary border-surface-border hover:text-text-primary'
                }`}
              >
                {t('common.all', 'Tümü')} ({allClassified.length})
              </button>
              {presentKinds.map(({ kind, count }) => {
                const active = effectiveFilter === kind.id
                return (
                  <button
                    key={kind.id}
                    type="button"
                    data-testid={`ring-filter-${kind.id}`}
                    aria-label={`${kind.shortBadge} (${count}) — ${kind.label}`}
                    aria-pressed={active}
                    onClick={() => setTripFilter(kind.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1 ${
                      active
                        ? 'bg-brand-600 text-white border-brand-500'
                        : 'bg-surface-card text-text-secondary border-surface-border hover:text-text-primary'
                    }`}
                  >
                    <span className={active ? 'text-white' : kind.isPrimaryRing ? 'text-text-primary' : getTripBadgeToneClass(kind)}>
                      {kind.shortBadge}
                    </span>
                    <span className="opacity-75 tabular-nums">({count})</span>
                  </button>
                )
              })}
            </div>
          )}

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
                      key={`${m}-${kind.id}-${idx}`}
                      title={kind.label}
                      className="text-xs font-mono text-text-secondary bg-surface-card border border-surface-muted rounded-md px-1.5 py-0.5 inline-flex items-center gap-1"
                    >
                      {String(m).padStart(2, '0')}
                      {!kind.isPrimaryRing && (
                        <span className={`text-[11px] font-bold ${getTripBadgeToneClass(kind)}`}>
                          {kind.shortBadge}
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

      {effectiveViewMode === 'raw' && nonPrimaryPresentKinds.length > 0 && (
        <div
          data-testid="ring-trip-footnotes"
          className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary"
        >
          {nonPrimaryPresentKinds.map(({ kind }) => (
            <span key={kind.id}>
              <strong className={`font-mono ${getTripBadgeToneClass(kind)}`}>
                {kind.shortBadge}
              </strong>{' '}
              {kind.label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
