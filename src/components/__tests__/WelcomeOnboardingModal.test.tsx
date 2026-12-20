import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import WelcomeOnboardingModal from '../WelcomeOnboardingModal'
import { onboarding } from '../../../public/locales/tr.json'

function openWelcome() {
  const onGrantGps = vi.fn()
  const onUseMockLocation = vi.fn()
  const view = render(
    <WelcomeOnboardingModal onGrantGps={onGrantGps} onUseMockLocation={onUseMockLocation} />,
  )
  return { ...view, onGrantGps, onUseMockLocation }
}

function nextStep() {
  fireEvent.click(screen.getByRole('button', { name: 'Devam Et' }))
}

describe('WelcomeOnboardingModal', () => {
  const originalGeo = Object.getOwnPropertyDescriptor(navigator, 'geolocation')
  const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>()

  beforeEach(() => {
    vi.spyOn(api.fleet, 'meta').mockResolvedValue({ bus_count: 1200, updated_at: null })
    getCurrentPosition.mockReset()
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true, value: { getCurrentPosition },
    })
  })

  afterEach(() => {
    if (originalGeo) Object.defineProperty(navigator, 'geolocation', originalGeo)
    else Reflect.deleteProperty(navigator, 'geolocation')
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([
    [0, onboarding.title, onboarding.subtitle],
    [0.25, onboarding.variant1Title, onboarding.variant1Subtitle],
    [0.5, onboarding.variant2Title, onboarding.variant2Subtitle],
    [0.75, onboarding.variant3Title, onboarding.variant3Subtitle],
  ] as const)('keeps the original heading pair across Back for random=%s', (value, title, subtitle) => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(value)
    const { container } = openWelcome()
    random.mockReturnValue((value + 0.5) % 1)
    const dialog = screen.getByRole('dialog', { name: title })
    expect(container).not.toContainElement(dialog)
    expect(dialog).toHaveClass('max-h-full', 'overflow-y-auto')
    expect(screen.getByRole('heading', { name: title })).toHaveFocus()
    expect(screen.getByText(subtitle)).toBeInTheDocument()
    expect(screen.getByText('Adım 1 / 2')).toBeInTheDocument()
    expect(screen.getByTestId('onboarding-fleet-count')).toHaveTextContent('6.957')
    expect(screen.queryByTestId('onboarding-gps-btn')).toBeNull()
    dialog.scrollTop = 300
    nextStep()
    expect(dialog.scrollTop).toBe(0)
    expect(screen.getByText('Adım 2 / 2')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: onboarding.locationStepTitle })).toHaveFocus()
    fireEvent.click(screen.getByTestId('onboarding-back-btn'))
    expect(screen.getByRole('heading', { name: title })).toHaveFocus()
    expect(screen.getByText(subtitle)).toBeInTheDocument()
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('updates the count from fleet metadata and aborts on unmount', async () => {
    vi.mocked(api.fleet.meta).mockResolvedValue({ bus_count: 7215, updated_at: null })
    const { unmount } = openWelcome()
    expect(await screen.findByText('7.215 otobüs elinizin altında')).toBeInTheDocument()
    const signal = vi.mocked(api.fleet.meta).mock.calls[0][0]?.signal
    unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('allows keyboard navigation and a direct GPS-free choice even offline', () => {
    vi.mocked(api.fleet.meta).mockRejectedValue(new Error('offline'))
    const { onGrantGps, onUseMockLocation } = openWelcome()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(screen.getByTestId('onboarding-continue-btn')).toHaveFocus()
    nextStep()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(screen.getByRole('link')).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onUseMockLocation).not.toHaveBeenCalled()
    nextStep()
    fireEvent.click(screen.getByRole('button', { name: onboarding.continueWithoutGps }))
    expect(onUseMockLocation).toHaveBeenCalledOnce()
    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(onGrantGps).not.toHaveBeenCalled()
  })

  it('handles denial and allows an explicit retry', () => {
    const { onGrantGps } = openWelcome()
    nextStep()
    const button = screen.getByRole('button', { name: onboarding.useMyLocation })
    fireEvent.click(button)
    expect(button).toBeDisabled()
    act(() => getCurrentPosition.mock.calls[0][1]?.({ code: 1 } as GeolocationPositionError))
    expect(screen.getByRole('status')).toHaveTextContent(onboarding.gpsDeniedNote)
    expect(onGrantGps).not.toHaveBeenCalled()
    fireEvent.click(button)
    act(() => getCurrentPosition.mock.calls[1][0]({} as GeolocationPosition))
    expect(onGrantGps).toHaveBeenCalledOnce()
  })

  it('keeps the GPS-free choice available when a grant cannot be saved', () => {
    const { onGrantGps, onUseMockLocation } = openWelcome()
    onGrantGps.mockReturnValue(false)
    nextStep()
    fireEvent.click(screen.getByTestId('onboarding-gps-btn'))
    act(() => getCurrentPosition.mock.calls[0][0]({} as GeolocationPosition))
    expect(screen.getByRole('alert')).toHaveTextContent('kaydedilemedi')
    fireEvent.click(screen.getByTestId('onboarding-mock-btn'))
    expect(onUseMockLocation).toHaveBeenCalledOnce()
  })

  it('ignores late GPS callbacks after Back, missing native response and unmount', () => {
    vi.useFakeTimers()
    const { onGrantGps, unmount } = openWelcome()
    nextStep()
    fireEvent.click(screen.getByTestId('onboarding-gps-btn'))
    fireEvent.click(screen.getByTestId('onboarding-back-btn'))
    nextStep()
    fireEvent.click(screen.getByTestId('onboarding-gps-btn'))
    act(() => getCurrentPosition.mock.calls[0][0]({} as GeolocationPosition))
    expect(screen.getByTestId('onboarding-gps-btn')).toBeDisabled()
    act(() => vi.advanceTimersByTime(12000))
    expect(screen.getByRole('status')).toHaveTextContent(onboarding.gpsUnavailableNote)
    expect(screen.getByTestId('onboarding-mock-btn')).toBeEnabled()
    act(() => getCurrentPosition.mock.calls[1][0]({} as GeolocationPosition))
    fireEvent.click(screen.getByTestId('onboarding-gps-btn'))
    unmount()
    getCurrentPosition.mock.calls[2][0]({} as GeolocationPosition)
    expect(onGrantGps).not.toHaveBeenCalled()
  })
})
