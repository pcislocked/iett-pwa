import { useEffect, useState, type KeyboardEvent } from 'react'
import { useMap } from 'react-leaflet'
import { useTranslation } from 'react-i18next'
import type { BusPosition, NearbyStop } from '@/api/client'

type Position = { latitude: number; longitude: number }
type Stop = Pick<NearbyStop, 'stop_code' | 'stop_name'> & Position
type Bus = Pick<BusPosition, 'kapino' | 'route_code'> & Position
type Props = {
  stops?: Stop[]
  buses?: Bus[]
  onStop?: (code: string) => void
  onBus?: (kapino: string) => void
  onPickCenter?: (lat: number, lon: number) => void
}

type Pin = Position & { id: string; label: string; select: () => void }
const arrows: Record<string, [number, number]> = {
  ArrowUp: [0, -64], ArrowDown: [0, 64], ArrowLeft: [-64, 0], ArrowRight: [64, 0],
}
const backKeys = new Set(['Escape', 'Backspace', 'GoBack', 'BrowserBack', 'XF86Back'])

/** One keyboard stop for the whole map. Leaflet markers stay out of spatial navigation. */
export function DpadMapController({ stops, buses, onStop, onBus, onPickCenter }: Props) {
  const { t } = useTranslation()
  const map = useMap()
  const [mode, setMode] = useState<'idle' | 'pan' | 'options' | 'pins'>('idle')
  const [index, setIndex] = useState(0)
  const [pinId, setPinId] = useState('')
  const [, updateViewport] = useState(0)
  const active = mode !== 'idle'

  useEffect(() => {
    if (mode !== 'pins') return
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => updateViewport(n => n + 1), 100)
    }
    map.on('moveend zoomend resize', refresh)
    return () => {
      clearTimeout(timer)
      map.off('moveend zoomend resize', refresh)
    }
  }, [map, mode])

  // Resolve only on demand. An update may move a bus out of view or remove it entirely.
  function visiblePins() {
    const bounds = map.getBounds()
    const inside = (p: Position) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude) &&
      bounds.contains([p.latitude, p.longitude])
    const pins: Pin[] = []
    if (onStop) for (const s of stops ?? []) {
      if (inside(s)) pins.push({ latitude: s.latitude, longitude: s.longitude, id: 's' + s.stop_code, label: s.stop_name, select: () => onStop(s.stop_code) })
    }
    if (onBus) for (const b of buses ?? []) {
      if (inside(b)) pins.push({ latitude: b.latitude, longitude: b.longitude, id: 'b' + b.kapino, label: [b.route_code, b.kapino].filter(Boolean).join(' · '), select: () => onBus(b.kapino) })
    }
    return pins
  }

  function cycle(delta: number) {
    const pins = visiblePins()
    const i = pins.findIndex(p => p.id === pinId)
    const next = i < 0 ? (delta > 0 ? 0 : pins.length - 1) : (i + delta + pins.length) % pins.length
    setPinId(pins[next]?.id ?? '')
    setMode('pins')
  }

  function leave() {
    setMode('idle')
    setPinId('')
  }

  const options = [
    ...(onPickCenter ? [{ text: t('map.chooseCenter'), run: () => {
      const { lat, lng } = map.getCenter()
      leave()
      onPickCenter(lat, lng)
    } }] : [{ text: t('map.browsePins'), run: () => cycle(1) }]),
    { text: t('map.zoomIn'), run: () => map.zoomIn() },
    { text: t('map.zoomOut'), run: () => map.zoomOut() },
    { text: t('map.move'), run: () => setMode('pan') },
    { text: t('common.back'), run: leave },
  ]

  function activate() {
    if (mode === 'idle') setMode('pan')
    else if (mode === 'pan') {
      setIndex(0)
      setMode('options')
    } else if (mode === 'options') options[index].run()
    else {
      const selected = visiblePins().find(p => p.id === pinId)
      if (selected) {
        leave()
        selected.select()
      } else setMode('pan')
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const delta = arrows[e.key]
    if (e.key === 'Enter' || e.key === ' ') {
      if (!e.repeat) activate()
    } else if (!active) return
    else if (backKeys.has(e.key)) leave()
    else if (e.key === '+' || e.key === '=') map.zoomIn()
    else if (e.key === '-' || e.key === '_') map.zoomOut()
    else if (delta) {
      const dir = delta[0] + delta[1] > 0 ? 1 : -1
      if (mode === 'pan') map.panBy(delta, { animate: false })
      if (mode === 'options') setIndex(i => (i + dir + options.length) % options.length)
      if (mode === 'pins') cycle(dir)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  const pin = mode === 'pins' ? visiblePins().find(p => p.id === pinId) : undefined
  const point = pin && map.latLngToContainerPoint([pin.latitude, pin.longitude])
  const label = mode === 'idle' ? t('map.enter') : mode === 'pan' ? t('map.panHint')
    : mode === 'options' ? options[index].text : pin?.label ?? t('map.noPins')

  return (
    <>
      <button
        type="button"
        data-dpad-map-entry="true"
        data-dpad-ignore={active || undefined}
        data-dpad-escape-trap={active || undefined}
        aria-pressed={active}
        onKeyDown={onKeyDown}
        onBlur={leave}
        onClick={activate}
        className="absolute z-[1001] top-1 left-1/2 -translate-x-1/2 max-w-[85%] px-3 py-1.5 rounded-lg text-sm font-semibold shadow-md bg-surface-card text-text-primary pointer-events-none opacity-0 focus:opacity-100 focus:ring-2 focus:ring-brand-400"
      >
        <span aria-live="polite" className="block truncate">{mode === 'pins' || mode === 'options' ? '‹ ' + label + ' ›' : label}</span>
      </button>
      {(point || (active && onPickCenter)) && (
        <span aria-hidden="true" className="absolute z-[999] pointer-events-none size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-yellow-400 ring-2 ring-black"
          style={{ left: point?.x ?? '50%', top: point?.y ?? '50%' }} />
      )}
    </>
  )
}
