import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import StopInfoModal from '../StopInfoModal'
import { api, ApiHttpError } from '@/api/client'

vi.mock('@/api/client', async () => {
  const actual = await vi.importActual<typeof import('@/api/client')>('@/api/client')
  return {
    ...actual,
    api: {
      stops: {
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
        'stops.info': 'Durak Bilgisi',
        'common.close': 'Kapat',
        'stops.district': 'İlçe',
        'stops.physicalStatus': 'Fiziki Durum',
        'stops.smartStatus': 'Akıllı Durak',
        'common.yes': 'Var',
        'common.no': 'Yok',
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

describe('StopInfoModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not render when isOpen is false', () => {
    render(<StopInfoModal dcode="100123" isOpen={false} onClose={vi.fn()} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders dialog with accessibility attributes and fetches stop info', async () => {
    vi.mocked(api.stops.info).mockResolvedValueOnce({
      dcode: '100123',
      ilce: 'Kadıköy',
      fiziki_durum: 'Kapalı Durak',
      akilli_durak: true,
    })

    const onClose = vi.fn()
    render(<StopInfoModal dcode="100123" isOpen={true} onClose={onClose} />)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAttribute('aria-labelledby', 'stop-info-title')

    const closeBtn = screen.getByLabelText('Kapat')
    expect(closeBtn).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByText('Kadıköy')).toBeInTheDocument()
      expect(screen.getByText('Kapalı Durak')).toBeInTheDocument()
      expect(screen.getByText('Var')).toBeInTheDocument()
    })
    expect(api.stops.info).toHaveBeenCalledWith('100123', expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })

  it('closes when Escape key is pressed', () => {
    vi.mocked(api.stops.info).mockReturnValue(new Promise(() => {}))
    const onClose = vi.fn()
    render(<StopInfoModal dcode="100123" isOpen={true} onClose={onClose} />)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('displays cache_info, triggers stop force refresh, and invalidates stop React Query caches', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    vi.mocked(api.stops.info)
      .mockResolvedValueOnce({
        dcode: '100123',
        ilce: 'Kadıköy',
        fiziki_durum: 'Kapalı Durak',
        akilli_durak: true,
        cache_info: {
          cached_at: '2026-12-25T10:00:00Z',
          age_seconds: 180,
          source: 'disk',
          refresh_cooldown_remaining_s: 0,
        },
      })
      .mockResolvedValueOnce({
        dcode: '100123',
        ilce: 'Kadıköy',
        fiziki_durum: 'Kapalı Durak',
        akilli_durak: true,
        cache_info: {
          cached_at: '2026-12-25T10:03:00Z',
          age_seconds: 1,
          source: 'live',
          refresh_cooldown_remaining_s: 3600,
        },
      })

    vi.mocked(api.stops.refreshCache).mockResolvedValueOnce({
      status: 'refreshed',
      cache_info: {
        cached_at: '2026-12-25T10:03:00Z',
        age_seconds: 1,
        source: 'live',
        refresh_cooldown_remaining_s: 3600,
      },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <StopInfoModal dcode="100123" isOpen={true} onClose={vi.fn()} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Önbellek Durumu')).toBeInTheDocument()
    expect(screen.getByText('Disk önbelleği')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Zorla Yenile' }))

    expect(await screen.findByText('✓ Önbellek güncellendi')).toBeInTheDocument()
    expect(api.stops.refreshCache).toHaveBeenCalledWith('100123', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['stopDetail', '100123'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['routesAtStop', '100123'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['arrivals', '100123'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['home-bundle-v2-state'] })
  })

  it('aborts in-flight stop force refresh when modal closes', async () => {
    let capturedSignal: AbortSignal | null | undefined
    vi.mocked(api.stops.info).mockResolvedValueOnce({
      dcode: '100123',
      ilce: 'Kadıköy',
      fiziki_durum: 'Kapalı Durak',
      akilli_durak: true,
      cache_info: {
        cached_at: '2026-12-25T10:00:00Z',
        age_seconds: 60,
        source: 'disk',
        refresh_cooldown_remaining_s: 0,
      },
    })
    vi.mocked(api.stops.refreshCache).mockImplementationOnce((_code, opts) => {
      capturedSignal = opts?.signal
      return new Promise(() => {})
    })

    const { rerender } = render(<StopInfoModal dcode="100123" isOpen={true} onClose={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Zorla Yenile' }))
    expect(capturedSignal?.aborted).toBe(false)

    rerender(<StopInfoModal dcode="100123" isOpen={false} onClose={vi.fn()} />)
    expect(capturedSignal?.aborted).toBe(true)
  })

  it('extracts Retry-After header on HTTP 429 stop force refresh', async () => {
    vi.mocked(api.stops.info).mockResolvedValueOnce({
      dcode: '100123',
      ilce: 'Kadıköy',
      fiziki_durum: 'Kapalı Durak',
      akilli_durak: true,
      cache_info: {
        cached_at: '2026-12-25T10:00:00Z',
        age_seconds: 45,
        source: 'live',
        refresh_cooldown_remaining_s: 0,
      },
    })
    vi.mocked(api.stops.refreshCache).mockRejectedValueOnce(
      new ApiHttpError(
        '/v1/stops/100123/cache/refresh',
        429,
        'Rate limit',
        new Headers({ 'Retry-After': '42' }),
      ),
    )

    render(<StopInfoModal dcode="100123" isOpen={true} onClose={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Zorla Yenile' }))

    expect(await screen.findByText(/Yenileme sınırına ulaşıldı \(42s sonra deneyin\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Yenileme kilidi \(42s\)/ })).toBeDisabled()
  })
})
