import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api, type Announcement, type RouteStop, type ScheduledDeparture } from '@/api/client'
import { selectUkLoopStops, UK_TURNAROUND_STOP_CODES } from '@/utils/ukRouteRules'
import UkTimetableView from '@/components/UkTimetableView'
import CompactBackButton from '@/components/CompactBackButton'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { triggerHaptic } from '@/utils/haptics'

type UkPageTab = 'schedule' | 'stops' | 'alerts'

/**
 * Dedicated UK Ring special page (`/uzuncayir`) — does NOT replace standard `/routes/UK`.
 * Presents all active UK variants together with frequency grouping and continuous 15-stop loop.
 */
export default function UzuncayirPage() {
  const { t } = useTranslation()
  const { prefs } = useUserPrefs()
  const [tab, setTab] = useState<UkPageTab>('schedule')

  const { data: schedule, error: scheduleError, refetch: refreshSchedule } = useQuery<ScheduledDeparture[]>({
    queryKey: ['schedule', 'UK'],
    queryFn: ({ signal }) => api.routes.schedule('UK', { signal }),
    staleTime: 300_000,
  })

  const { data: stops, error: stopsError, refetch: refreshStops } = useQuery<RouteStop[]>({
    queryKey: ['stops', 'UK'],
    queryFn: ({ signal }) => api.routes.stops('UK', { signal }),
    enabled: tab === 'stops',
    staleTime: 300_000,
  })

  const { data: announcements, error: announcementsError, refetch: refreshAnnouncements } = useQuery<Announcement[]>({
    queryKey: ['announcements', 'UK'],
    queryFn: ({ signal }) => api.routes.announcements('UK', { signal }),
    enabled: tab === 'alerts',
    staleTime: 300_000,
  })

  const loopStops = useMemo(() => selectUkLoopStops(stops ?? []), [stops])

  const tabs: { id: UkPageTab; label: string; badge?: number }[] = [
    { id: 'schedule', label: t('routes.timetable', { defaultValue: 'Tarife' }) },
    { id: 'stops', label: t('routes.stops', { defaultValue: 'Duraklar' }) },
    {
      id: 'alerts',
      label: t('stops.announcements', { defaultValue: 'Duyurular' }),
      badge: announcements?.length ? announcements.length : undefined,
    },
  ]

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Native iett-pwa Header */}
      <div className="shrink-0 z-40 bg-surface-card border-b border-surface-muted ios-top-safe">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
          <CompactBackButton alwaysShow testId="uzuncayir-back-btn" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold text-brand-500 shrink-0 font-mono">UK</span>
              <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 bg-[var(--wp-accent)]/15 text-[var(--wp-accent)] border border-[var(--wp-accent)]/40 shrink-0">
                {t('routes.ukRingBadge', { defaultValue: 'Ring Hattı' })}
              </span>
            </div>
            <p className="text-[11px] text-text-muted truncate">
              Kadıköy &gt; Uzunçayır &gt; Kadıköy
            </p>
          </div>
          <Link
            to="/routes/UK"
            className="text-xs font-semibold text-brand-400 hover:underline shrink-0"
          >
            {t('routes.standardRouteView', { defaultValue: 'Standart Hat →' })}
          </Link>
        </div>

        <div role="tablist" aria-label={t('routes.tabs', 'Sekmeler')} className="max-w-2xl mx-auto px-4 pb-0 flex gap-0">
          {tabs.map(({ id, label, badge }) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                triggerHaptic('selection', prefs.hapticFeedback)
                setTab(id)
              }}
              className={`flex-1 text-sm py-2.5 px-2 font-medium border-b-2 -mb-px transition-colors flex items-center justify-center gap-1 ${
                tab === id
                  ? 'border-text-primary text-text-primary'
                  : 'border-transparent text-text-muted hover:text-text-secondary'
              }`}
            >
              {label}
              {badge !== undefined && badge > 0 && (
                <span className="text-[10px] bg-surface-muted text-text-secondary px-1 rounded">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <div className="max-w-2xl w-full mx-auto px-4 pb-8 pt-2">
          {tab === 'schedule' && (
            <UkTimetableView
              schedule={schedule ?? null}
              scheduleError={scheduleError ? String(scheduleError) : null}
              onRetry={() => void refreshSchedule()}
            />
          )}

          {tab === 'stops' && (
            <div className="flex flex-col gap-1 pt-2">
              {!stops && !stopsError && (
                <div className="flex flex-col gap-2">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-12 bg-surface-muted animate-pulse" />
                  ))}
                </div>
              )}
              {!stops && stopsError && (
                <div className="flex flex-col items-center py-12 gap-3 text-text-muted">
                  <p className="text-sm text-red-400">{t('common.error')}</p>
                  <button type="button" onClick={() => void refreshStops()} className="px-4 py-2 bg-surface-muted text-sm">
                    {t('common.retry')}
                  </button>
                </div>
              )}
              {loopStops.map((s) => (
                <Link
                  key={`${s.direction}-${s.stop_code}-${s.sequence}`}
                  to={`/stops/${s.stop_code}`}
                  className="card flex items-center gap-3 py-3 hover:border-slate-500 transition-colors"
                >
                  <span className="font-mono text-brand-500 text-xs w-7 text-right shrink-0 tabular-nums">
                    {s.sequence}
                  </span>
                  <span className="flex-1 text-sm text-text-primary truncate">
                    {s.stop_name}
                    {UK_TURNAROUND_STOP_CODES.has(s.stop_code) && (
                      <span className="ml-2 text-[10px] font-semibold text-amber-400">
                        ({t('routes.ukTurnaround', { defaultValue: 'Ring Dönüş' })})
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-text-muted shrink-0">{s.stop_code}</span>
                </Link>
              ))}
            </div>
          )}

          {tab === 'alerts' && (
            <div className="flex flex-col gap-3 pt-2">
              {!announcements && !announcementsError && (
                <p className="text-text-secondary text-sm">{t('common.loading')}</p>
              )}
              {!announcements && announcementsError && (
                <div className="flex flex-col items-center py-12 gap-3 text-text-muted">
                  <p className="text-sm text-red-400">{t('common.error')}</p>
                  <button type="button" onClick={() => void refreshAnnouncements()} className="px-4 py-2 bg-surface-muted text-sm">
                    {t('common.retry')}
                  </button>
                </div>
              )}
              {announcements?.length === 0 && (
                <div className="flex flex-col items-center py-16 text-text-muted">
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
    </div>
  )
}
