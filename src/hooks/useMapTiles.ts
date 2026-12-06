import { useState, useCallback, useEffect } from 'react'
import { useTheme } from '@/hooks/useTheme'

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

  const currentUrl = satellite
    ? TILE_URLS.satellite
    : theme === 'light'
      ? TILE_URLS.light
      : TILE_URLS.dark

  const currentAttribution = satellite ? TILE_ATTRIBUTION.satellite : TILE_ATTRIBUTION.carto
  const currentSubdomains = satellite ? undefined : CARTO_SUBDOMAINS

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
