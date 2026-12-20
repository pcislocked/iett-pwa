import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n, { applySessionLanguageOverride } from '@/i18n'
import TimestampInfoModal from '@/components/TimestampInfoModal'
import PinnedStopRow from '@/components/PinnedStopRow'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'
import MapDpadControls from '@/components/MapDpadControls'
import SettingsPage from '@/pages/SettingsPage'
import AracQueryPage from '@/pages/AracQueryPage'
import StopPage from '@/pages/StopPage'
import RoutePage from '@/pages/RoutePage'
import { parseEmbedConfig } from '@/hooks/useKioskMode'
import {
  isUkRoute,
  classifyUkTrip,
  buildUnifiedUkStops,
  formatUkArrivalLabel,
  shouldLockStopForUk,
  classifyUkBus,
  matchesUkBusFilter,
  doesBusMatchStop,
  UK_TRIP_LABELS,
} from '@/utils/ukRouteRules'
import { nukeAllAppData } from '@/utils/nukeAppData'
import { LAST_SEEN_VERSION_KEY, PREVIOUS_VERSION_KEY } from '@/hooks/useVersionBanner'
import { hasExistingUserFootprint, coercePrefs } from '@/hooks/useUserPrefs'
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
    flyTo: vi.fn(),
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

      fireEvent.click(screen.getByTestId('settings-nav-appearance'))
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
    it('walks through 2-step WelcomeOnboardingModal with live bus count floor (6957), Back navigation, Escape-to-step-1, and direct GPS-free option', async () => {
      const metaSpy = vi
        .spyOn(api.fleet, 'meta')
        .mockResolvedValueOnce({ bus_count: 1200, updated_at: null })
      const onGrant = vi.fn()
      const onMock = vi.fn()
      render(<WelcomeOnboardingModal onGrantGps={onGrant} onUseMockLocation={onMock} />)

      expect(screen.getByTestId('welcome-onboarding-modal')).toBeInTheDocument()
      // Floor at 6957 when live bus_count < 6957
      await waitFor(() => expect(metaSpy).toHaveBeenCalledTimes(1))
      expect(screen.getByTestId('onboarding-fleet-count').textContent).toMatch(/6\.?957/)
      // Step 1 must NOT show the awkward mock-location shortcut
      expect(screen.queryByTestId('onboarding-skip-btn')).not.toBeInTheDocument()
      expect(screen.queryByTestId('onboarding-back-btn')).not.toBeInTheDocument()

      fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
      expect(screen.getByTestId('onboarding-gps-btn')).toBeInTheDocument()
      expect(screen.getByTestId('onboarding-back-btn')).toBeInTheDocument()

      // Back button returns cleanly from Step 2 to Step 1
      fireEvent.click(screen.getByTestId('onboarding-back-btn'))
      expect(screen.getByTestId('onboarding-continue-btn')).toBeInTheDocument()

      // Escape on Step 2 returns to Step 1 without dismissing
      fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.getByTestId('onboarding-continue-btn')).toBeInTheDocument()
      expect(onMock).not.toHaveBeenCalled()

      // Continuing without GPS on Step 2 immediately completes onboarding (no amber warning sub-screen)
      fireEvent.click(screen.getByTestId('onboarding-continue-btn'))
      fireEvent.click(screen.getByTestId('onboarding-mock-btn'))
      expect(onMock).toHaveBeenCalledTimes(1)
    })

    it('displays live fleet bus count when >= 6957', async () => {
      vi.spyOn(api.fleet, 'meta').mockResolvedValueOnce({ bus_count: 7215, updated_at: '2026-12-20T04:00:00Z' })
      render(<WelcomeOnboardingModal onGrantGps={vi.fn()} onUseMockLocation={vi.fn()} />)
      await waitFor(() => {
        expect(screen.getByTestId('onboarding-fleet-count').textContent).toMatch(/7\.?215/)
      })
    })

    it('never triggers onboarding for existing users with legacy storage footprints while ignoring boot theme/lang keys', () => {
      localStorage.clear()
      // Auto-written boot keys must NOT suppress onboarding for genuinely new users
      localStorage.setItem('iett-pwa-theme', 'amoled')
      localStorage.setItem('iett-pwa-lang', 'tr')
      localStorage.setItem(LAST_SEEN_VERSION_KEY, '0.5.0')
      expect(hasExistingUserFootprint()).toBe(false)

      // Upgrading from an older version suppresses onboarding
      localStorage.setItem(LAST_SEEN_VERSION_KEY, '0.4.13.1')
      expect(hasExistingUserFootprint()).toBe(true)
      localStorage.removeItem(LAST_SEEN_VERSION_KEY)

      // Existing favorites/recents/settings/announcements also suppress onboarding
      localStorage.setItem('iett_favorites', '[{"kind":"route","hat_kodu":"500T","name":"500T"}]')
      expect(hasExistingUserFootprint()).toBe(true)

      // Any pre-v0.5.1 iett-prefs object defaults onboardingCompleted=true
      expect(coercePrefs({ gpsConsent: 'pending', pinnedStops: [] }).onboardingCompleted).toBe(true)
      expect(coercePrefs({ onboardingCompleted: false }).onboardingCompleted).toBe(false)
    })

    it('Settings renders Telegram-style sub-menu and replays WelcomeOnboardingModal without revoking GPS on dismiss', async () => {
      vi.spyOn(api.fleet, 'meta').mockResolvedValueOnce({ bus_count: 7000, updated_at: null })
      localStorage.setItem(
        'iett-prefs',
        JSON.stringify({ gpsConsent: 'granted', onboardingCompleted: true }),
      )

      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      const menu = screen.getByTestId('settings-menu')
      expect(menu.querySelectorAll('button').length).toBe(5)
      expect(screen.getByTestId('settings-about-footer')).toBeInTheDocument()

      fireEvent.click(screen.getByTestId('settings-nav-appearance'))
      fireEvent.click(screen.getByTestId('replay-welcome-btn'))
      expect(screen.getByTestId('welcome-onboarding-modal')).toBeInTheDocument()
      expect(screen.getByTestId('onboarding-close-btn')).toBeInTheDocument()

      // Closing replay via Escape on Step 1 must NOT revoke existing granted GPS consent
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByTestId('welcome-onboarding-modal')).not.toBeInTheDocument()
      const savedPrefs = JSON.parse(localStorage.getItem('iett-prefs') || '{}')
      expect(savedPrefs.gpsConsent).toBe('granted')
    })

    it('nukeAllAppData wipes ONLY app-owned keys/caches and preserves unrelated origin data', async () => {
      localStorage.setItem('iett-prefs', '{"a":1}')
      localStorage.setItem('map-satellite', '1')
      localStorage.setItem('unrelated_other_app_token', 'keep-me')
      sessionStorage.setItem('arac-session-C-100', 'tok')
      sessionStorage.setItem('iett:chunk-reload-attempted', '1')
      sessionStorage.setItem('unrelated_session_key', 'keep-session')

      const deletedCaches: string[] = []
      const fakeCaches = {
        keys: vi.fn().mockResolvedValue([
          'iett-api',
          'map-tiles-v2',
          'workbox-precache-v2-https://example.com/',
          'other-app-runtime-cache',
        ]),
        delete: vi.fn().mockImplementation(async (name: string) => {
          deletedCaches.push(name)
          return true
        }),
      }
      const prevCaches = window.caches
      Object.defineProperty(window, 'caches', { value: fakeCaches, configurable: true })

      const qc = createTestClient()
      qc.setQueryData(['test'], 'val')

      try {
        await nukeAllAppData(qc)
      } finally {
        Object.defineProperty(window, 'caches', { value: prevCaches, configurable: true })
      }

      expect(localStorage.getItem('iett-prefs')).toBeNull()
      expect(localStorage.getItem('map-satellite')).toBeNull()
      expect(localStorage.getItem('unrelated_other_app_token')).toBe('keep-me')

      expect(sessionStorage.getItem('arac-session-C-100')).toBeNull()
      expect(sessionStorage.getItem('iett:chunk-reload-attempted')).toBeNull()
      expect(sessionStorage.getItem('unrelated_session_key')).toBe('keep-session')

      expect(qc.getQueryData(['test'])).toBeUndefined()
      expect(deletedCaches).toEqual(['iett-api', 'map-tiles-v2'])
    })

    it('SettingsPage shows Telegram-style menu categories, sub-menu navigation, and Nuke confirmation modal', () => {
      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/settings']}>
            <SettingsPage />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      expect(screen.getByText('Dil')).toBeInTheDocument()
      expect(screen.getByText('Görünüm')).toBeInTheDocument()
      expect(screen.getByText('Durak Ekranı')).toBeInTheDocument()
      expect(screen.getByText('Harita ve GPS')).toBeInTheDocument()
      expect(screen.getByText('Gelişmiş')).toBeInTheDocument()

      // Drill into Görünüm, verify compact toggle, go back to root menu
      fireEvent.click(screen.getByTestId('settings-nav-appearance'))
      expect(screen.getByTestId('toggle-home-compact')).toBeInTheDocument()
      fireEvent.click(screen.getByTestId('settings-sub-back-btn'))
      expect(screen.getByTestId('settings-menu')).toBeInTheDocument()

      // Drill into Gelişmiş and verify Nuke confirmation modal
      fireEvent.click(screen.getByTestId('settings-nav-advanced'))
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

    it('isolates session-only ?lang= override without mutating saved localStorage language', async () => {
      localStorage.setItem('iett-pwa-lang', 'tr')
      await i18n.changeLanguage('tr')

      const restore = applySessionLanguageOverride('ku')
      await waitFor(() => expect(i18n.language).toBe('ku'))
      expect(localStorage.getItem('iett-pwa-lang')).toBe('tr')

      restore()
      await waitFor(() => expect(i18n.language).toBe('tr'))
      expect(localStorage.getItem('iett-pwa-lang')).toBe('tr')
    })

    it('preserves kiosk split mapHeightPct and keeps interactive embed satellite toggle session-local', async () => {
      localStorage.setItem('map-satellite', '0')
      vi.spyOn(api.stops, 'detail').mockResolvedValue({
        dcode: '218872',
        name: 'KAVACIK SAPAĞI',
        direction: 'ACARKENT',
        latitude: 41.09,
        longitude: 29.09,
      })
      vi.spyOn(api.stops, 'arrivals').mockResolvedValue({ data: [], headers: new Headers() })
      vi.spyOn(api.stops, 'routes').mockResolvedValue(['15TY'])
      vi.spyOn(api.stops, 'announcements').mockResolvedValue([])
      vi.spyOn(api.notices, 'global').mockResolvedValue([])
      vi.spyOn(api.routes, 'buses').mockResolvedValue([])

      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/embed/stops/218872?map=split&mapHeight=55&satellite=0&interactive=1']}>
            <Routes>
              <Route path="/embed/stops/:dcode" element={<StopPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      const mapPane = await screen.findByTestId('stop-map-pane')
      expect(mapPane.style.height).toBe('55%')

      // Interactive embed satellite toggle switches displayed map layer without mutating localStorage
      const satToggle = await screen.findByRole('button', { name: /Uydu|Satellite/i })
      fireEvent.click(satToggle)
      expect(satToggle).toHaveAccessibleName(/Harita Görünümü|Map View/i)
      expect(localStorage.getItem('map-satellite')).toBe('0')
      expect(localStorage.getItem('iett_satellite')).toBeNull()
    })

    it('locks favorites, timetable controls, and navigation on non-interactive /embed/routes/:hatKodu', async () => {
      vi.spyOn(api.routes, 'metadata').mockResolvedValue([
        { hat_kodu: '500T', variant_code: '500T_G_D0', direction: 0, direction_name: 'TUZLA - CEVİZLİBAĞ', full_name: 'TUZLA - CEVİZLİBAĞ', depar_no: 1 },
        { hat_kodu: '500T', variant_code: '500T_D_D0', direction: 1, direction_name: 'CEVİZLİBAĞ - TUZLA', full_name: 'CEVİZLİBAĞ - TUZLA', depar_no: 2 },
      ])
      vi.spyOn(api.routes, 'stops').mockResolvedValue([
        { route_code: '500T_G_D0', direction: 'G', sequence: 1, stop_code: '225652', stop_name: 'KOZYATAĞI METRO', latitude: 40.97, longitude: 29.1, district: null },
      ])
      vi.spyOn(api.routes, 'schedule').mockResolvedValue([
        { route_code: '500T', route_variant: '500T_G_D0', route_name: 'TUZLA', direction: 'G', day_type: 'H', service_type: 'N', departure_time: '08:00' },
        { route_code: '500T', route_variant: '500T_D_D0', route_name: 'CEVİZLİBAĞ', direction: 'D', day_type: 'H', service_type: 'N', departure_time: '08:15' },
        { route_code: '500T', route_variant: '500T_G_D0', route_name: 'TUZLA', direction: 'G', day_type: 'C', service_type: 'N', departure_time: '09:00' },
        { route_code: '500T', route_variant: '500T_D_D0', route_name: 'CEVİZLİBAĞ', direction: 'D', day_type: 'C', service_type: 'N', departure_time: '09:15' },
        { route_code: '500T', route_variant: '500T_G_D0', route_name: 'TUZLA', direction: 'G', day_type: 'P', service_type: 'N', departure_time: '10:00' },
        { route_code: '500T', route_variant: '500T_D_D0', route_name: 'CEVİZLİBAĞ', direction: 'D', day_type: 'P', service_type: 'N', departure_time: '10:15' },
      ])
      vi.spyOn(api.routes, 'announcements').mockResolvedValue([])
      vi.spyOn(api.routes, 'buses').mockResolvedValue([])

      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/embed/routes/500T?interactive=0']}>
            <Routes>
              <Route path="/embed/routes/:hatKodu" element={<RoutePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      await waitFor(() => expect(screen.getByText('500T')).toBeInTheDocument())
      expect(screen.queryByRole('button', { name: /Favori|Favorite/i })).not.toBeInTheDocument()
      // Main tabs, day-type tabs, AND direction tabs must ALL be disabled under interactive=0
      const allTabs = screen.getAllByRole('tab')
      expect(allTabs.length).toBeGreaterThanOrEqual(7)
      expect(allTabs.every((btn) => (btn as HTMLButtonElement).disabled)).toBe(true)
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

    it('stitches legs cleanly, handles shuffled stops, rejects unavailable variants, and prevents cross-direction bus matches', () => {
      // Shuffled outbound + inbound legs with overlapping sequence numbers (1, 2, 3)
      const shuffledTwoLegStops = [
        { route_code: 'UK_G_D1', direction: 'G', sequence: 3, stop_code: '1003', stop_name: 'UZUNÇAYIR METROBÜS', latitude: 40.998, longitude: 29.055, district: null },
        { route_code: 'UK_G_D1', direction: 'G', sequence: 1, stop_code: '1001', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
        { route_code: 'UK_G_D1', direction: 'G', sequence: 2, stop_code: '1002', stop_name: 'SÖĞÜTLÜÇEŞME', latitude: 40.993, longitude: 29.035, district: null },
        { route_code: 'UK_D_D0', direction: 'D', sequence: 3, stop_code: '1001', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
        { route_code: 'UK_D_D0', direction: 'D', sequence: 1, stop_code: '1003', stop_name: 'UZUNÇAYIR METROBÜS', latitude: 40.998, longitude: 29.055, district: null },
        { route_code: 'UK_D_D0', direction: 'D', sequence: 2, stop_code: '1004', stop_name: 'AYRILIK ÇEŞMESİ', latitude: 40.996, longitude: 29.03, district: null },
      ]

      // Stitched ring deduplicates Uzunçayır junction while preserving closing Kadıköy
      const stitched = buildUnifiedUkStops(shuffledTwoLegStops, 'all', null)
      expect(stitched.map((s) => `${s.direction}:${s.stop_code}`)).toEqual([
        'G:1001',
        'G:1002',
        'G:1003',
        'D:1004',
        'D:1001',
      ])

      // Unavailable one-way variant returns [] instead of falling through to full ring
      const fullRingOnly = [
        { route_code: 'UK_G_D0', direction: 'G', sequence: 1, stop_code: '1001', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
        { route_code: 'UK_G_D0', direction: 'G', sequence: 2, stop_code: '1003', stop_name: 'UZUNÇAYIR', latitude: 40.998, longitude: 29.055, district: null },
        { route_code: 'UK_G_D0', direction: 'G', sequence: 3, stop_code: '1001', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
      ]
      expect(buildUnifiedUkStops(fullRingOnly, 'kadikoy_to_uzuncayir', null)).toEqual([])
      expect(buildUnifiedUkStops(fullRingOnly, 'uzuncayir_to_kadikoy', null)).toEqual([])

      // Bus at sequence 2 on D leg must NOT light up sequence 2 on G leg
      const busD = {
        kapino: 'M-100',
        plate: null,
        latitude: 40.996,
        longitude: 29.03,
        speed: 20,
        operator: null,
        last_seen: '12:00:00',
        route_code: 'UK_D_D0',
        route_name: 'UZUNÇAYIR - KADIKÖY',
        direction: 'UZUNÇAYIR - KADIKÖY',
        direction_letter: 'D',
        nearest_stop: '1004',
        stop_sequence: 2,
      }
      const gSeq2 = stitched.find((s) => s.direction === 'G' && s.sequence === 2)!
      const dSeq2 = stitched.find((s) => s.direction === 'D' && s.sequence === 2)!
      expect(doesBusMatchStop(busD, dSeq2, stitched)).toBe(true)
      expect(doesBusMatchStop(busD, gSeq2, stitched)).toBe(false)

      // UK vehicle filter matches D bus ONLY on all / uzuncayir_to_kadikoy
      expect(matchesUkBusFilter(busD, 'all', null, shuffledTwoLegStops)).toBe(true)
      expect(matchesUkBusFilter(busD, 'uzuncayir_to_kadikoy', null, shuffledTwoLegStops)).toBe(true)
      expect(matchesUkBusFilter(busD, 'kadikoy_to_uzuncayir', null, shuffledTwoLegStops)).toBe(false)

      // Plain 'UK' route_code without explicit variant or direction text falls back to full_ring
      const plainUkBus = { ...busD, route_code: 'UK', route_name: null, direction: null, direction_letter: null }
      expect(classifyUkBus(plainUkBus, null, null)).toBe('full_ring')
    })

    it('persists UK filter selection across RoutePage tab switches with aria-pressed', async () => {
      vi.spyOn(api.routes, 'metadata').mockResolvedValue([
        { hat_kodu: 'UK', variant_code: 'UK_G_D1', direction: 0, direction_name: 'KADIKÖY - UZUNÇAYIR', full_name: 'KADIKÖY - UZUNÇAYIR', depar_no: 1 },
        { hat_kodu: 'UK', variant_code: 'UK_D_D0', direction: 1, direction_name: 'UZUNÇAYIR - KADIKÖY', full_name: 'UZUNÇAYIR - KADIKÖY', depar_no: 1 },
      ])
      vi.spyOn(api.routes, 'stops').mockResolvedValue([
        { route_code: 'UK_G_D1', direction: 'G', sequence: 1, stop_code: '1001', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
        { route_code: 'UK_G_D1', direction: 'G', sequence: 2, stop_code: '1003', stop_name: 'UZUNÇAYIR', latitude: 40.998, longitude: 29.055, district: null },
        { route_code: 'UK_D_D0', direction: 'D', sequence: 1, stop_code: '1003', stop_name: 'UZUNÇAYIR', latitude: 40.998, longitude: 29.055, district: null },
        { route_code: 'UK_D_D0', direction: 'D', sequence: 2, stop_code: '1004', stop_name: 'AYRILIK ÇEŞMESİ', latitude: 40.996, longitude: 29.03, district: null },
        { route_code: 'UK_D_D0', direction: 'D', sequence: 3, stop_code: '1001', stop_name: 'KADIKÖY', latitude: 40.99, longitude: 29.02, district: null },
      ])
      vi.spyOn(api.routes, 'schedule').mockResolvedValue([
        { route_code: 'UK', route_variant: 'UK_D_D0', route_name: 'UZUNÇAYIR - KADIKÖY', direction: 'D', day_type: 'H', service_type: 'N', departure_time: '08:15' },
      ])
      vi.spyOn(api.routes, 'announcements').mockResolvedValue([])
      vi.spyOn(api.routes, 'buses').mockResolvedValue([])

      const qc = createTestClient()
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/routes/UK']}>
            <Routes>
              <Route path="/routes/:hatKodu" element={<RoutePage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )

      const inboundBtn = await screen.findByTestId('uk-trip-filter-uzuncayir_to_kadikoy')
      fireEvent.click(inboundBtn)
      expect(inboundBtn).toHaveAttribute('aria-pressed', 'true')

      // Switch to Stops tab and verify selection persisted
      fireEvent.click(screen.getByRole('tab', { name: /Duraklar|Stops/i }))
      const stopsInboundBtn = await screen.findByTestId('uk-stops-trip-filter-uzuncayir_to_kadikoy')
      expect(stopsInboundBtn).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText('AYRILIK ÇEŞMESİ')).toBeInTheDocument()
    })
  })

  describe('Section 5: D-pad Map Navigation Controls', () => {
    it('pans, zooms, cycles ONLY visible pins, tracks stable pin ID across polling reorder, and exits with Escape', () => {
      const panBy = vi.fn()
      const panTo = vi.fn()
      const zoomIn = vi.fn()
      const zoomOut = vi.fn()
      const onSelectA = vi.fn()
      const onSelectB = vi.fn()
      const onSelectOffscreen = vi.fn()
      const fakeMap = {
        panBy,
        panTo,
        zoomIn,
        zoomOut,
        getBounds: () => ({
          contains: ([lat]: [number, number]) => lat > 40.5,
        }),
      } as unknown as L.Map
      const mapRef = { current: fakeMap }

      const pinA = { id: 'bus-A', label: 'A-100', lat: 40.99, lon: 29.02, kind: 'bus' as const, onSelect: onSelectA }
      const pinB = { id: 'bus-B', label: 'B-200', lat: 41.01, lon: 29.03, kind: 'bus' as const, onSelect: onSelectB }
      const pinOffscreen = { id: 'bus-OFF', label: 'OFF-999', lat: 39.0, lon: 28.0, kind: 'bus' as const, onSelect: onSelectOffscreen }

      const { rerender } = render(
        <MapDpadControls mapRef={mapRef} pins={[pinOffscreen, pinA, pinB]} />,
      )

      fireEvent.click(screen.getByTestId('map-dpad-toggle'))
      const surface = screen.getByTestId('map-dpad-surface')

      fireEvent.keyDown(surface, { key: 'ArrowRight' })
      expect(panBy).toHaveBeenCalledWith([64, 0], { animate: false })
      fireEvent.keyDown(surface, { key: '+' })
      expect(zoomIn).toHaveBeenCalledTimes(1)
      fireEvent.keyDown(surface, { key: '-' })
      expect(zoomOut).toHaveBeenCalledTimes(1)

      // Tab must skip offscreen pin and focus first visible pin (bus-A)
      fireEvent.keyDown(surface, { key: 'Tab' })
      expect(panTo).toHaveBeenCalledWith([40.99, 29.02], { animate: true })
      expect(screen.getByTestId('map-dpad-select-pin')).toHaveTextContent('A-100')

      // Polling reorder puts pinB first: focused pin MUST remain bus-A by stable ID
      rerender(<MapDpadControls mapRef={mapRef} pins={[pinB, pinA, pinOffscreen]} />)
      expect(screen.getByTestId('map-dpad-select-pin')).toHaveTextContent('A-100')

      // Dispatch actual Escape key -> exits map mode cleanly
      fireEvent.keyDown(screen.getByTestId('map-dpad-surface'), { key: 'Escape' })
      expect(screen.queryByTestId('map-dpad-surface')).not.toBeInTheDocument()

      // Re-enter, select pinA with Enter
      fireEvent.click(screen.getByTestId('map-dpad-toggle'))
      fireEvent.keyDown(screen.getByTestId('map-dpad-surface'), { key: 'Tab' }) // bus-B
      fireEvent.keyDown(screen.getByTestId('map-dpad-surface'), { key: 'Tab' }) // bus-A
      fireEvent.keyDown(screen.getByTestId('map-dpad-surface'), { key: 'Enter' })
      expect(onSelectA).toHaveBeenCalledTimes(1)
      expect(onSelectOffscreen).not.toHaveBeenCalled()
    })

    it('supports resolvePins without pins prop without causing render loops on focus', () => {
      const onSelect = vi.fn()
      const fakeMap = {
        panBy: vi.fn(),
        panTo: vi.fn(),
        zoomIn: vi.fn(),
        zoomOut: vi.fn(),
        getBounds: () => ({ contains: () => true }),
      } as unknown as L.Map
      const mapRef = { current: fakeMap }

      // Return brand-new pin objects on every invocation (just like MapPage.resolveMapDpadPins)
      const resolvePins = () => [
        { id: 'bus-live-1', label: '500T C-466', lat: 41.0, lon: 29.05, kind: 'bus' as const, onSelect },
      ]

      render(<MapDpadControls mapRef={mapRef} resolvePins={resolvePins} />)
      fireEvent.click(screen.getByTestId('map-dpad-toggle'))
      fireEvent.keyDown(screen.getByTestId('map-dpad-surface'), { key: 'Tab' })
      expect(screen.getByTestId('map-dpad-select-pin')).toHaveTextContent('500T C-466')
      fireEvent.keyDown(screen.getByTestId('map-dpad-surface'), { key: 'Enter' })
      expect(onSelect).toHaveBeenCalledTimes(1)
    })
  })
})
