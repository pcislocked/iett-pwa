/**
 * Cold-start startup trace and header status state machine.
 *
 * Uses W3C Navigation Timing Level 2 (`performance.timeOrigin` / `performance.now()`)
 * as t=0 (the earliest browser-visible timestamp after tab open / PWA launch),
 * records User Timing marks and chronological spans for future Startup Trace UI,
 * and drives the zero-layout-shift Home header status line once per cold boot.
 */

export type StartupPhase =
  | 'booting'
  | 'offline'
  | 'connecting'
  | 'streaming'
  | 'busy'
  | 'rate-limited'
  | 'truncated'
  | 'fallback-bundle'
  | 'fallback-legacy'
  | 'sw-updating'
  | 'ready'
  | 'partial'
  | 'failed'
  | 'late-nearby'
  | 'done'

export type StartupTone = 'muted' | 'amber' | 'error'

export interface StartupTraceSpan {
  name: string
  tMs: number
  detail?: Record<string, string | number | boolean>
}

export interface StartupNavTiming {
  workerStart: number | null
  fetchStart: number | null
  responseEnd: number | null
  domInteractive: number | null
  domContentLoaded: number | null
}

export interface StartupStatusSnapshot {
  phase: StartupPhase
  tone: StartupTone
  fading: boolean
  stopsDone: number
  stopsTotal: number
  routesDone: number
  routesTotal: number
  govSlow: boolean
  gpsDelayed: boolean
  delayedCount: number
  readyMs: number | null
  lateNearbyCombined: boolean
}

export interface StartupTraceReport {
  timeOrigin: number
  nav: StartupNavTiming
  status: StartupStatusSnapshot
  spans: readonly StartupTraceSpan[]
}

export const DEV_DIAGNOSTICS_KEY = 'iett:dev-diagnostics'

const MAX_SPANS = 120
const READY_HOLD_MS = 3_000
const DEGRADED_HOLD_MS = 4_500
const FADE_DURATION_MS = 320

const devDiagnosticsListeners = new Set<() => void>()

export function readDevDiagnosticsEnabled(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(DEV_DIAGNOSTICS_KEY) === 'true'
  } catch {
    return false
  }
}

export function subscribeDevDiagnostics(listener: () => void): () => void {
  devDiagnosticsListeners.add(listener)
  return () => {
    devDiagnosticsListeners.delete(listener)
  }
}

function emitDevDiagnostics(): void {
  for (const listener of devDiagnosticsListeners) {
    listener()
  }
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return Math.max(0, performance.now())
  }
  return 0
}

function readNavTiming(): StartupNavTiming {
  const empty: StartupNavTiming = {
    workerStart: null,
    fetchStart: null,
    responseEnd: null,
    domInteractive: null,
    domContentLoaded: null,
  }
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return empty
  }
  try {
    const entries = performance.getEntriesByType('navigation')
    const nav = entries[0] as PerformanceNavigationTiming | undefined
    if (!nav) return empty
    const roundOrNull = (val: unknown): number | null =>
      typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.round(val * 10) / 10 : null
    return {
      workerStart: roundOrNull(nav.workerStart),
      fetchStart: roundOrNull(nav.fetchStart),
      responseEnd: roundOrNull(nav.responseEnd),
      domInteractive: roundOrNull(nav.domInteractive),
      domContentLoaded: roundOrNull(nav.domContentLoadedEventEnd),
    }
  } catch {
    return empty
  }
}

function isInitialHomePathname(): boolean {
  if (typeof window === 'undefined' || !window.location) return true
  const path = window.location.pathname || '/'
  if (path !== '/') return false
  try {
    const params = new URLSearchParams(window.location.search)
    if (params.get('kiosk') === '1' || params.get('embed') === '1') return false
  } catch {
    // ignore invalid query strings
  }
  return true
}

function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

const spans: StartupTraceSpan[] = []
const listeners = new Set<() => void>()
const settledListeners = new Set<() => void>()

function notifySettledListeners(): void {
  if (settledListeners.size === 0) return
  const callbacks = Array.from(settledListeners)
  settledListeners.clear()
  for (const cb of callbacks) {
    try {
      cb()
    } catch {
      // ignore listener errors
    }
  }
}

let traceRecordingEnabled = readDevDiagnosticsEnabled()
let coldBootEligible = isInitialHomePathname()
let coldBootFinished = !coldBootEligible
let awaitingLateNearby = false
let lateNearbyShown = false
let activeColdBatches = 0

