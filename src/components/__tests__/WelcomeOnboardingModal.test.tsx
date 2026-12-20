import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { InstallPromptContext, useInstallPrompt } from '@/hooks/useInstallPrompt'
import WelcomeOnboardingModal from '../WelcomeOnboardingModal'
import { nearby, onboarding } from '../../../public/locales/tr.json'

function InstallHost({ open = true, kiosk = false }) {
  const install = useInstallPrompt(!kiosk)
  return (
    <InstallPromptContext.Provider value={install}>
      {open && <WelcomeOnboardingModal onGrantGps={vi.fn()} onUseMockLocation={vi.fn()} />}
    </InstallPromptContext.Provider>
  )
}

function offerInstall() {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn().mockResolvedValue(undefined),
  })
  fireEvent(window, event)
  return event
}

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
    vi.unstubAllGlobals()
  })

  it('keeps an earlier install offer for the first card and uses it just once', () => {
    const { rerender } = render(<InstallHost open={false} />)
    const event = offerInstall()
    expect(event.defaultPrevented).toBe(true)
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<InstallHost />)
    const install = screen.getByRole('button', { name: 'Öyle yapalım o zaman' })
    expect(screen.getByText(onboarding.featurePwaDesc).nextElementSibling).toBe(install)
    fireEvent.click(install)
    expect(event.prompt).toHaveBeenCalledOnce()
    fireEvent.click(install)
    expect(event.prompt).toHaveBeenCalledOnce()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.getByText('Adım 1 / 2')).toBeInTheDocument()
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('shows installation help on HTTP without a browser offer', () => {
    vi.stubGlobal('isSecureContext', false)
    render(<InstallHost />)
    fireEvent.click(screen.getByText(onboarding.installAction))
    expect(screen.getByRole('status')).toHaveTextContent(onboarding.installHttps)
    const event = offerInstall()
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.click(screen.getByText(onboarding.installAction))
    expect(event.prompt).toHaveBeenCalledOnce()
  })

  it('offers installation on step one and clears it on external install', () => {
    render(<InstallHost />)
    expect(screen.getByText(onboarding.installAction)).toBeInTheDocument()
    nextStep()
    offerInstall()
    expect(screen.queryByText(onboarding.installAction)).toBeNull()
    fireEvent.click(screen.getByTestId('onboarding-back-btn'))
    expect(screen.getByText(onboarding.installAction)).toBeInTheDocument()
    fireEvent(window, new Event('appinstalled'))
    expect(screen.queryByText(onboarding.installAction)).toBeNull()
  })

  it('leaves install events alone in kiosk and standalone modes', () => {
    const { rerender } = render(<InstallHost kiosk />)
    expect(offerInstall().defaultPrevented).toBe(false)
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    rerender(<InstallHost />)
    expect(offerInstall().defaultPrevented).toBe(false)
    expect(screen.queryByText(onboarding.installAction)).toBeNull()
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

  it('waits for mock location acknowledgement even offline and supports Back', () => {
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
    expect(screen.getByRole('heading', { name: nearby.mockLocationTitle })).toHaveFocus()
    expect(screen.getByText(nearby.mockLocationDesc)).toBeInTheDocument()
    expect(screen.getByText('Adım 2 / 2')).toBeInTheDocument()
    expect(onUseMockLocation).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('heading', { name: onboarding.locationStepTitle })).toHaveFocus()
    fireEvent.click(screen.getByTestId('onboarding-mock-btn'))
    fireEvent.click(screen.getByRole('button', { name: 'Anladım' }))
    expect(onUseMockLocation).toHaveBeenCalledOnce()
    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(onGrantGps).not.toHaveBeenCalled()
  })

  it('does not silently choose mock location when skipping first-run onboarding', () => {
    const { onUseMockLocation } = openWelcome()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: nearby.mockLocationTitle })).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('onboarding-back-btn'))
    expect(screen.getByText('Adım 1 / 2')).toBeInTheDocument()
    expect(onUseMockLocation).not.toHaveBeenCalled()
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
    fireEvent.click(screen.getByRole('button', { name: 'Anladım' }))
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
