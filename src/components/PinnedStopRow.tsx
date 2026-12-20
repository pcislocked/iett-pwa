import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useArrivals } from '@/hooks/useArrivals'
import { api, type ApiRequestInit, type StopDetail, type Arrival } from '@/api/client'
import type { GpsAuthorizationRecord } from '@/hooks/useUserPrefs'
import { buildGpsRequestOptions, isGpsAuthorizationStillValid } from '@/utils/geolocationGuard'
import { etaTextClass } from '@/utils/etaColor'

interface PinnedStopRowProps {
  dcode: string
  nick: string
  icon?: string
  distLabel?: string   // e.g. "220m" — for nearby rows
  direction?: string | null  // optional override — skips the stops.detail() fetch
  compact?: boolean    // compact home/row mode: replaces distance badge with inline direction
  /** Optional GPS authorization tuple for location-derived nearby rows (enforces strict origin/no-fallback/live dispatch checks). */
  gpsAuth?: GpsAuthorizationRecord | null
}

/**
 * A single pinned-stop or nearby-stop row on the Home page.
 * Standard 3-line layout:
 *   Line 1 — icon + stop name + distance badge + chevron
 *   Line 2 — → direction (if available)
 *   Line 3 — arrival pills (up to 4)
 * Compact 2-line layout (`compact={true}`):
 *   Line 1 — icon + stop name + inline → direction (replaces distance badge) + chevron
 *   Line 2 — compact arrival pills
 */
export default function PinnedStopRow({
  dcode,
  nick,
  icon = '📌',
  distLabel,
  direction: directionProp,
  compact = false,
  gpsAuth = null,
}: PinnedStopRowProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { data: arrivals, loading } = useArrivals(dcode, undefined, 20_000, gpsAuth)
  const [stopDetail, setStopDetail] = useState<StopDetail | null>(null)
  const gpsAuthKey = gpsAuth
    ? `${gpsAuth.origin}:${gpsAuth.consentRev}:${gpsAuth.grantId}:${gpsAuth.resetGen}:${gpsAuth.consentGen}`
    : null

  useEffect(() => {
    setStopDetail(null)
    if (directionProp != null) return // direction already provided — skip extra fetch
    if (gpsAuth && !isGpsAuthorizationStillValid(gpsAuth, true)) {
      return
    }
    let mounted = true
    const controller = new AbortController()
    const reqInit: ApiRequestInit = {
      signal: controller.signal,
      ...(gpsAuth ? buildGpsRequestOptions(gpsAuth, true) : {}),
    }
    api.stops.detail(dcode, reqInit)
      .then(res => {
        if (!mounted || controller.signal.aborted) return
        if (gpsAuth && !isGpsAuthorizationStillValid(gpsAuth, true)) {
          setStopDetail(null)
          return
        }
        setStopDetail(res)
      })
      .catch(() => {})
    return () => {
      mounted = false
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dcode, directionProp, gpsAuthKey])

  const rawDirection = directionProp ?? stopDetail?.direction
  const resolvedDirection =
    typeof rawDirection === 'string' && rawDirection.trim().length > 0 ? rawDirection : null
  const top4 = arrivals?.slice(0, 4) ?? []

  return (
    <button
      onClick={() => navigate(`/stops/${dcode}`)}
      data-compact={compact || undefined}
      className={`w-full bg-surface-card active:bg-surface-muted transition-colors text-left ${
        compact ? 'px-3 py-1.5 min-h-[46px]' : 'px-4 py-2.5 min-h-[64px]'
      }`}
    >
      {/* Line 1: icon + name + (inline direction in compact mode OR distance badge) + chevron */}
      <div className="flex items-center gap-2">
        <span className={`${compact ? 'text-sm' : 'text-base'} shrink-0 leading-none`}>{icon}</span>
        <span className={`flex-1 ${compact ? 'text-xs' : 'text-[13px]'} font-bold text-text-primary truncate leading-tight`}>
          {nick}
        </span>
        {compact ? (
          resolvedDirection ? (
            <span
              data-testid="compact-direction-badge"
              className="text-[10px] text-text-muted bg-surface-muted px-1.5 py-0.5 rounded-full shrink-0 max-w-[42%] truncate"
            >
              → {resolvedDirection}
            </span>
          ) : distLabel ? (
            <span className="text-[10px] text-text-muted bg-surface-muted px-1.5 py-0.5 rounded-full shrink-0">
              {distLabel}
            </span>
          ) : null
        ) : (
          distLabel && (
            <span className="text-[10px] text-text-muted bg-surface-muted px-1.5 py-0.5 rounded-full shrink-0">
              {distLabel}
            </span>
          )
        )}
        <svg className="w-3.5 h-3.5 text-text-muted shrink-0" fill="none"
             viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
        </svg>
      </div>

      {/* Line 2: direction (standard layout only — compact puts direction inline on Line 1) */}
      {!compact && (
        resolvedDirection ? (
          <div className="mt-0.5 pl-[26px]">
            <span className="text-[10px] text-text-muted">→ {resolvedDirection}</span>
          </div>
        ) : !distLabel ? (
          <div className="mt-0.5 pl-[26px]">
            <span className="text-[10px] font-mono text-text-muted">{dcode}</span>
          </div>
        ) : null
      )}

      {/* Arrival pills */}
      <div className={`${compact ? 'mt-0.5 pl-[22px] gap-x-2 min-h-[15px]' : 'mt-1 pl-[26px] gap-x-2.5 min-h-[18px]'} flex items-center flex-wrap gap-y-0.5`}>
        {loading && top4.length === 0 ? (
          <>
            <span className="w-14 h-3.5 rounded-full bg-surface-muted animate-pulse" />
            <span className="w-14 h-3.5 rounded-full bg-surface-muted animate-pulse opacity-50" />
          </>
        ) : top4.length > 0 ? (
          top4.map((a: Arrival) => {
            const eta = a.eta_minutes !== null ? `${a.eta_minutes}${t('common.min', { defaultValue: 'dk' })}` : a.eta_raw
            const color = etaTextClass(a.eta_minutes)
            return (
              <span
                key={`${a.route_code}-${a.eta_raw ?? ''}`}
                className={`${compact ? 'text-[10.5px]' : 'text-[11px]'} font-bold font-mono ${color}`}
              >
                {a.route_code}:{eta}
              </span>
            )
          })
        ) : (
          <span className="text-[11px] text-text-muted">—</span>
        )}
      </div>
    </button>
  )
}
