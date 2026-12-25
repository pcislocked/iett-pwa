import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  cancelStartupColdBatch,
  completeStartupColdBatch,
  dismissStartupColdBoot,
  getStartupStatusSnapshot,
  getStartupTraceReport,
  isStartupAwaitingLateNearby,
  isStartupColdBootActive,
  markStartupSpan,
  notifyStartupDegraded,
  notifyStartupGovSlow,
  notifyStartupItem,
  notifyStartupLateNearbyReady,
  notifyStartupMeta,
  notifyStartupSwUpdating,
  onStartupSettled,
  registerStartupColdBatches,
  resetStartupTraceForTests,
  setDevDiagnosticsEnabled,
} from '../startupTrace'

describe('startupTrace cold-start state machine', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(performance, 'now').mockReturnValue(1420.5)
    resetStartupTraceForTests({ initialHome: true })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('tracks ideal progression and fades out 3s after ready without re-triggering', () => {
    expect(getStartupStatusSnapshot().phase).toBe('booting')
    expect(registerStartupColdBatches({ stopCodes: ['301341', '301342'], routeCodes: ['15F'], batchCount: 1 })).toBe(true)
    expect(getStartupStatusSnapshot().phase).toBe('connecting')

    notifyStartupMeta(['301343'])
    expect(getStartupStatusSnapshot().phase).toBe('streaming')
    expect(getStartupStatusSnapshot().stopsTotal).toBe(3)
    expect(getStartupStatusSnapshot().routesTotal).toBe(1)

    notifyStartupItem('stop', '301341', false)
    notifyStartupItem('stop', '301342', false)
    notifyStartupItem('stop', '301343', false)
    notifyStartupItem('route', '15F', false)

    completeStartupColdBatch({ ok: true, gpsStillLocating: false })
    const ready = getStartupStatusSnapshot()
    expect(ready.phase).toBe('ready')
    expect(ready.readyMs).toBe(1421)
    expect(ready.gpsDelayed).toBe(false)
    expect(isStartupColdBootActive()).toBe(false)

    // Holds 3s, then fades out and reaches 'done'
    vi.advanceTimersByTime(3_000)
    expect(getStartupStatusSnapshot().fading).toBe(true)
    vi.advanceTimersByTime(350)
    expect(getStartupStatusSnapshot().phase).toBe('done')

    // Subsequent batch registrations (e.g. SPA back-navigation) are ignored
    expect(registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })).toBe(false)
    expect(getStartupStatusSnapshot().phase).toBe('done')
  })

  it('does not let delayed GPS block ready, and prints late-nearby once without altering readyMs', () => {
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
    notifyStartupMeta([])
    notifyStartupItem('stop', '301341', false)
    completeStartupColdBatch({ ok: true, gpsStillLocating: true })

    const ready = getStartupStatusSnapshot()
    expect(ready.phase).toBe('ready')
    expect(ready.gpsDelayed).toBe(true)
    expect(ready.readyMs).toBe(1421)
    expect(isStartupAwaitingLateNearby()).toBe(true)

    vi.advanceTimersByTime(3_400)
    expect(getStartupStatusSnapshot().phase).toBe('done')

    // Late GPS + nearby stops finally arrive later (after phase reached 'done')
    vi.spyOn(performance, 'now').mockReturnValue(6800)
    notifyStartupLateNearbyReady(3)
    const late = getStartupStatusSnapshot()
    expect(late.phase).toBe('late-nearby')
    expect(late.lateNearbyCombined).toBe(false)
    expect(late.readyMs).toBe(1421) // unchanged!
    expect(isStartupAwaitingLateNearby()).toBe(false)

    // Only prints once
    vi.advanceTimersByTime(3_400)
    expect(getStartupStatusSnapshot().phase).toBe('done')
    notifyStartupLateNearbyReady(3)
    expect(getStartupStatusSnapshot().phase).toBe('done')

    const report = getStartupTraceReport()
    expect(report.spans.some((s) => s.name === 'boot:ready')).toBe(true)
    expect(report.spans.some((s) => s.name === 'boot:late-nearby')).toBe(true)
  })

  it('sets lateNearbyCombined=true and preserves readyMs when late nearby arrives before fade-out finishes', () => {
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
    notifyStartupMeta([])
    notifyStartupItem('stop', '301341', false)
    completeStartupColdBatch({ ok: true, gpsStillLocating: true })

    vi.advanceTimersByTime(500)
    notifyStartupLateNearbyReady(2)

    const combined = getStartupStatusSnapshot()
    expect(combined.phase).toBe('late-nearby')
    expect(combined.lateNearbyCombined).toBe(true)
    expect(combined.readyMs).toBe(1421)
    expect(combined.fading).toBe(false)

    // Hold timer reset to full 3s
    vi.advanceTimersByTime(2_900)
    expect(getStartupStatusSnapshot().phase).toBe('late-nearby')
    expect(getStartupStatusSnapshot().fading).toBe(false)
    vi.advanceTimersByTime(500)
    expect(getStartupStatusSnapshot().phase).toBe('done')
    expect(getStartupStatusSnapshot().lateNearbyCombined).toBe(false)
  })

  it('records gov cooldown, partial timeouts, and complete failures accurately', () => {
    registerStartupColdBatches({ stopCodes: ['301341', '301342'], batchCount: 1 })
    notifyStartupGovSlow()
    notifyStartupMeta([])
    notifyStartupItem('stop', '301341', false)
    completeStartupColdBatch({ ok: true, timedOut: 1 })

    const partial = getStartupStatusSnapshot()
    expect(partial.phase).toBe('partial')
    expect(partial.govSlow).toBe(true)
    expect(partial.delayedCount).toBe(1)
    expect(partial.tone).toBe('amber')

    resetStartupTraceForTests({ initialHome: true })
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
    notifyStartupDegraded('busy')
    expect(getStartupStatusSnapshot().phase).toBe('busy')
    completeStartupColdBatch({ ok: false, degradedReason: 'busy' })
    expect(getStartupStatusSnapshot().phase).toBe('busy')
    expect(getStartupStatusSnapshot().tone).toBe('amber')
    expect(isStartupAwaitingLateNearby()).toBe(false)

    resetStartupTraceForTests({ initialHome: true })
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
    completeStartupColdBatch({ ok: false })
    expect(getStartupStatusSnapshot().phase).toBe('failed')
    expect(getStartupStatusSnapshot().tone).toBe('error')
    expect(isStartupAwaitingLateNearby()).toBe(false)

    resetStartupTraceForTests({ initialHome: true })
    registerStartupColdBatches({ stopCodes: ['301341', '301342'], batchCount: 1 })
    notifyStartupItem('stop', '301341', false)
    completeStartupColdBatch({ ok: true, timedOut: 1, degradedReason: 'truncated' })
    expect(getStartupStatusSnapshot().phase).toBe('truncated')
    expect(getStartupStatusSnapshot().tone).toBe('amber')

    resetStartupTraceForTests({ initialHome: true })
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
    completeStartupColdBatch({ ok: true, fallbackToLegacy: true, degradedReason: 'fallback-legacy' })
    expect(getStartupStatusSnapshot().phase).toBe('fallback-legacy')
    expect(getStartupStatusSnapshot().tone).toBe('amber')

    // Multi-batch: earlier degraded batch is preserved even when the final batch succeeds
    resetStartupTraceForTests({ initialHome: true })
    registerStartupColdBatches({ stopCodes: ['301341', '301342'], batchCount: 2 })
    notifyStartupItem('stop', '301341', false)
    completeStartupColdBatch({ ok: false, degradedReason: 'busy' })
    expect(isStartupColdBootActive()).toBe(true)
    notifyStartupItem('stop', '301342', false)
    completeStartupColdBatch({ ok: true })
    expect(getStartupStatusSnapshot().phase).toBe('busy')
    expect(getStartupStatusSnapshot().tone).toBe('amber')
  })

  it('recovers cleanly from StrictMode cancel on Home and dismisses when leaving Home mid-boot', () => {
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
    cancelStartupColdBatch()
    expect(isStartupColdBootActive()).toBe(true)

    // StrictMode remount registers fresh batch and finishes cleanly
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
    notifyStartupMeta([])
    notifyStartupItem('stop', '301341', false)
    completeStartupColdBatch({ ok: true, gpsStillLocating: false })
    expect(getStartupStatusSnapshot().phase).toBe('ready')

    // Mid-boot dismiss prevents stuck bar on SPA back-nav
    resetStartupTraceForTests({ initialHome: true })
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
    dismissStartupColdBoot()
    expect(isStartupColdBootActive()).toBe(false)
    expect(getStartupStatusSnapshot().phase).toBe('done')
  })

  it('stays disabled when initial cold boot started on a non-Home deep link', () => {
    resetStartupTraceForTests({ initialHome: false })
    expect(isStartupColdBootActive()).toBe(false)
    expect(getStartupStatusSnapshot().phase).toBe('done')
    expect(registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })).toBe(false)
  })

  it('records zero spans and keeps phase=done when Developer Diagnostics Mode is disabled, while still settling onStartupSettled (Madde 19)', () => {
    resetStartupTraceForTests({ initialHome: true, enabled: false })
    const perfMarkSpy = vi.spyOn(performance, 'mark')

    expect(getStartupStatusSnapshot().phase).toBe('done')
    expect(markStartupSpan('boot:test')).toBe(0)
    expect(perfMarkSpy).not.toHaveBeenCalled()

    const settled = vi.fn()
    const unsub = onStartupSettled(settled, 4_000)

    expect(registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })).toBe(true)
    notifyStartupGovSlow()
    notifyStartupMeta(['301342'])
    notifyStartupItem('stop', '301341', false)
    notifyStartupDegraded('busy')
    notifyStartupSwUpdating()
    expect(getStartupStatusSnapshot().phase).toBe('done')
    expect(getStartupTraceReport().spans).toHaveLength(0)
    expect(settled).not.toHaveBeenCalled()

    completeStartupColdBatch({ ok: true, gpsStillLocating: true })
    expect(settled).toHaveBeenCalledTimes(1)
    expect(getStartupStatusSnapshot().phase).toBe('done')
    expect(getStartupTraceReport().spans).toHaveLength(0)

    notifyStartupLateNearbyReady(2)
    expect(getStartupStatusSnapshot().phase).toBe('done')
    expect(getStartupTraceReport().spans).toHaveLength(0)
    unsub()
  })

  it('still fires onStartupSettled exactly once when Developer Diagnostics Mode is toggled off mid-flight', () => {
    resetStartupTraceForTests({ initialHome: true, enabled: true })
    const settled = vi.fn()
    const unsub = onStartupSettled(settled, 4_000)

    expect(registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })).toBe(true)
    notifyStartupMeta([])
    notifyStartupItem('stop', '301341', false)
    expect(settled).not.toHaveBeenCalled()

    // Toggle dev diagnostics off mid-flight during active cold-start batch
    setDevDiagnosticsEnabled(false)
    expect(getStartupStatusSnapshot().phase).toBe('done')
    expect(getStartupTraceReport().spans).toHaveLength(0)
    expect(settled).not.toHaveBeenCalled()

    // Batch completes -> onStartupSettled must fire exactly once
    completeStartupColdBatch({ ok: true })
    expect(settled).toHaveBeenCalledTimes(1)

    // Subsequent calls/timers must not fire it a second time
    vi.advanceTimersByTime(5_000)
    expect(settled).toHaveBeenCalledTimes(1)
    unsub()
  })
})
