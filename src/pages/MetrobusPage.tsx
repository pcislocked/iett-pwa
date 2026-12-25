import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api, type Announcement, type MetrobusSummaryResponse } from '@/api/client'
import { METROBUS_LINES, METROBUS_STATIONS, RAIL_LINE_STYLES } from '@/data/metrobusCorridor'
import MetrobusIcon from '@/components/MetrobusIcon'
import { getLinesServingStation, getMetrobusLineSpec, getMetrobusStationNames } from '@/utils/metrobusRules'
import { formatCompactHeadway } from '@/utils/scheduleFrequency'
import CompactBackButton from '@/components/CompactBackButton'
import PinnedStopRow from '@/components/PinnedStopRow'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { useHorizontalScroll } from '@/hooks/useHorizontalScroll'
import { STATIC_ENTITY_STALE_TIME_MS } from '@/utils/queryCache'
import { useBoardNavigation } from '@/hooks/useEmbedConfig'
import { triggerHaptic } from '@/utils/haptics'

type MetrobusTab = 'corridor' | 'frequency' | 'alerts' | 'lines'

const ALL_LINE_CODES: readonly string[] = METROBUS_LINES.map((l) => l.code)

const DAY_TYPES: ReadonlyArray<{ key: 'H' | 'C' | 'P'; label: string }> = [
  { key: 'H', label: 'Hafta İçi' },
  { key: 'C', label: 'Cumartesi' },
  { key: 'P', label: 'Pazar' },
]

function getDefaultDayType(): 'H' | 'C' | 'P' {
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Istanbul',
    weekday: 'short',
  }).format(new Date())
  if (weekday === 'Sun') return 'P'
  if (weekday === 'Sat') return 'C'
  return 'H'
}

function parseDayParam(raw: string | null): 'H' | 'C' | 'P' {
  const up = (raw ?? '').trim().toUpperCase()
  if (up === 'H' || up === 'C' || up === 'P') return up
  return getDefaultDayType()
}

function parseTabParam(raw: string | null): MetrobusTab {
  if (raw === 'frequency' || raw === 'alerts' || raw === 'lines') return raw
  return 'corridor'
}

function RailTransferBadge({ code }: { code: string }) {
  const style = RAIL_LINE_STYLES[code] ?? { code, bg: '#3f3f46', fg: '#ffffff' }
  const isM1Branch = code === 'M1A' || code === 'M1B'
  return (
    <span
      className={`inline-flex items-baseline justify-center font-sans text-[10px] font-extrabold leading-none px-1.5 py-[3px] rounded-full tracking-tight shrink-0 ${
        code === 'YHT' ? 'border border-white/40' : ''
      }`}
      style={{ backgroundColor: style.bg, color: style.fg }}
    >
      {isM1Branch ? (
        <>
          M1<span className="text-[8px] font-bold">{code.slice(2)}</span>
        </>
      ) : (
        code
      )}
    </span>
  )
}