let trackedStopCodes = new Set<string>()
let receivedStopCodes = new Set<string>()
let trackedRouteCodes = new Set<string>()
let receivedRouteCodes = new Set<string>()
let errorItemKeys = new Set<string>()
let timedOutTotal = 0
let hadAnyBatchSuccess = false
let hadAnyBatchError = false
let strongestDegradedReason: StartupTerminalDegradedReason | null = null

const DEGRADED_PRIORITY: Record<StartupTerminalDegradedReason, number> = {
  'fallback-legacy': 1,
  'rate-limited': 2,
  busy: 3,
  truncated: 4,
}

function recordDegradedReason(reason: StartupTerminalDegradedReason | undefined): void {
  if (!reason) return
  if (
    !strongestDegradedReason ||
    DEGRADED_PRIORITY[reason] > DEGRADED_PRIORITY[strongestDegradedReason]
  ) {
    strongestDegradedReason = reason
  }
}

let holdTimer: ReturnType<typeof setTimeout> | null = null
let hideTimer: ReturnType<typeof setTimeout> | null = null

let snapshot: StartupStatusSnapshot = coldBootEligible && traceRecordingEnabled
  ? {
      phase: isOfflineNow() ? 'offline' : 'booting',
      tone: isOfflineNow() ? 'amber' : 'muted',
      fading: false,
      stopsDone: 0,
      stopsTotal: 0,
      routesDone: 0,
      routesTotal: 0,
      govSlow: false,
      gpsDelayed: false,
      delayedCount: 0,
      readyMs: null,
      lateNearbyCombined: false,
    }
  : {
      phase: 'done',
      tone: 'muted',
      fading: false,
      stopsDone: 0,
      stopsTotal: 0,
      routesDone: 0,
      routesTotal: 0,
      govSlow: false,
      gpsDelayed: false,
      delayedCount: 0,
      readyMs: null,
      lateNearbyCombined: false,
    }

export function setDevDiagnosticsEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DEV_DIAGNOSTICS_KEY, String(enabled))
    }
  } catch {
    // ignore storage failures
  }
  traceRecordingEnabled = enabled
  if (!enabled) {
    clearTimers()
    spans.length = 0
    awaitingLateNearby = false
    updateSnapshot({ phase: 'done', fading: false, lateNearbyCombined: false })
  }
  emitDevDiagnostics()
}

function clearTimers(): void {
  if (holdTimer !== null) {
    clearTimeout(holdTimer)
    holdTimer = null
  }
  if (hideTimer !== null) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
}

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function updateSnapshot(patch: Partial<StartupStatusSnapshot>): void {
  snapshot = { ...snapshot, ...patch }
  emit()
}

function scheduleFadeOut(holdMs: number): void {
  clearTimers()
  holdTimer = setTimeout(() => {
    holdTimer = null
    updateSnapshot({ fading: true })
    hideTimer = setTimeout(() => {
      hideTimer = null
      updateSnapshot({ phase: 'done', fading: false, lateNearbyCombined: false })
    }, FADE_DURATION_MS)
  }, holdMs)
}

export function markStartupSpan(
  name: string,
  detail?: Record<string, string | number | boolean>,
): number {
  if (!traceRecordingEnabled) return 0
  const tMs = Math.round(nowMs() * 10) / 10
  if (spans.length < MAX_SPANS) {
    spans.push(detail ? { name, tMs, detail } : { name, tMs })
  }
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    try {
      performance.mark(`iett:${name}`)
    } catch {
      // ignore unsupported environments
    }
  }
  return tMs
}

export function isStartupColdBootActive(): boolean {
  return coldBootEligible && !coldBootFinished
}

export function isStartupAwaitingLateNearby(): boolean {
  return traceRecordingEnabled && awaitingLateNearby && !lateNearbyShown
}

