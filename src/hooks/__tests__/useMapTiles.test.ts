import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useMapTiles, TILE_URLS, TILE_ATTRIBUTION, CARTO_SUBDOMAINS } from '../useMapTiles'
import { applyTheme } from '../useTheme'

describe('useMapTiles hook', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    vi.stubEnv('VITE_CARTO_API_KEY', '')
    delete window.__RUNTIME_CONFIG__
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    delete window.__RUNTIME_CONFIG__
  })

  it('initializes with default dark base map and classes', () => {
    const { result } = renderHook(() => useMapTiles())

    expect(result.current.satellite).toBe(false)
    expect(result.current.currentUrl).toBe(TILE_URLS.dark)
    expect(result.current.currentAttribution).toBe(TILE_ATTRIBUTION.carto)
    expect(result.current.currentAttribution).toContain('target="_blank"')
    expect(result.current.currentAttribution).toContain('rel="noopener noreferrer"')
    expect(result.current.currentSubdomains).toEqual(CARTO_SUBDOMAINS)
    expect(result.current.mapClassName).toBe('map-base')
    expect(result.current.tileClassName).toBe('leaflet-tiles-base')
  })

  it('switches tile URL when theme is light', () => {
    act(() => {
      applyTheme('light')
    })

    const { result } = renderHook(() => useMapTiles())
    expect(result.current.currentUrl).toBe(TILE_URLS.light)
    expect(result.current.currentSubdomains).toEqual(CARTO_SUBDOMAINS)
    expect(result.current.mapClassName).toBe('map-base')
    expect(result.current.tileClassName).toBe('leaflet-tiles-base')
  })

  it('uses rastertiles ?key= URL without subdomains when runtime CARTO key is provided', () => {
    window.__RUNTIME_CONFIG__ = { cartoApiKey: 'cb1_test_runtime_key' }
    const { result } = renderHook(() => useMapTiles())

    expect(result.current.currentUrl).toBe(
      'https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=cb1_test_runtime_key',
    )
    expect(result.current.currentSubdomains).toBe('abc')

    act(() => {
      applyTheme('light')
    })
    const { result: lightRes } = renderHook(() => useMapTiles())
    expect(lightRes.current.currentUrl).toBe(
      'https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=cb1_test_runtime_key',
    )
    expect(TILE_ATTRIBUTION.satellite).toBe('Tiles &copy; Esri')
  })

  it('falls back to VITE_CARTO_API_KEY when runtime config is empty', () => {
    vi.stubEnv('VITE_CARTO_API_KEY', 'cb1_test_vite_key')
    const { result } = renderHook(() => useMapTiles())

    expect(result.current.currentUrl).toBe(
      'https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=cb1_test_vite_key',
    )
    expect(result.current.currentSubdomains).toBe('abc')
  })

  it('toggles satellite mode on and off and updates classes, subdomains, and storage', () => {
    const { result } = renderHook(() => useMapTiles())

    act(() => {
      result.current.toggleSatellite()
    })

    expect(result.current.satellite).toBe(true)
    expect(result.current.currentUrl).toBe(TILE_URLS.satellite)
    expect(result.current.currentAttribution).toBe(TILE_ATTRIBUTION.satellite)
    expect(result.current.currentSubdomains).toBe('abc')
    expect(result.current.mapClassName).toBe('map-satellite')
    expect(result.current.tileClassName).toBe('leaflet-tiles-satellite')
    expect(localStorage.getItem('map-satellite')).toBe('1')

    act(() => {
      result.current.toggleSatellite()
    })

    expect(result.current.satellite).toBe(false)
    expect(result.current.currentUrl).toBe(TILE_URLS.dark)
    expect(result.current.currentSubdomains).toEqual(CARTO_SUBDOMAINS)
    expect(result.current.mapClassName).toBe('map-base')
    expect(result.current.tileClassName).toBe('leaflet-tiles-base')
    expect(localStorage.getItem('map-satellite')).toBe('0')
  })

  it('initializes in satellite mode when stored in localStorage', () => {
    localStorage.setItem('map-satellite', '1')

    const { result } = renderHook(() => useMapTiles())
    expect(result.current.satellite).toBe(true)
    expect(result.current.currentUrl).toBe(TILE_URLS.satellite)
    expect(result.current.currentSubdomains).toBe('abc')
    expect(result.current.mapClassName).toBe('map-satellite')
    expect(result.current.tileClassName).toBe('leaflet-tiles-satellite')
  })

  it('keeps rapid toggles from two maps in sync before React commits', () => {
    const first = renderHook(() => useMapTiles())
    const second = renderHook(() => useMapTiles())
    act(() => {
      first.result.current.toggleSatellite()
      second.result.current.toggleSatellite()
    })
    expect(first.result.current.satellite).toBe(false)
    expect(second.result.current.satellite).toBe(false)
    expect(localStorage.getItem('map-satellite')).toBe('0')
  })

  it('syncs satellite mode across hook instances via setSatelliteMode', () => {
    const first = renderHook(() => useMapTiles())
    const second = renderHook(() => useMapTiles())
    expect(first.result.current.satellite).toBe(false)
    expect(second.result.current.satellite).toBe(false)

    act(() => {
      first.result.current.setSatelliteMode(true)
    })

    expect(first.result.current.satellite).toBe(true)
    expect(second.result.current.satellite).toBe(true)
    expect(localStorage.getItem('map-satellite')).toBe('1')
    expect(localStorage.getItem('iett_satellite')).toBe('true')
  })
})
