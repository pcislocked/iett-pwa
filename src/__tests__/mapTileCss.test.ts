import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

describe('Map tile filter CSS (BUG-03)', () => {
  const rawCss = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf-8')
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '')

  it('applies tuned dark, light, and satellite filters scoped strictly to TileLayer selectors', () => {
    expect(css).toContain('.leaflet-layer.leaflet-tiles-base .leaflet-tile')
    expect(css).toContain('[data-theme="light"] .leaflet-layer.leaflet-tiles-base .leaflet-tile')
    expect(css).toContain('.leaflet-layer.leaflet-tiles-satellite .leaflet-tile')
    expect(css).not.toContain('--map-tile-filter')
    expect(css).not.toContain(':has(')
    expect(css).not.toContain('.map-base')
    expect(css).not.toContain('.map-satellite')
    const baseDarkRule = css.match(/\.leaflet-layer\.leaflet-tiles-base[\s\S]*?\}/)?.[0] ?? ''
    const baseLightRule = css.match(/\[data-theme="light"\] \.leaflet-layer\.leaflet-tiles-base[\s\S]*?\}/)?.[0] ?? ''
    const satRule = css.match(/\.leaflet-layer\.leaflet-tiles-satellite[\s\S]*?\}/)?.[0] ?? ''
    const offRule = css.match(/:root\[data-map-filter="off"\][\s\S]*?\}/)?.[0] ?? ''
    expect(baseDarkRule).toContain('filter: brightness(1.3) contrast(1.05) saturate(0.5);')
    expect(baseLightRule).toContain('filter: saturate(1.4);')
    expect(satRule).toContain('filter: brightness(1.1) contrast(1.1) saturate(1.4);')
    expect(offRule).toContain('filter: none;')
    expect(baseDarkRule).not.toContain('!important')
    expect(baseLightRule).not.toContain('!important')
    expect(satRule).not.toContain('!important')
    expect(offRule).not.toContain('!important')
  })
})