export function registerStartupColdBatches(opts: {
  stopCodes?: string[]
  routeCodes?: string[]
  batchCount: number
  isAdditional?: boolean
}): boolean {
  if (!isStartupColdBootActive()) return false

  if (isOfflineNow()) {
    coldBootFinished = true
    notifySettledListeners()
    if (traceRecordingEnabled) {
      markStartupSpan('boot:offline')
      updateSnapshot({ phase: 'offline', tone: 'amber', fading: false })
      scheduleFadeOut(DEGRADED_HOLD_MS)
    }
    return false
  }

  activeColdBatches += Math.max(1, opts.batchCount)
  if (!traceRecordingEnabled) return true

  for (const code of opts.stopCodes ?? []) trackedStopCodes.add(code)
  for (const code of opts.routeCodes ?? []) trackedRouteCodes.add(code.toUpperCase())

  if (!opts.isAdditional) {
    markStartupSpan('boot:bundle-open', {
      stops: trackedStopCodes.size,
      routes: trackedRouteCodes.size,
      batches: opts.batchCount,
    })
  } else {
    markStartupSpan('boot:bundle-nearby-join', { batches: opts.batchCount })
  }

  const nextPhase: StartupPhase =
    snapshot.phase === 'booting' || snapshot.phase === 'busy' || snapshot.phase === 'rate-limited'
      ? 'connecting'
      : snapshot.phase

  updateSnapshot({
    phase: nextPhase,
    tone: snapshot.govSlow ? 'amber' : 'muted',
    fading: false,
    stopsTotal: trackedStopCodes.size,
    routesTotal: trackedRouteCodes.size,
  })
  return true
}

export function notifyStartupGovSlow(): void {
  if (!traceRecordingEnabled || !isStartupColdBootActive()) return
  markStartupSpan('boot:gov-cooldown')
  updateSnapshot({
    govSlow: true,
    tone: 'amber',
  })
}

export function notifyStartupMeta(nearbyCodes: string[] = []): void {
  if (!traceRecordingEnabled || !isStartupColdBootActive()) return
  for (const code of nearbyCodes) trackedStopCodes.add(code)
  markStartupSpan('boot:bundle-meta', {
    nearby: nearbyCodes.length,
    stopsTotal: trackedStopCodes.size,
    routesTotal: trackedRouteCodes.size,
  })
  updateSnapshot({
    phase: 'streaming',
    tone: snapshot.govSlow ? 'amber' : 'muted',
    stopsTotal: trackedStopCodes.size,
    routesTotal: trackedRouteCodes.size,
  })
}

export function notifyStartupItem(
  kind: 'stop' | 'route',
  code: string,
  hasError: boolean,
): void {
  if (!traceRecordingEnabled || !isStartupColdBootActive()) return
  const key = kind === 'route' ? code.toUpperCase() : code
  if (kind === 'stop') {
    trackedStopCodes.add(key)
    receivedStopCodes.add(key)
  } else {
    trackedRouteCodes.add(key)
    receivedRouteCodes.add(key)
  }
  if (hasError) {
    errorItemKeys.add(`${kind}:${key}`)
  } else {
    errorItemKeys.delete(`${kind}:${key}`)
  }
  if (receivedStopCodes.size + receivedRouteCodes.size === 1) {
    markStartupSpan('boot:first-row', { kind, code: key })
  }
  updateSnapshot({
    phase: 'streaming',
    tone: snapshot.govSlow ? 'amber' : 'muted',
    stopsDone: receivedStopCodes.size,
    stopsTotal: trackedStopCodes.size,
    routesDone: receivedRouteCodes.size,
    routesTotal: trackedRouteCodes.size,
  })
}

export function notifyStartupDegraded(
  kind: 'busy' | 'rate-limited' | 'truncated' | 'fallback-bundle' | 'fallback-legacy',
): void {
  if (!traceRecordingEnabled || !isStartupColdBootActive()) return
  markStartupSpan(`boot:${kind}`)
  const tone: StartupTone =
    kind === 'fallback-bundle' || kind === 'fallback-legacy' ? 'muted' : 'amber'
  updateSnapshot({
    phase: kind,
    tone,
    fading: false,
  })
}

export function notifyStartupSwUpdating(): void {
  if (!traceRecordingEnabled) return
  clearTimers()
  markStartupSpan('boot:sw-updating')
  updateSnapshot({
    phase: 'sw-updating',
    tone: 'muted',
    fading: false,
  })
}

export type StartupTerminalDegradedReason =
  | 'busy'
  | 'rate-limited'
  | 'truncated'
  | 'fallback-legacy'

/**
 * Permanently dismisses cold-start tracking (e.g. when navigating away from Home mid-boot
 * or when returning to Home with an already-cached snapshot).
 */
export function dismissStartupColdBoot(): void {
  clearTimers()
  coldBootFinished = true
  notifySettledListeners()
  awaitingLateNearby = false
  activeColdBatches = 0
  if (snapshot.phase !== 'done') {
    updateSnapshot({ phase: 'done', fading: false, lateNearbyCombined: false })
  }
}

