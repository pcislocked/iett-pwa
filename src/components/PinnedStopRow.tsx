import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useArrivals } from '@/hooks/useArrivals'
import { api, type StopDetail, type Arrival } from '@/api/client'
import { etaTextClass } from '@/utils/etaColor'
import { formatLocalizedEtaRaw } from '@/utils/etaFormat'
import {
  backfillStopNameInStorage,
  isPlaceholderStopName,
  resolveDisplayStopName,
} from '@/utils/stopNameUtils'
import { useBoardNavigation } from '@/hooks/useEmbedConfig'

interface PinnedStopRowProps {
  dcode: string
  nick: string
  icon?: string
  distLabel?: string   // e.g. "220m" — for nearby rows
  direction?: string | null  // optional override — skips stops.detail() unless placeholder name needs backfill
  compact?: boolean    // compact Home mode: swaps distance pill for inline → DIRECTION
  preloadedArrivals?: Arrival[] | null
  preloadedDetail?: StopDetail | null
  preloadedLoading?: boolean
  skipAutoFetch?: boolean
  skipDetailFetch?: boolean  // Fixed platform labels need arrivals only.
}

/**
 * A single pinned-stop, nearby-stop, favorite-stop, or recent-stop row on the Home page.
 *
 * Standard 3-line layout:
 *   Line 1 — icon + stop name + distance badge + chevron
 *   Line 2 — → direction (if available)
 *   Line 3 — arrival pills (up to 4)
 *
 * Compact 2-line layout:
 *   Line 1 — icon + stop name + → direction (replacing distance badge) + chevron
 *   Line 2 — arrival pills (up to 4)
 */
export default function PinnedStopRow({
  dcode,
  nick,
  icon = '📌',
  distLabel,
  direction: directionProp,
  compact = false,
  preloadedArrivals,
  preloadedDetail,
  preloadedLoading = false,
  skipAutoFetch = false,
  skipDetailFetch = false,
}: PinnedStopRowProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { href: boardHref } = useBoardNavigation()
  const arrivalsQuery = useArrivals(skipAutoFetch ? '' : dcode)
  const [fetchedDetail, setFetchedDetail] = useState<StopDetail | null>(null)

  const needsNameBackfill = isPlaceholderStopName(nick, dcode)
  const shouldFetchDetail =
    !skipAutoFetch &&
    !skipDetailFetch &&
    !preloadedDetail &&
    (directionProp == null || needsNameBackfill)

  useEffect(() => {
    if (!shouldFetchDetail) return
    let mounted = true
    const controller = new AbortController()
    api.stops
      .detail(dcode, { signal: controller.signal })
      .then((res) => {
        if (mounted) setFetchedDetail(res)
      })
      .catch(() => {})
    return () => {
      mounted = false
      controller.abort()
    }
  }, [dcode, shouldFetchDetail])

  const effectiveDetail = preloadedDetail ?? fetchedDetail
  const resolvedDirection = directionProp ?? effectiveDetail?.direction ?? null
  const displayName = resolveDisplayStopName(nick, effectiveDetail?.name, dcode)

  useEffect(() => {
    if (needsNameBackfill && effectiveDetail?.name) {
      backfillStopNameInStorage(dcode, effectiveDetail.name)
    }
  }, [needsNameBackfill, effectiveDetail?.name, dcode])

  const arrivals = skipAutoFetch ? (preloadedArrivals ?? null) : arrivalsQuery.data
  const loading = skipAutoFetch ? preloadedLoading : arrivalsQuery.loading
  const top4 = arrivals?.slice(0, 4) ?? []

  return (
    <button
      onClick={() => navigate(boardHref(`/stops/${dcode}`))}
      className={`w-full px-4 bg-surface-card active:bg-surface-muted transition-colors text-left ${
        compact ? 'py-1.5 min-h-[48px]' : 'py-2.5 min-h-[64px]'
      }`}
    >
      {/* Line 1: icon + name + (inline → direction when compact, else distance badge) + chevron */}
      <div className="flex items-center gap-2.5">
        <span className="text-base shrink-0 leading-none">{icon}</span>
        <span className="flex-1 text-[13px] font-bold text-text-primary truncate leading-tight">
          {displayName}
        </span>
        {compact ? (
          resolvedDirection ? (
            <span className="text-[10px] text-text-muted max-w-[42%] truncate shrink-0">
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
        <svg
          className="w-3.5 h-3.5 text-text-muted shrink-0"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2.5}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
        </svg>
      </div>

      {/* Line 2 (non-compact only): direction or fallback code */}
      {!compact &&
        (resolvedDirection ? (
          <div className="mt-0.5 pl-[26px]">
            <span className="text-[10px] text-text-muted">→ {resolvedDirection}</span>
          </div>
        ) : !distLabel ? (
          <div className="mt-0.5 pl-[26px]">
            <span className="text-[10px] font-mono text-text-muted">{dcode}</span>
          </div>
        ) : null)}

      {/* Arrival pills */}
      <div
        className={`${
          compact ? 'mt-0.5' : 'mt-1'
        } pl-[26px] flex items-center flex-wrap gap-x-2.5 gap-y-0.5 min-h-[18px]`}
      >
        {loading && top4.length === 0 ? (
          <>
            <span className="w-14 h-4 rounded-full bg-surface-muted animate-pulse" />
            <span className="w-14 h-4 rounded-full bg-surface-muted animate-pulse opacity-50" />
          </>
        ) : top4.length > 0 ? (
          top4.map((a: Arrival, idx: number) => {
            const eta =
              a.eta_minutes !== null
                ? `${a.eta_minutes}${t('common.min', { defaultValue: 'dk' })}`
                : formatLocalizedEtaRaw(a.eta_raw, t)
            const color = etaTextClass(a.eta_minutes)
            return (
              <span
                key={`${a.route_code}-${a.eta_raw ?? ''}-${idx}`}
                className={`text-[11px] font-bold font-mono ${color}`}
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
