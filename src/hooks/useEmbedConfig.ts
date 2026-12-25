import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import type { Theme } from '@/hooks/useTheme'
import type { ArrivalListDensity } from '@/hooks/useUserPrefs'

export type EmbedMapMode = 'split' | 'hidden' | 'only'

export interface EmbedConfig {
  isEmbedPath: boolean
  kiosk: boolean
  embed: boolean
  isHeadless: boolean
  theme: Theme | null
  lang: 'tr' | 'en' | 'ku' | null
  refreshSec: number | null
  map: EmbedMapMode | null
  mapHeight: number | null
  density: ArrivalListDensity | null
  routes: string[] | null
  max: number | null
  announcements: boolean | null
  timebar: boolean | null
  header: boolean | null
  satellite: boolean | null
  wakelock: boolean | null
  interactive: boolean
}

function parseBool(raw: string | null): boolean | null {
  if (raw === null) return null
  const v = raw.trim().toLowerCase()
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false
  return null
}

function parseClampedInt(raw: string | null, min: number, max: number): number | null {
  if (raw === null || raw.trim() === '') return null
  const n = Number(raw)
  if (!Number.isFinite(n)) return null
  return Math.min(max, Math.max(min, Math.round(n)))
}

export function parseEmbedConfig(pathname: string, search: string): EmbedConfig {
  const params = new URLSearchParams(search)
  const isEmbedPath = pathname.startsWith('/embed/')

  const kiosk = parseBool(params.get('kiosk')) === true
  const embed = isEmbedPath || parseBool(params.get('embed')) === true
  const isHeadless = kiosk || embed

  const rawTheme = params.get('theme')?.trim().toLowerCase()
  const theme: Theme | null =
    rawTheme === 'dark' || rawTheme === 'amoled' || rawTheme === 'light' ? rawTheme : null

  const rawLang = params.get('lang')?.trim().toLowerCase()
  const lang: 'tr' | 'en' | 'ku' | null =
    rawLang === 'tr' || rawLang === 'en' || rawLang === 'ku' ? rawLang : null

  const refreshSec = parseClampedInt(params.get('refresh'), 5, 300)

  const rawMap = params.get('map')?.trim().toLowerCase()
  let map: EmbedMapMode | null = null
  if (rawMap === 'split' || rawMap === '1' || rawMap === 'true') map = 'split'
  else if (rawMap === 'hidden' || rawMap === '0' || rawMap === 'false' || rawMap === 'none') map = 'hidden'
  else if (rawMap === 'only' || rawMap === 'full') map = 'only'

  const mapHeight = parseClampedInt(params.get('mapHeight') ?? params.get('map_height'), 20, 70)

  const rawDensity = params.get('density')?.trim().toLowerCase()
  const density: ArrivalListDensity | null =
    rawDensity === 'cozy' || rawDensity === 'compact' || rawDensity === 'comfortable' ? rawDensity : null

  const rawRoutes = params.get('routes')
  const routes = rawRoutes
    ? rawRoutes
        .split(',')
        .map((r) => r.trim().toUpperCase())
        .filter((r) => r.length > 0 && r.length <= 20)
        .slice(0, 30)
    : null

  const max = parseClampedInt(params.get('max'), 1, 50)
  const announcements = parseBool(params.get('announcements'))
  const timebar = parseBool(params.get('timebar'))
  const header = parseBool(params.get('header'))
  const satellite = parseBool(params.get('satellite'))
  const wakelock = parseBool(params.get('wakelock'))
  const interactive = parseBool(params.get('interactive')) === true

  return {
    isEmbedPath,
    kiosk,
    embed,
    isHeadless,
    theme,
    lang,
    refreshSec,
    map,
    mapHeight,
    density,
    routes: routes && routes.length > 0 ? routes : null,
    max,
    announcements,
    timebar,
    header,
    satellite,
    wakelock,
    interactive,
  }
}

export function useEmbedConfig(): EmbedConfig {
  let pathname = ''
  let search = ''
  try {
    const loc = useLocation()
    pathname = loc.pathname
    search = loc.search
  } catch {
    if (typeof window !== 'undefined') {
      pathname = window.location.pathname
      search = window.location.search
    }
  }
  return useMemo(() => parseEmbedConfig(pathname, search), [pathname, search])
}

/** Keep navigation inside the frame and retain the board options in both directions. */
export function useBoardNavigation() {
  const config = useEmbedConfig()
  const { search } = useLocation()
  const locked = config.isHeadless && !config.interactive
  const href = (path: string) => {
    if (!config.isHeadless) return path
    const params = new URLSearchParams(search)
    const embedDocument = /^\/(?:stops|routes)\//.test(path)
    if (embedDocument) {
      if (!path.includes('?')) return `/embed${path}${search}`
      const [basePath, existingQuery] = path.split('?')
      const merged = new URLSearchParams(existingQuery)
      params.forEach((value, key) => {
        if (!merged.has(key)) merged.set(key, value)
      })
      const qs = merged.toString()
      return qs ? `/embed${basePath}?${qs}` : `/embed${basePath}`
    }
    // Keep direct /embed/* boards embedded when a link targets a normal SPA page.
    if (config.isEmbedPath && !params.has('embed')) params.set('embed', '1')
    const query = params.toString()
    if (!query) return path
    if (!path.includes('?')) return `${path}?${query}`
    const [basePath, existingQuery] = path.split('?')
    const merged = new URLSearchParams(existingQuery)
    params.forEach((value, key) => {
      if (!merged.has(key)) merged.set(key, value)
    })
    return `${basePath}?${merged.toString()}`
  }
  return { config, locked, href }
}