export function cancelStartupColdBatch(): void {
  if (!isStartupColdBootActive()) return
  if (!isInitialHomePathname()) {
    dismissStartupColdBoot()
    return
  }
  activeColdBatches = Math.max(0, activeColdBatches - 1)
  if (activeColdBatches === 0) {
    // React StrictMode dev remount: reset counters so the remounted effect starts fresh.
    trackedStopCodes = new Set()
    receivedStopCodes = new Set()
    trackedRouteCodes = new Set()
    receivedRouteCodes = new Set()
    errorItemKeys = new Set()
    timedOutTotal = 0
    hadAnyBatchSuccess = false
    hadAnyBatchError = false
    strongestDegradedReason = null
  }
}

export function completeStartupColdBatch(opts: {
  ok: boolean
  timedOut?: number
  gpsStillLocating?: boolean
  fallbackToLegacy?: boolean
  degradedReason?: StartupTerminalDegradedReason
}): void {
  if (!isStartupColdBootActive()) return

  if (opts.ok) hadAnyBatchSuccess = true
  else hadAnyBatchError = true
  if (opts.timedOut && opts.timedOut > 0) {
    timedOutTotal += opts.timedOut
  }
  recordDegradedReason(
    opts.degradedReason ?? (opts.fallbackToLegacy ? 'fallback-legacy' : undefined),
  )

  activeColdBatches = Math.max(0, activeColdBatches - 1)
  if (activeColdBatches > 0) return

  // All initial viewport batches have settled. GPS NEVER blocks ready.
  coldBootFinished = true
  notifySettledListeners()
  if (!traceRecordingEnabled) return
  const readyMs = Math.round(nowMs())
  const gpsDelayed = Boolean(opts.gpsStillLocating)

  const totalReceived = receivedStopCodes.size + receivedRouteCodes.size
  const delayedCount = timedOutTotal + errorItemKeys.size
  const terminalDegraded = strongestDegradedReason

  if (terminalDegraded === 'fallback-legacy') {
    if (gpsDelayed) awaitingLateNearby = true
    markStartupSpan('boot:ready-legacy', { readyMs, gpsDelayed })
    updateSnapshot({
      phase: 'fallback-legacy',
      tone: 'amber',
      fading: false,
      gpsDelayed,
      delayedCount: 0,
      readyMs,
    })
    scheduleFadeOut(DEGRADED_HOLD_MS)
    return
  }

  if (terminalDegraded === 'truncated') {
    if (gpsDelayed) awaitingLateNearby = true
    markStartupSpan('boot:truncated-final', { readyMs, totalReceived, delayedCount })
    updateSnapshot({
      phase: 'truncated',
      tone: 'amber',
      fading: false,
      gpsDelayed,
      delayedCount,
      readyMs,
    })
    scheduleFadeOut(DEGRADED_HOLD_MS)
    return
  }

  if (terminalDegraded === 'busy' || terminalDegraded === 'rate-limited') {
    if (gpsDelayed && (hadAnyBatchSuccess || totalReceived > 0)) {
      awaitingLateNearby = true
    }
    markStartupSpan(`boot:${terminalDegraded}-final`, { readyMs, totalReceived })
    updateSnapshot({
      phase: terminalDegraded,
      tone: 'amber',
      fading: false,
      gpsDelayed: false,
      delayedCount,
      readyMs,
    })
    scheduleFadeOut(DEGRADED_HOLD_MS)
    return
  }

  if (hadAnyBatchError && !hadAnyBatchSuccess && totalReceived === 0) {
    markStartupSpan('boot:failed', { readyMs })
    updateSnapshot({
      phase: isOfflineNow() ? 'offline' : 'failed',
      tone: isOfflineNow() ? 'amber' : 'error',
      fading: false,
      gpsDelayed: false,
      delayedCount: 0,
      readyMs,
    })
    scheduleFadeOut(DEGRADED_HOLD_MS)
    return
  }

  if (delayedCount > 0) {
    if (gpsDelayed) awaitingLateNearby = true
    markStartupSpan('boot:partial', { readyMs, delayedCount, gpsDelayed })
    updateSnapshot({
      phase: 'partial',
      tone: 'amber',
      fading: false,
      gpsDelayed,
      delayedCount,
      readyMs,
    })
    scheduleFadeOut(DEGRADED_HOLD_MS)
    return
  }

  if (gpsDelayed) awaitingLateNearby = true
  markStartupSpan('boot:ready', {
    readyMs,
    stops: receivedStopCodes.size,
    routes: receivedRouteCodes.size,
    gpsDelayed,
    govSlow: snapshot.govSlow,
  })
  updateSnapshot({
    phase: 'ready',
    tone: snapshot.govSlow ? 'amber' : 'muted',
    fading: false,
    gpsDelayed,
    delayedCount: 0,
    readyMs,
  })
  scheduleFadeOut(READY_HOLD_MS)
}

