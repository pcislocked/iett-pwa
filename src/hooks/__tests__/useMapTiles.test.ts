import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
<<<<<<< HEAD
=======
import * as L from 'leaflet'
>>>>>>> origin/feat/carto-runtime-key-and-locale-loader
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
<<<<<<< HEAD
    expect(TILE_ATTRIBUTION.satellite).toBe('Tiles &copy; Esri')
    expect(TILE_URLS.light).toContain('/rastertiles/voyager/')
=======
>>>>>>> origin/feat/carto-runtime-key-and-locale-loader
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

<<<<<<< HEAD
=======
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
      'https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}{r}.png?key=cb1_test_runtime_key',
    )
  })

  it('falls back to VITE_CARTO_API_KEY when runtime config is empty', () => {
    vi.stubEnv('VITE_CARTO_API_KEY', 'cb1_test_vite_key')
    const { result } = renderHook(() => useMapTiles())

    expect(result.current.currentUrl).toBe(
      'https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=cb1_test_vite_key',
    )
    expect(result.current.currentSubdomains).toBe('abc')
  })

>>>>>>> origin/feat/carto-runtime-key-and-locale-loader
  it('toggles satellite mode on and off and updates classes, subdomains, and storage', () => {
    const { result } = renderHook(() => useMapTiles())

    act(() => {
      result.current.toggleSatellite()
    })

    expect(result.current.satellite).toBe(true)
    expect(result.current.currentUrl).toBe(TILE_URLS.satellite)
    expect(result.current.currentAttribution).toBe(TILE_ATTRIBUTION.satellite)
<<<<<<< HEAD
    expect(result.current.currentSubdomains).toBeUndefined()
=======
    expect(result.current.currentSubdomains).toBe('abc')
>>>>>>> origin/feat/carto-runtime-key-and-locale-loader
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
<<<<<<< HEAD
    expect(result.current.currentSubdomains).toBeUndefined()
=======
    expect(result.current.currentSubdomains).toBe('abc')
>>>>>>> origin/feat/carto-runtime-key-and-locale-loader
    expect(result.current.mapClassName).toBe('map-satellite')
    expect(result.current.tileClassName).toBe('leaflet-tiles-satellite')
  })

<<<<<<< HEAD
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
=======
  it('prefers runtime config over VITE env, ignores whitespace keys, encodes special chars, and builds Leaflet TileLayer safely', () => {
    vi.stubEnv('VITE_CARTO_API_KEY', 'cb1_vite_fallback')
    window.__RUNTIME_CONFIG__ = { cartoApiKey: '   ' }
    const { result: wsRes } = renderHook(() => useMapTiles())
    expect(wsRes.current.currentUrl).toContain('key=cb1_vite_fallback')

    window.__RUNTIME_CONFIG__ = { cartoApiKey: 'cb1_runtime+special=1&a=2' }
    const { result: rtRes } = renderHook(() => useMapTiles())
    expect(rtRes.current.currentUrl).toContain('key=cb1_runtime%2Bspecial%3D1%26a%3D2')

    // Verify Leaflet TileLayer never throws on subdomains across keyed, satellite, and unkeyed fallback
    const keyedLayer = new L.TileLayer(rtRes.current.currentUrl, { subdomains: rtRes.current.currentSubdomains })
    const keyedTileUrl = keyedLayer.getTileUrl({ x: 1, y: 2, z: 3 } as L.Coords)
    expect(keyedTileUrl).toContain('basemaps.cartocdn.com/rastertiles/dark_all/')
    expect(keyedTileUrl).toContain('key=cb1_runtime%2Bspecial%3D1%26a%3D2')

    delete window.__RUNTIME_CONFIG__
    vi.stubEnv('VITE_CARTO_API_KEY', '')
    const { result: fallbackRes } = renderHook(() => useMapTiles())
    const unkeyedLayer = new L.TileLayer(fallbackRes.current.currentUrl, { subdomains: fallbackRes.current.currentSubdomains })
    expect(unkeyedLayer.getTileUrl({ x: 1, y: 2, z: 3 } as L.Coords)).toMatch(/^https:\/\/[a-d]\.basemaps\.cartocdn\.com\/dark_all\//)

    act(() => {
      fallbackRes.current.toggleSatellite()
    })
    const satLayer = new L.TileLayer(fallbackRes.current.currentUrl, { subdomains: fallbackRes.current.currentSubdomains })
    expect(satLayer.getTileUrl({ x: 1, y: 2, z: 3 } as L.Coords)).toContain('server.arcgisonline.com')
>>>>>>> origin/feat/carto-runtime-key-and-locale-loader
  })
})
