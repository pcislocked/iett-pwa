import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import StartupStatusBar from '../StartupStatusBar'
import {
  completeStartupColdBatch,
  notifyStartupDegraded,
  notifyStartupGovSlow,
  notifyStartupItem,
  notifyStartupLateNearbyReady,
  notifyStartupMeta,
  notifyStartupSwUpdating,
  registerStartupColdBatches,
  resetStartupTraceForTests,
  setDevDiagnosticsEnabled,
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
    expect(bar).toHaveClass('absolute', 'top-1', 'pointer-events-none')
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

  it('preserves readyMs in combined label and extends hold timer when late nearby arrives before done', () => {
    render(<StartupStatusBar />)

    act(() => {
      registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
      notifyStartupMeta([])
      notifyStartupItem('stop', '301341', false)
      completeStartupColdBatch({ ok: true, gpsStillLocating: true })
    })
    expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'ready')
    expect(screen.getByText(/2\.183s/)).toBeInTheDocument()

    // GPS settles 300ms later while the ready banner is still visible
    act(() => {
      vi.advanceTimersByTime(300)
      notifyStartupLateNearbyReady(2)
    })

    const combinedBar = screen.getByTestId('startup-status-bar')
    expect(combinedBar).toHaveAttribute('data-phase', 'late-nearby')
    expect(combinedBar.textContent).toContain('2.183s')
    expect(combinedBar.textContent).toContain('yakın duraklar eklendi')

    // Hold timer was cleanly extended by 3s from late-nearby arrival (not cut short at original 3s)
    act(() => {
      vi.advanceTimersByTime(2_800)
    })
    expect(screen.getByTestId('startup-status-bar')).toHaveClass('opacity-100')

    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(screen.getByTestId('startup-status-bar')).toHaveClass('opacity-0')

    act(() => {
      vi.advanceTimersByTime(350)
    })
    expect(screen.queryByTestId('startup-status-bar')).not.toBeInTheDocument()
  })

  it('renders nothing when Developer Diagnostics Mode is disabled (Madde 19)', () => {
    resetStartupTraceForTests({ initialHome: true, enabled: false })
    render(<StartupStatusBar />)
    expect(screen.queryByTestId('startup-status-bar')).toBeNull()

    act(() => {
      registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
      notifyStartupMeta([])
      notifyStartupItem('stop', '301341', false)
      completeStartupColdBatch({ ok: true })
    })
    expect(screen.queryByTestId('startup-status-bar')).toBeNull()
  })

  it('renders offline, connecting, degraded, sw-updating, and streaming sub-states with tones', () => {
    const origOnLine = Object.getOwnPropertyDescriptor(navigator, 'onLine')
    try {
      // Offline on boot
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
      resetStartupTraceForTests({ initialHome: true })
      const { rerender } = render(<StartupStatusBar />)
      expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'offline')
      expect(screen.getByText(/çevrimdışı/i)).toHaveClass('text-amber-600/90')

      // Back online: connecting -> degraded states
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
      act(() => {
        resetStartupTraceForTests({ initialHome: true })
      })
      rerender(<StartupStatusBar />)

      act(() => {
        registerStartupColdBatches({ batchCount: 1 })
      })
      expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'connecting')
      expect(screen.getByText(/sunucuya bağlanıyor/i)).toBeInTheDocument()

      // Streaming with zero tracked items falls back to connecting label
      act(() => {
        notifyStartupMeta([])
      })
      expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'streaming')
      expect(screen.getByText(/sunucuya bağlanıyor/i)).toBeInTheDocument()

      // Degraded truncated with total === 0
      act(() => {
        notifyStartupDegraded('truncated')
      })
      expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'truncated')
      expect(screen.getByText(/akış kesildi/i)).toBeInTheDocument()

      act(() => {
        notifyStartupDegraded('busy')
      })
      expect(screen.getByText(/sunucu yoğun/i)).toHaveClass('text-amber-600/90')

      act(() => {
        notifyStartupDegraded('rate-limited')
      })
      expect(screen.getByText(/hız sınırı/i)).toHaveClass('text-amber-600/90')

      act(() => {
        notifyStartupDegraded('fallback-bundle')
      })
      expect(screen.getByText(/klasik mod/i)).toBeInTheDocument()

      act(() => {
        notifyStartupDegraded('fallback-legacy')
      })
      expect(screen.getByText(/eski sunucu modu/i)).toBeInTheDocument()

      act(() => {
        notifyStartupSwUpdating()
      })
      expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'sw-updating')
      expect(screen.getByText(/yeni sürüm uygulanıyor/i)).toBeInTheDocument()
    } finally {
      if (origOnLine) {
        Object.defineProperty(navigator, 'onLine', origOnLine)
      } else {
        Reflect.deleteProperty(navigator, 'onLine')
      }
    }
  })

  it('renders routes-only, mixed items, govSlow prefix, truncated progress, partial, failed, and govSlow ready', () => {
    // 1. Routes-only streaming + truncated with total > 0
    render(<StartupStatusBar />)
    act(() => {
      registerStartupColdBatches({ routeCodes: ['500T', '19F'], batchCount: 1 })
      notifyStartupMeta([])
      notifyStartupItem('route', '500T', false)
    })
    expect(screen.getByText(/hat bekleniyor \(1\/2\)/i)).toBeInTheDocument()

    act(() => {
      notifyStartupDegraded('truncated')
    })
    expect(screen.getByText(/akış kesildi.*\(1\/2\)/i)).toBeInTheDocument()

    // 2. Mixed stops + routes with govSlow prefix -> ready govSlow
    act(() => {
      resetStartupTraceForTests({ initialHome: true })
      registerStartupColdBatches({ stopCodes: ['301341'], routeCodes: ['500T'], batchCount: 1 })
      notifyStartupGovSlow()
      notifyStartupMeta([])
      notifyStartupItem('stop', '301341', false)
    })
    expect(screen.getByText(/iett yavaş.*yükleniyor \(1\/2\)/i)).toHaveClass('text-amber-600/90')

    act(() => {
      notifyStartupItem('route', '500T', false)
      completeStartupColdBatch({ ok: true, gpsStillLocating: false })
    })
    expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'ready')
    expect(screen.getByText(/hazır · iett yavaş \(2\.183s\)/i)).toBeInTheDocument()

    // 3. Partial ready (timed out items)
    act(() => {
      resetStartupTraceForTests({ initialHome: true })
      registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
      notifyStartupItem('stop', '301341', false)
      completeStartupColdBatch({ ok: true, timedOut: 2 })
    })
    expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'partial')
    expect(screen.getByText(/kısmi hazır · 2 öğe gecikti \(2\.183s\)/i)).toHaveClass('text-amber-600/90')

    // 4. Complete failure -> error tone (red)
    act(() => {
      resetStartupTraceForTests({ initialHome: true })
      registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
      completeStartupColdBatch({ ok: false })
    })
    expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'failed')
    expect(screen.getByText(/sunucuya erişilemedi \(2\.183s\)/i)).toHaveClass('text-red-500/90')
  })

  it('hides immediately when devDiagnostics is toggled off and auto-hides cleanly under prefers-reduced-motion', () => {
    const matchMediaSpy = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    vi.stubGlobal('matchMedia', matchMediaSpy)

    try {
      render(<StartupStatusBar />)
      expect(screen.getByTestId('startup-status-bar')).toBeInTheDocument()

      act(() => {
        setDevDiagnosticsEnabled(false)
      })
      expect(screen.queryByTestId('startup-status-bar')).toBeNull()

      act(() => {
        resetStartupTraceForTests({ initialHome: true, enabled: true })
        registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })
        notifyStartupItem('stop', '301341', false)
        completeStartupColdBatch({ ok: true })
      })
      expect(screen.getByTestId('startup-status-bar')).toHaveAttribute('data-phase', 'ready')

      act(() => {
        vi.advanceTimersByTime(3_350)
      })
      expect(screen.queryByTestId('startup-status-bar')).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