/**
 * Fires once if GPS was delayed at cold-start completion and nearby stops arrive later.
 * If the initial ready banner is still visible (`phase !== 'done'` and `readyMs !== null`),
 * preserves `readyMs` in a combined notice and cleanly extends the hold timer instead of
 * wiping the startup duration. Only displays a standalone notice once `phase === 'done'`.
 */
export function notifyStartupLateNearbyReady(nearbyCount: number): void {
  if (!traceRecordingEnabled || !awaitingLateNearby || lateNearbyShown) return
  awaitingLateNearby = false
  lateNearbyShown = true
  const combinedWithReady = snapshot.phase !== 'done' && snapshot.readyMs !== null
  markStartupSpan('boot:late-nearby', { nearbyCount, combinedWithReady })
  updateSnapshot({
    phase: 'late-nearby',
    tone: 'muted',
    fading: false,
    lateNearbyCombined: combinedWithReady,
  })
  scheduleFadeOut(READY_HOLD_MS)
}

/**
 * Invoke `listener` once after initial cold-start settles (or after `fallbackMs` safety cap),
 * so non-critical background work like lazy-route prefetching never contends with the stream.
 */
export function onStartupSettled(listener: () => void, fallbackMs = 4_000): () => void {
  let called = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const fire = () => {
    if (called) return
    called = true
    settledListeners.delete(fire)
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    listener()
  }

  if (coldBootFinished) {
    timer = setTimeout(fire, 0)
  } else {
    settledListeners.add(fire)
    timer = setTimeout(fire, fallbackMs)
  }

  return () => {
    called = true
    settledListeners.delete(fire)
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
}

export function subscribeStartupStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getStartupStatusSnapshot(): StartupStatusSnapshot {
  return snapshot
}

export function getStartupTraceReport(): StartupTraceReport {
  return {
    timeOrigin: typeof performance !== 'undefined' ? performance.timeOrigin ?? 0 : 0,
    nav: readNavTiming(),
    status: snapshot,
    spans: [...spans],
  }
}

export function formatStartupSeconds(ms: number | null): string {
  const safeMs = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : 0
  return (safeMs / 1000).toFixed(3)
}

export function resetStartupTraceForTests(opts?: { initialHome?: boolean; enabled?: boolean }): void {
  clearTimers()
  spans.length = 0
  settledListeners.clear()
  traceRecordingEnabled = opts?.enabled ?? true
  coldBootEligible = opts?.initialHome ?? true
  coldBootFinished = !coldBootEligible
  awaitingLateNearby = false
  lateNearbyShown = false
  activeColdBatches = 0
  trackedStopCodes = new Set()
  receivedStopCodes = new Set()
  trackedRouteCodes = new Set()
  receivedRouteCodes = new Set()
  errorItemKeys = new Set()
  timedOutTotal = 0
  hadAnyBatchSuccess = false
  hadAnyBatchError = false
  strongestDegradedReason = null
  snapshot = coldBootEligible && traceRecordingEnabled
    ? {
        phase: isOfflineNow() ? 'offline' : 'booting',
        tone: isOfflineNow() ? 'amber' : 'muted',
        fading: false,
        stopsDone: 0,
        stopsTotal: 0,
        routesDone: 0,
        routesTotal: 0,
        govSlow: false,
        gpsDelayed: false,
        delayedCount: 0,
        readyMs: null,
        lateNearbyCombined: false,
      }
    : {
        phase: 'done',
        tone: 'muted',
        fading: false,
        stopsDone: 0,
        stopsTotal: 0,
        routesDone: 0,
        routesTotal: 0,
        govSlow: false,
        gpsDelayed: false,
        delayedCount: 0,
        readyMs: null,
        lateNearbyCombined: false,
      }
  emit()
}

// Expose read-only startup trace inspection handle for DevTools & future Startup Trace UI
if (typeof window !== 'undefined') {
  try {
    Object.defineProperty(window, '__IETT_STARTUP_TRACE__', {
      configurable: true,
      enumerable: false,
      get: () => getStartupTraceReport(),
    })
  } catch {
    // ignore non-configurable environments
  }
}
