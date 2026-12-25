import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  formatStartupSeconds,
  getStartupTraceReport,
  type StartupTone,
  type StartupTraceSpan,
} from '@/utils/startupTrace'

interface NavMilestone {
  key: string
  label: string
  ms: number
}

interface ResourceRow {
  name: string
  shortName: string
  durationMs: number
  sizeKb: number | null
  transferSize: number
  fromCache: boolean
  initiatorType: string
}

interface CacheSummary {
  name: string
  count: number
}

interface VersionJsonInfo {
  version?: string
  builtAt?: string
}

function round1(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0
    ? Math.round(val * 10) / 10
    : null
}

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

function inferTransport(phase: string, spans: readonly StartupTraceSpan[]): 'stream' | 'bundle' | 'legacy' | '—' {
  if (phase === 'fallback-legacy' || spans.some((s) => s.name.includes('legacy'))) return 'legacy'
  if (phase === 'fallback-bundle' || spans.some((s) => s.name.includes('fallback-bundle'))) return 'bundle'
  if (
    spans.some(
      (s) =>
        s.name === 'boot:bundle-open' ||
        s.name === 'boot:bundle-early-adopted' ||
        s.name === 'boot:bundle-meta' ||
        s.name === 'boot:first-row',
    )
  ) {
    return 'stream'
  }
  return '—'
}

function shortenResourceName(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'https://localhost')
    return parsed.pathname + (parsed.search ? parsed.search.slice(0, 32) : '')
  } catch {
    return rawUrl.slice(-48)
  }
}

function isCriticalStartupResource(entry: PerformanceResourceTiming): boolean {
  const name = entry.name || ''
  if (name.includes('/runtime-config.js')) return true
  if (name.includes('/v1/home/bundle')) return true
  if (name.includes('/version.json')) return true
  if (entry.initiatorType === 'script' || entry.initiatorType === 'link' || entry.initiatorType === 'css') {
    return true
  }
  if (/\.(?:js|css)(?:\?|$)/i.test(name)) return true
  return false
}

function readDetailedNavAndPaint(fallbackNav: ReturnType<typeof getStartupTraceReport>['nav']): NavMilestone[] {
  const items: NavMilestone[] = []
  const add = (key: string, label: string, val: number | null) => {
    if (val !== null) items.push({ key, label, ms: val })
  }

  let navEntry: PerformanceNavigationTiming | undefined
  let paintEntries: PerformanceEntry[] = []

  if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
    try {
      const navs = performance.getEntriesByType('navigation')
      navEntry = navs[0] as PerformanceNavigationTiming | undefined
    } catch {
      // ignore
    }
    try {
      paintEntries = performance.getEntriesByType('paint') ?? []
    } catch {
      // ignore
    }
  }

  const workerStart = round1(navEntry?.workerStart) ?? fallbackNav.workerStart
  add('workerStart', 'workerStart', workerStart)

  if (navEntry) {
    const dnsStart = round1(navEntry.domainLookupStart)
    const dnsEnd = round1(navEntry.domainLookupEnd)
    if (dnsStart !== null && dnsEnd !== null && dnsEnd >= dnsStart) {
      add('dns', 'DNS', round1(dnsEnd - dnsStart))
    }

    const connStart = round1(navEntry.connectStart)
    const connEnd = round1(navEntry.connectEnd)
    if (connStart !== null && connEnd !== null && connEnd >= connStart) {
      add('tcpTls', 'TCP/TLS', round1(connEnd - connStart))
    }

    const reqStart = round1(navEntry.requestStart)
    const respStart = round1(navEntry.responseStart)
    if (respStart !== null) {
      const ttfb = reqStart !== null && respStart >= reqStart ? round1(respStart - reqStart) : respStart
      add('ttfb', 'TTFB', ttfb)
    }
  }

  const responseEnd = round1(navEntry?.responseEnd) ?? fallbackNav.responseEnd
  add('responseEnd', 'HTML responseEnd', responseEnd)

  const domInteractive = round1(navEntry?.domInteractive) ?? fallbackNav.domInteractive
  add('domInteractive', 'domInteractive', domInteractive)

  const domComplete = round1(navEntry?.domComplete)
  add('domComplete', 'domComplete', domComplete)

  for (const p of paintEntries) {
    if (p.name === 'first-paint') {
      add('fp', 'first-paint (FP)', round1(p.startTime))
    } else if (p.name === 'first-contentful-paint') {
      add('fcp', 'first-contentful-paint (FCP)', round1(p.startTime))
    }
  }

  return items
}

