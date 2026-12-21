import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useTheme } from '@/hooks/useTheme'

export const TILE_URLS = {
  light: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  fallbackLight: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
  fallbackDark: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
}

export const TILE_ATTRIBUTION = {
  carto: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>',
  satellite: 'Tiles &copy; Esri',
  esriBase: 'Tiles &copy; Esri',
}

export const CARTO_SUBDOMAINS = ['a', 'b', 'c', 'd']
export const TILE_CROSS_ORIGIN = 'anonymous' as const
export const TILE_REFERRER_POLICY = 'strict-origin-when-cross-origin' as const

export function getCartoApiKey(): string {
  if (typeof window !== 'undefined') {
    const runtimeKey = window.__RUNTIME_CONFIG__?.cartoApiKey
    if (typeof runtimeKey === 'string' && runtimeKey.trim()) {
      return runtimeKey.trim()
    }
  }
  const viteKey = import.meta.env.VITE_CARTO_API_KEY
  return typeof viteKey === 'string' ? viteKey.trim() : ''
}

export type CartoTileStyle = 'voyager' | 'light_all' | 'dark_all'

export function buildCartoTileUrl(style: CartoTileStyle, apiKey: string): string {
  const cleanKey = apiKey.trim()
  if (cleanKey) {
    return `https://basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cleanKey)}`
  }
  return style === 'voyager' || style === 'light_all' ? TILE_URLS.light : TILE_URLS.dark
}

const SATELLITE_STORAGE_KEY = 'map-satellite'
const LEGACY_SATELLITE_KEY = 'iett_satellite'
const DEFAULT_SATELLITE_MODE = true
const CARTO_ERROR_FALLBACK_THRESHOLD = 3

const satelliteListeners = new Set<(enabled: boolean) => void>()
const cartoFallbackListeners = new Set<(failed: boolean) => void>()

let cartoFallbackActive = false
let consecutiveCartoErrors = 0
let cartoLoadedOnce = false

function setCartoFallback(failed: boolean): void {
  if (cartoFallbackActive === failed) return
  cartoFallbackActive = failed
  cartoFallbackListeners.forEach((listener) => {
    try {
      listener(failed)
    } catch {
      // Ignore subscriber errors
    }
  })
}

export function resetCartoFallbackForTests(): void {
  cartoFallbackActive = false
  consecutiveCartoErrors = 0
  cartoLoadedOnce = false
}

export function readStoredSatellite(): boolean {
  try {
    const primary = localStorage.getItem(SATELLITE_STORAGE_KEY)
    if (primary === '0') return false
    if (primary === '1') return true
    const legacy = localStorage.getItem(LEGACY_SATELLITE_KEY)
    if (legacy === 'false') return false
    if (legacy === 'true') return true
    return DEFAULT_SATELLITE_MODE
  } catch {
    return DEFAULT_SATELLITE_MODE
  }
}

export function applySatelliteMode(enabled: boolean): void {
  try {
    localStorage.setItem(SATELLITE_STORAGE_KEY, enabled ? '1' : '0')
    localStorage.setItem(LEGACY_SATELLITE_KEY, String(enabled))
  } catch {
    // Ignore storage quota / security errors
  }
  satelliteListeners.forEach((listener) => {
    try {
      listener(enabled)
    } catch {
      // Ignore subscriber errors
    }
  })
}

export function useMapTiles(options?: { satelliteOverride?: boolean | null; themeOverride?: 'dark' | 'amoled' | 'light' | null }) {
  const { theme } = useTheme()
  const [storedSatellite, setSatellite] = useState<boolean>(readStoredSatellite)
  const [cartoFallback, setCartoFallbackState] = useState<boolean>(cartoFallbackActive)
  const [runtimeCartoKey, setRuntimeCartoKey] = useState<string>(getCartoApiKey)
  const satellite = options?.satelliteOverride != null ? options.satelliteOverride : storedSatellite
  const effectiveTheme = options?.themeOverride ?? theme
  const satelliteRef = useRef(storedSatellite)
  const syncListener = useCallback((next: boolean) => {
    satelliteRef.current = next
    setSatellite(next)
  }, [])

  useEffect(() => {
    satelliteListeners.add(syncListener)
    cartoFallbackListeners.add(setCartoFallbackState)

    const onStorage = (e: StorageEvent) => {
      if (e.key === SATELLITE_STORAGE_KEY || e.key === LEGACY_SATELLITE_KEY) {
        syncListener(readStoredSatellite())
      }
    }
    const onRuntimeConfig = () => {
      const nextKey = getCartoApiKey()
      setRuntimeCartoKey((prev) => {
        if (nextKey && nextKey !== prev) {
          consecutiveCartoErrors = 0
          setCartoFallback(false)
        }
        return nextKey
      })
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('iett:runtime-config', onRuntimeConfig)
    // Catch runtime-config.js completions that landed between initial render and effect mount.
    onRuntimeConfig()

    return () => {
      satelliteListeners.delete(syncListener)
      cartoFallbackListeners.delete(setCartoFallbackState)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('iett:runtime-config', onRuntimeConfig)
    }
  }, [syncListener])

  const setSatelliteMode = useCallback((enabled: boolean) => {
    applySatelliteMode(enabled)
  }, [])

  const toggleSatellite = useCallback(() => {
    // Broadcast outside React's state updater, which can run during render.
    applySatelliteMode(!satelliteRef.current)
  }, [])

  const cartoKey = getCartoApiKey() || runtimeCartoKey
  const cartoStyle: CartoTileStyle = effectiveTheme === 'light' ? 'voyager' : 'dark_all'
  const usingCarto = !satellite && !cartoFallback

  const currentUrl = satellite
    ? TILE_URLS.satellite
    : cartoFallback
      ? (effectiveTheme === 'light' ? TILE_URLS.fallbackLight : TILE_URLS.fallbackDark)
      : buildCartoTileUrl(cartoStyle, cartoKey)

  const currentAttribution = satellite
    ? TILE_ATTRIBUTION.satellite
    : cartoFallback
      ? TILE_ATTRIBUTION.esriBase
      : TILE_ATTRIBUTION.carto

  const currentSubdomains: string | string[] =
    satellite || cartoFallback || cartoKey ? 'abc' : CARTO_SUBDOMAINS

  const tileEventHandlers = useMemo(
    () => ({
      tileload: () => {
        if (usingCarto) {
          cartoLoadedOnce = true
          consecutiveCartoErrors = 0
        }
      },
      tileerror: () => {
        if (!usingCarto || cartoLoadedOnce) return
        consecutiveCartoErrors += 1
        if (consecutiveCartoErrors >= CARTO_ERROR_FALLBACK_THRESHOLD) {
          setCartoFallback(true)
        }
      },
    }),
    [usingCarto],
  )

  const mapClassName = satellite ? 'map-satellite' : 'map-base'
  const tileClassName = satellite ? 'leaflet-tiles-satellite' : 'leaflet-tiles-base'

  return {
    currentUrl,
    currentAttribution,
    currentSubdomains,
    tileCrossOrigin: TILE_CROSS_ORIGIN,
    tileReferrerPolicy: TILE_REFERRER_POLICY,
    tileEventHandlers,
    cartoFallback,
    satellite,
    toggleSatellite,
    setSatelliteMode,
    mapClassName,
    tileClassName,
  }
}
