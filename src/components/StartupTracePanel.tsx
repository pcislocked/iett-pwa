import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  formatStartupSeconds,
  getStartupTraceReport,
  type StartupTone,
  type StartupTraceSpan,
} from '@/utils/startupTrace'

function toneBadgeClass(tone: StartupTone, phase: string): string {
  if (tone === 'error' || phase === 'failed') {
    return 'bg-red-950/60 text-red-300 border-red-700/50'
  }
  if (tone === 'amber') {
    return 'bg-amber-950/60 text-amber-300 border-amber-700/50'
  }
  if (phase === 'ready' || phase === 'done' || phase === 'late-nearby') {
    return 'bg-emerald-950/60 text-emerald-300 border-emerald-700/50'
  }
  return 'bg-surface-muted text-text-secondary border-surface-border'
}

function spanBarClass(name: string): string {
  if (name.includes('failed')) return 'bg-red-500'
  if (
    name.includes('busy') ||
    name.includes('rate-limited') ||
    name.includes('truncated') ||
    name.includes('partial') ||
    name.includes('gov-cooldown') ||
    name.includes('offline')
  ) {
    return 'bg-amber-500'
  }
  if (name.includes('ready') || name.includes('late-nearby')) {
    return 'bg-emerald-500'
  }
  return 'bg-brand-500'
}

function formatDetailEntries(detail?: StartupTraceSpan['detail']): string | null {
  if (!detail) return null
  const entries = Object.entries(detail)
  if (entries.length === 0) return null
  return entries.map(([k, v]) => `${k}=${String(v)}`).join(' · ')
}

