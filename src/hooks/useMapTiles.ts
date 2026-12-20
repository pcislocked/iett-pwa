import { useState, useCallback, useEffect, useRef } from 'react'
import { useTheme } from '@/hooks/useTheme'

// CARTO raster tiles (basemaps.cartocdn.com) serve .png / @2x.png only
// (verified live: .jpg, .jpeg, and .webp endpoints return HTTP 404).
export const TILE_URLS = {
  light: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
}

export const TILE_ATTRIBUTION = {
  carto: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>',
  satellite: 'Tiles &copy; Esri',
}

export const CARTO_SUBDOMAINS = ['a', 'b', 'c', 'd']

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
const satelliteListeners = new Set<(enabled: boolean) => void>()

function readStoredSatellite(): boolean {
  try {
    return localStorage.getItem(SATELLITE_STORAGE_KEY) === '1' || localStorage.getItem(LEGACY_SATELLITE_KEY) === 'true'
  } catch {
    return false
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

export interface UseMapTilesOptions {
  /** Override satellite mode (e.g. in kiosk/embed URLs) without touching localStorage */
  overrideSatellite?: boolean
}

export function useMapTiles(options?: UseMapTilesOptions) {
  const { theme } = useTheme()
  const [storedSatellite, setStoredSatellite] = useState<boolean>(readStoredSatellite)
  const satellite = options?.overrideSatellite !== undefined ? options.overrideSatellite : storedSatellite
  const satelliteRef = useRef(satellite)
  useEffect(() => {
    satelliteRef.current = satellite
  }, [satellite])
  const syncListener = useCallback((next: boolean) => {
    satelliteRef.current = next
    setStoredSatellite(next)
  }, [])

  useEffect(() => {
    satelliteListeners.add(syncListener)

    const onStorage = (e: StorageEvent) => {
      if (e.key === SATELLITE_STORAGE_KEY || e.key === LEGACY_SATELLITE_KEY) {
        syncListener(readStoredSatellite())
      }
    }
    window.addEventListener('storage', onStorage)

    return () => {
      satelliteListeners.delete(syncListener)
      window.removeEventListener('storage', onStorage)
    }
  }, [syncListener])

  const setSatelliteMode = useCallback((enabled: boolean) => {
    applySatelliteMode(enabled)
  }, [])

  const toggleSatellite = useCallback(() => {
    // Broadcast outside React's state updater, which can run during render.
    applySatelliteMode(!satelliteRef.current)
  }, [])

  const cartoKey = getCartoApiKey()
  const cartoStyle: CartoTileStyle = theme === 'light' ? 'voyager' : 'dark_all'
  const currentUrl = satellite
    ? TILE_URLS.satellite
    : buildCartoTileUrl(cartoStyle, cartoKey)

  const currentAttribution = satellite ? TILE_ATTRIBUTION.satellite : TILE_ATTRIBUTION.carto
  const currentSubdomains: string | string[] = satellite || cartoKey ? 'abc' : CARTO_SUBDOMAINS

  const mapClassName = satellite ? 'map-satellite' : 'map-base'
  const tileClassName = satellite ? 'leaflet-tiles-satellite' : 'leaflet-tiles-base'

  return {
    currentUrl,
    currentAttribution,
    currentSubdomains,
    satellite,
    toggleSatellite,
    setSatelliteMode,
    mapClassName,
    tileClassName,
  }
}
