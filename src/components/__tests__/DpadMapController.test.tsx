import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DpadMapController } from '../DpadMapController'
import { useDpadNavigation } from '@/hooks/useDpadNavigation'

const map = vi.hoisted(() => ({
  panBy: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn(), on: vi.fn(), off: vi.fn(),
  getCenter: () => ({ lat: 41, lng: 29 }),
  getBounds: () => ({ contains: ([lat]: number[]) => lat >= 41 && lat <= 42 }),
  latLngToContainerPoint: () => ({ x: 90, y: 120 }),
}))
vi.mock('react-leaflet', () => ({ useMap: () => map }))

function press(...keys: string[]) {
  for (const key of keys) fireEvent.keyDown(document.activeElement!, { key })
}

describe('D-pad map', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('pans only after entry, zooms without +/- keys and consumes hardware Back', () => {
    const back = vi.fn()
    const pick = vi.fn()
    function Host() {
      useDpadNavigation({ onBack: back })
      return <div className="leaflet-container"><DpadMapController onPickCenter={pick} /></div>
    }
    render(<Host />)
    const button = screen.getByRole('button', { name: 'Haritaya gir' })
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(5, 5, 100, 25))
    press('ArrowDown')
    expect(button).toHaveFocus()
    expect(map.panBy).not.toHaveBeenCalled()
    press('Enter', 'ArrowUp', 'Enter', 'ArrowRight', 'Enter')
    expect(map.panBy).toHaveBeenCalledWith([0, -64], { animate: false })
    expect(map.zoomIn).toHaveBeenCalledOnce()
    press('BrowserBack')
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-pressed', 'false')
    expect(back).not.toHaveBeenCalled()
    expect(pick).not.toHaveBeenCalled()
    press('Enter', 'Enter', 'Enter')
    expect(pick).toHaveBeenCalledWith(41, 29)
    press('Escape')
    expect(back).toHaveBeenCalledOnce()
  })

  it('cycles visible stops and buses, rechecking live positions before selection', () => {
    const onStop = vi.fn()
    const onBus = vi.fn()
    const stops = [
      { latitude: 39, longitude: 29, stop_name: 'Outside', stop_code: '1' },
      { latitude: 41, longitude: 29, stop_name: 'Kadıköy', stop_code: '2' },
    ]
    const view = (latitude: number) => <DpadMapController stops={stops} onStop={onStop}
      buses={[{ latitude, longitude: 29, kapino: 'C-321', route_code: '15' }]} onBus={onBus} />
    const { rerender, unmount } = render(view(41))
    const button = screen.getByRole('button')
    button.focus()
    press('Enter', 'Enter', 'Enter')
    expect(button).toHaveTextContent('Kadıköy')
    press('ArrowRight')
    expect(button).toHaveTextContent('C-321')
    rerender(view(40))
    press('Enter')
    expect(onBus).not.toHaveBeenCalled()
    press('Enter', 'Enter', 'Enter')
    expect(onStop).toHaveBeenCalledWith('2')
    rerender(view(41))
    press('Enter', 'Enter', 'Enter', 'ArrowLeft', 'Enter')
    expect(onBus).toHaveBeenCalledWith('C-321')
    unmount()
    expect(map.off).toHaveBeenCalledWith('moveend zoomend resize', expect.any(Function))
  })

  it('accepts shifted zoom keys on keyboard layouts without a numpad', () => {
    function Host() {
      return <div className="leaflet-container"><DpadMapController /></div>
    }
    render(<Host />)
    const button = screen.getByRole('button', { name: 'Haritaya gir' })
    button.focus()
    press('Enter', 'Enter')
    fireEvent.keyDown(button, { key: '+', shiftKey: true })
    fireEvent.keyDown(button, { key: '_', shiftKey: true })
    expect(map.zoomIn).toHaveBeenCalled()
    expect(map.zoomOut).toHaveBeenCalled()
  })
})