function readCriticalResources(): ResourceRow[] {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return []
  }
  try {
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
    if (!Array.isArray(entries)) return []
    return entries
      .filter((e) => e && typeof e.name === 'string' && isCriticalStartupResource(e))
      .slice(0, 30)
      .map((e) => {
        const transferSize = typeof e.transferSize === 'number' && Number.isFinite(e.transferSize) ? e.transferSize : 0
        const bodyBytes =
          (typeof e.decodedBodySize === 'number' && e.decodedBodySize > 0 ? e.decodedBodySize : 0) ||
          (typeof e.encodedBodySize === 'number' && e.encodedBodySize > 0 ? e.encodedBodySize : 0) ||
          transferSize
        const sizeKb = bodyBytes > 0 ? Math.round((bodyBytes / 1024) * 10) / 10 : null
        return {
          name: e.name,
          shortName: shortenResourceName(e.name),
          durationMs: Math.round((typeof e.duration === 'number' ? Math.max(0, e.duration) : 0) * 10) / 10,
          sizeKb,
          transferSize,
          fromCache: transferSize === 0,
          initiatorType: e.initiatorType || 'other',
        }
      })
  } catch {
    return []
  }
}

export default function StartupTracePanel() {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const [cacheEntries, setCacheEntries] = useState<CacheSummary[]>([])
  const [versionInfo, setVersionInfo] = useState<VersionJsonInfo | null>(null)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    }
  }, [])

  useEffect(() => {
    let active = true
    const controller = new AbortController()

    if (typeof fetch === 'function') {
      fetch('/version.json', { cache: 'no-store', signal: controller.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: VersionJsonInfo | null) => {
          if (active && data && typeof data === 'object') {
            setVersionInfo(data)
          }
        })
        .catch(() => {
          // ignore offline / test environment
        })
    }

    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      caches
        .keys()
        .then(async (names) => {
          const rows: CacheSummary[] = []
          for (const name of names) {
            try {
              const cache = await caches.open(name)
              const keys = await cache.keys()
              rows.push({ name, count: keys.length })
            } catch {
              rows.push({ name, count: 0 })
            }
          }
          if (active) setCacheEntries(rows)
        })
        .catch(() => {
          // ignore unsupported CacheStorage
        })
    }

    return () => {
      active = false
      controller.abort()
    }
  }, [])

  const report = useMemo(() => getStartupTraceReport(), [])
  const navMilestones = useMemo(() => readDetailedNavAndPaint(report.nav), [report.nav])
  const criticalResources = useMemo(() => readCriticalResources(), [])
  const transport = useMemo(
    () => inferTransport(report.status.phase, report.spans),
    [report.status.phase, report.spans],
  )
  const swActive =
    typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller)

  const environment = useMemo(() => {
    const viewport =
      typeof window !== 'undefined' ? `${window.innerWidth}×${window.innerHeight}` : '—'
    const dpr =
      typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number'
        ? `${window.devicePixelRatio}x`
        : '1x'
    const isStandalone =
      typeof window !== 'undefined' &&
      (Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
        Boolean((window.navigator as { standalone?: boolean } | undefined)?.standalone))
    const conn =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & {
            connection?: { effectiveType?: string; downlink?: number; saveData?: boolean }
          }).connection
        : undefined
    const effectiveType = conn?.effectiveType ?? '—'
    return {
      viewport,
      dpr,
      displayMode: isStandalone ? 'standalone' : 'browser',
      effectiveType,
      downlink: conn?.downlink ?? null,
      saveData: conn?.saveData ?? false,
    }
  }, [])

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

  const fullExportPayload = useMemo(
    () => ({
      ...report,
      transport,
      serviceWorker: {
        controlling: swActive,
        builtAt: versionInfo?.builtAt ?? null,
        version: versionInfo?.version ?? null,
      },
      milestones: navMilestones,
      resources: criticalResources,
      caches: cacheEntries,
      environment,
    }),
    [report, transport, swActive, versionInfo, navMilestones, criticalResources, cacheEntries, environment],
  )

  const serializedJson = useMemo(() => JSON.stringify(fullExportPayload, null, 2), [fullExportPayload])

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
    <div data-testid="startup-trace-panel" className="flex flex-col gap-3">
      {/* 1. Top Metrics Grid */}
      <section className="settings-group p-4 flex flex-col gap-3" aria-labelledby="startup-trace-heading">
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
            <div className="rounded-xl border border-surface-border bg-surface px-3 py-2">
              <p className="text-[11px] text-text-muted">
                {t('settings.startupTraceTransport', { defaultValue: 'Aktarım' })}
              </p>
              <p
                data-testid="startup-trace-transport-value"
                className="text-xs font-mono font-bold text-text-primary mt-0.5"
              >
                {transport}
              </p>
            </div>
            <div className="rounded-xl border border-surface-border bg-surface px-3 py-2">
              <p className="text-[11px] text-text-muted">
                {t('settings.startupTraceServiceWorker', { defaultValue: 'Service Worker' })}
              </p>
              <p
                data-testid="startup-trace-sw-value"
                className={`text-xs font-mono font-semibold mt-0.5 ${
                  swActive ? 'text-emerald-400' : 'text-text-secondary'
                }`}
              >
                {swActive
                  ? t('settings.diagSwActive', { defaultValue: 'Aktif (Kontrol Ediyor)' })
                  : t('settings.diagSwNone', { defaultValue: 'Yok' })}
              </p>
              {versionInfo?.builtAt && (
                <p className="text-[10px] font-mono text-text-muted truncate mt-0.5">
                  {t('settings.diagBuildTime', { defaultValue: 'Derleme' })}: {versionInfo.builtAt}
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 2. Browser Navigation & Paint Waterfall */}
      {navMilestones.length > 0 && (
        <section className="settings-group p-4 flex flex-col gap-2.5">
          <h3 className="settings-heading">
            {t('settings.diagNavPaintTitle', { defaultValue: 'Tarayıcı Gezinme & Boyama' })}
          </h3>
          <div data-testid="startup-trace-nav-milestones" className="flex flex-wrap gap-1.5">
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
        </section>
      )}

      {/* 3. boot:* & NDJSON Stream Event Timeline */}
      {report.spans.length > 0 && (
        <section className="settings-group p-4 flex flex-col gap-2.5">
          <h3 className="settings-heading">
            {t('settings.diagStreamTimelineTitle', { defaultValue: 'Açılış & NDJSON Akış Zaman Çizelgesi' })}
          </h3>
          <div data-testid="startup-trace-waterfall" className="flex flex-col gap-2">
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
                    <p className="text-[10px] font-mono text-text-muted break-words">{detailStr}</p>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* 4. Critical Resources & Cache Hit Table */}
      <section
        data-testid="startup-trace-resources"
        className="settings-group p-4 flex flex-col gap-2.5"
      >
        <h3 className="settings-heading">
          {t('settings.diagResourcesTitle', { defaultValue: 'Kritik Kaynaklar & Önbellek İsabeti' })}
        </h3>
        {criticalResources.length === 0 ? (
          <p className="text-xs text-text-muted">
            {t('settings.diagResourcesEmpty', { defaultValue: 'Kritik kaynak kaydı bulunamadı.' })}
          </p>
        ) : (
          <div className="divide-y divide-surface-muted rounded-xl border border-surface-border bg-surface overflow-hidden">
            {criticalResources.map((res, idx) => (
              <div
                key={`${res.name}-${idx}`}
                data-testid="startup-trace-resource-row"
                className="px-3 py-2 flex items-center justify-between gap-2 text-[11px] font-mono"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-text-primary truncate">{res.shortName}</p>
                  <p className="text-[10px] text-text-muted tabular-nums">
                    {res.durationMs.toFixed(1)} ms
                    {res.sizeKb !== null ? ` · ${res.sizeKb.toFixed(1)} KB` : ''}
                  </p>
                </div>
                <span
                  className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                    res.fromCache
                      ? 'bg-emerald-950/50 text-emerald-300 border-emerald-700/50'
                      : 'bg-sky-950/50 text-sky-300 border-sky-700/50'
                  }`}
                >
                  {res.fromCache
                    ? t('settings.diagResourceCacheBadge', { defaultValue: 'SW / Önbellek' })
                    : `${t('settings.diagResourceNetworkBadge', { defaultValue: 'Ağ' })} ${(
                        res.transferSize / 1024
                      ).toFixed(1)} KB`}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. CacheStorage & Device Environment Card */}
      <section data-testid="startup-trace-env" className="settings-group p-4 flex flex-col gap-3">
        <h3 className="settings-heading">
          {t('settings.diagEnvCacheTitle', { defaultValue: 'CacheStorage & Cihaz Ortamı' })}
        </h3>

        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-surface-border bg-surface px-2.5 py-2">
            <p className="text-[10px] text-text-muted uppercase">
              {t('settings.diagViewport', { defaultValue: 'Ekran' })}
            </p>
            <p className="text-xs font-mono font-semibold text-text-primary mt-0.5">
              {environment.viewport} · {environment.dpr}
            </p>
          </div>
          <div className="rounded-xl border border-surface-border bg-surface px-2.5 py-2">
            <p className="text-[10px] text-text-muted uppercase">
              {t('settings.diagDisplayMode', { defaultValue: 'Görünüm Kipi' })}
            </p>
            <p className="text-xs font-mono font-semibold text-text-primary mt-0.5">
              {environment.displayMode}
            </p>
          </div>
          <div className="rounded-xl border border-surface-border bg-surface px-2.5 py-2">
            <p className="text-[10px] text-text-muted uppercase">
              {t('settings.diagNetwork', { defaultValue: 'Ağ' })}
            </p>
            <p className="text-xs font-mono font-semibold text-text-primary mt-0.5">
              {environment.effectiveType}
            </p>
          </div>
        </div>

        {cacheEntries.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {cacheEntries.map((c) => (
              <span
                key={c.name}
                data-testid="startup-trace-cache-chip"
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-surface border border-surface-border text-[11px] font-mono text-text-secondary"
              >
                <span className="text-text-primary font-semibold">{c.name}</span>
                <span className="text-text-muted">
                  ({t('settings.diagCacheEntries', { count: c.count, defaultValue: `${c.count} kayıt` })})
                </span>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-text-muted">
            {t('settings.diagNoCaches', { defaultValue: 'CacheStorage boş veya desteklenmiyor.' })}
          </p>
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
    </div>
  )
}
