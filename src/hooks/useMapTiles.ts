import { useState, useCallback } from 'react'
import { useTheme } from '@/hooks/useTheme'

export const TILE_URLS = {
  light: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
}

export const TILE_ATTRIBUTION = {
  esri: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
  carto: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
  satellite: 'Tiles &copy; Esri &mdash; Source: Esri',
}

export const CARTO_SUBDOMAINS = ['a', 'b', 'c', 'd']

export function useMapTiles() {
  const { theme } = useTheme()
  const [satellite, setSatellite] = useState(() => {
    try {
      return localStorage.getItem('map-satellite') === '1' || localStorage.getItem('iett_satellite') === 'true'
    } catch {
      return false
    }
  })

  const toggleSatellite = useCallback(() => {
    setSatellite((s) => {
      const next = !s
      try {
        localStorage.setItem('map-satellite', next ? '1' : '0')
        localStorage.setItem('iett_satellite', String(next))
      } catch {
        // Ignore storage quota / security errors
      }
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
    mapClassName,
    tileClassName,
  }
}
