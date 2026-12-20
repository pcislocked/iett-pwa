import { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom'
import { MapContainer, TileLayer, Marker, Popup, CircleMarker, useMap } from 'react-leaflet'
import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'
import * as L from 'leaflet'
import { useRouteBuses } from '@/hooks/useFleet'
import { useQuery } from '@tanstack/react-query'
import { api, type RouteStop, type ScheduledDeparture, type Announcement, type RouteMetadata } from '@/api/client'
import { useFavorites } from '@/hooks/useFavorites'
import { getDirectionLabel } from '@/utils/routeDirectionLabels'
import { VariantSelect } from '@/components/VariantSelect'
import RouteInfoModal from '@/components/RouteInfoModal'
import { useTranslation } from 'react-i18next'
import { getVariantDisplayName, formatStopName } from '@/utils/variantUtils'
import { getIstanbulServiceDayType, type ServiceDayType } from '@/utils/serviceDay'

import { useMapTiles } from '@/hooks/useMapTiles'
import {
  buildEmbedStopPath,
  hasEmbedInternalBack,
  openInTopLevelWindow,
  useEmbedConfig,
} from '@/hooks/useKioskMode'
import { useWakeLock } from '@/hooks/useWakeLock'
import MapTileToggle from '@/components/MapTileToggle'
import MapDpadControls, { MapInstanceBridge, type DpadMapPin } from '@/components/MapDpadControls'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { triggerHaptic } from '@/utils/haptics'
import { useHorizontalScroll } from '@/hooks/useHorizontalScroll'
import {
  isUkRoute,
  classifyUkDeparture,
  buildUnifiedUkStops,
  matchesUkBusFilter,
  doesBusMatchStop,
  UK_TRIP_LABELS,
  UK_TRIP_BADGE_CLASSES,
  type UkTripKind,
} from '@/utils/ukRouteRules'

const busIconG = L.divIcon({
  className: '',
  html: `<div style="background:#2563eb;border-radius:50%;width:14px;height:14px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.6)"></div>`,
  iconSize: [14, 14],
  iconAnchor: [7, 7],
})
const busIconD = L.divIcon({
  className: '',
  html: `<div style="background:#f59e0b;border-radius:50%;width:14px;height:14px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.6)"></div>`,
  iconSize: [14, 14],
  iconAnchor: [7, 7],
})
const busIconUnknown = L.divIcon({
  className: '',
  html: `<div style="background:#6b7280;border-radius:50%;width:14px;height:14px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.6)"></div>`,
  iconSize: [14, 14],
  iconAnchor: [7, 7],
})

/**
 * Fits the route map once per route when the first valid stop or bus coordinates arrive
 * so cold `map=only` / delayed data loads do not stay stuck at generic Istanbul center.
 */
/**
 * Fits the route map provisionally when filtered buses arrive before stops,
 * then performs the final fit once route stops resolve — unless the user has
 * deliberately panned or zoomed the map.
 */
function hasValidMapCoord(
  lat: number | null | undefined,
  lon: number | null | undefined,
): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    (lat !== 0 || lon !== 0)
  )
}

type MappableRouteStop = RouteStop & { latitude: number; longitude: number }

function isMappableRouteStop(stop: RouteStop): stop is MappableRouteStop {
  return hasValidMapCoord(stop.latitude, stop.longitude)
}

function RouteMapAutoFit({
  hatKodu,
  stops,
  buses,
}: {
  hatKodu: string
  stops: MappableRouteStop[]
  buses: { latitude: number; longitude: number }[]
}) {
  const map = useMap()
  const routeRef = useRef<string | null>(null)
  const fitPhaseRef = useRef<'none' | 'provisional' | 'stops'>('none')
  const userInteractedRef = useRef(false)
  const programmaticFitRef = useRef(false)

  // Track deliberate user panning/zooming so auto-fit never hijacks manual exploration
  useEffect(() => {
    if (typeof map.on !== 'function' || typeof map.off !== 'function') return
    const markUserInteraction = () => {
      if (!programmaticFitRef.current) {
        userInteractedRef.current = true
      }
    }
    map.on('dragstart', markUserInteraction)
    map.on('zoomstart', markUserInteraction)
    return () => {
      map.off('dragstart', markUserInteraction)
      map.off('zoomstart', markUserInteraction)
    }
  }, [map])

  useEffect(() => {
    if (routeRef.current !== hatKodu) {
      routeRef.current = hatKodu
      fitPhaseRef.current = 'none'
      userInteractedRef.current = false
    }
    if (userInteractedRef.current || fitPhaseRef.current === 'stops') return

    const stopPoints: [number, number][] = stops
      .filter(isMappableRouteStop)
      .map((s) => [s.latitude, s.longitude])

    const applyPoints = (pts: [number, number][]) => {
      programmaticFitRef.current = true
      try {
        if (pts.length === 1) {
          map.setView(pts[0], 14, { animate: false })
        } else {
          map.fitBounds(pts, { padding: [24, 24], maxZoom: 15, animate: false })
        }
      } finally {
        programmaticFitRef.current = false
      }
    }

    if (stopPoints.length > 0) {
      applyPoints(stopPoints)
      fitPhaseRef.current = 'stops'
      return
    }

    if (fitPhaseRef.current === 'none') {
      const busPoints: [number, number][] = buses
        .filter((b) => Number.isFinite(b.latitude) && Number.isFinite(b.longitude) && (b.latitude !== 0 || b.longitude !== 0))
        .map((b) => [b.latitude, b.longitude])
      if (busPoints.length > 0) {
        applyPoints(busPoints)
        fitPhaseRef.current = 'provisional'
      }
    }
  }, [hatKodu, stops, buses, map])

  return null
}

