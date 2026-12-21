import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import StartupStatusBar from '../StartupStatusBar'
import {
  completeStartupColdBatch,
  notifyStartupGovSlow,
  notifyStartupItem,
  notifyStartupLateNearbyReady,
  notifyStartupMeta,
  registerStartupColdBatches,
  resetStartupTraceForTests,
} from '@/utils/startupTrace'

describe('StartupStatusBar', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(performance, 'now').mockReturnValue(2183)
    resetStartupTraceForTests({ initialHome: true })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('renders top-aligned zero-layout-shift overlay and updates through streaming to ready fade-out', () => {
    render(<StartupStatusBar />)

    const bar = screen.getByTestId('startup-status-bar')
    expect(bar).toHaveClass('absolute', 'top-0.5', 'pointer-events-none')
    expect(bar).toHaveAttribute('data-phase', 'booting')

    act(() => {
      registerStartupColdBatches({ stopCodes: ['301341', '301342'], batchCount: 1 })
      notifyStartupMeta([])
      notifyStartupItem('stop', '301341', false)
    })
    expect(screen.getByText(/1\/2/)).toBeInTheDocument()

    act(() => {
      notifyStartupItem('stop', '301342', false)
      completeStartupColdBatch({ ok: true, gpsStillLocating: false })
    })
    expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'ready')
    expect(screen.getByText(/2\.183s/)).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(3_000)
    })
    expect(screen.getByTestId('startup-status-bar')).toHaveClass('opacity-0')

    act(() => {
      vi.advanceTimersByTime(350)
    })
    expect(screen.queryByTestId('startup-status-bar')).not.toBeInTheDocument()
  })

  it('renders gps delayed ready notice and then late nearby notice without a duration', () => {
    render(<StartupStatusBar />)

    act(() => {
      registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
      notifyStartupGovSlow()
      notifyStartupMeta([])
      notifyStartupItem('stop', '301341', false)
      completeStartupColdBatch({ ok: true, gpsStillLocating: true })
    })
    expect(screen.getByText(/gps/i)).toBeInTheDocument()
    expect(screen.getByText(/2\.183s/)).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(3_400)
    })
    expect(screen.queryByTestId('startup-status-bar')).not.toBeInTheDocument()

    act(() => {
      notifyStartupLateNearbyReady(2)
    })
    const lateBar = screen.getByTestId('startup-status-bar')
    expect(lateBar).toHaveAttribute('data-phase', 'late-nearby')
    expect(lateBar.textContent).not.toMatch(/\d+\.\d+s/)
  })
})
