import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '@/i18n'
import TimestampInfoModal from '@/components/TimestampInfoModal'
import PinnedStopRow from '@/components/PinnedStopRow'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'
import MapDpadControls from '@/components/MapDpadControls'
import SettingsPage from '@/pages/SettingsPage'
import AracQueryPage from '@/pages/AracQueryPage'
import { parseEmbedConfig } from '@/hooks/useKioskMode'
import {
  isUkRoute,
  classifyUkTrip,
  buildUnifiedUkStops,
  formatUkArrivalLabel,
  shouldLockStopForUk,
  UK_TRIP_LABELS,
} from '@/utils/ukRouteRules'
import { nukeAllAppData } from '@/utils/nukeAppData'
import { LAST_SEEN_VERSION_KEY, PREVIOUS_VERSION_KEY } from '@/hooks/useVersionBanner'
import { api } from '@/api/client'
import type L from 'leaflet'

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children?: React.ReactNode }) => <div data-testid="mock-leaflet-map">{children}</div>,
  TileLayer: () => null,
  Marker: () => null,
  Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  CircleMarker: () => null,
  Polyline: () => null,
  useMap: () => ({
    panBy: vi.fn(),
    panTo: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    getCenter: () => ({ lat: 41.02, lng: 29.01 }),
    getBounds: () => ({ contains: () => true }),
    invalidateSize: vi.fn(),
    fitBounds: vi.fn(),
    setView: vi.fn(),
    getZoom: () => 14,
  }),
  useMapEvents: () => null,
}))

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
}

