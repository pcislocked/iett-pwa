import { useState, useCallback, useEffect } from 'react'
import { useTheme } from '@/hooks/useTheme'

export const TILE_URLS = {
<<<<<<< HEAD
  light: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
=======
  light: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
>>>>>>> origin/feat/carto-runtime-key-and-locale-loader
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
}

export const TILE_ATTRIBUTION = {
  carto: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>',
<<<<<<< HEAD
  satellite: 'Tiles &copy; Esri',
}

export const CARTO_SUBDOMAINS = ['a', 'b', 'c', 'd']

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
=======
  satellite: 'Tiles &copy; Esri &mdash; Source: Esri',
>>>>>>> origin/feat/carto-runtime-key-and-locale-loader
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

export function buildCartoTileUrl(style: 'light_all' | 'dark_all', apiKey: string): string {
  const cleanKey = apiKey.trim()
  if (cleanKey) {
    return `https://basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cleanKey)}`
  }
  return style === 'light_all' ? TILE_URLS.light : TILE_URLS.dark
}

export function useMapTiles() {
  const { theme } = useTheme()
  const [satellite, setSatellite] = useState<boolean>(readStoredSatellite)

  useEffect(() => {
    const syncListener = (next: boolean) => setSatellite(next)
    satelliteListeners.add(syncListener)

    const onStorage = (e: StorageEvent) => {
      if (e.key === SATELLITE_STORAGE_KEY || e.key === LEGACY_SATELLITE_KEY) {
        setSatellite(readStoredSatellite())
      }
    }
    window.addEventListener('storage', onStorage)

    return () => {
      satelliteListeners.delete(syncListener)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const setSatelliteMode = useCallback((enabled: boolean) => {
    setSatellite(enabled)
    applySatelliteMode(enabled)
  }, [])

  const toggleSatellite = useCallback(() => {
    setSatellite((prev) => {
      const next = !prev
      applySatelliteMode(next)
      return next
    })
  }, [])

  const cartoKey = getCartoApiKey()
  const cartoStyle: 'light_all' | 'dark_all' = theme === 'light' ? 'light_all' : 'dark_all'
  const currentUrl = satellite
    ? TILE_URLS.satellite
    : buildCartoTileUrl(cartoStyle, cartoKey)

  const currentAttribution = satellite ? TILE_ATTRIBUTION.satellite : TILE_ATTRIBUTION.carto
<<<<<<< HEAD
  const currentSubdomains = satellite ? undefined : CARTO_SUBDOMAINS
=======
  const currentSubdomains: string | string[] = satellite || cartoKey ? 'abc' : CARTO_SUBDOMAINS
>>>>>>> origin/feat/carto-runtime-key-and-locale-loader

  const mapClassName = satellite ? 'map-satellite' : 'map-base'
  const tileClassName = satellite ? 'leaflet-tiles-satellite' : 'leaflet-tiles-base'

  return {
    currentUrl,
    currentAttribution,
    currentSubdomains,
    satellite,
    toggleSatellite,
<<<<<<< HEAD
    setSatelliteMode,
=======
>>>>>>> origin/feat/carto-runtime-key-and-locale-loader
    mapClassName,
    tileClassName,
  }
}
