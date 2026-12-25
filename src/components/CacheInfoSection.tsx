import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ApiHttpError, type CacheInfo } from '@/api/client'

interface CacheInfoSectionProps {
  cacheInfo: CacheInfo
  onRefresh: () => Promise<CacheInfo | null>
}

function formatCountdown(totalSeconds: number): string {
  const sec = Math.max(0, Math.ceil(totalSeconds))
  if (sec < 60) return `${sec}s`
  const hours = Math.floor(sec / 3600)
  const mins = Math.floor((sec % 3600) / 60)
  const remSec = sec % 60
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`
  }
  return `${mins}:${String(remSec).padStart(2, '0')}`
}

function formatCacheAge(cacheInfo: CacheInfo, t: TFunction): string {
  let ageSeconds = cacheInfo.age_seconds
  if (ageSeconds == null && cacheInfo.cached_at) {
    const ts = Date.parse(cacheInfo.cached_at)
    if (Number.isFinite(ts)) {
      ageSeconds = Math.max(0, Math.floor((Date.now() - ts) / 1000))
    }
  }
  if (ageSeconds == null || !Number.isFinite(ageSeconds)) {
    return '-'
  }
  const s = Math.max(0, Math.floor(ageSeconds))
  if (s < 60) {
    return t('map.secondsAgo', { seconds: Math.max(1, s), defaultValue: '{{seconds}} sn önce' })
  }
  const mins = Math.floor(s / 60)
  if (mins < 60) {
    return t('map.minutesAgo', { minutes: mins, defaultValue: '{{minutes}} dk önce' })
  }
  const hours = Math.floor(mins / 60)
  if (hours < 48) {
    return t('map.hoursAgo', { hours, defaultValue: '{{hours}} sa önce' })
  }
  const days = Math.floor(hours / 24)
  return `${days}g`
}

function extractRetryAfterSeconds(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null
  const errObj = error as {
    status?: number
    retryAfterSeconds?: number
    rawResponseText?: string
    responseText?: string
    responseBody?: unknown
    headers?: Headers
  }

  if (typeof errObj.retryAfterSeconds === 'number' && Number.isFinite(errObj.retryAfterSeconds)) {
    return Math.max(1, Math.ceil(errObj.retryAfterSeconds))
  }

  if (errObj.responseBody && typeof errObj.responseBody === 'object') {
    const val = (errObj.responseBody as Record<string, unknown>).retry_after_seconds
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Math.max(1, Math.ceil(val))
    }
  }

  for (const candidate of [errObj.rawResponseText, errObj.responseText]) {
    if (typeof candidate === 'string' && candidate.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(candidate) as { retry_after_seconds?: unknown }
        if (typeof parsed.retry_after_seconds === 'number' && Number.isFinite(parsed.retry_after_seconds)) {
          return Math.max(1, Math.ceil(parsed.retry_after_seconds))
        }
      } catch {
        // ignore invalid JSON
      }
    }
  }

  const headerVal = errObj.headers?.get?.('Retry-After')
  if (headerVal) {
    const parsedSec = Number(headerVal)
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      return Math.ceil(parsedSec)
    }
  }

  return null
}

function isRateLimitError(error: unknown): boolean {
  if (error instanceof ApiHttpError) return error.status === 429
  return typeof error === 'object' && error !== null && (error as { status?: number }).status === 429
}

function isAbortError(error: unknown): boolean {
  if (error instanceof Error && error.name === 'AbortError') return true
  return typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError'
}

export default function CacheInfoSection({ cacheInfo, onRefresh }: CacheInfoSectionProps) {
  const { t } = useTranslation()
  const mountedRef = useRef(true)
  const [refreshing, setRefreshing] = useState(false)
  const [cooldownSec, setCooldownSec] = useState(() =>
    Math.max(0, Math.ceil(cacheInfo.refresh_cooldown_remaining_s ?? 0)),
  )
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'warn' | 'error'; message: string } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    setCooldownSec(Math.max(0, Math.ceil(cacheInfo.refresh_cooldown_remaining_s ?? 0)))
  }, [cacheInfo.refresh_cooldown_remaining_s, cacheInfo.cached_at])

  const isCoolingDown = cooldownSec > 0
  useEffect(() => {
    if (!isCoolingDown) return
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isCoolingDown])

  const sourceLabel =
    cacheInfo.source === 'disk'
      ? t('cache.sourceDisk', { defaultValue: 'Disk önbelleği' })
      : cacheInfo.source === 'memory'
        ? t('cache.sourceMemory', { defaultValue: 'Bellek önbelleği' })
        : t('cache.sourceLive', { defaultValue: 'Canlı kaynak' })

  const sourceBadgeClass =
    cacheInfo.source === 'live'
      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
      : cacheInfo.source === 'memory'
        ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30'
        : 'bg-surface-muted text-text-secondary border-surface-border'

  const handleRefresh = async () => {
    if (refreshing || cooldownSec > 0) return
    setRefreshing(true)
    setFeedback(null)
    try {
      const updated = await onRefresh()
      if (!mountedRef.current) return
      if (updated) {
        setCooldownSec(Math.max(0, Math.ceil(updated.refresh_cooldown_remaining_s ?? 0)))
      }
      setFeedback({
        kind: 'ok',
        message: t('cache.refreshedOk', { defaultValue: '✓ Önbellek güncellendi' }),
      })
    } catch (error) {
      if (!mountedRef.current || isAbortError(error)) return
      if (isRateLimitError(error)) {
        const retrySec = extractRetryAfterSeconds(error) ?? 60
        setCooldownSec(retrySec)
        setFeedback({
          kind: 'warn',
          message: t('cache.rateLimited', {
            time: formatCountdown(retrySec),
            defaultValue: `Yenileme sınırına ulaşıldı (${formatCountdown(retrySec)} sonra deneyin)`,
          }),
        })
      } else {
        setFeedback({
          kind: 'error',
          message: t('cache.refreshFailed', { defaultValue: 'Önbellek şu an yenilenemedi' }),
        })
      }
    } finally {
      if (mountedRef.current) {
        setRefreshing(false)
      }
    }
  }

  return (
    <div className="pt-4 mt-4 border-t border-surface-muted space-y-2.5" data-testid="cache-info-section">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-text-muted uppercase tracking-wider">
          {t('cache.sectionTitle', { defaultValue: 'Önbellek Durumu' })}
        </span>
        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${sourceBadgeClass}`}>
          {sourceLabel}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs text-text-secondary">
          {t('cache.lastFetched', {
            age: formatCacheAge(cacheInfo, t),
            defaultValue: `Son Çekilme: ${formatCacheAge(cacheInfo, t)}`,
          })}
        </span>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing || cooldownSec > 0}
          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-surface-border bg-surface-muted/70 hover:bg-surface-muted text-text-primary disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {refreshing
            ? t('cache.refreshing', { defaultValue: 'Yenileniyor…' })
            : cooldownSec > 0
              ? t('cache.cooldownActive', {
                  time: formatCountdown(cooldownSec),
                  defaultValue: `Yenileme kilidi (${formatCountdown(cooldownSec)})`,
                })
              : t('cache.forceRefresh', { defaultValue: 'Zorla Yenile' })}
        </button>
      </div>

      {feedback && (
        <p
          role="status"
          className={`text-xs ${
            feedback.kind === 'ok'
              ? 'text-emerald-600 dark:text-emerald-400'
              : feedback.kind === 'warn'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-red-500 dark:text-red-400'
          }`}
        >
          {feedback.message}
        </p>
      )}
    </div>
  )
}