export default function MetrobusPage() {
  const { t, i18n } = useTranslation()
  const { href: boardHref, locked } = useBoardNavigation()
  const { prefs } = useUserPrefs()
  const [searchParams] = useSearchParams()
  const tabScrollRef = useHorizontalScroll<HTMLDivElement>()

  const initialStationParam = Number(searchParams.get('station'))
  const validInitialStation =
    Number.isInteger(initialStationParam) &&
    initialStationParam >= 1 &&
    initialStationParam <= METROBUS_STATIONS.length
      ? initialStationParam
      : null

  const [tab, setTab] = useState<MetrobusTab>(() => parseTabParam(searchParams.get('tab')))
  const [selectedLines, setSelectedLines] = useState(() => new Set(ALL_LINE_CODES))
  const [selectedStationIdx, setSelectedStationIdx] = useState<number | null>(validInitialStation)
  const [dayType, setDayType] = useState<'H' | 'C' | 'P'>(() =>
    parseDayParam(searchParams.get('day')),
  )
  const [expandedRegimeId, setExpandedRegimeId] = useState<string | null>(null)

  const allSelected = selectedLines.size === ALL_LINE_CODES.length
  const noneSelected = selectedLines.size === 0
  const isFiltered = !allSelected

  const selectedLineSpecs = useMemo(
    () => METROBUS_LINES.filter((l) => selectedLines.has(l.code)),
    [selectedLines],
  )

  // 34G spans the entire corridor. Reuse the route page's query for all platforms.
  const { data: stationNames, isLoading: loadingNames, refetch: refreshNames } = useQuery({
    queryKey: ['stops', '34G'],
    queryFn: ({ signal }) => api.routes.stops('34G', { signal }),
    select: getMetrobusStationNames,
    staleTime: STATIC_ENTITY_STALE_TIME_MS,
    retry: false,
  })
  const lineTerminals = (fromIndex: number, toIndex: number) => {
    const from = stationNames?.get(fromIndex)
    const to = stationNames?.get(toIndex)
    return from && to ? `${from} ↔ ${to}` : null
  }
  const corridorTerminals = lineTerminals(1, METROBUS_STATIONS.length)

  const renderLineLink = (code: string, headway?: string | null) => {
    const spec = getMetrobusLineSpec(code)
    const terminals = spec && lineTerminals(spec.fromIndex, spec.toIndex)
    return (
      <Link
        key={code}
        to={boardHref(`/routes/${code}`)}
        onClick={() => triggerHaptic('selection', prefs.hapticFeedback)}
        className="flex items-center gap-3 px-4 py-3 hover:bg-surface-muted/40 active:bg-surface-muted transition-colors"
      >
        <span className="size-2.5 rounded-full shrink-0" style={{ background: spec?.color ?? 'var(--wp-accent)' }} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-mono font-bold text-text-primary">{code}</p>
          {terminals && <p className="text-sm text-text-secondary leading-snug">{terminals}</p>}
        </div>
        {headway && (
          <span className="text-sm font-mono font-bold text-sky-700 dark:text-[var(--wp-accent)] tabular-nums shrink-0">
            {headway}
          </span>
        )}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="size-4 text-text-muted shrink-0" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
        </svg>
      </Link>
    )
  }

  // Lazy microbundler fetch — when "Sefer Sıklığı" or "Duyurular" tab is open
  const {
    data: summaryData,
    isLoading: summaryLoading,
    error: summaryError,
    refetch: refetchSummary,
  } = useQuery<MetrobusSummaryResponse>({
    queryKey: ['metrobus-summary', dayType],
    queryFn: ({ signal }) => api.metrobus.summary(dayType, { signal }),
    enabled: tab === 'frequency' || tab === 'alerts',
    staleTime: STATIC_ENTITY_STALE_TIME_MS,
    retry: false,
  })

  const shouldUseFallbackAlerts = tab === 'alerts' && (!!summaryError || !!summaryData?.announcements_degraded)
  const { data: fallbackAnnouncements, isLoading: fallbackAlertsLoading, isError: fallbackError } = useQuery<Announcement[]>({
    queryKey: ['metrobus-announcements', ALL_LINE_CODES],
    queryFn: ({ signal }) => api.routes.batchAnnouncements([...ALL_LINE_CODES], { signal }),
    enabled: shouldUseFallbackAlerts,
    staleTime: STATIC_ENTITY_STALE_TIME_MS,
    retry: false,
  })

  const announcements = (shouldUseFallbackAlerts ? fallbackAnnouncements : summaryData?.announcements) ?? []

  const handleToggleLine = (code: string) => {
    triggerHaptic('selection', prefs.hapticFeedback)
    setSelectedLines((prev) => {
      const next = new Set(prev)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      return next
    })
  }

  const handleToggleAllLines = () => {
    triggerHaptic('selection', prefs.hapticFeedback)
    setSelectedLines(allSelected ? new Set() : new Set(ALL_LINE_CODES))
  }

  const handleTabChange = (nextTab: MetrobusTab) => {
    triggerHaptic('selection', prefs.hapticFeedback)
    if (nextTab !== tab) {
      setSelectedLines(new Set(ALL_LINE_CODES))
      setSelectedStationIdx(null)
    }
    setTab(nextTab)
  }

  const tabs: { id: MetrobusTab; label: string; badge?: number }[] = [
    { id: 'corridor', label: t('nav.stops') },
    { id: 'frequency', label: t('metrobus.tabFrequency', { defaultValue: 'Sefer Sıklığı' }) },
    {
      id: 'alerts',
      label: t('stops.announcements', { defaultValue: 'Duyurular' }),
      badge: announcements.length > 0 ? announcements.length : undefined,
    },
    { id: 'lines', label: t('nav.routes') },
  ]

  return (
    <div
      ref={(el) => { el?.toggleAttribute('inert', locked) }}
      className={`flex-1 min-h-0 flex flex-col overflow-hidden ${locked ? 'pointer-events-none select-none' : ''}`}
    >
      {/* Overlap the scroll layer by 1px so fractional zoom cannot expose a row above the sticky filters. */}
      <div className="shrink-0 z-40 bg-surface-card shadow-[0_1px_0_var(--color-surface-card)] ios-top-safe">
        <div className="page-container px-4 py-3 flex items-center gap-2">
          <CompactBackButton alwaysShow testId="metrobus-back-btn" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <MetrobusIcon />
              <h1 className="text-base font-bold text-text-primary truncate">
                {t('metrobus.title', { defaultValue: 'Metrobüs' })}
              </h1>
            </div>
            <p className="text-xs text-text-secondary leading-snug">
              {corridorTerminals && `${corridorTerminals} · `}
              {t('metrobus.subtitle', { stations: METROBUS_STATIONS.length, lines: METROBUS_LINES.length })}
            </p>
          </div>
        </div>

        {/* WP8 Flat Tab Bar */}
        <div
          ref={tabScrollRef}
          role="tablist"
          aria-label={t('metrobus.tabsAria', { defaultValue: 'Metrobüs sekmeleri' })}
          className="max-w-2xl mx-auto px-4 pb-0 flex gap-0 overflow-x-auto no-scrollbar"
        >
          {tabs.map(({ id, label, badge }) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => handleTabChange(id)}
              className={`flex-1 shrink-0 text-xs sm:text-sm whitespace-nowrap py-2.5 px-1.5 font-medium border-b-2 transition-colors flex items-center justify-center gap-1 ${
                tab === id
                  ? 'border-text-primary text-text-primary'
                  : 'border-transparent text-text-muted hover:text-text-secondary'
              }`}
            >
              {label}
              {badge !== undefined && (
                <span className="text-[11px] bg-surface-muted text-text-secondary px-1.5 rounded">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Body */}
      <div key={tab} className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <div className="max-w-2xl w-full mx-auto pb-8">
          {/* Corridor and line filters */}
          {tab === 'corridor' && (
            <div>
              <div className="sticky top-0 z-20 bg-surface-card border-b border-surface-border flex items-stretch justify-between min-h-[68px]">
                <button
                  type="button"
                  aria-pressed={allSelected}
                  onClick={handleToggleAllLines}
                  className={`self-center ml-4 px-2.5 py-1.5 text-xs font-semibold border transition-colors ${
                    allSelected
                      ? 'bg-[var(--wp-accent)] border-[var(--wp-accent)] text-black'
                      : 'bg-surface-muted border-surface-border text-text-secondary hover:text-text-primary'
                  }`}
                >
                  {t('common.all', { defaultValue: 'Tümü' })}
                </button>

                {/* Balanced-Width Interactive Vertical Line Checkbox Headers (widest 34G -> rarest 34U) */}
                <div className="w-[64%] max-w-[240px] sm:max-w-[260px] shrink-0 pr-2 sm:pr-3 py-1.5 grid grid-cols-10 items-center justify-items-center">
                  {METROBUS_LINES.map((line) => {
                    const checked = selectedLines.has(line.code)
                    return (
                      <button
                        key={line.code}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() => handleToggleLine(line.code)}
                        title={lineTerminals(line.fromIndex, line.toIndex) ?? undefined}
                        className={`w-full h-full flex flex-col items-center justify-end gap-1.5 py-0.5 cursor-pointer transition-opacity ${
                          checked ? 'opacity-100' : 'opacity-30 hover:opacity-65'
                        }`}
                      >
                        <span
                          className="font-mono text-[11px] sm:text-xs font-bold leading-none select-none"
                          style={{
                            color: line.color,
                            writingMode: 'vertical-rl',
                            transform: 'rotate(180deg)',
                          }}
                        >
                          {line.code}
                        </span>
                        <span
                          aria-hidden="true"
                          className="w-3.5 h-3.5 flex items-center justify-center border text-[9px] font-extrabold leading-none shrink-0"
                          style={
                            checked
                              ? { background: line.color, borderColor: line.color, color: '#000' }
                              : { borderColor: line.color, background: 'transparent', color: 'transparent' }
                          }
                        >
                          ✓
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {!loadingNames && stationNames?.size !== METROBUS_STATIONS.length && (
                <div className="flex items-center justify-between gap-3 px-4 py-2 text-sm text-text-secondary">
                  {t('metrobus.namesUnavailable')}
                  <button type="button" className="shrink-0 py-2 font-semibold underline" onClick={() => void refreshNames()}>
                    {t('common.retry')}
                  </button>
                </div>
              )}
              <div>
                {METROBUS_STATIONS.map((station) => {
                  const name = stationNames?.get(station.index)
                  const servedBySelected =
                    noneSelected ||
                    selectedLineSpecs.some(
                      (l) => station.index >= l.fromIndex && station.index <= l.toIndex,
                    )
                  const isSelected = selectedStationIdx === station.index
                  const servingLines = isSelected ? getLinesServingStation(station.index) : []

                  return (
                    <div key={station.index}>
                      {station.index === 38 && (
                        <div className="relative bg-surface-muted/35 border-y border-dashed border-amber-400/40">
                          <div className="relative z-10 pl-4 pr-4 py-5 flex flex-col justify-center gap-0.5 min-w-0">
                            <span
                              className="text-xs font-medium text-text-muted w-fit"
                              style={{ textShadow: '0 1px 4px var(--color-bg)' }}
                            >
                              {t('metrobus.bridgeViaduct', { defaultValue: 'Zincirlikuyu Viyadüğü' })}
                            </span>
                            <span
                              className="text-sm font-bold tracking-wide text-amber-400 w-fit"
                              style={{ textShadow: '0 1px 4px var(--color-bg)' }}
                            >
                              {t('metrobus.bridgeName', { defaultValue: '15 Temmuz Şehitler Köprüsü' })}
                            </span>
                          </div>
                          <div className="pointer-events-none absolute inset-y-0 right-0 w-[64%] max-w-[240px] sm:max-w-[260px] pr-2 sm:pr-3 z-0 grid grid-cols-10 items-stretch">
                            {METROBUS_LINES.map((line) => {
                              const crossesBridge = line.fromIndex <= 37 && line.toIndex >= 38
                              const checked = selectedLines.has(line.code)
                              if (!crossesBridge || !checked) {
                                return <div key={line.code} className="relative" />
                              }
                              return (
                                <div
                                  key={line.code}
                                  className={`relative flex items-center justify-center transition-opacity ${
                                    isFiltered ? 'opacity-85' : 'opacity-35'
                                  }`}
                                >
                                  <span
                                    className={`absolute left-1/2 -translate-x-1/2 top-0 bottom-0 ${
                                      line.isNightCapable
                                        ? 'w-0 border-l-2 border-dashed'
                                        : isFiltered
                                        ? 'w-[3.5px]'
                                        : 'w-[2.5px]'
                                    }`}
                                    style={
                                      line.isNightCapable
                                        ? { borderColor: line.color }
                                        : { background: line.color }
                                    }
                                  />
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        aria-expanded={isSelected}
                        onClick={() => {
                          triggerHaptic('selection', prefs.hapticFeedback)
                          setSelectedStationIdx(isSelected ? null : station.index)
                        }}
                        className={`relative w-full min-h-[48px] border-b border-surface-border/40 text-left transition-colors hover:bg-surface-muted/40 flex items-center ${
                          isSelected ? 'bg-[var(--wp-accent)]/10' : ''
                        }`}
                      >
                        {/* Foreground Station Label (z-10, crisp readability over 60% background tracks) */}
                        <div className="relative z-10 pl-4 pr-4 py-3 flex items-center gap-3 min-w-0 flex-1">
                          <span className="font-mono text-xs text-text-muted w-5 text-right shrink-0 tabular-nums">
                            {station.index}
                          </span>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                            <span
                              className={`text-sm leading-snug transition-opacity ${
                                station.isTerminalHub
                                  ? 'font-bold text-text-primary'
                                  : 'font-medium text-text-primary'
                              } ${servedBySelected ? 'opacity-100' : 'opacity-25'}`}
                              style={{ textShadow: '0 1px 6px var(--color-bg), 0 0 2px var(--color-bg)' }}
                            >
                              {name ?? (loadingNames ? '…' : station.platformCodes.join(' / '))}
                            </span>
                            {station.transfers && station.transfers.length > 0 && (
                              <span
                                className={`inline-flex items-center gap-1 shrink-0 transition-opacity ${
                                  servedBySelected ? 'opacity-100' : 'opacity-25'
                                }`}
                              >
                                {station.transfers.map((code) => (
                                  <RailTransferBadge key={code} code={code} />
                                ))}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Background Balanced-Width 10 Parallel Vertical Line Tracks */}
                        <div className="pointer-events-none absolute inset-y-0 right-0 w-[64%] max-w-[240px] sm:max-w-[260px] pr-2 sm:pr-3 z-0 grid grid-cols-10 items-stretch">
                          {METROBUS_LINES.map((line) => {
                            const covered =
                              station.index >= line.fromIndex && station.index <= line.toIndex
                            const checked = selectedLines.has(line.code)

                            if (!covered || !checked) {
                              return <div key={line.code} className="relative" />
                            }

                            const isStart = station.index === line.fromIndex
                            const isEnd = station.index === line.toIndex
                            const barPosClass = isStart
                              ? 'top-1/2 bottom-0'
                              : isEnd
                              ? 'top-0 bottom-1/2'
                              : 'top-0 bottom-0'

                            return (
                              <div
                                key={line.code}
                                className={`relative flex items-center justify-center transition-opacity ${
                                  isFiltered ? 'opacity-85' : 'opacity-35'
                                }`}
                              >
                                <span
                                  className={`absolute left-1/2 -translate-x-1/2 ${barPosClass} ${
                                    line.isNightCapable
                                      ? 'w-0 border-l-2 border-dashed'
                                      : isFiltered
                                      ? 'w-[3.5px]'
                                      : 'w-[2.5px]'
                                  }`}
                                  style={
                                    line.isNightCapable
                                      ? { borderColor: line.color }
                                      : { background: line.color }
                                  }
                                />
                                {isStart || isEnd ? (
                                  <span
                                    className="relative z-10 w-2.5 h-2.5 rounded-full border-2 border-[var(--color-bg)]"
                                    style={{ background: line.color }}
                                  />
                                ) : station.isTerminalHub || isSelected ? (
                                  <span
                                    className="relative z-10 w-1.5 h-1.5 rounded-full"
                                    style={{ background: line.color }}
                                  />
                                ) : null}
                              </div>
                            )
                          })}
                        </div>
                      </button>

                      {/* Expanded Station Detail Strip */}
                      {isSelected && (
                        <div
                          role="group"
                          aria-label={name ?? station.platformCodes.join(' / ')}
                          className="flex flex-col divide-y divide-surface-border bg-surface-card border-b border-[var(--wp-accent)]/60"
                        >
                          <p className="px-4 py-2 text-sm text-text-secondary whitespace-nowrap overflow-x-auto no-scrollbar">
                            {servingLines.map((line) => line.code).join(' · ')}
                          </p>
                          <PinnedStopRow
                            compact
                            skipDetailFetch
                            dcode={station.platformCodes[0]}
                            icon="←"
                            nick={t('metrobus.europeDirection', { defaultValue: 'Beylikdüzü Yönü' })}
                          />
                          <PinnedStopRow
                            compact
                            skipDetailFetch
                            dcode={station.platformCodes[1]}
                            icon="→"
                            nick={t('metrobus.anatoliaDirection', { defaultValue: 'Söğütlüçeşme Yönü' })}
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* ── TAB 2: OPERATING WINDOWS WITH INLINE PER-LINE DROPDOWNS ── */}
          {tab === 'frequency' && (
            <div className="px-4 pt-2 flex flex-col gap-4">
              {/* Day Tabs */}
              <div
                role="tablist"
                aria-label={t('routes.daySelect', { defaultValue: 'Gün seçimi' })}
                className="flex border-b border-surface-border"
              >
                {DAY_TYPES.map(({ key, label }) => (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={dayType === key}
                    onClick={() => {
                      triggerHaptic('selection', prefs.hapticFeedback)
                      setDayType(key)
                    }}
                    className={`flex-1 text-sm py-2.5 font-medium transition-colors border-b-2 -mb-px ${
                      dayType === key
                        ? 'border-text-primary text-text-primary'
                        : 'border-transparent text-text-muted hover:text-text-secondary'
                    }`}
                  >
                    {t(`routes.dayType.${key}`, label)}
                  </button>
                ))}
              </div>

              {summaryLoading && (
                <div className="flex flex-col gap-2">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="h-16 bg-surface-muted animate-pulse" />
                  ))}
                </div>
              )}

              {(summaryError || !!summaryData?.failed_lines?.length) && (
                <div className="card flex items-center justify-between gap-3">
                  <span className="text-sm text-text-secondary">
                    {t('common.error', { defaultValue: 'Hata' })}
                  </span>
                  <button
                    type="button"
                    onClick={() => void refetchSummary()}
                    className="text-sm font-semibold text-[var(--wp-accent)] hover:underline"
                  >
                    {t('common.retry', { defaultValue: 'Tekrar Dene' })}
                  </button>
                </div>
              )}

              {!summaryLoading && !summaryError && summaryData && summaryData.regimes.length > 0 && (
                <div className="border border-surface-border divide-y divide-surface-border bg-surface-card">
                  {summaryData.regimes.map((reg) => {
                    const isExpanded = expandedRegimeId === reg.id
                    const freqText = formatCompactHeadway(
                      reg.min_interval_min,
                      reg.max_interval_min,
                      i18n.language,
                    )
                    const perLineRows =
                      reg.line_frequencies ??
                      reg.active_lines.map((code) => ({
                        route_code: code,
                        min_interval_min: null as number | null,
                        max_interval_min: null as number | null,
                        trip_count: 0,
                      }))

                    return (
                      <div
                        key={reg.id}
                        style={
                          reg.is_active_now
                            ? { borderLeft: '3px solid var(--wp-accent)' }
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => {
                            triggerHaptic('selection', prefs.hapticFeedback)
                            setExpandedRegimeId(isExpanded ? null : reg.id)
                          }}
                          className={`w-full px-4 py-4 flex items-center justify-between gap-3 text-left hover:bg-surface-muted/50 active:bg-surface-muted transition-colors ${
                            reg.is_active_now ? 'bg-surface-muted/35' : ''
                          }`}
                        >
                          <div className="min-w-0 flex flex-col gap-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[15px] font-bold text-text-primary tabular-nums">
                                {reg.start_time} – {reg.end_time}
                              </span>
                              {reg.is_active_now && (
                                <span className="text-[11px] font-bold uppercase px-1.5 py-0.5 bg-amber-500/20 text-amber-400 shrink-0">
                                  {t('routes.activeNow', { defaultValue: 'Şu an' })}
                                </span>
                              )}
                            </div>
                            <span className="text-sm text-text-secondary truncate">
                              {t(`metrobus.regimes.${reg.id}`, { defaultValue: reg.label })}
                            </span>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            {freqText && (
                              <span className="text-sm font-mono font-bold text-sky-700 dark:text-[var(--wp-accent)] tabular-nums">
                                {freqText}
                              </span>
                            )}
                            <svg
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth={2}
                              className={`w-4 h-4 text-text-muted transition-transform ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                              aria-hidden="true"
                            >
                              <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                            </svg>
                          </div>
                        </button>

                        {isExpanded && perLineRows.length > 0 && (
                          <div className="border-t border-surface-border/70 divide-y divide-surface-border/50 bg-[var(--color-bg)]/50">
                            {perLineRows.map((entry) => renderLineLink(
                              entry.route_code,
                              formatCompactHeadway(entry.min_interval_min, entry.max_interval_min, i18n.language),
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── TAB 3: MERGED ANNOUNCEMENTS (Standard RoutePage style) ── */}
          {tab === 'alerts' && (
            <div className="px-4 pt-3 flex flex-col gap-3">
              {(summaryLoading || fallbackAlertsLoading) && announcements.length === 0 && (
                <p className="text-text-secondary text-sm">{t('common.loading')}</p>
              )}
              {shouldUseFallbackAlerts && fallbackError && (
                <p role="alert" className="text-sm text-text-secondary">{t('stops.announcementsFailed')}</p>
              )}
              {!summaryLoading && !fallbackAlertsLoading && !(shouldUseFallbackAlerts && fallbackError) && announcements.length === 0 && (
                <div className="flex flex-col items-center py-16 text-text-muted">
                  <svg className="w-10 h-10 mb-2 opacity-40" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
                  </svg>
                  <p className="text-sm">{t('stops.noAnnouncements', { defaultValue: 'Aktif duyuru yok' })}</p>
                </div>
              )}
              {announcements.map((a, i) => (
                <div key={`${a.route_code}-${i}`} className="card border-l-4 border-amber-500">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs text-amber-400 font-semibold">{a.type}</span>
                    {a.route_code && (
                      <span className="text-xs font-mono bg-surface-muted px-1.5 py-0.5 text-text-secondary">
                        {a.route_code}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-text-primary">{a.message}</p>
                </div>
              ))}
            </div>
          )}

          {tab === 'lines' && (
            <div className="divide-y divide-surface-border bg-surface-card">
              {METROBUS_LINES.map(({ code }) => renderLineLink(code))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
