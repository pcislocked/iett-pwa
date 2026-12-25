import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import AracBusOverlayPage from '@/pages/AracBusOverlayPage'
import { ApiHttpError } from '@/api/client'

const mocks = vi.hoisted(() => ({
  captcha: vi.fn(),
  createSession: vi.fn(),
  detail: vi.fn(),
  loadAracSession: vi.fn(),
  saveAracSession: vi.fn((session: { sessionId: string; sessionKey: string }, _kapino?: string) => ({
    ...session,
    savedAt: '2026-04-19T00:00:00Z',
  })),
  clearAracSession: vi.fn(),
}))

vi.mock('@/api/aracSession', () => ({
  loadAracSession: mocks.loadAracSession,
  saveAracSession: mocks.saveAracSession,
  clearAracSession: mocks.clearAracSession,
}))

vi.mock('@/api/client', () => {
  class ApiHttpError extends Error {
    status: number
    responseText: string
    path: string

    constructor(path: string, status: number, responseText: string) {
      super(`API ${path} -> HTTP ${status}: ${responseText}`)
      this.name = 'ApiHttpError'
      this.path = path
      this.status = status
      this.responseText = responseText
    }
  }

  return {
    ApiHttpError,
    api: {
      arac: {
        captcha: mocks.captcha,
        createSession: mocks.createSession,
        detail: mocks.detail,
      },
    },
  }
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('AracBusOverlayPage', () => {
  function renderPage(entry = '/arac/bus/C-1753', path = '/arac/bus/:kapino') {
    return render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path={path} element={<AracBusOverlayPage />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('shows manual captcha input first', async () => {
    mocks.loadAracSession.mockReturnValue(null)
    mocks.captcha.mockResolvedValue({
      captchaId: 'cid-1',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: null,
    })

    renderPage()

    await screen.findByRole('heading', { name: /captcha manuel doğrulama/i })
    expect(screen.getByRole('textbox', { name: /captcha cevabı/i })).toBeInTheDocument()
    expect(mocks.captcha).toHaveBeenCalledTimes(1)
  })

  it('renders profile and mission sections when an existing session is valid', async () => {
    mocks.loadAracSession.mockReturnValue({
      sessionId: 'C-1753',
      sessionKey: 'skey-1',
      savedAt: '2026-04-19T00:00:00Z',
    })
    mocks.detail.mockResolvedValue({
      profile: {
        kapino: 'C-1753',
        plate: '34 HO 1753',
        route_code: '14R',
        direction: 'G',
        operator_name: 'İstanbul Halk Ulaşım',
        accessible: true,
        has_usb: true,
        has_wifi: false,
        has_bicycle_rack: false,
        is_air_conditioned: true,
        last_seen: '2026-04-19 00:00:00',
        latitude: 41.01,
        longitude: 29.02,
      },
      missions: {
        kapino: 'C-1753',
        summary: {
          mission_count: 1,
          completed_count: 1,
          pending_count: 0,
          distinct_line_codes: ['14R'],
        },
        missions: [
          {
            line_code: '14R',
            first_stop: 'KADIKÖY',
            departure_time: '21:45',
            state: 'T',
          },
        ],
      },
    })

    renderPage()

    await screen.findByText(/34 HO 1753/i)
    expect(screen.getByRole('heading', { name: /görevler/i })).toBeInTheDocument()
    expect(mocks.detail).toHaveBeenCalledTimes(1)
    expect(mocks.captcha).not.toHaveBeenCalled()
  })

  it('shows warning and avoids session creation when manual submit is empty', async () => {
    mocks.loadAracSession.mockReturnValue(null)
    mocks.captcha.mockResolvedValue({
      captchaId: 'cid-1',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: null,
    })

    renderPage()

    await screen.findByRole('heading', { name: /captcha manuel doğrulama/i })
    fireEvent.click(screen.getByRole('button', { name: /oturumu aç/i }))

    expect(screen.getByText(/Lütfen captcha yanıtını girin\./i)).toBeInTheDocument()
    expect(mocks.createSession).not.toHaveBeenCalled()
  })

  it('warns when captcha id is missing on submit', async () => {
    mocks.loadAracSession.mockReturnValue(null)
    mocks.captcha.mockResolvedValue({
      captchaId: '',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: null,
    })

    renderPage()

    await screen.findByRole('heading', { name: /captcha manuel doğrulama/i })
    fireEvent.change(screen.getByRole('textbox', { name: /captcha cevabı/i }), {
      target: { value: 'abcd' },
    })
    fireEvent.click(screen.getByRole('button', { name: /oturumu aç/i }))

    expect(screen.getByText(/Captcha görseli güncel değil\. Yeni captcha alın\./i)).toBeInTheDocument()
    expect(mocks.createSession).not.toHaveBeenCalled()
  })

  it('submits manual captcha and transitions to ready state', async () => {
    mocks.loadAracSession.mockReturnValue(null)
    mocks.captcha.mockResolvedValue({
      captchaId: 'cid-1',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: null,
    })
    mocks.createSession.mockResolvedValue({
      sessionId: 'C-1753',
      sessionKey: 'skey-1',
    })
    mocks.detail.mockResolvedValue({
      profile: {
        kapino: 'C-1753',
        plate: '34 HO 1753',
        route_code: '14R',
        direction: 'G',
        operator_name: 'İstanbul Halk Ulaşım',
        accessible: true,
        has_usb: true,
        has_wifi: false,
        has_bicycle_rack: false,
        is_air_conditioned: true,
        last_seen: '2026-04-19 00:00:00',
        latitude: 41.01,
        longitude: 29.02,
      },
      missions: {
        kapino: 'C-1753',
        summary: {
          mission_count: 1,
          completed_count: 1,
          pending_count: 0,
          distinct_line_codes: ['14R'],
        },
        missions: [
          {
            line_code: '14R',
            first_stop: 'KADIKÖY',
            departure_time: '21:45',
            state: 'T',
          },
        ],
      },
    })

    renderPage()

    await screen.findByRole('heading', { name: /captcha manuel doğrulama/i })
    fireEvent.change(screen.getByRole('textbox', { name: /captcha cevabı/i }), {
      target: { value: 'abcd' },
    })
    fireEvent.click(screen.getByRole('button', { name: /oturumu aç/i }))

    await screen.findByText(/34 HO 1753/i)
    expect(mocks.createSession).toHaveBeenCalledWith(
      {
        captchaId: 'cid-1',
        captchaAnswer: 'ABCD',
        kapino: 'C-1753',
      },
      { signal: expect.any(AbortSignal) },
    )
    expect(mocks.saveAracSession).toHaveBeenCalledOnce()
    expect(mocks.detail).toHaveBeenCalledOnce()
  })

  it('shows verification warning and refreshes captcha when manual submit fails', async () => {
    mocks.loadAracSession.mockReturnValue(null)
    mocks.captcha.mockResolvedValue({
      captchaId: 'cid-1',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: null,
    })
    mocks.createSession.mockRejectedValue(new Error('Wrong CAPTCHA'))

    renderPage()

    await screen.findByRole('heading', { name: /captcha manuel doğrulama/i })
    fireEvent.change(screen.getByRole('textbox', { name: /captcha cevabı/i }), {
      target: { value: 'abcd' },
    })
    fireEvent.click(screen.getByRole('button', { name: /oturumu aç/i }))

    await screen.findByText(/Captcha doğrulanamadı: wrong captcha/i)
    expect(mocks.createSession).toHaveBeenCalledOnce()
    expect(mocks.captcha).toHaveBeenCalledTimes(2)
  })

  it('refreshes captcha when Yeni Captcha is clicked', async () => {
    mocks.loadAracSession.mockReturnValue(null)
    mocks.captcha.mockResolvedValue({
      captchaId: 'cid-1',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: null,
    })

    renderPage()

    await screen.findByRole('heading', { name: /captcha manuel doğrulama/i })
    fireEvent.click(screen.getByRole('button', { name: /Yeni Captcha/i }))

    expect(mocks.captcha).toHaveBeenCalledTimes(2)
  })

  it('shows reconnect warning when stored session expires and can restart flow', async () => {
    mocks.loadAracSession.mockReturnValue({
      sessionId: 'C-1753',
      sessionKey: 'skey-expired',
      savedAt: '2026-04-19T00:00:00Z',
    })
    mocks.detail.mockRejectedValue(new ApiHttpError('/v1/arac/fleet/C-1753/detail', 401, 'expired'))
    mocks.captcha.mockResolvedValue({
      captchaId: 'cid-1',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: null,
    })

    renderPage()

    await screen.findByText(/oturumu süresi doldu/i)
    await screen.findByRole('heading', { name: /captcha manuel doğrulama/i })
  })

  it('renders mission departure time correctly', async () => {
    mocks.loadAracSession.mockReturnValue({
      sessionId: 'C-1753',
      sessionKey: 'skey-1',
      savedAt: '2026-04-19T00:00:00Z',
    })
    mocks.detail.mockResolvedValue({
      profile: {
        kapino: 'C-1753',
        plate: '34 HO 1753',
        route_code: '14R',
        direction: 'G',
        operator_name: 'İstanbul Halk Ulaşım',
        accessible: true,
        has_usb: true,
        has_wifi: false,
        has_bicycle_rack: false,
        is_air_conditioned: true,
        last_seen: '2026-04-19 00:00:00',
        latitude: 41.01,
        longitude: 29.02,
      },
      missions: {
        kapino: 'C-1753',
        summary: {
          mission_count: 1,
          completed_count: 1,
          pending_count: 0,
          distinct_line_codes: ['14R'],
        },
        missions: [
          {
            line_code: '14R',
            first_stop: 'KADIKÖY',
            departure_time: '21:45',
            state: 'T',
          },
        ],
      },
    })

    renderPage()

    await screen.findByRole('heading', { name: /görevler/i })
    expect(screen.getByText('21:45')).toBeInTheDocument()
  })

  it('shows fatal error when kapino param is missing', async () => {
    renderPage('/arac/bus', '/arac/bus')
    await screen.findByText(/Kapı kodu bulunamadı/i)
  })

  it('completes flow cleanly under React StrictMode remounts', async () => {
    mocks.loadAracSession.mockReturnValue(null)
    mocks.captcha.mockResolvedValue({
      captchaId: 'cid-strict',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: null,
    })

    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/arac/bus/C-1753']}>
          <Routes>
            <Route path="/arac/bus/:kapino" element={<AracBusOverlayPage />} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    )

    await screen.findByRole('heading', { name: /captcha manuel doğrulama/i })
  })

  it('aborts auto-OCR retries immediately on HTTP 404 without fetching a new captcha', async () => {
    mocks.loadAracSession.mockReturnValue(null)
    mocks.captcha.mockResolvedValue({
      captchaId: 'cid-404',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: '1234',
    })
    mocks.createSession.mockRejectedValue(
      new ApiHttpError('/v1/arac/session/create', 404, 'Vehicle not found'),
    )

    renderPage('/arac/bus/A-4022')

    expect(await screen.findByRole('heading', { name: 'Araç Bulunamadı' })).toBeInTheDocument()
    expect(
      screen.getByText(/Bu kapı numarasına ait kayıtlı bir araç bulunamadı \(A-4022\)/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kapı No Sorgulamaya Dön' })).toBeInTheDocument()
    expect(mocks.captcha).toHaveBeenCalledTimes(1)
    expect(mocks.createSession).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('heading', { name: /captcha manuel doğrulama/i })).toBeNull()
  })

  it('shows terminal Vehicle Not Found card on manual captcha HTTP 404 without refreshing captcha', async () => {
    mocks.loadAracSession.mockReturnValue(null)
    mocks.captcha.mockResolvedValue({
      captchaId: 'cid-manual-404',
      captchaImageBase64: 'AAAA',
      suggestedAnswer: null,
    })
    mocks.createSession.mockRejectedValue(
      new ApiHttpError('/v1/arac/session/create', 404, 'Vehicle not found'),
    )

    renderPage('/arac/bus/A-4022')

    await screen.findByRole('heading', { name: /captcha manuel doğrulama/i })
    fireEvent.change(screen.getByRole('textbox', { name: /captcha cevabı/i }), {
      target: { value: 'ABCD' },
    })
    fireEvent.click(screen.getByRole('button', { name: /oturumu aç/i }))

    expect(await screen.findByRole('heading', { name: 'Araç Bulunamadı' })).toBeInTheDocument()
    expect(
      screen.getByText(/Bu kapı numarasına ait kayıtlı bir araç bulunamadı \(A-4022\)/),
    ).toBeInTheDocument()
    expect(mocks.captcha).toHaveBeenCalledTimes(1)
  })

  it('shows terminal Vehicle Not Found card when existing session detail returns HTTP 404', async () => {
    mocks.loadAracSession.mockReturnValue({
      sessionId: 'A-4022',
      sessionKey: 'skey-1',
      savedAt: '2026-04-19T00:00:00Z',
    })
    mocks.detail.mockRejectedValue(
      new ApiHttpError('/v1/arac/fleet/A-4022/detail', 404, 'Vehicle not found'),
    )

    renderPage('/arac/bus/A-4022')

    expect(await screen.findByRole('heading', { name: 'Araç Bulunamadı' })).toBeInTheDocument()
    expect(mocks.captcha).not.toHaveBeenCalled()
    expect(mocks.clearAracSession).toHaveBeenCalledWith('A-4022')
  })

  it('hides header Force Refresh button on load, fades it in after 60s, and hides it again for 60s on click (Madde 26)', async () => {
    vi.useFakeTimers()
    try {
      mocks.loadAracSession.mockReturnValue({
        sessionId: 'C-1753',
        sessionKey: 'skey-1',
        savedAt: '2026-04-19T00:00:00Z',
      })
      mocks.detail.mockResolvedValue({
        profile: {
          kapino: 'C-1753',
          plate: '34 HO 1753',
          route_code: '14R',
          direction: 'G',
          operator_name: 'İstanbul Halk Ulaşım',
          accessible: true,
          has_usb: true,
          has_wifi: false,
          has_bicycle_rack: false,
          is_air_conditioned: true,
          last_seen: '2026-04-19 00:00:00',
          latitude: 41.01,
          longitude: 29.02,
        },
        missions: {
          kapino: 'C-1753',
          summary: { mission_count: 0, completed_count: 0, pending_count: 0, distinct_line_codes: [] },
          missions: [],
        },
      })

      renderPage()
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(screen.getByText(/34 HO 1753/i)).toBeInTheDocument()
      // Initially NOT rendered in DOM
      expect(screen.queryByTestId('arac-force-refresh-btn')).toBeNull()

      // Still hidden at 59.9s
      act(() => {
        vi.advanceTimersByTime(59_900)
      })
      expect(screen.queryByTestId('arac-force-refresh-btn')).toBeNull()

      // Appears with fade-in at 60s
      act(() => {
        vi.advanceTimersByTime(100)
      })
      const refreshBtn = screen.getByTestId('arac-force-refresh-btn')
      expect(refreshBtn).toBeInTheDocument()
      expect(refreshBtn.className).toContain('anim-fade-in')

      // Clicking hides it immediately and triggers a fresh fetch
      await act(async () => {
        fireEvent.click(refreshBtn)
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(screen.queryByTestId('arac-force-refresh-btn')).toBeNull()
      expect(mocks.detail).toHaveBeenCalledTimes(2)

      // Stays hidden until another 60s passes
      act(() => {
        vi.advanceTimersByTime(59_900)
      })
      expect(screen.queryByTestId('arac-force-refresh-btn')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(100)
      })
      expect(screen.getByTestId('arac-force-refresh-btn')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
