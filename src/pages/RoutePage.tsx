import { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom'
import { MapContainer, TileLayer, Marker, Popup, CircleMarker, useMap } from 'react-leaflet'
import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'
import * as L from 'leaflet'
import { useRouteBuses } from '@/hooks/useFleet'
import { useQuery } from '@tanstack/react-query'
import { api, type BusPosition, type RouteStop, type ScheduledDeparture, type Announcement, type RouteMetadata } from '@/api/client'
import { useFavorites } from '@/hooks/useFavorites'
import { resolveDirectionTabLabels } from '@/utils/routeDirectionLabels'
import { computeTrailHeadingDeg, computeVariantBusCounts } from '@/utils/routeMapHelpers'
import { VariantSelect } from '@/components/VariantSelect'
import RouteInfoModal from '@/components/RouteInfoModal'
import { useTranslation } from 'react-i18next'
import { getVariantDisplayName } from '@/utils/variantUtils'
import { buildDeparStopsUrl, extractVariantDirectionLetter } from '@/utils/etaFormat'
import { STATIC_ENTITY_STALE_TIME_MS } from '@/utils/queryCache'

import { useMapTiles } from '@/hooks/useMapTiles'
import MapTileToggle from '@/components/MapTileToggle'
import CompactBackButton from '@/components/CompactBackButton'
import { useBoardNavigation } from '@/hooks/useEmbedConfig'
import { useWakeLock } from '@/hooks/useWakeLock'
import { DpadMapController } from '@/components/DpadMapController'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { triggerHaptic } from '@/utils/haptics'
import { useHorizontalScroll } from '@/hooks/useHorizontalScroll'
import { isMetrobusRoute } from '@/utils/metrobusRules'
import { useRouteRules } from '@/hooks/useRouteRules'
import {
  applyDirectionTabOverrides,
  filterDirectionsByRule,
  filterMetadataByRule,
  filterScheduleByRule,
  filterStopsByRule,
  getPreferredVariantForDirection,
  getRouteRule,
  getRuleRingLeg,
  getRuleRouteTitle,
  isRuleRingBus,
  isRuleTurnaroundStop,
  isUnifiedRingRule,
  isVariantStopListIdenticalToCanonical,
  resolveVisibleDeparCode,
  selectRuleLoopStops,
  type RouteRule,
} from '@/utils/routeRulesEngine'
import RingTimetableView from '@/components/RingTimetableView'

const SAFE_HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/
const MAX_BLIP_ICON_CACHE = 256
const blipIconCache = new Map<string, L.DivIcon>()

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function createBusBlipIcon(
  bus: BusPosition,
  fallbackLabel: string,
  accentColor?: string,
): L.DivIcon {
  const badgeText =
    bus.stop_sequence != null ? `#${bus.stop_sequence}` : (fallbackLabel || '🚌')
  const rawHeading = computeTrailHeadingDeg(bus)
  const headingDeg = rawHeading !== null ? Math.round(rawHeading / 5) * 5 % 360 : null
  const bg = accentColor && SAFE_HEX_COLOR_RE.test(accentColor) ? accentColor : '#0284c7'
  const cacheKey = `${badgeText}|${headingDeg ?? 'none'}|${bg}`
  const cached = blipIconCache.get(cacheKey)
  if (cached) return cached

  const arrowHtml =
    headingDeg !== null
      ? `<div data-heading="${headingDeg}" style="position:absolute;inset:-8px;transform:rotate(${headingDeg}deg);pointer-events:none;display:flex;justify-content:center;align-items:flex-start;"><div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:8px solid ${bg};filter:drop-shadow(0 0 1.5px #ffffff);"></div></div>`
      : ''

  const icon = L.divIcon({
    className: '',
    html: `<div style="position:relative;display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:22px;padding:0 5px;border-radius:9999px;background:${bg};color:#ffffff;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;font-weight:800;line-height:1;letter-spacing:-0.02em;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.55);white-space:nowrap;">${arrowHtml}<span>${escapeHtml(badgeText)}</span></div>`,
    iconSize: [32, 22],
    iconAnchor: [16, 11],
  })
  if (blipIconCache.size >= MAX_BLIP_ICON_CACHE) {
    const oldest = blipIconCache.keys().next().value
    if (oldest !== undefined) blipIconCache.delete(oldest)
  }
  blipIconCache.set(cacheKey, icon)
  return icon
}

const DAY_TYPES = [
  { key: 'H', label: 'Hafta İçi' },
  { key: 'C', label: 'Cumartesi' },
  { key: 'P', label: 'Pazar' },
]

function ErrorRetry({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center py-16 gap-4 text-text-muted">
      <p className="text-sm text-red-400">{message}</p>
      <button type="button" onClick={onRetry}
              className="px-4 py-2 bg-surface-muted rounded-xl text-sm text-text-secondary hover:bg-slate-600 transition-colors">
        {t('common.retry')}
      </button>
    </div>
  )
}

function TimetableView({ schedule, scheduleError, onRetry, metadata, stops, hatKodu, onSelectVariant, rule }: {
  schedule: ScheduledDeparture[] | null
  scheduleError: string | null
  onRetry: () => void
  metadata: RouteMetadata[] | null
  stops?: RouteStop[] | null
  hatKodu?: string
  onSelectVariant?: (variantCode: string, directionCode: string) => void
  rule?: RouteRule | null
}) {
  const { t } = useTranslation()
  const [dayType, setDayType] = useState('H')
  const [direction, setDirection] = useState('')
  const [showNightNotice, setShowNightNotice] = useState(false)

  const hasNightServices = useMemo(() => {
    if (!schedule) return false
    return schedule.some((d) => {
      const [h] = d.departure_time.split(':').map(Number)
      return h >= 0 && h < 5
    })
  }, [schedule])

  const availableDirections = useMemo(() => {
    if (!schedule) return [] as string[]
    const seen = new Set<string>()
    for (const d of schedule) {
      if (d.day_type === dayType) seen.add(d.direction)
    }
    return filterDirectionsByRule(Array.from(seen).sort(), rule)
  }, [schedule, dayType, rule])

  // Map direction code ('D'/'G') -> structured { stopName, tagKind } with disjoint terminal guard
  const dirLabelMap = useMemo(
    () => applyDirectionTabOverrides(rule, resolveDirectionTabLabels(availableDirections, metadata, stops)),
    [availableDirections, metadata, stops, rule],
  )

  const effectiveDirection = availableDirections.includes(direction)
    ? direction
    : (availableDirections[0] ?? '')

  // Generate dynamic footnotes for sub-routes
  const { footnotes, footnoteToName, footnoteToVariant } = useMemo(() => {
    const fnMap = new Map<string, number>()
    const fnNameMap = new Map<number, string>()
    const fnVariantMap = new Map<number, string>()
    if (!schedule || !effectiveDirection) return { footnotes: fnMap, footnoteToName: fnNameMap, footnoteToVariant: fnVariantMap }

    const filtered = schedule.filter(d => d.day_type === dayType && d.direction === effectiveDirection)
    const rulePrimary = rule?.primaryVariantByDirection?.[effectiveDirection]?.toUpperCase()
    const uniqueVariants = [
      ...new Set(
        filtered
          .map((d) => d.route_variant)
          .filter((v) => {
            if (!v) return false
            if (rulePrimary) return v.toUpperCase() !== rulePrimary
            return !v.endsWith('_D0') && !v.endsWith('_G0')
          }),
      ),
    ].sort()

    // Check if we have official note IDs from the scraper
    const hasOfficialNotes = filtered.some(d => d.official_note_id)

    // If official notes exist, build variant→number mapping from them
    // e.g. variant "15KÇ_G_D2063" always has official_note_id "-1", so its number is 1
    const officialVariantNum = new Map<string, number>()
    if (hasOfficialNotes) {
      for (const d of filtered) {
        if (d.official_note_id && d.route_variant && !officialVariantNum.has(d.route_variant)) {
          const num = Math.abs(Number(d.official_note_id))
          if (!isNaN(num) && num > 0) {
            officialVariantNum.set(d.route_variant, num)
          }
        }
      }
    }

    uniqueVariants.forEach((v, idx) => {
      const num = officialVariantNum.get(v) ?? (idx + 1)
      fnMap.set(v, num)

      const variantStops = stops?.filter(s => s.route_code === v || (!metadata?.length && `${hatKodu}_${s.direction}` === v))
      const meta = metadata?.find(m => m.variant_code === v)
      const label = getVariantDisplayName({
        variantCode: v,
        metadata: meta,
        variantStops,
      })

      fnNameMap.set(num, label)
      fnVariantMap.set(num, v)
    })
    return { footnotes: fnMap, footnoteToName: fnNameMap, footnoteToVariant: fnVariantMap }
  }, [schedule, dayType, effectiveDirection, metadata, stops, hatKodu, rule])

  const hourMap = useMemo(() => {
    if (!schedule || !effectiveDirection) return new Map<number, { m: number, fn?: number }[]>()
    const filtered = schedule.filter(d => d.day_type === dayType && d.direction === effectiveDirection)
    const map = new Map<number, { m: number, fn?: number }[]>()
    for (const dep of filtered) {
      const [h, m] = dep.departure_time.split(':').map(Number)
      if (!Number.isFinite(h) || !Number.isFinite(m)) continue
      if (!map.has(h)) map.set(h, [])
      map.get(h)!.push({ m, fn: footnotes.get(dep.route_variant) })
    }
    for (const mins of map.values()) mins.sort((a, b) => a.m - b.m)
    return map
  }, [schedule, dayType, effectiveDirection, footnotes])

  const hours = Array.from(hourMap.keys()).sort((a, b) => a - b)

  const availableDays = useMemo(() => {
    if (!schedule) return new Set<string>()
    return new Set(schedule.map((d) => d.day_type))
  }, [schedule])

  return (
    <div className="flex flex-col gap-4 relative">
      <div className="-mx-4 px-4">
        <div role="tablist" aria-label={t('routes.daySelect', 'Gün seçimi')} className="flex border-b border-surface-border">
          {DAY_TYPES.map(({ key, label }) => (
            <button role="tab" aria-selected={dayType === key} key={key} onClick={() => { setDayType(key); setDirection('') }}
              disabled={!availableDays.has(key)}
              className={`flex-1 text-sm py-2.5 font-medium transition-colors disabled:opacity-25 border-b-2 -mb-px ${
                dayType === key ? 'border-text-primary text-text-primary' : 'border-transparent text-text-muted hover:text-text-secondary'
              }`}
            >
              {t(`routes.dayType.${key}`, label)}
            </button>
          ))}
        </div>

        {availableDirections.length > 1 && (
          <div role="tablist" aria-label={t('routes.directionSelect', 'Yön seçimi')} className="flex gap-1 border-b border-surface-border">
            {availableDirections.map((dir) => {
              const labelInfo = dirLabelMap[dir] ?? { stopName: dir, tagKind: null }
              const tagText =
                labelInfo.tagKind === 'departure'
                  ? t('routes.departureTag', 'KALKIŞ')
                  : labelInfo.tagKind === 'direction'
                    ? t('routes.directionTag', 'YÖNÜ')
                    : null
              const fullLabel = tagText ? `${labelInfo.stopName} ${tagText}` : labelInfo.stopName
              return (
                <button
                  role="tab"
                  aria-selected={effectiveDirection === dir}
                  key={dir}
                  title={fullLabel}
                  onClick={() => setDirection(dir)}
                  className={`flex-1 min-w-0 py-2 px-1.5 font-medium transition-colors border-b-2 -mb-px flex flex-col items-center justify-center gap-0.5 text-center ${
                    effectiveDirection === dir
                      ? 'border-brand-primary text-brand-primary'
                      : 'border-transparent text-text-muted hover:text-text-secondary'
                  }`}
                >
                  <span className="line-clamp-2 text-[11px] sm:text-xs leading-tight break-words w-full">
                    {labelInfo.stopName}
                  </span>
                  {tagText && (
                    <span className="shrink-0 text-[9px] font-bold tracking-wider uppercase px-1.5 py-0.5 rounded bg-surface-muted/80 leading-none">
                      {tagText}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {hasNightServices && (
        <div className="p-3 bg-amber-950/20 border border-amber-800/40 rounded-xl text-xs text-amber-300">
          <button
            type="button"
            onClick={() => setShowNightNotice(!showNightNotice)}
            className="flex items-center justify-between w-full font-semibold text-left focus:outline-none"
          >
            <span className="flex items-center gap-1.5">🌙 {t('routes.nightNoticeTitle', { defaultValue: 'Gece Seferleri Hk.' })}</span>
            <span className="text-[10px]">{showNightNotice ? '▲' : '▼'}</span>
          </button>
          {showNightNotice && (
            <p className="mt-2 text-[11px] leading-relaxed border-t border-amber-800/20 pt-2 text-amber-200/90">
              {t('routes.nightServiceWarning', {
                defaultValue: 'Gece seferleri (00:00 - 05:00 arası) bir önceki günün tarifesinde listelenir. Örn: Cumartesi gecesini Pazara bağlayan gece seferleri için Cumartesi tabini kontrol etmelisiniz.'
              })}
            </p>
          )}
        </div>
      )}

      {!schedule && !scheduleError && (
        <div className="flex flex-col gap-2">
          {[...Array(5)].map((_, i) => <div key={i} className="h-12 bg-surface-muted rounded-xl animate-pulse" />)}
        </div>
      )}

      {!schedule && scheduleError && <ErrorRetry message={t('routes.failedToLoadSchedule', 'Sefer saatleri yüklenemedi')} onRetry={onRetry} />}

      {schedule && hours.length === 0 && (
        <div className="text-center text-text-muted py-12 text-sm">{t('routes.noSchedule')}</div>
      )}

      {hours.map((h) => (
        <div key={h} className="flex items-start gap-3">
          <div className="w-10 shrink-0 text-right">
            <span className="text-sm font-mono font-bold text-brand-400">{String(h).padStart(2, '0')}</span>
          </div>
          <div className="flex-1 flex flex-wrap gap-1.5 pb-2 border-b border-surface-muted/50">
            {hourMap.get(h)!.map(({ m, fn }, idx) => {
              const variantCode = fn ? footnoteToVariant.get(fn) : undefined
              return (
                <span key={`${m}-${idx}`} className="text-xs font-mono text-text-secondary bg-surface-card border border-surface-muted rounded-md px-1.5 py-0.5 min-w-[30px] text-center">
                  {String(m).padStart(2, '0')}
                  {fn && (
                    <button onClick={() => variantCode && onSelectVariant?.(variantCode, effectiveDirection)} className="ml-0.5 text-brand-primary font-bold hover:underline">
                      {fn}
                    </button>
                  )}
                </span>
              )
            })}
          </div>
        </div>
      ))}

      {footnoteToName.size > 0 && (
        <div className="mt-4 p-3 bg-surface-card border border-surface-muted rounded-xl">
          <h4 className="text-xs font-bold text-text-secondary mb-2 uppercase tracking-wider">{t('routes.footnotes', 'Notlar (Yan Seferler)')}</h4>
          <ul className="flex flex-col gap-1.5">
            {Array.from(footnoteToName.entries()).map(([num, name]) => {
              const variantCode = footnoteToVariant.get(num)
              return (
                <li key={num}>
                  <button onClick={() => variantCode && onSelectVariant?.(variantCode, effectiveDirection)} className="text-xs text-text-secondary flex items-start gap-2 text-left hover:text-brand-300 transition-colors w-full group">
                    <span className="text-brand-primary font-bold shrink-0 group-hover:underline">{num}:</span>
                    <span className="group-hover:underline">{name}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      <div className="mt-4 text-center">
        <p className="text-[10px] text-text-muted leading-relaxed">
          {t('routes.iettNote')}{' '}
          <a
            href={`https://iett.istanbul/RouteDetail?hkod=${encodeURIComponent(hatKodu ?? '')}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-text-muted hover:text-text-secondary underline"
          >{t('routes.iettNoteLink')} ↗</a>
          {' '}{t('routes.iettNoteSuffix')}
        </p>
      </div>
    </div>
  )
}

type Tab = 'schedule' | 'map' | 'stops' | 'alerts'

function parseRouteTabParam(raw: string | null): Tab | null {
  const v = raw?.trim().toLowerCase()
  if (v === 'stops') return 'stops'
  if (v === 'map') return 'map'
  if (v === 'timetable' || v === 'schedule') return 'schedule'
  if (v === 'announcements' || v === 'alerts') return 'alerts'
  return null
}

function parseRouteDirParam(dirRaw: string | null, variantRaw: string | null): string {
  const dir = dirRaw?.trim().toUpperCase()
  if (dir === 'G' || dir === 'D') return dir
  return extractVariantDirectionLetter(variantRaw) ?? ''
}

function FitRoute({ stops }: { stops: RouteStop[] }) {
  const map = useMap()
  useEffect(() => {
    if (stops.length) {
      map.fitBounds(stops.map(s => [s.latitude, s.longitude] as [number, number]), {
        padding: [12, 12], maxZoom: 16, animate: false,
      })
    }
  }, [map, stops])
  return null
}

export default function RoutePage() {
  const { t } = useTranslation()
  const { prefs } = useUserPrefs()
  const tabScrollRef = useHorizontalScroll<HTMLDivElement>()
  const { hatKodu } = useParams<{ hatKodu: string }>()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const variantParam = searchParams.get('variant')?.trim() ?? ''
  const dirParam = searchParams.get('dir')
  const { config, locked, href } = useBoardNavigation()
  const isKiosk = config.isHeadless
  const mapOnly = isKiosk && config.map === 'only'
  const split = isKiosk && config.map === 'split'
  const showAlerts = !isKiosk || (config.announcements !== false && !mapOnly)
  useWakeLock({ enabled: isKiosk && config.wakelock !== false })
  const markers = useRef(new Map<string, L.Marker>())
  const { rules: routeRules } = useRouteRules()
  const routeRule = useMemo(() => getRouteRule(hatKodu, routeRules), [hatKodu, routeRules])
  const isUnifiedRing = isUnifiedRingRule(routeRule)
  const isMetrobus = isMetrobusRoute(hatKodu)
  const [selectedTab, setTab] = useState<Tab>(() => parseRouteTabParam(tabParam) ?? 'schedule')
  const tab = mapOnly ? 'map' : selectedTab
  const [activeDir, setActiveDir] = useState(() => parseRouteDirParam(dirParam, variantParam))
  const [activeVariant, setActiveVariant] = useState(() => variantParam)
  const [infoModalOpen, setInfoModalOpen] = useState(false)

  const searchSyncKey = `${hatKodu ?? ''}:${tabParam ?? ''}:${variantParam}:${dirParam ?? ''}`
  const prevSearchSyncKeyRef = useRef(searchSyncKey)

  useEffect(() => {
    if (searchSyncKey === prevSearchSyncKeyRef.current) return
    prevSearchSyncKeyRef.current = searchSyncKey
    setTab(parseRouteTabParam(tabParam) ?? 'schedule')
    setActiveVariant(variantParam)
    setActiveDir(parseRouteDirParam(dirParam, variantParam))
  }, [searchSyncKey, tabParam, variantParam, dirParam])

  const handleSelectVariant = useCallback((variantCode: string, directionCode: string) => {
    triggerHaptic('selection', prefs.hapticFeedback)
    setActiveDir(directionCode)
    setActiveVariant(variantCode)
    setTab('stops')
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [prefs.hapticFeedback])

  const handleChangeVariant = useCallback((variantCode: string, directionCode: string) => {
    triggerHaptic('selection', prefs.hapticFeedback)
    setActiveDir(directionCode)
    setActiveVariant(variantCode)
  }, [prefs.hapticFeedback])

  const { data: routeBuses, stale } = useRouteBuses(hatKodu ?? '', isKiosk ? (config.refreshSec ?? 20) * 1000 : undefined)
  const buses = useMemo(
    () => (isUnifiedRingRule(routeRule) ? routeBuses?.filter((b) => isRuleRingBus(routeRule, b)) : routeBuses),
    [routeBuses, routeRule],
  )

  const stopsFetcher = useMemo(() => ({ signal }: { signal: AbortSignal }) => api.routes.stops(hatKodu ?? '', { signal }), [hatKodu])
  const scheduleFetcher = useMemo(() => ({ signal }: { signal: AbortSignal }) => api.routes.schedule(hatKodu ?? '', { signal }), [hatKodu])
  const announceFetcher = useMemo(() => ({ signal }: { signal: AbortSignal }) => api.routes.announcements(hatKodu ?? '', { signal }), [hatKodu])
  const metaFetcher = useMemo(() => ({ signal }: { signal: AbortSignal }) => api.routes.metadata(hatKodu ?? '', { signal }), [hatKodu])

  const { data: stops, error: stopsError, refetch: refreshStops } = useQuery<RouteStop[]>({ queryKey: ['stops', hatKodu], queryFn: stopsFetcher, staleTime: STATIC_ENTITY_STALE_TIME_MS, refetchInterval: 300_000, enabled: !!hatKodu })
  const { data: schedule, error: scheduleError, refetch: refreshSchedule } = useQuery<ScheduledDeparture[]>({ queryKey: ['schedule', hatKodu], queryFn: scheduleFetcher, staleTime: STATIC_ENTITY_STALE_TIME_MS, refetchInterval: 300_000, enabled: !!hatKodu && !mapOnly })
  const { data: announcements, error: announcementsError, refetch: refreshAnnouncements } = useQuery<Announcement[]>({ queryKey: ['announcements', hatKodu], queryFn: announceFetcher, staleTime: STATIC_ENTITY_STALE_TIME_MS, refetchInterval: 300_000, enabled: !!hatKodu && showAlerts })
  const { data: metadata, isLoading: metaLoading, error: metaError } = useQuery<RouteMetadata[]>({ queryKey: ['metadata', hatKodu], queryFn: metaFetcher, staleTime: STATIC_ENTITY_STALE_TIME_MS, refetchInterval: 600_000, enabled: !!hatKodu })

  const visibleMetadata = useMemo(() => filterMetadataByRule(metadata, routeRule), [metadata, routeRule])
  const visibleStops = useMemo(() => filterStopsByRule(stops, routeRule), [stops, routeRule])
  const visibleSchedule = useMemo(() => filterScheduleByRule(schedule, routeRule), [schedule, routeRule])

  // Unique direction keys from stops — "G" / "D" (respecting hideDirections)
  const stopsDirections = useMemo(
    () => filterDirectionsByRule([...new Set((visibleStops ?? []).map((s) => s.direction))].sort(), routeRule),
    [visibleStops, routeRule],
  )

  const effectiveDir = stopsDirections.includes(activeDir)
    ? activeDir
    : (stopsDirections[0] ?? '')

  // Get available variants for the effectiveDir
  const availableVariants = useMemo(() => {
    if (!visibleMetadata) return []
    const dirNum = effectiveDir === 'G' ? 0 : 1
    return visibleMetadata.filter((m) => m.direction === dirNum).map((m) => m.variant_code)
  }, [visibleMetadata, effectiveDir])

  const preferredVariant = useMemo(
    () => getPreferredVariantForDirection(routeRule, effectiveDir, availableVariants),
    [routeRule, effectiveDir, availableVariants],
  )

  const matchedActiveVariant = activeVariant
    ? availableVariants.find((v) => v.toUpperCase() === activeVariant.toUpperCase())
    : undefined

  const effectiveVariant = matchedActiveVariant ?? preferredVariant ?? availableVariants[0] ?? ''

  // Deduplicate by stop_code within the selected direction AND variant
  const stopsForDir = useMemo(() => {
    let dirStops = (visibleStops ?? []).filter((s) => !effectiveDir || s.direction === effectiveDir)

    if (effectiveVariant) {
      const variantStops = dirStops.filter((s) => s.route_code === effectiveVariant)
      if (variantStops.length > 0) {
        dirStops = variantStops
      } else {
        // Fallback to canonical variant (e.g. 15KÇ_G0) if the exact sub-variant isn't in the stops list
        const canonicalCode = `${hatKodu}_${effectiveDir}0`
        const canonicalStops = dirStops.filter((s) => s.route_code === canonicalCode)
        if (canonicalStops.length > 0) {
          dirStops = canonicalStops
        }
      }
    }

    const seen = new Set<string>()
    return dirStops.filter((s) => { if (seen.has(s.stop_code)) return false; seen.add(s.stop_code); return true })
  }, [visibleStops, effectiveDir, effectiveVariant, hatKodu])

  const busAtSequence = useMemo(() => {
    const seqs = new Set<number>()
    for (const b of (buses ?? [])) {
      if (b.stop_sequence != null && (!effectiveDir || b.direction_letter === effectiveDir))
        seqs.add(b.stop_sequence)
    }
    return seqs
  }, [buses, effectiveDir])

  // Keep the return terminal stop in the list for unified ring loops, but draw that platform once on the map.
  const stopsForList = useMemo(
    () => (isUnifiedRing && routeRule ? selectRuleLoopStops(routeRule, hatKodu ?? '', stops ?? []) : stopsForDir),
    [isUnifiedRing, routeRule, hatKodu, stops, stopsForDir],
  )
  const stopsForMap = useMemo(() => {
    const source = !isUnifiedRing && (mapOnly || split) ? visibleStops ?? [] : stopsForList
    const located = source.filter((s) => Number.isFinite(s.latitude) && Number.isFinite(s.longitude))
    return [...new Map(located.map((s) => [s.stop_code, s])).values()]
  }, [isUnifiedRing, mapOnly, split, visibleStops, stopsForList])
  const mapBuses = (buses ?? []).filter(b =>
    Number.isFinite(b.latitude) && Number.isFinite(b.longitude) &&
    (isUnifiedRing || mapOnly || split || (
      (!effectiveDir || b.direction_letter === effectiveDir) &&
      (!effectiveVariant || !b.route_code?.includes('_') || b.route_code === effectiveVariant)
    )),
  )

  const variantBusCounts = useMemo(
    () => computeVariantBusCounts(buses, visibleMetadata, stopsDirections, routeRule?.primaryVariantByDirection),
    [buses, visibleMetadata, stopsDirections, routeRule?.primaryVariantByDirection],
  )

  const { isFavorite, toggle } = useFavorites()
  const routeName = isUnifiedRing
    ? (getRuleRouteTitle(routeRule) ?? visibleMetadata?.[0]?.full_name ?? hatKodu ?? '')
    : (routeRule?.routeNameOverride ?? visibleMetadata?.[0]?.full_name ?? metadata?.[0]?.full_name ?? hatKodu ?? '')
  const favItem = useMemo(() => ({ kind: 'route' as const, hat_kodu: hatKodu ?? '', name: routeName }), [hatKodu, routeName])
  const favorited = isFavorite(favItem)

  
  const { currentUrl, currentAttribution, currentSubdomains, tileCrossOrigin, tileReferrerPolicy, tileEventHandlers, satellite, toggleSatellite, mapClassName, tileClassName } = useMapTiles({
    satelliteOverride: isKiosk ? config.satellite ?? false : null,
    themeOverride: config.theme,
  })

  if (!hatKodu) return null

  const isNotFound = (!metaLoading && metadata && metadata.length === 0) || ((metaError as unknown as { status?: number })?.status === 404)
  if (isNotFound && isKiosk) return <p role="alert">{t('routes.notFound')}</p>
  if (isNotFound) {
    return (
      <div className="flex flex-col min-h-screen bg-surface-bg">
        <div className="sticky top-0 z-[10000] bg-surface-card border-b border-surface-muted safe-area-pt">
          <div className="page-container px-4 py-3 flex items-center">
            <CompactBackButton alwaysShow testId="route-back-btn" />
          </div>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-4">
          <span className="text-6xl mb-2 grayscale opacity-80">🔍</span>
          <h2 className="text-xl font-bold text-text-primary">{t('routes.notFound', { defaultValue: 'Hat Bulunamadı' })}</h2>
          <p className="text-sm text-text-secondary">{t('routes.notFoundDesc', { defaultValue: 'Aradığınız hat mevcut değil veya sistemde bulunamıyor.' })}</p>
          <button onClick={() => navigate('/')} className="mt-4 px-6 py-2 bg-brand-600 hover:bg-brand-500 text-white font-semibold rounded-xl transition-colors">
            {t('common.goHome', { defaultValue: 'Ana Sayfaya Dön' })}
          </button>
        </div>
      </div>
    )
  }

  // Leaflet keeps its initial center even when a slow route query finishes.
  const center: [number, number] = routeRule?.defaultMapCenter
    ? routeRule.defaultMapCenter
    : buses?.[0] ? [buses[0].latitude, buses[0].longitude] : [41.015, 28.98]
  const ringLegs = isUnifiedRing && routeRule?.ringLegs && routeRule.returnStartStopCode
    ? {
        to: {
          label: routeRule.ringLegs.toLabelKey
            ? t(routeRule.ringLegs.toLabelKey)
            : (routeRule.ringLegs.toLabel ?? ''),
          color: routeRule.ringLegs.toColor ?? '#2563eb',
        },
        from: {
          label: routeRule.ringLegs.fromLabelKey
            ? t(routeRule.ringLegs.fromLabelKey)
            : (routeRule.ringLegs.fromLabel ?? ''),
          color: routeRule.ringLegs.fromColor ?? '#f59e0b',
        },
      }
    : null

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'schedule', label: t('routes.timetable') },
    { id: 'map', label: t('nav.map') },
    { id: 'stops', label: t('routes.stops') },
    { id: 'alerts', label: t('stops.announcements', 'Duyurular'), badge: announcements?.length ? announcements.length : undefined },
  ]

  return (
    <div ref={el => { el?.toggleAttribute('inert', locked) }}
      data-kiosk-locked={locked ? 'true' : undefined}
      className={`flex-1 min-h-0 flex flex-col overflow-hidden ${locked ? 'pointer-events-none select-none' : ''}`}>
      {/* Header */}
      {(!isKiosk || config.header !== false || (!locked && !mapOnly)) && (
      <div className="shrink-0 z-40 bg-surface-card border-b border-surface-muted ios-top-safe">
        {(!isKiosk || config.header !== false) && <div className="page-container px-4 py-3 flex items-center gap-2">
          {!isKiosk && <CompactBackButton alwaysShow testId="route-back-btn" />}
          <div className="flex-1 min-w-0">
            <div className="flex items-start gap-2">
              <span className="text-lg font-bold text-brand-500 shrink-0 leading-tight">{hatKodu}</span>
              {routeName && routeName !== hatKodu && (
                <span
                  title={routeName.length > 40 ? routeName : undefined}
                  className="text-xs text-text-secondary line-clamp-2 leading-tight break-words pt-0.5"
                >
                  {routeName}
                </span>
              )}
              {stale && <span className="text-xs text-amber-400 shrink-0">⚠️</span>}
            </div>
            <p className="text-[11px] text-text-muted">
              {t('routes.activeBuses', { defaultValue: '{{count}} aktif araç', count: buses?.length ?? 0 })}
            </p>
          </div>

          {!isKiosk && <div className="flex items-center gap-1">
            <button
              onClick={() => setInfoModalOpen(true)}
              className="p-1.5 rounded-xl transition-colors text-text-muted hover:text-text-secondary"
              aria-label={t('routes.info', { defaultValue: 'Hat Bilgisi' })}
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('medium', prefs.hapticFeedback)
                toggle(favItem)
              }}
              className={`p-1.5 rounded-xl transition-colors ${
                favorited ? 'text-rose-400' : 'text-text-muted hover:text-text-secondary'
              }`}
              aria-pressed={favorited}
              aria-label={favorited ? t('stops.removeFavorite', { defaultValue: 'Favorilerden çıkar' }) : t('stops.addFavorite', { defaultValue: 'Favorilere ekle' })}
            >
              <svg className="w-5 h-5" fill={favorited ? 'currentColor' : 'none'} viewBox="0 0 24 24"
                   stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round"
                      d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z" />
              </svg>
            </button>
          </div>}
        </div>}

        {!isKiosk && isMetrobus && (
          <div className="border-t border-surface-border/70 bg-surface-muted/40">
            <div className="max-w-2xl mx-auto px-4 py-2 flex items-center justify-between gap-2 text-xs">
              <Link
                to="/metrobus"
                className="w-full flex items-center justify-between gap-2 text-[var(--wp-accent)] hover:underline font-semibold"
              >
                <span>{t('routes.metrobusSpecialBanner')}</span>
                <span aria-hidden="true">→</span>
              </Link>
            </div>
          </div>
        )}

        {/* Tab bar — Metro flat style */}
        {!mapOnly && (!locked || config.header !== false) && <div ref={tabScrollRef} role="tablist" aria-label={t('routes.tabs', 'Sekmeler')} className="max-w-2xl mx-auto px-4 pb-0 flex gap-0 overflow-x-auto no-scrollbar cursor-grab">
          {tabs.filter(({ id }) =>
            (id !== 'map' || (!split && (!isKiosk || config.map !== 'hidden'))) &&
            (id !== 'alerts' || showAlerts) && (!locked || id === tab)
          ).map(({ id, label, badge }) => (
            <button
              role="tab"
              disabled={locked}
              aria-selected={tab === id}
              key={id}
              onClick={() => {
                triggerHaptic('selection', prefs.hapticFeedback)
                setTab(id)
              }}
              className={`flex-1 shrink-0 text-sm py-2.5 px-2 font-medium border-b-2 -mb-px transition-colors
                          flex items-center justify-center gap-1 ${
                tab === id
                  ? 'border-text-primary text-text-primary'
                  : 'border-transparent text-text-muted hover:text-text-secondary'
              }`}
            >
              {label}
              {badge !== undefined && badge > 0 && (
                <span className="text-[10px] bg-surface-muted text-text-secondary px-1 rounded">{badge}</span>
              )}
            </button>
          ))}
        </div>}
      </div>
      )}

      {/* Body */}
      <div className={`flex-1 min-h-0 overscroll-contain ${locked || split || mapOnly ? 'overflow-hidden' : 'overflow-y-auto'}`}>
      <div className={mapOnly || split ? 'h-full flex flex-col' : 'max-w-2xl w-full mx-auto px-4 pb-6 pt-2'}>

        {/* Timetable tab */}
        {tab === 'schedule' && <div className={split ? 'flex-1 min-h-0 overflow-y-auto px-4 pb-6 pt-2' : undefined}>{isUnifiedRing && routeRule ? (
          <RingTimetableView
            rule={routeRule}
            routeCode={hatKodu}
            schedule={schedule ?? null}
            scheduleError={scheduleError ? String(scheduleError) : null}
            onRetry={refreshSchedule}
          />
        ) : (
          <TimetableView
            schedule={visibleSchedule ?? null}
            scheduleError={scheduleError ? String(scheduleError) : null}
            onRetry={refreshSchedule}
            metadata={visibleMetadata ?? null}
            stops={visibleStops ?? null}
            hatKodu={hatKodu}
            onSelectVariant={handleSelectVariant}
            rule={routeRule}
          />
        )}</div>}

        {/* Map tab */}
        {(tab === 'map' || split) && (
          <div className={mapOnly || split ? 'order-first shrink-0' : 'flex flex-col gap-2'}
            style={mapOnly || split ? { height: mapOnly ? '100%' : `${config.mapHeight ?? 40}%` } : undefined}>
            {!mapOnly && !split && (isUnifiedRing ? (
              ringLegs ? (
                <div className="flex flex-wrap gap-x-4 gap-y-1 px-1 py-2 text-sm text-text-secondary">
                  {Object.entries(ringLegs).map(([leg, { color, label }]) => (
                    <span key={leg} className="flex items-center gap-1.5">
                      <span className="size-3 rounded-full shrink-0 border border-white/40" style={{ background: color }} />
                      {label}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2 px-1 py-1.5 text-xs text-text-secondary">
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-brand-600/15 text-brand-400 border border-brand-500/30 font-semibold shrink-0">
                    {t('routes.ringLoopLabel', { defaultValue: 'Ring Seferi' })}
                  </span>
                  {routeName && routeName !== hatKodu && (
                    <span className="truncate">{routeName}</span>
                  )}
                </div>
              )
            ) : (
              <div className="px-1 mt-2 relative z-[9999]">
                <VariantSelect
                  metadata={visibleMetadata ?? null}
                  stopsDirections={stopsDirections}
                  selectedDirection={effectiveDir}
                  selectedVariant={effectiveVariant}
                  stops={visibleStops ?? null}
                  variantBusCounts={variantBusCounts}
                  rule={routeRule}
                  onChange={handleChangeVariant}
                />
                {!locked && tab === 'map' && (() => {
                  const mapVariantDepar = resolveVisibleDeparCode({
                    routeVariant: effectiveVariant,
                    isTrueDepar: isVariantStopListIdenticalToCanonical(effectiveVariant, visibleStops)
                      ? false
                      : undefined,
                    rule: routeRule,
                    devMode: false,
                    allowDevRaw: false,
                  })
                  if (!mapVariantDepar) return null
                  return (
                    <div className="flex items-center justify-end -mt-1.5 mb-1">
                      <button
                        type="button"
                        data-testid="route-map-depar-badge"
                        onClick={() => navigate(href(buildDeparStopsUrl(hatKodu, effectiveVariant, effectiveDir)))}
                        className="relative z-10 before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 cursor-pointer text-amber-500 dark:text-amber-400 border border-amber-500/30 transition-colors"
                      >
                        {t('stops.deparWithCode', {
                          code: mapVariantDepar,
                          defaultValue: `Depar · ${mapVariantDepar}`,
                        })}
                        <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  )
                })()}
              </div>
            ))}
            <div className={`${mapOnly || split ? 'h-full' : 'h-[420px] rounded-2xl overflow-hidden border border-surface-muted'} ${locked ? 'kiosk-map-locked' : ''}`}>
              <MapContainer
                keyboard={false}
                zoomControl={!locked}
                dragging={!locked}
                touchZoom={!locked}
                scrollWheelZoom={!locked}
                doubleClickZoom={!locked}
                boxZoom={!locked}
                center={center}
                zoom={13}
                minZoom={MAP_MIN_ZOOM}
                maxZoom={MAP_MAX_ZOOM}
                maxBounds={ISTANBUL_BOUNDS}
                maxBoundsViscosity={1.0}
                style={{ height: '100%', width: '100%' }}
                className={mapClassName}
              >
                <TileLayer
                  key={currentUrl}
                  className={tileClassName}
                  attribution={currentAttribution}
                  url={currentUrl}
                  {...(currentSubdomains ? { subdomains: currentSubdomains } : {})}
                  crossOrigin={tileCrossOrigin}
                  referrerPolicy={tileReferrerPolicy}
                  eventHandlers={tileEventHandlers}
                  keepBuffer={2}
                  updateWhenIdle={true}
                  updateWhenZooming={false}
                />
                
                <FitRoute stops={stopsForMap} />
                {!locked && <DpadMapController
                  stops={stopsForMap}
                  buses={mapBuses}
                  onStop={code => navigate(href(`/stops/${encodeURIComponent(code)}`))}
                  onBus={id => markers.current.get(id)?.openPopup()}
                />}

                {!isKiosk && <div className="absolute bottom-4 left-4 z-[1000] pointer-events-auto">
                  <MapTileToggle satellite={satellite} onToggle={toggleSatellite} />
                </div>}
                {/* BUG-23: navigate to stop on click instead of showing popup */}
                {stopsForMap.map((s) => (
                  <CircleMarker
                    key={`${s.direction}-${s.stop_code}`}
                    center={[s.latitude, s.longitude]}
                    radius={5}
                    pathOptions={{ color: '#94a3b8', fillColor: '#94a3b8', fillOpacity: 1, weight: 2 }}
                    interactive={!locked}
                    eventHandlers={locked ? undefined : { click: () => navigate(href(`/stops/${encodeURIComponent(s.stop_code)}`)) }}
                  />
                ))}
                {mapBuses.map((b) => {
                  const leg = isUnifiedRing && ringLegs ? getRuleRingLeg(routeRule, b.stop_sequence, stopsForList) : null
                  const accentColor = isUnifiedRing && ringLegs
                    ? (leg ? ringLegs[leg].color : '#6b7280')
                    : undefined
                  const icon = createBusBlipIcon(b, hatKodu, accentColor)
                  const label = isUnifiedRing && ringLegs ? (leg ? ringLegs[leg].label : t('common.unknown')) : b.direction
                  const busDeparCode = resolveVisibleDeparCode({
                    routeVariant: b.route_variant,
                    isTrueDepar:
                      b.is_true_depar ??
                      (isVariantStopListIdenticalToCanonical(b.route_variant, visibleStops)
                        ? false
                        : undefined),
                    rule: routeRule,
                    devMode: false,
                    allowDevRaw: false,
                  })
                  return (
                    <Marker
                      key={b.kapino}
                      ref={marker => {
                        if (marker) markers.current.set(b.kapino, marker)
                        else markers.current.delete(b.kapino)
                      }}
                      keyboard={false}
                      interactive={!locked}
                      position={[b.latitude, b.longitude]}
                      icon={icon}
                      title={isUnifiedRing && ringLegs ? label ?? undefined : undefined}
                    >
                      <Popup>
                        <strong>{b.kapino}</strong><br />
                        {label}
                        {!locked && busDeparCode && b.route_variant && (
                          <div className="mt-1.5">
                            <button
                              type="button"
                              data-testid="route-popup-depar-badge"
                              onClick={() => navigate(href(buildDeparStopsUrl(hatKodu, b.route_variant, b.direction_letter)))}
                              className="relative z-10 before:content-[''] before:absolute before:-inset-y-2.5 before:-inset-x-2 inline-flex items-center text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 cursor-pointer text-amber-500 dark:text-amber-400 border border-amber-500/30 transition-colors"
                            >
                              {t('stops.deparWithCode', { code: busDeparCode, defaultValue: `Depar · ${busDeparCode}` })}
                            </button>
                          </div>
                        )}
                      </Popup>
                    </Marker>
                  )
                })}
              </MapContainer>
            </div>
          </div>
        )}

        {/* Stops tab */}
        {tab === 'stops' && (
          <div className={split ? 'flex-1 min-h-0 overflow-y-auto px-4 pb-6 pt-2 flex flex-col gap-1' : 'flex flex-col gap-1'}>
            {!isUnifiedRing && (
              <div className="px-1 mt-1 relative z-[9999]">
                <VariantSelect
                  metadata={visibleMetadata ?? null}
                  stopsDirections={stopsDirections}
                  selectedDirection={effectiveDir}
                  selectedVariant={effectiveVariant}
                  stops={visibleStops ?? null}
                  variantBusCounts={variantBusCounts}
                  rule={routeRule}
                  onChange={handleChangeVariant}
                />
              </div>
            )}
            {!stops && !stopsError && (
              <div className="flex flex-col gap-2">
                {[...Array(6)].map((_, i) => (
                  <div key={i} className="h-12 bg-surface-muted rounded-xl animate-pulse" />
                ))}
              </div>
            )}
            {!stops && stopsError && (
              <ErrorRetry message={t('common.error', 'Durak listesi yüklenemedi')} onRetry={refreshStops} />
            )}
            {stops && stopsForList.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-text-muted">
                <svg className="w-10 h-10 mb-2 opacity-40" fill="none" viewBox="0 0 24 24"
                     stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round"
                        d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round"
                        d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
                </svg>
                <p className="text-sm">{t('common.noData')}</p>
              </div>
            )}
            {stopsForList.map((s, index) => (
              <Link
                key={`${s.direction}-${s.stop_code}-${s.sequence}`}
                to={href(`/stops/${encodeURIComponent(s.stop_code)}`)}
                className="card flex items-center gap-3 py-3 hover:border-slate-500 transition-colors"
              >
                <span className="font-mono text-brand-500 text-xs w-7 text-right shrink-0 tabular-nums">
                  {isUnifiedRing ? index + 1 : s.sequence}
                </span>
                <span className="flex-1 min-w-0 text-sm text-text-primary">
                  <span className="block truncate">{s.stop_name}</span>
                  {isUnifiedRing && isRuleTurnaroundStop(routeRule, s.stop_code) && (
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-400">{t('routes.ukTurnaround')}</span>
                  )}
                </span>
                {!isUnifiedRing && busAtSequence.has(s.sequence) && (
                  <span title={t('routes.busHere', 'Otobüs burada')} className="w-2.5 h-2.5 rounded-full shrink-0 animate-pulse bg-brand-500" />
                )}
                <span className="text-xs text-text-muted shrink-0">{s.stop_code}</span>
                <svg className="w-4 h-4 text-text-muted shrink-0" fill="none" viewBox="0 0 24 24"
                     stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5"/>
                </svg>
              </Link>
            ))}
          </div>
        )}

        {/* Alerts tab */}
        {tab === 'alerts' && (
          <div className={split ? 'flex-1 min-h-0 overflow-y-auto px-4 pb-6 pt-2 flex flex-col gap-3' : 'flex flex-col gap-3'}>
            {!announcements && !announcementsError && <p className="text-text-secondary text-sm">{t('common.loading')}</p>}
            {!announcements && announcementsError && (
              <ErrorRetry message={t('common.error', 'Duyurular yüklenemedi')} onRetry={refreshAnnouncements} />
            )}
            {announcements?.length === 0 && (
              <div className="flex flex-col items-center py-16 text-text-muted">
                <svg className="w-10 h-10 mb-2 opacity-40" fill="none" viewBox="0 0 24 24"
                     stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round"
                        d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
                </svg>
                <p className="text-sm">{t('stops.noAnnouncements', 'Aktif duyuru yok')}</p>
              </div>
            )}
            {announcements?.map((a, i) => (
              <div key={i} className="card border-l-4 border-amber-500">
                <p className="text-xs text-amber-400 mb-1">{a.type}</p>
                <p className="text-sm text-text-primary">{a.message}</p>
              </div>
            ))}
          </div>
        )}
      </div>
      </div>

      <RouteInfoModal
        hatKodu={hatKodu!}
        isOpen={infoModalOpen}
        onClose={() => setInfoModalOpen(false)}
      />
    </div>
  )
}





