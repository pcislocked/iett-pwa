import { useState, useCallback } from 'react'
import { useTheme } from '@/hooks/useTheme'

export const TILE_URLS = {
  light: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
}

export const TILE_ATTRIBUTION = {
  carto: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>',
  satellite: 'Tiles &copy; Esri &mdash; Source: Esri',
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

  const cartoKey = getCartoApiKey()
  const cartoStyle: 'light_all' | 'dark_all' = theme === 'light' ? 'light_all' : 'dark_all'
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
    mapClassName,
    tileClassName,
  }
}