export default function StartupTracePanel() {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    }
  }, [])

  const report = useMemo(() => getStartupTraceReport(), [])

  const navMilestones = useMemo(() => {
    const items: Array<{ key: string; label: string; ms: number }> = []
    if (report.nav.workerStart !== null) {
      items.push({ key: 'workerStart', label: 'workerStart', ms: report.nav.workerStart })
    }
    if (report.nav.responseEnd !== null) {
      items.push({ key: 'responseEnd', label: 'responseEnd', ms: report.nav.responseEnd })
    }
    if (report.nav.domInteractive !== null) {
      items.push({ key: 'domInteractive', label: 'domInteractive', ms: report.nav.domInteractive })
    }
    return items
  }, [report.nav])

  const isEmpty =
    report.spans.length === 0 &&
    report.status.readyMs === null &&
    navMilestones.length === 0

  const maxTimelineMs = useMemo(() => {
    let maxVal = report.status.readyMs ?? 0
    for (const m of navMilestones) {
      if (m.ms > maxVal) maxVal = m.ms
    }
    for (const s of report.spans) {
      if (s.tMs > maxVal) maxVal = s.tMs
    }
    return Math.max(1, maxVal)
  }, [report.status.readyMs, navMilestones, report.spans])

  const serializedJson = useMemo(() => JSON.stringify(report, null, 2), [report])

  const handleCopyJson = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(serializedJson)
      } else if (typeof document !== 'undefined') {
        const textarea = document.createElement('textarea')
        textarea.value = serializedJson
        textarea.setAttribute('readonly', '')
        textarea.style.position = 'fixed'
        textarea.style.opacity = '0'
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand('copy')
        document.body.removeChild(textarea)
      }
      setCopied(true)
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard blocked or unavailable
    }
  }

  const handleDownloadJson = () => {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return
    try {
      const blob = new Blob([serializedJson], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      anchor.href = url
      anchor.download = `iett-startup-trace-${stamp}.json`
      document.body.appendChild(anchor)
      anchor.click()
      document.body.removeChild(anchor)
      setTimeout(() => URL.revokeObjectURL(url), 250)
    } catch {
      // Download unsupported in environment
    }
  }

  return (
    <section
      data-testid="startup-trace-panel"
      className="settings-group p-4 flex flex-col gap-3"
      aria-labelledby="startup-trace-heading"
    >
      <div>
        <h2 id="startup-trace-heading" className="settings-heading">
          {t('settings.startupTraceTitle', { defaultValue: 'Açılış İzleme (Startup Trace)' })}
        </h2>
        <p className="text-xs text-text-muted mt-1 leading-relaxed">
          {t('settings.startupTraceDesc', {
            defaultValue: 'Son uygulama açılışının milisaniye bazında aşama süreleri.',
          })}
        </p>
      </div>

      {isEmpty ? (
        <p data-testid="startup-trace-empty" className="text-xs text-text-muted py-2">
          {t('settings.startupTraceEmpty', {
            defaultValue: 'Bu oturum için açılış izi kaydı bulunamadı.',
          })}
        </p>
      ) : (
        <>
          {/* Summary metrics */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-surface-border bg-surface px-3 py-2">
              <p className="text-[11px] text-text-muted">
                {t('settings.startupTraceReady', { defaultValue: 'Hazır Süresi' })}
              </p>
              <p
                data-testid="startup-trace-ready-value"
                className="text-sm font-mono font-bold text-text-primary mt-0.5 tabular-nums"
              >
                {report.status.readyMs !== null
                  ? `${formatStartupSeconds(report.status.readyMs)}s (${report.status.readyMs} ms)`
                  : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-surface-border bg-surface px-3 py-2 flex flex-col justify-between">
              <p className="text-[11px] text-text-muted">
                {t('settings.startupTracePhase', { defaultValue: 'Durum' })}
              </p>
              <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
                <span
                  data-testid="startup-trace-phase-badge"
                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-mono font-semibold ${toneBadgeClass(
                    report.status.tone,
                    report.status.phase,
                  )}`}
                >
                  {report.status.phase}
                </span>
                <span className="text-[10px] font-mono text-text-muted">{report.status.tone}</span>
              </div>
            </div>
          </div>

          {/* Navigation Timing milestones */}
          {navMilestones.length > 0 && (
            <div
              data-testid="startup-trace-nav-milestones"
              className="flex flex-wrap gap-1.5"
            >
              {navMilestones.map((m) => (
                <span
                  key={m.key}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-surface border border-surface-border text-[11px] font-mono text-text-secondary tabular-nums"
                >
                  <span className="text-text-muted">{m.label}:</span>
                  <span className="font-semibold text-text-primary">{m.ms.toFixed(1)} ms</span>
                </span>
              ))}
            </div>
          )}

          {/* Waterfall bars */}
          {report.spans.length > 0 && (
            <div
              data-testid="startup-trace-waterfall"
              className="flex flex-col gap-2 pt-1 border-t border-surface-muted"
            >
              {report.spans.map((span, idx) => {
                const prevMs = idx > 0 ? report.spans[idx - 1].tMs : 0
                const deltaMs = Math.max(0, Math.round((span.tMs - prevMs) * 10) / 10)
                const widthPct = Math.max(2, Math.min(100, (span.tMs / maxTimelineMs) * 100))
                const detailStr = formatDetailEntries(span.detail)
                return (
                  <div
                    key={`${span.name}-${idx}`}
                    data-testid="startup-trace-span-row"
                    className="flex flex-col gap-1"
                  >
                    <div className="flex items-baseline justify-between gap-2 text-[11px] font-mono">
                      <span className="text-text-primary font-semibold truncate">{span.name}</span>
                      <span className="text-text-secondary shrink-0 tabular-nums">
                        {span.tMs.toFixed(1)} ms
                        {idx > 0 && (
                          <span className="text-text-muted ml-1">(+{deltaMs.toFixed(1)})</span>
                        )}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-surface-muted overflow-hidden">
                      <div
                        data-testid="startup-trace-bar"
                        className={`h-full rounded-full ${spanBarClass(span.name)}`}
                        style={{ width: `${widthPct.toFixed(1)}%` }}
                      />
                    </div>
                    {detailStr && (
                      <p className="text-[10px] font-mono text-text-muted truncate">{detailStr}</p>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* Actions */}
      <div className="flex gap-2 pt-1">
        <button
          type="button"
          data-testid="startup-trace-copy-btn"
          onClick={() => void handleCopyJson()}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold transition-colors ${
            copied
              ? 'bg-emerald-900/50 text-emerald-300 border border-emerald-700/50'
              : 'bg-surface-muted hover:bg-surface-border text-text-primary'
          }`}
        >
          {copied
            ? t('settings.startupTraceCopied', { defaultValue: '✓ JSON Kopyalandı' })
            : t('settings.startupTraceCopyJson', { defaultValue: 'JSON Kopyala' })}
        </button>
        <button
          type="button"
          data-testid="startup-trace-download-btn"
          onClick={handleDownloadJson}
          className="flex-1 py-2 px-3 rounded-xl text-xs font-semibold bg-surface-muted hover:bg-surface-border text-text-primary transition-colors"
        >
          {t('settings.startupTraceDownloadJson', { defaultValue: 'JSON İndir' })}
        </button>
      </div>
    </section>
  )
}
