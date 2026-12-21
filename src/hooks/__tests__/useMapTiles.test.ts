import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import {
  useMapTiles,
  TILE_URLS,
  TILE_ATTRIBUTION,
  CARTO_SUBDOMAINS,
  TILE_CROSS_ORIGIN,
  TILE_REFERRER_POLICY,
  resetCartoFallbackForTests,
} from '../useMapTiles'
import { applyTheme } from '../useTheme'

describe('useMapTiles hook', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    vi.stubEnv('VITE_CARTO_API_KEY', '')
    delete window.__RUNTIME_CONFIG__
    resetCartoFallbackForTests()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    delete window.__RUNTIME_CONFIG__
    resetCartoFallbackForTests()
  })

  it('defaults to satellite mode when no preference is stored', () => {
    const { result } = renderHook(() => useMapTiles())

    expect(result.current.satellite).toBe(true)
    expect(result.current.currentUrl).toBe(TILE_URLS.satellite)
    expect(result.current.currentAttribution).toBe(TILE_ATTRIBUTION.satellite)
    expect(result.current.currentSubdomains).toBe('abc')
    expect(result.current.tileCrossOrigin).toBe(TILE_CROSS_ORIGIN)
    expect(result.current.tileReferrerPolicy).toBe(TILE_REFERRER_POLICY)
    expect(result.current.mapClassName).toBe('map-satellite')
    expect(result.current.tileClassName).toBe('leaflet-tiles-satellite')
  })

  it('uses dark base CARTO map when user explicitly opts out of satellite', () => {
    localStorage.setItem('map-satellite', '0')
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

  it('switches normal tile URL when theme is light', () => {
    localStorage.setItem('map-satellite', '0')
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
    localStorage.setItem('map-satellite', '0')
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
    localStorage.setItem('map-satellite', '0')
    vi.stubEnv('VITE_CARTO_API_KEY', 'cb1_test_vite_key')
    const { result } = renderHook(() => useMapTiles())

    expect(result.current.currentUrl).toBe(
      'https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=cb1_test_vite_key',
    )
    expect(result.current.currentSubdomains).toBe('abc')
  })

  it('automatically falls back to Esri base tiles after repeated CARTO tile errors', () => {
    localStorage.setItem('map-satellite', '0')
    window.__RUNTIME_CONFIG__ = { cartoApiKey: 'cb1_test_runtime_key' }
    const { result } = renderHook(() => useMapTiles())

    expect(result.current.cartoFallback).toBe(false)
    act(() => {
      result.current.tileEventHandlers.tileerror()
      result.current.tileEventHandlers.tileerror()
      result.current.tileEventHandlers.tileerror()
    })

    expect(result.current.cartoFallback).toBe(true)
    expect(result.current.currentUrl).toBe(TILE_URLS.fallbackDark)
    expect(result.current.currentAttribution).toBe(TILE_ATTRIBUTION.esriBase)

    act(() => {
      applyTheme('light')
    })
    const { result: lightRes } = renderHook(() => useMapTiles())
    expect(lightRes.current.currentUrl).toBe(TILE_URLS.fallbackLight)
  })

  it('toggles satellite mode off and back on and updates classes, subdomains, and storage', () => {
    const { result } = renderHook(() => useMapTiles())

    act(() => {
      result.current.toggleSatellite()
    })

    expect(result.current.satellite).toBe(false)
    expect(result.current.currentUrl).toBe(TILE_URLS.dark)
    expect(result.current.currentAttribution).toBe(TILE_ATTRIBUTION.carto)
    expect(result.current.currentSubdomains).toEqual(CARTO_SUBDOMAINS)
    expect(result.current.mapClassName).toBe('map-base')
    expect(result.current.tileClassName).toBe('leaflet-tiles-base')
    expect(localStorage.getItem('map-satellite')).toBe('0')

    act(() => {
      result.current.toggleSatellite()
    })

    expect(result.current.satellite).toBe(true)
    expect(result.current.currentUrl).toBe(TILE_URLS.satellite)
    expect(result.current.currentSubdomains).toBe('abc')
    expect(result.current.mapClassName).toBe('map-satellite')
    expect(result.current.tileClassName).toBe('leaflet-tiles-satellite')
    expect(localStorage.getItem('map-satellite')).toBe('1')
  })

  it('keeps rapid toggles from two maps in sync before React commits', () => {
    const first = renderHook(() => useMapTiles())
    const second = renderHook(() => useMapTiles())
    act(() => {
      first.result.current.toggleSatellite()
      second.result.current.toggleSatellite()
    })
    expect(first.result.current.satellite).toBe(true)
    expect(second.result.current.satellite).toBe(true)
    expect(localStorage.getItem('map-satellite')).toBe('1')
  })

  it('syncs satellite mode across hook instances via setSatelliteMode', () => {
    const first = renderHook(() => useMapTiles())
    const second = renderHook(() => useMapTiles())
    expect(first.result.current.satellite).toBe(true)
    expect(second.result.current.satellite).toBe(true)

    act(() => {
      first.result.current.setSatelliteMode(false)
    })

    expect(first.result.current.satellite).toBe(false)
    expect(second.result.current.satellite).toBe(false)
    expect(localStorage.getItem('map-satellite')).toBe('0')
    expect(localStorage.getItem('iett_satellite')).toBe('false')
  })
})
