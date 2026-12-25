import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import RouteInfoModal from '../RouteInfoModal'
import { api, ApiHttpError, type CacheRefreshResponse } from '@/api/client'

vi.mock('@/api/client', async () => {
  const actual = await vi.importActual<typeof import('@/api/client')>('@/api/client')
  return {
    ...actual,
    api: {
      routes: {
        info: vi.fn(),
        refreshCache: vi.fn(),
      },
    },
  }
})

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const dict: Record<string, string> = {
        'routes.info': 'Hat Bilgisi',
        'common.close': 'Kapat',
        'common.loading': 'Yükleniyor...',
        'routes.duration': 'Sefer Süresi',
        'common.minutes': 'dk',
        'routes.type': 'Hat Tipi',
        'routes.tariff': 'Tarife',
        'cache.sectionTitle': 'Önbellek Durumu',
        'cache.sourceDisk': 'Disk önbelleği',
        'cache.sourceMemory': 'Bellek önbelleği',
        'cache.sourceLive': 'Canlı kaynak',
        'cache.forceRefresh': 'Zorla Yenile',
        'cache.refreshing': 'Yenileniyor…',
        'cache.refreshedOk': '✓ Önbellek güncellendi',
        'cache.refreshFailed': 'Önbellek şu an yenilenemedi',
      }
      if (key === 'cache.lastFetched') return `Son Çekilme: ${String(opts?.age ?? '')}`
      if (key === 'cache.cooldownActive') return `Yenileme kilidi (${String(opts?.time ?? '')})`
      if (key === 'cache.rateLimited') return `Yenileme sınırına ulaşıldı (${String(opts?.time ?? '')} sonra deneyin)`
      if (key === 'map.minutesAgo') return `${String(opts?.minutes ?? '')} dk önce`
      if (key === 'map.secondsAgo') return `${String(opts?.seconds ?? '')} sn önce`
      return dict[key] || (opts?.defaultValue as string) || key
    },
  }),
}))