const DAY_TYPES = [
  { key: 'H', label: 'Hafta İçi' },
  { key: 'C', label: 'Cumartesi' },
  { key: 'P', label: 'Pazar' },
]

function ErrorRetry({ message, onRetry, interactive = true }: { message: string; onRetry: () => void; interactive?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center py-16 gap-4 text-text-muted">
      <p className="text-sm text-red-400">{message}</p>
      {interactive && (
        <button type="button" onClick={onRetry}
                className="px-4 py-2 bg-surface-muted rounded-xl text-sm text-text-secondary hover:bg-slate-600 transition-colors">
          {t('common.retry')}
        </button>
      )}
    </div>
  )
}

function UkTripFilterBar({
  value,
  onChange,
  disabled = false,
  compact = false,
  showTitle = false,
  testId,
  buttonTestIdPrefix,
}: {
  value: 'all' | UkTripKind
  onChange: (next: 'all' | UkTripKind) => void
  disabled?: boolean
  compact?: boolean
  showTitle?: boolean
  testId?: string
  buttonTestIdPrefix?: string
}) {
  const { t } = useTranslation()
  const options = [
    { id: 'all' as const, label: t('routes.ukTripAll') },
    { id: 'full_ring' as const, label: UK_TRIP_LABELS.full_ring },
    { id: 'uzuncayir_to_kadikoy' as const, label: UK_TRIP_LABELS.uzuncayir_to_kadikoy },
    { id: 'kadikoy_to_uzuncayir' as const, label: UK_TRIP_LABELS.kadikoy_to_uzuncayir },
  ]
  return (
    <div
      className="flex items-center gap-1.5 flex-wrap"
      role="group"
      aria-label={t('routes.ukRingUnified')}
      data-testid={testId}
    >
      {showTitle && (
        <span className="text-[11px] font-semibold text-brand-400 mr-1">
          🔄 {t('routes.ukRingUnified')}
        </span>
      )}
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          disabled={disabled}
          aria-pressed={value === opt.id}
          data-testid={buttonTestIdPrefix ? `${buttonTestIdPrefix}-${opt.id}` : undefined}
          onClick={() => onChange(opt.id)}
          className={`rounded-full font-semibold border transition-colors disabled:opacity-50 ${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
          } ${
            value === opt.id
              ? 'bg-brand-600 text-white border-brand-500'
              : 'bg-surface-card text-text-secondary border-surface-border hover:border-text-muted'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

function TimetableView({
  schedule,
  scheduleError,
  onRetry,
  metadata,
  stops,
  hatKodu,
  onSelectVariant,
  ukTripFilter,
  onUkTripFilterChange,
  interactive = true,
}: {
  schedule: ScheduledDeparture[] | null
  scheduleError: string | null
  onRetry: () => void
  metadata: RouteMetadata[] | null
  stops?: RouteStop[] | null
  hatKodu?: string
  onSelectVariant?: (variantCode: string, directionCode: string) => void
  ukTripFilter: 'all' | UkTripKind
  onUkTripFilterChange: (next: 'all' | UkTripKind) => void
  interactive?: boolean
}) {
  const { t } = useTranslation()
  const [liveServiceDay, setLiveServiceDay] = useState<ServiceDayType>(() =>
    getIstanbulServiceDayType(),
  )
  const [manualDayType, setManualDayType] = useState<string | null>(null)
  const [direction, setDirection] = useState('')
  const [showNightNotice, setShowNightNotice] = useState(false)

  // Continuously keep locked displays aligned with Istanbul service day across 05:00 rollovers.
  useEffect(() => {
    const syncServiceDay = () => {
      const nextDay = getIstanbulServiceDayType()
      setLiveServiceDay((prev) => (prev === nextDay ? prev : nextDay))
    }
    syncServiceDay()
    if (interactive) return
    const intervalId = window.setInterval(syncServiceDay, 30_000)
    const onVis = () => {
      if (document.visibilityState === 'visible') syncServiceDay()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.clearInterval(intervalId)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [interactive])

  const availableDays = useMemo(() => {
    if (!schedule) return new Set<string>()
    return new Set(schedule.map((d) => d.day_type))
  }, [schedule])

  const dayType = !interactive
    ? liveServiceDay
    : (manualDayType ??
      (availableDays.size > 0 && !availableDays.has(liveServiceDay)
        ? (DAY_TYPES.find((d) => availableDays.has(d.key))?.key ?? liveServiceDay)
        : liveServiceDay))

  const hasNightServices = useMemo(() => {
    if (!schedule) return false
    return schedule.some((d) => {
      const [h] = d.departure_time.split(':').map(Number)
      return h >= 0 && h < 5
    })
  }, [schedule])

  // Map direction code ('D'/'G') -> departure label (KALKIŞ / YÖNÜ)
  const dirLabel = useMemo(() => {
    const hasMetadata = !!metadata?.length
    return (code: string) => {
      if (stops && stops.length > 0) {
        const dirStops = stops.filter(s => s.direction === code)
        if (dirStops.length > 0) {
          const variantsInDir = Array.from(new Set(dirStops.map(s => s.route_code)))
          const firstStops = new Set<string>()
          const lastStops = new Set<string>()

          for (const v of variantsInDir) {
            const vStops = dirStops.filter(s => s.route_code === v)
            if (vStops.length > 0) {
              firstStops.add(formatStopName(vStops[0].stop_name))
              lastStops.add(formatStopName(vStops[vStops.length - 1].stop_name))
            }
          }

          if (firstStops.size === 1) {
            return t('routes.departureSuffix', { stopName: Array.from(firstStops)[0], defaultValue: '{{stopName}} KALKIŞ' })
          } else if (lastStops.size === 1) {
            return t('routes.directionSuffix', { stopName: Array.from(lastStops)[0], defaultValue: '{{stopName}} YÖNÜ' })
          } else if (firstStops.size > 1) {
            // Both first and last stops differ — use canonical variant (D0/G0)
            const canonicalCode = variantsInDir.find(v => v.endsWith('_D0') || v.endsWith('_G0'))
            if (canonicalCode) {
              const canonStops = dirStops.filter(s => s.route_code === canonicalCode)
              if (canonStops.length > 0) {
                return t('routes.departureSuffix', { stopName: formatStopName(canonStops[0].stop_name), defaultValue: '{{stopName}} KALKIŞ' })
              }
            }
            // Fallback: metadata direction_name first part
            const meta = metadata?.find(m => (m.direction === 0 ? 'G' : 'D') === code)
            if (meta?.direction_name) {
              const firstPart = meta.direction_name.split(' - ')[0].trim()
              if (firstPart) return t('routes.departureSuffix', { stopName: firstPart, defaultValue: '{{stopName}} KALKIŞ' })
            }
            return code === 'G' ? t('routes.directionG', 'Gidiş') : t('routes.directionD', 'Dönüş')
          }
        }
      }

      const baseLabel = getDirectionLabel(code, metadata, hasMetadata)
      const gLabel = t('routes.directionG', 'Gidiş')
      const dLabel = t('routes.directionD', 'Dönüş')
      const isGenericDir =
        baseLabel === code ||
        baseLabel === 'Gidiş' ||
        baseLabel === 'Dönüş' ||
        baseLabel === gLabel ||
        baseLabel === dLabel
      return !isGenericDir
        ? t('routes.departureSuffix', { stopName: baseLabel, defaultValue: '{{stopName}} KALKIŞ' })
        : code === 'G' ? gLabel : code === 'D' ? dLabel : code
    }
  }, [metadata, stops, t])

  const isUk = isUkRoute(hatKodu)

  const availableDirections = useMemo(() => {
    if (!schedule) return [] as string[]
    const seen = new Set<string>()
    for (const d of schedule) {
      if (d.day_type === dayType) seen.add(d.direction)
    }
    return Array.from(seen).sort()
  }, [schedule, dayType])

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
    const uniqueVariants = [...new Set(filtered.map(d => d.route_variant).filter(v => v && !v.endsWith('_D0') && !v.endsWith('_G0')))].sort()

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
  }, [schedule, dayType, effectiveDirection, metadata, stops, hatKodu])

  const hourMap = useMemo(() => {
    if (!schedule) return new Map<number, { m: number; fn?: number; ukKind?: UkTripKind }[]>()
    if (isUk) {
      const filtered = schedule.filter((d) => d.day_type === dayType)
      const map = new Map<number, { m: number; fn?: number; ukKind?: UkTripKind }[]>()
      for (const dep of filtered) {
        const ukKind = classifyUkDeparture(dep, metadata, stops)
        if (ukTripFilter !== 'all' && ukKind !== ukTripFilter) continue
        const [h, m] = dep.departure_time.split(':').map(Number)
        if (!Number.isFinite(h) || !Number.isFinite(m)) continue
        if (!map.has(h)) map.set(h, [])
        map.get(h)!.push({ m, ukKind })
      }
      for (const mins of map.values()) mins.sort((a, b) => a.m - b.m)
      return map
    }
    if (!effectiveDirection) return new Map<number, { m: number; fn?: number; ukKind?: UkTripKind }[]>()
    const filtered = schedule.filter(d => d.day_type === dayType && d.direction === effectiveDirection)
    const map = new Map<number, { m: number; fn?: number; ukKind?: UkTripKind }[]>()
    for (const dep of filtered) {
      const [h, m] = dep.departure_time.split(':').map(Number)
      if (!Number.isFinite(h) || !Number.isFinite(m)) continue
      if (!map.has(h)) map.set(h, [])
      map.get(h)!.push({ m, fn: footnotes.get(dep.route_variant) })
    }
    for (const mins of map.values()) mins.sort((a, b) => a.m - b.m)
    return map
  }, [schedule, dayType, effectiveDirection, footnotes, isUk, metadata, stops, ukTripFilter])

  const hours = Array.from(hourMap.keys()).sort((a, b) => a - b)

  return (
    <div className="flex flex-col gap-4 relative">
      <div className="-mx-4 px-4">
        <div role="tablist" aria-label={t('routes.daySelect', 'Gün seçimi')} className="flex border-b border-surface-border">
          {DAY_TYPES.map(({ key, label }) => (
            <button role="tab" aria-selected={dayType === key} key={key} onClick={() => { if (!interactive) return; setManualDayType(key); setDirection('') }}
              disabled={!interactive || !availableDays.has(key)}
              className={`flex-1 text-sm py-2.5 font-medium transition-colors disabled:opacity-25 border-b-2 -mb-px ${
                dayType === key ? 'border-text-primary text-text-primary' : 'border-transparent text-text-muted hover:text-text-secondary'
              }`}
            >
              {t(`routes.dayType.${key}`, label)}
            </button>
          ))}
        </div>

        {isUk ? (
          <div className="pt-2 flex flex-col gap-2" data-testid="uk-unified-timetable-header">
            <UkTripFilterBar
              value={ukTripFilter}
              onChange={onUkTripFilterChange}
              disabled={!interactive}
              buttonTestIdPrefix="uk-trip-filter"
            />
          </div>
        ) : availableDirections.length > 1 && (
          <div role="tablist" aria-label={t('routes.directionSelect', 'Yön seçimi')} className="flex gap-0">
            {availableDirections.map((dir) => (
              <button role="tab" aria-selected={effectiveDirection === dir} disabled={!interactive} key={dir} onClick={() => { if (!interactive) return; setDirection(dir) }}
                className={`flex-1 text-xs py-2 px-2 font-medium transition-colors truncate border-b-2 -mb-px disabled:opacity-60 ${
                  effectiveDirection === dir ? 'border-brand-primary text-brand-primary' : 'border-transparent text-text-muted hover:text-text-secondary'
                }`}
              >
                {dirLabel(dir)}
              </button>
            ))}
          </div>
        )}
      </div>

      {hasNightServices && (
        <div className="p-3 bg-amber-950/20 border border-amber-800/40 rounded-xl text-xs text-amber-300">
          <button
            type="button"
            disabled={!interactive}
            onClick={() => { if (!interactive) return; setShowNightNotice(!showNightNotice) }}
            className="flex items-center justify-between w-full font-semibold text-left focus:outline-none disabled:opacity-70"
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

      {!schedule && scheduleError && <ErrorRetry message={t('routes.failedToLoadSchedule', 'Sefer saatleri yüklenemedi')} onRetry={onRetry} interactive={interactive} />}

      {schedule && hours.length === 0 && (
        <div className="text-center text-text-muted py-12 text-sm">{t('routes.noSchedule')}</div>
      )}

      {hours.map((h) => (
        <div key={h} className="flex items-start gap-3">
          <div className="w-10 shrink-0 text-right">
            <span className="text-sm font-mono font-bold text-brand-700 dark:text-brand-400">{String(h).padStart(2, '0')}</span>
          </div>
          <div className="flex-1 flex flex-wrap gap-1.5 pb-2 border-b border-surface-muted/50">
            {hourMap.get(h)!.map(({ m, fn, ukKind }, idx) => {
              const variantCode = fn ? footnoteToVariant.get(fn) : undefined
              const ukBadge = ukKind ? (ukKind === 'full_ring' ? 'R' : ukKind === 'uzuncayir_to_kadikoy' ? 'U→K' : 'K→U') : null
              return (
                <span
                  key={`${m}-${idx}`}
                  title={ukKind ? UK_TRIP_LABELS[ukKind] : undefined}
                  className={`text-xs font-mono rounded-md px-1.5 py-0.5 min-w-[30px] text-center border ${
                    ukKind ? UK_TRIP_BADGE_CLASSES[ukKind] : 'text-text-secondary bg-surface-card border-surface-muted'
                  }`}
                >
                  {String(m).padStart(2, '0')}
                  {ukBadge && (
                    <span className="ml-1 text-[9px] font-bold opacity-85">{ukBadge}</span>
                  )}
                  {!isUk && fn && interactive && (
                    <button onClick={() => variantCode && onSelectVariant?.(variantCode, effectiveDirection)} className="ml-0.5 text-brand-primary font-bold hover:underline">
                      {fn}
                    </button>
                  )}
                  {!isUk && fn && !interactive && (
                    <span className="ml-0.5 text-brand-primary font-bold">{fn}</span>
                  )}
                </span>
              )
            })}
          </div>
        </div>
      ))}

      {!isUk && footnoteToName.size > 0 && (
        <div className="mt-4 p-3 bg-surface-card border border-surface-muted rounded-xl">
          <h4 className="text-xs font-bold text-text-secondary mb-2 uppercase tracking-wider">{t('routes.footnotes', 'Notlar (Yan Seferler)')}</h4>
          <ul className="flex flex-col gap-1.5">
            {Array.from(footnoteToName.entries()).map(([num, name]) => {
              const variantCode = footnoteToVariant.get(num)
              return (
                <li key={num}>
                  {interactive ? (
                    <button onClick={() => variantCode && onSelectVariant?.(variantCode, effectiveDirection)} className="text-xs text-text-secondary flex items-start gap-2 text-left hover:text-brand-300 transition-colors w-full group">
                      <span className="text-brand-primary font-bold shrink-0 group-hover:underline">{num}:</span>
                      <span className="group-hover:underline">{name}</span>
                    </button>
                  ) : (
                    <span className="text-xs text-text-secondary flex items-start gap-2 text-left w-full">
                      <span className="text-brand-primary font-bold shrink-0">{num}:</span>
                      <span>{name}</span>
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {interactive && (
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
      )}
    </div>
  )
}

type Tab = 'schedule' | 'map' | 'stops' | 'alerts'

export default function RoutePage() {
  const { t } = useTranslation()
  const { prefs } = useUserPrefs()
  const embedConfig = useEmbedConfig()
  const isKiosk = embedConfig.enabled
  const isInteractive = !isKiosk || embedConfig.interactive
  useWakeLock({ enabled: isKiosk ? embedConfig.wakeLock : false })
  const tabScrollRef = useHorizontalScroll<HTMLDivElement>()
  const { hatKodu } = useParams<{ hatKodu: string }>()
  const navigate = useNavigate()
  const location = useLocation()
  const [tab, setTab] = useState<Tab>(() =>
    embedConfig.enabled && embedConfig.mapMode === 'only' ? 'map' : 'schedule',
  )
  const [activeDir, setActiveDir] = useState('')
  const [activeVariant, setActiveVariant] = useState('')
  const [ukTripFilter, setUkTripFilter] = useState<'all' | UkTripKind>('all')
  const [infoModalOpen, setInfoModalOpen] = useState(false)
  const routeMapRef = useRef<L.Map | null>(null)
  const isUk = isUkRoute(hatKodu)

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

  const { data: buses, stale } = useRouteBuses(hatKodu ?? '')

  const stopsFetcher = useMemo(() => ({ signal }: { signal: AbortSignal }) => api.routes.stops(hatKodu ?? '', { signal }), [hatKodu])
  const scheduleFetcher = useMemo(() => ({ signal }: { signal: AbortSignal }) => api.routes.schedule(hatKodu ?? '', { signal }), [hatKodu])
  const announceFetcher = useMemo(() => ({ signal }: { signal: AbortSignal }) => api.routes.announcements(hatKodu ?? '', { signal }), [hatKodu])
  const metaFetcher = useMemo(() => ({ signal }: { signal: AbortSignal }) => api.routes.metadata(hatKodu ?? '', { signal }), [hatKodu])

  const { data: stops, error: stopsError, refetch: refreshStops } = useQuery<RouteStop[]>({ queryKey: ['stops', hatKodu], queryFn: stopsFetcher, refetchInterval: 300_000, enabled: !!hatKodu })
  const { data: schedule, error: scheduleError, refetch: refreshSchedule } = useQuery<ScheduledDeparture[]>({ queryKey: ['schedule', hatKodu], queryFn: scheduleFetcher, refetchInterval: 300_000, enabled: !!hatKodu })
  const { data: announcements, error: announcementsError, refetch: refreshAnnouncements } = useQuery<Announcement[]>({ queryKey: ['announcements', hatKodu], queryFn: announceFetcher, refetchInterval: 300_000, enabled: !!hatKodu })
  const { data: metadata, isLoading: metaLoading, error: metaError } = useQuery<RouteMetadata[]>({ queryKey: ['metadata', hatKodu], queryFn: metaFetcher, refetchInterval: 600_000, enabled: !!hatKodu })

  // Unique direction keys from stops — "G" / "D"
  const stopsDirections = useMemo(
    () => [...new Set((stops ?? []).map((s) => s.direction))].sort(),
    [stops],
  )

  const effectiveDir = stopsDirections.includes(activeDir)
    ? activeDir
    : (stopsDirections[0] ?? '')

  // Get available variants for the effectiveDir (wait until effectiveDir is resolved)
  const availableVariants = useMemo(() => {
    if (!metadata || !effectiveDir) return []
    const dirNum = effectiveDir === 'G' ? 0 : 1
    return metadata.filter((m) => m.direction === dirNum).map((m) => m.variant_code)
  }, [metadata, effectiveDir])

  const effectiveVariant = availableVariants.includes(activeVariant)
    ? activeVariant
    : (availableVariants[0] ?? '')

  // Deduplicate by stop_code within the selected direction AND variant (or unified UK ring)
  const stopsForDir = useMemo(() => {
    if (isUk) {
      return buildUnifiedUkStops(stops ?? [], ukTripFilter, metadata)
    }
    let dirStops = (stops ?? []).filter((s) => !effectiveDir || s.direction === effectiveDir)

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
  }, [stops, effectiveDir, effectiveVariant, hatKodu, isUk, ukTripFilter, metadata])

  const filteredBuses = useMemo(() => {
    const list = buses ?? []
    if (isUk) {
      return list.filter((b) => matchesUkBusFilter(b, ukTripFilter, metadata, stops))
    }
    return list.filter((b) => {
      if (effectiveDir && b.direction_letter !== effectiveDir) return false
      if (effectiveVariant && b.route_code && b.route_code.includes('_') && b.route_code !== effectiveVariant) return false
      return true
    })
  }, [buses, isUk, ukTripFilter, metadata, stops, effectiveDir, effectiveVariant])

  const stopsForMap = stopsForDir
  const mappableStopsForMap = useMemo(
    () => stopsForMap.filter(isMappableRouteStop),
    [stopsForMap],
  )
  const mappableBuses = useMemo(
    () => filteredBuses.filter((b) => hasValidMapCoord(b.latitude, b.longitude)),
    [filteredBuses],
  )

  const routeDpadPins = useMemo<DpadMapPin[]>(() => {
    if (!isInteractive) return []
    const busPins: DpadMapPin[] = mappableBuses.map((b) => ({
      id: `bus-${b.kapino}`,
      label: b.kapino,
      lat: b.latitude,
      lon: b.longitude,
      kind: 'bus' as const,
      onSelect: () => {
        const busPath = `/arac/bus/${encodeURIComponent(b.kapino)}`
        if (isKiosk) {
          openInTopLevelWindow(busPath)
        } else {
          navigate(busPath)
        }
      },
    }))
    const stopPins: DpadMapPin[] = mappableStopsForMap.map((s, idx) => ({
      id: `stop-${s.stop_code}-${idx}`,
      label: s.stop_name,
      lat: s.latitude,
      lon: s.longitude,
      kind: 'stop' as const,
      onSelect: () =>
        isKiosk
          ? navigate(buildEmbedStopPath(s.stop_code, location.search), {
              state: { embedInternal: true },
            })
          : navigate(`/stops/${s.stop_code}`),
    }))
    return [...busPins, ...stopPins]
  }, [mappableBuses, mappableStopsForMap, navigate, isInteractive, isKiosk, location.search])

  const { isFavorite, toggle } = useFavorites()
  const routeName = metadata?.[0]?.full_name ?? hatKodu ?? ''
  const favItem = useMemo(() => ({ kind: 'route' as const, hat_kodu: hatKodu ?? '', name: routeName }), [hatKodu, routeName])
  const favorited = isFavorite(favItem)

  const { currentUrl, currentAttribution, currentSubdomains, satellite, toggleSatellite, mapClassName, tileClassName } = useMapTiles({
    sessionOnly: isKiosk,
    overrideSatellite: isKiosk ? embedConfig.satellite : undefined,
  })

  if (!hatKodu) return null

  const isNotFound = (!metaLoading && metadata && metadata.length === 0) || ((metaError as unknown as { status?: number })?.status === 404)
  if (isNotFound) {
    const canGoBackOnNotFound = !isKiosk || (isInteractive && hasEmbedInternalBack(location.state))
    return (
      <div className="flex flex-col min-h-screen bg-surface-bg">
        {canGoBackOnNotFound && (
          <div className="sticky top-0 z-[10000] bg-surface-card border-b border-surface-muted safe-area-pt">
            <div className="flex items-center justify-between px-4 h-14">
              <div className="flex items-center gap-3">
                <button type="button" aria-label={t('common.back', { defaultValue: 'Geri' })} onClick={() => navigate(-1)} className="p-2 -ml-2 text-text-muted hover:text-text-primary rounded-full hover:bg-surface-muted transition-colors">
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        )}
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-4">
          <span className="text-6xl mb-2 grayscale opacity-80">🔍</span>
          <h2 className="text-xl font-bold text-text-primary">{t('routes.notFound', { defaultValue: 'Hat Bulunamadı' })}</h2>
          <p className="text-sm text-text-secondary">{t('routes.notFoundDesc', { defaultValue: 'Aradığınız hat mevcut değil veya sistemde bulunamıyor.' })}</p>
          {!isKiosk && (
            <button onClick={() => navigate('/')} className="mt-4 px-6 py-2 bg-brand-600 hover:bg-brand-500 text-white font-semibold rounded-xl transition-colors">
              {t('common.goHome', { defaultValue: 'Ana Sayfaya Dön' })}
            </button>
          )}
        </div>
      </div>
    )
  }

  const headerActiveBusCount = isUk && ukTripFilter !== 'all' ? filteredBuses.length : (buses?.length ?? 0)
  const isLockedMapOnly = isKiosk && embedConfig.mapMode === 'only'
  const plainAttribution = `${currentAttribution
    .replace(/<[^>]*>/g, '')
    .replace(/&copy;/gi, '©')
    .replace(/&middot;/gi, '·')
    .replace(/&amp;/gi, '&')
    .trim()} · Leaflet`

  const center: [number, number] = mappableStopsForMap[0]
    ? [mappableStopsForMap[0].latitude, mappableStopsForMap[0].longitude]
    : mappableBuses[0]
      ? [mappableBuses[0].latitude, mappableBuses[0].longitude]
      : [41.015, 28.98]

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'schedule', label: t('routes.timetable') },
    { id: 'map', label: t('nav.map') },
    { id: 'stops', label: t('routes.stops') },
    { id: 'alerts', label: t('stops.announcements', 'Duyurular'), badge: announcements?.length ? announcements.length : undefined },
  ]

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Header */}
      {(!isKiosk || embedConfig.showHeader) && (
      <div className="shrink-0 z-40 bg-surface-card border-b border-surface-muted ios-top-safe">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold text-brand-500 shrink-0">{hatKodu}</span>
              {routeName && routeName !== hatKodu && (
                <span className="text-xs text-text-secondary truncate">{routeName}</span>
              )}
              {stale && <span className="text-xs text-amber-400 shrink-0">⚠️</span>}
            </div>
            <p className="text-[11px] text-text-muted">
              {t('routes.activeBuses', { defaultValue: '{{count}} aktif araç', count: headerActiveBusCount })}
            </p>
          </div>

          {isInteractive && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => setInfoModalOpen(true)}
              className="p-1.5 rounded-xl transition-colors text-text-muted hover:text-text-secondary"
              aria-label={t('routes.info', { defaultValue: 'Hat Bilgisi' })}
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </button>
            {!isKiosk && (
            <button
              onClick={() => {
                triggerHaptic('medium', prefs.hapticFeedback)
                toggle(favItem)
              }}
              aria-label={favorited ? t('favorites.remove', { defaultValue: 'Favorilerden çıkar' }) : t('favorites.add', { defaultValue: 'Favorilere ekle' })}
              className={`p-1.5 rounded-xl transition-colors ${
                favorited ? 'text-rose-400' : 'text-text-muted hover:text-text-secondary'
              }`}
            >
              <svg className="w-5 h-5" fill={favorited ? 'currentColor' : 'none'} viewBox="0 0 24 24"
                   stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round"
                      d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z" />
              </svg>
            </button>
            )}
          </div>
          )}
        </div>

        {/* Tab bar — Metro flat style */}
        <div ref={tabScrollRef} role="tablist" aria-label={t('routes.tabs', 'Sekmeler')} className="max-w-2xl mx-auto px-4 pb-0 flex gap-0 overflow-x-auto no-scrollbar cursor-grab">
          {tabs.map(({ id, label, badge }) => (
            <button
              role="tab"
              aria-selected={tab === id}
              disabled={!isInteractive}
              key={id}
              onClick={() => {
                if (!isInteractive) return
                triggerHaptic('selection', prefs.hapticFeedback)
                setTab(id)
              }}
              className={`flex-1 shrink-0 text-sm py-2.5 px-2 font-medium border-b-2 -mb-px transition-colors
                          flex items-center justify-center gap-1 disabled:cursor-default ${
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
        </div>
      </div>
      )}

      {/* Body */}
      <div className={`flex-1 min-h-0 flex flex-col ${isInteractive ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden pointer-events-none select-none'}`}>
      <div className={`max-w-2xl w-full mx-auto px-4 ${isLockedMapOnly ? 'flex-1 min-h-0 flex flex-col pb-3 pt-2' : 'pb-6 pt-2'}`}>

        {/* Timetable tab */}
        {tab === 'schedule' && (
          <TimetableView
            schedule={schedule ?? null}
            scheduleError={scheduleError ? String(scheduleError) : null}
            onRetry={refreshSchedule}
            metadata={metadata ?? null}
            stops={stops ?? null}
            hatKodu={hatKodu}
            onSelectVariant={isInteractive ? handleSelectVariant : undefined}
            ukTripFilter={ukTripFilter}
            onUkTripFilterChange={setUkTripFilter}
            interactive={isInteractive}
          />
        )}

        {/* Map tab */}
        {tab === 'map' && (
          <div className={`flex flex-col gap-2 ${isLockedMapOnly ? 'flex-1 min-h-0' : ''}`}>
            {/* Variant Select OR Unified UK Ring Trip Filter */}
            {isUk ? (
              <div className="px-1 mt-2">
                <UkTripFilterBar
                  value={ukTripFilter}
                  onChange={setUkTripFilter}
                  disabled={!isInteractive}
                  compact
                  showTitle
                  testId="uk-map-filter"
                  buttonTestIdPrefix="uk-map-trip-filter"
                />
              </div>
            ) : (
              isInteractive && (
              <div className="px-1 mt-2 relative z-[9999]">
                <VariantSelect
                  metadata={metadata ?? null}
                  stopsDirections={stopsDirections}
                  selectedDirection={effectiveDir}
                  selectedVariant={effectiveVariant}
                  stops={stops ?? null}
                  onChange={handleChangeVariant}
                />
              </div>
              )
            )}
            {/* Bus direction legend */}
            {filteredBuses.length > 0 && (
              <div className="flex items-center gap-4 px-1">
                {[...new Map(filteredBuses.filter((b) => b.direction_letter).map((b) => [b.direction_letter, b])).values()].map((b) => (
                  <div key={b.direction_letter} className="flex items-center gap-1.5">
                    <div className="w-3 h-3 rounded-full border border-white/40 shrink-0" style={{ background: b.direction_letter === 'G' ? '#2563eb' : '#f59e0b' }} />
                    <span className="text-[10px] text-text-secondary truncate">{b.direction ?? b.direction_letter}</span>
                  </div>
                ))}
              </div>
            )}
            <div
              data-testid="route-map-wrapper"
              className={`relative rounded-2xl overflow-hidden border border-surface-muted ${isLockedMapOnly ? 'flex-1 min-h-[120px]' : ''}`}
              style={isLockedMapOnly ? undefined : { height: 420 }}
            >
              <div
                className="w-full h-full"
                ref={(el) => {
                  if (el) (el as HTMLElement & { inert: boolean }).inert = !isInteractive
                }}
              >
              <MapContainer
                center={center}
                zoom={13}
                minZoom={MAP_MIN_ZOOM}
                maxZoom={MAP_MAX_ZOOM}
                maxBounds={ISTANBUL_BOUNDS}
                maxBoundsViscosity={1.0}
                style={{ height: '100%', width: '100%' }}
                className={mapClassName}
                attributionControl={isInteractive}
                zoomControl={isInteractive}
                dragging={isInteractive}
                touchZoom={isInteractive}
                doubleClickZoom={isInteractive}
                scrollWheelZoom={isInteractive}
                boxZoom={isInteractive}
                keyboard={isInteractive}
              >
                <MapInstanceBridge mapRef={routeMapRef} />
                <RouteMapAutoFit hatKodu={hatKodu} stops={mappableStopsForMap} buses={mappableBuses} />
                <TileLayer
                  key={currentUrl}
                  className={tileClassName}
                  attribution={isKiosk ? currentAttribution.replace(/<a\b[^>]*>(.*?)<\/a>/gi, '$1') : currentAttribution}
                  url={currentUrl}
                  {...(currentSubdomains ? { subdomains: currentSubdomains } : {})}
                  keepBuffer={2}
                  updateWhenIdle={true}
                  updateWhenZooming={false}
                />
                
                {/* BUG-23: navigate to stop on click instead of showing popup */}
                {mappableStopsForMap.map((s, idx) => (
                  <CircleMarker
                    key={`${s.direction}-${s.stop_code}-${idx}`}
                    center={[s.latitude, s.longitude]}
                    radius={5}
                    interactive={isInteractive}
                    pathOptions={{ color: '#94a3b8', fillColor: '#94a3b8', fillOpacity: 1, weight: 2 }}
                    eventHandlers={
                      isInteractive
                        ? {
                            click: () => {
                              if (isKiosk) {
                                navigate(buildEmbedStopPath(s.stop_code, location.search), {
                                  state: { embedInternal: true },
                                })
                              } else {
                                navigate(`/stops/${s.stop_code}`)
                              }
                            },
                          }
                        : undefined
                    }
                  />
                ))}
                {mappableBuses.map((b) => (
                  <Marker
                    key={b.kapino}
                    position={[b.latitude, b.longitude]}
                    interactive={isInteractive}
                    keyboard={isInteractive}
                    icon={b.direction_letter === 'G' ? busIconG : b.direction_letter === 'D' ? busIconD : busIconUnknown}
                  >
                    {isInteractive && (
                      <Popup>
                        <strong>{b.kapino}</strong><br />
                        {b.direction}
                      </Popup>
                    )}
                  </Marker>
                ))}
              </MapContainer>
              </div>
              {!isInteractive && (
                <div
                  data-testid="locked-map-attribution"
                  className="pointer-events-none select-none absolute bottom-1 right-1 z-[1000] px-1.5 py-0.5 rounded bg-surface-card/80 text-[10px] text-text-muted"
                >
                  {plainAttribution}
                </div>
              )}
              {isInteractive && (
                <>
                  <div className="absolute bottom-4 left-4 z-[1000] pointer-events-auto">
                    <MapTileToggle satellite={satellite} onToggle={toggleSatellite} />
                  </div>
                  <div className="absolute top-2 right-2 z-[1000] pointer-events-auto max-w-[calc(100%-3rem)]">
                    <MapDpadControls mapRef={routeMapRef} pins={routeDpadPins} compact />
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Stops tab */}
        {tab === 'stops' && (
          <div className="flex flex-col gap-1">
            {/* Variant Select OR Unified UK Ring Trip Filter */}
            {isUk ? (
              <div className="px-1 mt-1 mb-2">
                <UkTripFilterBar
                  value={ukTripFilter}
                  onChange={setUkTripFilter}
                  disabled={!isInteractive}
                  compact
                  showTitle
                  testId="uk-stops-filter"
                  buttonTestIdPrefix="uk-stops-trip-filter"
                />
              </div>
            ) : (
              isInteractive && (
              <div className="px-1 mt-1 relative z-[9999]">
                <VariantSelect
                  metadata={metadata ?? null}
                  stopsDirections={stopsDirections}
                  selectedDirection={effectiveDir}
                  selectedVariant={effectiveVariant}
                  stops={stops ?? null}
                  onChange={handleChangeVariant}
                />
              </div>
              )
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
            {stops && stopsForDir.length === 0 && (
              <div data-testid="route-stops-empty" className="flex flex-col items-center justify-center py-16 text-text-muted">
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
            {stopsForDir.map((s, idx) => {
              const hasBusHere = filteredBuses.some((b) => doesBusMatchStop(b, s, stopsForDir))
              const rowContent = (
                <>
                  <span className="font-mono text-brand-500 text-xs w-7 text-right shrink-0 tabular-nums">
                    {s.sequence}
                  </span>
                  <span className="flex-1 text-sm text-text-primary truncate">{s.stop_name}</span>
                  {hasBusHere && (
                    <span
                      data-testid={`bus-at-stop-${s.direction}-${s.stop_code}`}
                      title={t('routes.busHere', 'Otobüs burada')}
                      className="w-2.5 h-2.5 rounded-full shrink-0 animate-pulse"
                      style={{ background: s.direction === 'D' ? '#f59e0b' : '#2563eb' }}
                    />
                  )}
                  <span className="text-xs text-text-muted shrink-0">{s.stop_code}</span>
                  {isInteractive && (
                    <svg className="w-4 h-4 text-text-muted shrink-0" fill="none" viewBox="0 0 24 24"
                         stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5"/>
                    </svg>
                  )}
                </>
              )
              if (!isInteractive) {
                return (
                  <div
                    key={`${s.direction}-${s.stop_code}-${idx}`}
                    data-testid={`embed-route-stop-${s.stop_code}`}
                    className="card flex items-center gap-3 py-3"
                  >
                    {rowContent}
                  </div>
                )
              }
              return (
                <Link
                  key={`${s.direction}-${s.stop_code}-${idx}`}
                  to={
                    isKiosk
                      ? buildEmbedStopPath(s.stop_code, location.search)
                      : `/stops/${s.stop_code}`
                  }
                  state={isKiosk ? { embedInternal: true } : undefined}
                  className="card flex items-center gap-3 py-3 hover:border-slate-500 transition-colors"
                >
                  {rowContent}
                </Link>
              )
            })}
          </div>
        )}

        {/* Alerts tab */}
        {tab === 'alerts' && (
          <div className="flex flex-col gap-3">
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