describe('v0.5.1 QA Bugfixes & Features', () => {
  beforeEach(async () => {
    localStorage.clear()
    sessionStorage.clear()
    vi.stubGlobal('__APP_VERSION__', '0.5.0')
    await i18n.changeLanguage('tr')
    vi.restoreAllMocks()
  })

  afterEach(async () => {
    localStorage.clear()
    sessionStorage.clear()
    await i18n.changeLanguage('tr')
  })

  describe('BUG-1: Resetting hidden announcements does not rewind version banner', () => {
    it('leaves LAST_SEEN_VERSION_KEY untouched when clicking Reset Hidden Announcements', () => {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, '0.5.0')
      localStorage.setItem(PREVIOUS_VERSION_KEY, '0.4.13.1')
      localStorage.setItem('iett_dismissed_pwa_announcements', JSON.stringify([20261216]))

      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      fireEvent.click(screen.getByTestId('reset-hidden-announcements-btn'))

      expect(localStorage.getItem('iett_dismissed_pwa_announcements')).toBeNull()
      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe('0.5.0')
    })
  })

  describe('BUG-2 & Section 6.3: TimestampInfoModal vehicle context & wide layout', () => {
    it('shows vehicle-specific GPS description when context="vehicle" and renders wide flow diagram on >=640px', () => {
      const origMatchMedia = window.matchMedia
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: query.includes('640px'),
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      })

      try {
        render(
          <TimestampInfoModal
            context="vehicle"
            onClose={vi.fn()}
            onForceRefresh={vi.fn()}
            clientTime="12:00:00"
            serverTime="12:00:00"
            gpsTime="--:--:--"
          />,
        )

        expect(screen.getByText(/Bu aracın GPS donanımından aktarılan/i)).toBeInTheDocument()
        expect(screen.getByText(/Bu araç için güncel canlı GPS konum saati henüz alınamadı/i)).toBeInTheDocument()
        expect(screen.queryByText(/Durağa yaklaşan canlı araçların/i)).not.toBeInTheDocument()
        expect(screen.getByTestId('timestamp-flow-wide')).toBeInTheDocument()
      } finally {
        Object.defineProperty(window, 'matchMedia', {
          writable: true,
          configurable: true,
          value: origMatchMedia,
        })
      }
    })
  })

  describe('BUG-3 & BUG-4: English locale has no Turkish leaks', () => {
    it('renders English label for arac.active and min unit in PinnedStopRow', async () => {
      await i18n.changeLanguage('en')
      expect(i18n.t('arac.active')).toBe('Active')
      expect(i18n.t('arac.querySubmit')).toBe('Search')
      expect(i18n.t('common.min')).toBe('min')

      vi.spyOn(api.stops, 'arrivals').mockResolvedValue({
        data: [
          {
            route_code: '500T',
            destination: 'CEVİZLİBAĞ',
            eta_minutes: 4,
            eta_raw: '4 dk',
            plate: '34 HO 1000',
            kapino: 'C-100',
            lat: null,
            lon: null,
            speed_kmh: null,
            last_seen_ts: null,
            amenities: null,
          },
        ],
        headers: new Headers(),
      })

      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <PinnedStopRow dcode="218872" nick="KAVACIK" direction="ACARKENT" distLabel="120 m" compact />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      await waitFor(() => {
        expect(screen.getByText('500T:4min')).toBeInTheDocument()
      })
      // Section 1: compact mode replaces distance badge with inline direction
      expect(screen.getByTestId('compact-direction-badge')).toHaveTextContent('→ ACARKENT')
      expect(screen.queryByText('120 m')).not.toBeInTheDocument()
    })
  })

  describe('BUG-6: AracQueryPage distinguishes ARAC vs Cached source instead of Uzak', () => {
    it('renders ARAC and Cached badges based on backend source', async () => {
      vi.useFakeTimers()
      vi.spyOn(api.fleet, 'all').mockResolvedValue([])
      vi.spyOn(api.arac, 'suggest').mockResolvedValue([
        { doorNumber: 'C-466', plate: '34 HO 3200', source: 'arac' },
        { doorNumber: 'A-696', plate: '34 HO 1466', source: 'cache' },
      ])

      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <AracQueryPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      const input = screen.getByRole('textbox')
      fireEvent.change(input, { target: { value: '466' } })
      await vi.advanceTimersByTimeAsync(300)
      vi.useRealTimers()

      await waitFor(() => {
        expect(screen.getByText('C-466')).toBeInTheDocument()
        expect(screen.getByText('A-696')).toBeInTheDocument()
      })
      expect(screen.getByText('ARAC')).toBeInTheDocument()
      expect(screen.getByText('Kayıtlı')).toBeInTheDocument()
      expect(screen.queryByText(/^Uzak$/i)).not.toBeInTheDocument()
    })
  })

  describe('Section 2: Welcome Onboarding, Categorized Settings, and Nuke Everything', () => {
    it('walks through 2-step WelcomeOnboardingModal cleanly', () => {
      const onGrant = vi.fn()
      const onMock = vi.fn()
      render(<WelcomeOnboardingModal onGrantGps={onGrant} onUseMockLocation={onMock} />)

      expect(screen.getByTestId('welcome-onboarding-modal')).toBeInTheDocument()
      fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
      expect(screen.getByTestId('onboarding-gps-btn')).toBeInTheDocument()

      fireEvent.click(screen.getByTestId('onboarding-mock-btn'))
      fireEvent.click(screen.getByTestId('onboarding-done-mock-btn'))
      expect(onMock).toHaveBeenCalledTimes(1)
    })

    it('nukeAllAppData wipes localStorage, sessionStorage, and queryClient', async () => {
      localStorage.setItem('iett-prefs', '{"a":1}')
      sessionStorage.setItem('arac-session-C-100', 'tok')
      const qc = createTestClient()
      qc.setQueryData(['test'], 'val')

      await nukeAllAppData(qc)

      expect(localStorage.length).toBe(0)
      expect(sessionStorage.length).toBe(0)
      expect(qc.getQueryData(['test'])).toBeUndefined()
    })

    it('SettingsPage shows categorized sections and Nuke confirmation modal', () => {
      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      expect(screen.getByText('Görünüm & Dil')).toBeInTheDocument()
      expect(screen.getByText('Durak & Zaman Çubuğu')).toBeInTheDocument()
      expect(screen.getByText('Harita & Yakın Duraklar')).toBeInTheDocument()
      expect(screen.getByTestId('toggle-home-compact')).toBeInTheDocument()

      fireEvent.click(screen.getByTestId('nuke-all-btn'))
      expect(screen.getByTestId('nuke-confirm-modal')).toBeInTheDocument()
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByTestId('nuke-confirm-modal')).not.toBeInTheDocument()
    })
  })

  describe('Section 3: Embed & Kiosk URL Config Parser', () => {
    it('parses /embed/stops/:dcode and clamps numeric bounds', () => {
      const cfg = parseEmbedConfig(
        '?theme=amoled&lang=en&refresh=2&map=hidden&mapHeight=95&density=compact&routes=500t,15f&announcements=0&timebar=0&header=0&satellite=1&max=100&wakelock=0&interactive=1',
        '/embed/stops/218872',
      )
      expect(cfg.enabled).toBe(true)
      expect(cfg.isEmbed).toBe(true)
      expect(cfg.theme).toBe('amoled')
      expect(cfg.lang).toBe('en')
      expect(cfg.refreshSec).toBe(5)
      expect(cfg.mapMode).toBe('hidden')
      expect(cfg.mapHeightPct).toBe(70)
      expect(cfg.density).toBe('compact')
      expect(cfg.routes).toEqual(['500T', '15F'])
      expect(cfg.showAnnouncements).toBe(false)
      expect(cfg.showTimebar).toBe(false)
      expect(cfg.showHeader).toBe(false)
      expect(cfg.satellite).toBe(true)
      expect(cfg.maxArrivals).toBe(50)
      expect(cfg.wakeLock).toBe(false)
      expect(cfg.interactive).toBe(true)
    })
  })

  describe('Section 4: UK Ring Line Unified Rules (no 34xx Metrobus)', () => {
    it('classifies all 3 UK trip kinds accurately', () => {
      expect(isUkRoute('uk')).toBe(true)
      expect(isUkRoute('34AS')).toBe(false)

      expect(
        classifyUkTrip({ directionName: 'KADIKÖY - UZUNÇAYIR - KADIKÖY' }),
      ).toBe('full_ring')
      expect(
        classifyUkTrip({ directionName: 'UZUNÇAYIR - KADIKÖY' }),
      ).toBe('uzuncayir_to_kadikoy')
      expect(
        classifyUkTrip({ directionName: 'KADIKÖY - UZUNÇAYIR' }),
      ).toBe('kadikoy_to_uzuncayir')

      expect(
        formatUkArrivalLabel({
          route_code: 'UK',
          destination: 'UZUNÇAYIR - KADIKÖY',
          eta_minutes: 3,
          eta_raw: '3 dk',
          plate: null,
          kapino: null,
          lat: null,
          lon: null,
          speed_kmh: null,
          last_seen_ts: null,
          amenities: null,
        }),
      ).toBe(UK_TRIP_LABELS.uzuncayir_to_kadikoy)
    })

    it('preserves closing Kadıköy stop in unified ring stop list and locks UK-only stops', () => {
      const stops = [
        { route_code: 'UK_G_D0', direction: 'G', sequence: 1, stop_code: '1001', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
        { route_code: 'UK_G_D0', direction: 'G', sequence: 2, stop_code: '1002', stop_name: 'UZUNÇAYIR METROBÜS', latitude: 40.998, longitude: 29.055, district: null },
        { route_code: 'UK_G_D0', direction: 'G', sequence: 3, stop_code: '1001', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
      ]
      const unified = buildUnifiedUkStops(stops, 'all', null)
      expect(unified).toHaveLength(3)
      expect(unified[0].stop_code).toBe('1001')
      expect(unified[2].stop_code).toBe('1001')

      expect(shouldLockStopForUk(new Set(['UK']), ['UK', '14M'])).toBe(true)
      expect(shouldLockStopForUk(new Set(), ['UK'])).toBe(true)
      expect(shouldLockStopForUk(new Set(), ['UK', '14M'])).toBe(false)
    })
  })

  describe('Section 5: D-pad Map Navigation Controls', () => {
    it('pans, zooms, cycles pins, selects with Enter, and exits with Escape', () => {
      const panBy = vi.fn()
      const panTo = vi.fn()
      const zoomIn = vi.fn()
      const zoomOut = vi.fn()
      const onSelectPin = vi.fn()
      const fakeMap = {
        panBy,
        panTo,
        zoomIn,
        zoomOut,
        getBounds: () => ({ contains: () => true }),
      } as unknown as L.Map
      const mapRef = { current: fakeMap }

      render(
        <MapDpadControls
          mapRef={mapRef}
          pins={[
            { id: 's1', label: 'Kadıköy', lat: 40.99, lon: 29.02, kind: 'stop', onSelect: onSelectPin },
          ]}
        />,
      )

      fireEvent.click(screen.getByTestId('map-dpad-toggle'))
      const surface = screen.getByTestId('map-dpad-surface')

      fireEvent.keyDown(surface, { key: 'ArrowRight' })
      expect(panBy).toHaveBeenCalledWith([64, 0], { animate: false })

      fireEvent.keyDown(surface, { key: '+' })
      expect(zoomIn).toHaveBeenCalledTimes(1)

      fireEvent.keyDown(surface, { key: '-' })
      expect(zoomOut).toHaveBeenCalledTimes(1)

      fireEvent.keyDown(surface, { key: 'Tab' })
      expect(panTo).toHaveBeenCalledWith([40.99, 29.02], { animate: true })

      fireEvent.keyDown(surface, { key: 'Enter' })
      expect(onSelectPin).toHaveBeenCalledTimes(1)
      expect(screen.queryByTestId('map-dpad-surface')).not.toBeInTheDocument()
    })
  })
})
