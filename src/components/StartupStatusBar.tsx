import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import {
  formatStartupSeconds,
  getStartupStatusSnapshot,
  subscribeStartupStatus,
  type StartupStatusSnapshot,
} from '@/utils/startupTrace'

function buildStatusLabel(
  status: StartupStatusSnapshot,
  t: (key: string, opts: { defaultValue: string; [key: string]: unknown }) => string,
): string | null {
  const {
    phase,
    stopsDone,
    stopsTotal,
    routesDone,
    routesTotal,
    govSlow,
    gpsDelayed,
    delayedCount,
    readyMs,
  } = status

  const time = formatStartupSeconds(readyMs)

  switch (phase) {
    case 'done':
      return null
    case 'booting':
      return t('startup.booting', { defaultValue: 'başlatılıyor...' })
    case 'offline':
      return t('startup.offline', { defaultValue: 'çevrimdışı' })
    case 'connecting':
      return t('startup.connecting', { defaultValue: 'sunucuya bağlanıyor...' })
    case 'busy':
      return t('startup.busy', { defaultValue: 'sunucu yoğun · tekrar deneniyor' })
    case 'rate-limited':
      return t('startup.rateLimited', { defaultValue: 'hız sınırı · bekleniyor' })
    case 'truncated': {
      const done = stopsDone + routesDone
      const total = stopsTotal + routesTotal
      return total > 0
        ? t('startup.truncatedProgress', {
            done,
            total,
            defaultValue: `akış kesildi · kalanlar deneniyor (${done}/${total})`,
          })
        : t('startup.truncated', { defaultValue: 'akış kesildi · kalanlar deneniyor' })
    }
    case 'fallback-bundle':
      return t('startup.fallbackBundle', { defaultValue: 'klasik mod · yükleniyor' })
    case 'fallback-legacy':
      return t('startup.fallbackLegacy', { defaultValue: 'eski sunucu modu' })
    case 'sw-updating':
      return t('startup.swUpdating', { defaultValue: 'yeni sürüm uygulanıyor...' })
    case 'streaming': {
      const total = stopsTotal + routesTotal
      const done = stopsDone + routesDone
      let progressText: string
      if (stopsTotal > 0 && routesTotal === 0) {
        progressText = t('startup.waitingStops', {
          done: stopsDone,
          total: stopsTotal,
          defaultValue: `durak bekleniyor (${stopsDone}/${stopsTotal})`,
        })
      } else if (routesTotal > 0 && stopsTotal === 0) {
        progressText = t('startup.waitingRoutes', {
          done: routesDone,
          total: routesTotal,
          defaultValue: `hat bekleniyor (${routesDone}/${routesTotal})`,
        })
      } else if (total > 0) {
        progressText = t('startup.loadingItems', {
          done,
          total,
          defaultValue: `yükleniyor (${done}/${total})`,
        })
      } else {
        progressText = t('startup.connecting', { defaultValue: 'sunucuya bağlanıyor...' })
      }
      return govSlow
        ? t('startup.govSlowPrefix', {
            detail: progressText,
            defaultValue: `iett yavaş · ${progressText}`,
          })
        : progressText
    }
    case 'partial':
      return t('startup.partialReady', {
        count: delayedCount,
        time,
        defaultValue: `kısmi hazır · ${delayedCount} öğe gecikti (${time}s)`,
      })
    case 'failed':
      return t('startup.failed', {
        time,
        defaultValue: `sunucuya erişilemedi (${time}s)`,
      })
    case 'late-nearby':
      if (status.lateNearbyCombined && readyMs !== null) {
        return t('startup.lateNearbyCombined', {
          time,
          defaultValue: `iett-pwa hazır (${time}s) · yakın duraklar eklendi`,
        })
      }
      return t('startup.lateNearbyReady', { defaultValue: 'yakın duraklar hazır' })
    case 'ready': {
      if (gpsDelayed) {
        return t('startup.readyGpsDelayed', {
          time,
          defaultValue: `iett-pwa hazır (${time}s) · gps gecikti`,
        })
      }
      if (govSlow) {
        return t('startup.readyGovSlow', {
          time,
          defaultValue: `hazır · iett yavaş (${time}s)`,
        })
      }
      return t('startup.ready', {
        time,
        defaultValue: `iett-pwa hazır (${time}s)`,
      })
    }
  }
}

export default function StartupStatusBar() {
  const { t } = useTranslation()
  const status = useSyncExternalStore(
    subscribeStartupStatus,
    getStartupStatusSnapshot,
    getStartupStatusSnapshot,
  )

  const label = buildStatusLabel(status, t)
  if (!label) return null

  const toneClass =
    status.tone === 'error'
      ? 'text-red-500/90 dark:text-red-400/90'
      : status.tone === 'amber'
        ? 'text-amber-600/90 dark:text-amber-400/90'
        : 'text-text-secondary/90'

  return (
    <div
      data-testid="startup-status-bar"
      data-phase={status.phase}
      aria-live="polite"
      className={`absolute top-1 inset-x-0 flex justify-center pointer-events-none select-none z-10 px-2 transition-opacity duration-300 ${
        status.fading ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <span
        className={`text-[10px] leading-none font-medium tabular-nums truncate max-w-[78%] ${toneClass}`}
      >
        {label}
      </span>
    </div>
  )
}
