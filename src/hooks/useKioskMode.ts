import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import type { Theme } from '@/hooks/useTheme'
import type { ArrivalListDensity } from '@/hooks/useUserPrefs'

export type EmbedMapMode = 'split' | 'hidden' | 'only'

export interface EmbedConfig {
  /** True when ?kiosk=1|true, ?embed=1|true, or pathname starts with /embed/ */
  enabled: boolean
  /** Specifically triggered via embed mode (?embed=1 or /embed/*) */
  isEmbed: boolean
  /** Optional theme override from ?theme=dark|amoled|light */
  theme: Theme | null
  /** Optional language override from ?lang=tr|en|ku */
  lang: 'tr' | 'en' | 'ku' | null
  /** Optional polling refresh interval in seconds (?refresh=5..300) */
  refreshSec: number | null
  /** Map layout mode (?map=0|1|only|split|hidden) */
  mapMode: EmbedMapMode
  /** Split map height percentage (?mapHeight=20..70, default 40) */
  mapHeightPct: number
  /** Arrival row density override (?density=compact|comfortable) */
  density: ArrivalListDensity | null
  /** Optional comma-separated route filter whitelist (?routes=500T,15F) */
  routes: string[]
  /** Show announcements block (?announcements=0|1, default true) */
  showAnnouncements: boolean
  /** Show bottom timebar (?timebar=0|1, default true) */
  showTimebar: boolean
  /** Show top stop header (?header=0|1, default true) */
  showHeader: boolean
  /** Satellite tile mode (?satellite=0|1, default false in kiosk/embed) */
  satellite: boolean
  /** Max arrival items to display (?max=1..50, null = unlimited) */
  maxArrivals: number | null
  /** Wake lock enabled (?wakelock=0|1, default true in kiosk/embed) */
  wakeLock: boolean
  /** Allow scrolling/clicking in embed (?interactive=0|1, default false) */
  interactive: boolean
}

function parseBoolParam(raw: string | null, defaultValue: boolean): boolean {
  if (raw === null) return defaultValue
  const norm = raw.trim().toLowerCase()
  if (norm === '1' || norm === 'true' || norm === 'yes' || norm === 'on') return true
  if (norm === '0' || norm === 'false' || norm === 'no' || norm === 'off') return false
  return defaultValue
}

function parseClampedInt(raw: string | null, min: number, max: number): number | null {
  if (raw === null || raw.trim() === '') return null
  const num = Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(num)) return null
  return Math.min(max, Math.max(min, num))
}

export function parseEmbedConfig(search: string, pathname = ''): EmbedConfig {
  const params = new URLSearchParams(search)
  const kioskFlag = parseBoolParam(params.get('kiosk'), false)
  const embedFlag = parseBoolParam(params.get('embed'), false) || pathname.startsWith('/embed/')
  const enabled = kioskFlag || embedFlag

  const rawTheme = params.get('theme')?.trim().toLowerCase()
  const theme: Theme | null =
    rawTheme === 'dark' || rawTheme === 'amoled' || rawTheme === 'light' ? rawTheme : null

  const rawLang = params.get('lang')?.trim().toLowerCase()
  const lang: 'tr' | 'en' | 'ku' | null =
    rawLang === 'tr' || rawLang === 'en' || rawLang === 'ku' ? rawLang : null

  const refreshSec = parseClampedInt(params.get('refresh'), 5, 300)

  const rawMap = params.get('map')?.trim().toLowerCase() ?? null
  let mapMode: EmbedMapMode = 'split'
  if (rawMap === '0' || rawMap === 'false' || rawMap === 'hide' || rawMap === 'hidden' || rawMap === 'none') {
    mapMode = 'hidden'
  } else if (rawMap === 'only' || rawMap === 'full' || rawMap === 'map-only') {
    mapMode = 'only'
  }

  const mapHeightPct = parseClampedInt(params.get('mapHeight') ?? params.get('map_height'), 20, 70) ?? 40

  const rawDensity = params.get('density')?.trim().toLowerCase()
  const density: ArrivalListDensity | null =
    rawDensity === 'compact' || rawDensity === 'comfortable' ? rawDensity : null

  const rawRoutes = params.get('routes') ?? ''
  const routes = rawRoutes
    .split(',')
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean)

  const showAnnouncements = parseBoolParam(params.get('announcements'), true)
  const showTimebar = parseBoolParam(params.get('timebar'), true)
  const showHeader = parseBoolParam(params.get('header'), true)
  const satellite = parseBoolParam(params.get('satellite'), false)
  const maxArrivals = parseClampedInt(params.get('max'), 1, 50)
  const wakeLock = parseBoolParam(params.get('wakelock'), true)
  const interactive = parseBoolParam(params.get('interactive'), false)

  return {
    enabled,
    isEmbed: embedFlag,
    theme,
    lang,
    refreshSec,
    mapMode,
    mapHeightPct,
    density,
    routes,
    showAnnouncements,
    showTimebar,
    showHeader,
    satellite,
    maxArrivals,
    wakeLock,
    interactive,
  }
}

/**
 * Full headless / embedded / kiosk URL configuration hook.
 */
export function useEmbedConfig(): EmbedConfig {
  let search = ''
  let pathname = ''
  try {
    const location = useLocation()
    search = location.search
    pathname = location.pathname
  } catch {
    if (typeof window !== 'undefined') {
      search = window.location.search
      pathname = window.location.pathname
    }
  }
  return useMemo(() => parseEmbedConfig(search, pathname), [search, pathname])
}

/**
 * Backward-compatible boolean kiosk/embed check.
 */
export function useKioskMode(): boolean {
  return useEmbedConfig().enabled
}