describe('RouteInfoModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not render when isOpen is false', () => {
    render(<RouteInfoModal hatKodu="500T" isOpen={false} onClose={vi.fn()} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders dialog with accessibility attributes and fetches route info', async () => {
    vi.mocked(api.routes.info).mockResolvedValueOnce({
      hat_kodu: '500T',
      trip_duration_min: 120,
      hat_tipi: 'Normal',
      tarife: 'Tam',
    })

    const onClose = vi.fn()
    render(<RouteInfoModal hatKodu="500T" isOpen={true} onClose={onClose} />)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAttribute('aria-labelledby', 'route-info-title')

    const closeBtn = screen.getByLabelText('Kapat')
    expect(closeBtn).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByText('120 dk')).toBeInTheDocument()
    })
    expect(api.routes.info).toHaveBeenCalledWith('500T', expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })

  it('closes when Escape key is pressed', () => {
    vi.mocked(api.routes.info).mockReturnValue(new Promise(() => {}))
    const onClose = vi.fn()
    render(<RouteInfoModal hatKodu="500T" isOpen={true} onClose={onClose} />)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('displays cache_info, triggers force refresh, and invalidates route React Query caches', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    vi.mocked(api.routes.info)
      .mockResolvedValueOnce({
        hat_kodu: '500T',
        trip_duration_min: 120,
        hat_tipi: 'Normal',
        tarife: 'Tam',
        cache_info: {
          cached_at: '2026-12-25T10:00:00Z',
          age_seconds: 300,
          source: 'disk',
          refresh_cooldown_remaining_s: 0,
        },
      })
      .mockResolvedValueOnce({
        hat_kodu: '500T',
        trip_duration_min: 125,
        hat_tipi: 'Normal',
        tarife: 'Tam',
        cache_info: {
          cached_at: '2026-12-25T10:05:00Z',
          age_seconds: 1,
          source: 'live',
          refresh_cooldown_remaining_s: 3600,
        },
      })

    vi.mocked(api.routes.refreshCache).mockResolvedValueOnce({
      status: 'refreshed',
      cache_info: {
        cached_at: '2026-12-25T10:05:00Z',
        age_seconds: 1,
        source: 'live',
        refresh_cooldown_remaining_s: 3600,
      },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <RouteInfoModal hatKodu="500T" isOpen={true} onClose={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Önbellek Durumu')).toBeInTheDocument()
    expect(screen.getByText('Disk önbelleği')).toBeInTheDocument()
    expect(screen.getByText('Son Çekilme: 5 dk önce')).toBeInTheDocument()

    const refreshBtn = screen.getByRole('button', { name: 'Zorla Yenile' })
    fireEvent.click(refreshBtn)

    expect(await screen.findByText('✓ Önbellek güncellendi')).toBeInTheDocument()
    expect(api.routes.refreshCache).toHaveBeenCalledWith('500T', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['stops', '500T'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['schedule', '500T'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['metadata', '500T'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['home-bundle-v2-state'] })
    expect(screen.getByRole('button', { name: /Yenileme kilidi/i })).toBeDisabled()
  })

  it('aborts in-flight force refresh and prevents stale state overwrite when hatKodu switches', async () => {
    let capturedSignal: AbortSignal | null | undefined
    let resolve500TRefresh!: (val: CacheRefreshResponse) => void

    vi.mocked(api.routes.info).mockImplementation(async (code) => ({
      hat_kodu: code,
      trip_duration_min: code === '500T' ? 120 : 45,
      hat_tipi: 'Normal',
      tarife: 'Tam',
      cache_info: {
        cached_at: '2026-12-25T10:00:00Z',
        age_seconds: 60,
        source: 'disk',
        refresh_cooldown_remaining_s: 0,
      },
    }))
    vi.mocked(api.routes.refreshCache).mockImplementationOnce((_code, opts) => {
      capturedSignal = opts?.signal
      return new Promise((resolve) => {
        resolve500TRefresh = resolve
      })
    })

    const { rerender } = render(<RouteInfoModal hatKodu="500T" isOpen={true} onClose={vi.fn()} />)
    const refreshBtn = await screen.findByRole('button', { name: 'Zorla Yenile' })
    fireEvent.click(refreshBtn)
    expect(capturedSignal?.aborted).toBe(false)

    // Switch entity while 500T refresh is still pending
    rerender(<RouteInfoModal hatKodu="14M" isOpen={true} onClose={vi.fn()} />)
    expect(capturedSignal?.aborted).toBe(true)
    expect(await screen.findByText('45 dk')).toBeInTheDocument()

    resolve500TRefresh({
      status: 'refreshed',
      cache_info: {
        cached_at: '2026-12-25T10:05:00Z',
        age_seconds: 1,
        source: 'live',
        refresh_cooldown_remaining_s: 3600,
      },
    })
    await waitFor(() => {
      expect(screen.getByText('45 dk')).toBeInTheDocument()
      expect(screen.queryByText('120 dk')).toBeNull()
    })
  })

  it('shows rate-limit countdown when force refresh returns HTTP 429 JSON retry_after_seconds', async () => {
    vi.mocked(api.routes.info).mockResolvedValueOnce({
      hat_kodu: '500T',
      trip_duration_min: 120,
      hat_tipi: 'Normal',
      tarife: 'Tam',
      cache_info: {
        cached_at: '2026-12-25T10:00:00Z',
        age_seconds: 120,
        source: 'memory',
        refresh_cooldown_remaining_s: 0,
      },
    })
    vi.mocked(api.routes.refreshCache).mockRejectedValueOnce(
      new ApiHttpError(
        '/v1/routes/500T/cache/refresh',
        429,
        JSON.stringify({ detail: 'Cooldown active', retry_after_seconds: 125 }),
      ),
    )

    render(<RouteInfoModal hatKodu="500T" isOpen={true} onClose={vi.fn()} />)
    const refreshBtn = await screen.findByRole('button', { name: 'Zorla Yenile' })
    fireEvent.click(refreshBtn)

    expect(await screen.findByText(/Yenileme sınırına ulaşıldı \(2:05 sonra deneyin\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Yenileme kilidi \(2:05\)/ })).toBeDisabled()
  })
})
