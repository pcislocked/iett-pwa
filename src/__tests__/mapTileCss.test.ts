import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

describe('Map tile filter CSS (BUG-03)', () => {
  const rawCss = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf-8')
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '')

  it('scopes filters to TileLayer classes without immutable container overrides, :has(), or !important', () => {
    expect(css).toContain('.leaflet-layer.leaflet-tiles-base .leaflet-tile')
    expect(css).toContain('filter: var(--map-tile-filter, none);')
    expect(css).toContain('.leaflet-layer.leaflet-tiles-satellite .leaflet-tile')
    expect(css).toContain('filter: contrast(1.05);')
    expect(css).not.toContain(':has(')
    expect(css).not.toContain('.map-base')
    expect(css).not.toContain('.map-satellite')
    const baseRule = css.match(/\.leaflet-layer\.leaflet-tiles-base[\s\S]*?\}/)?.[0] ?? ''
    const satRule = css.match(/\.leaflet-layer\.leaflet-tiles-satellite[\s\S]*?\}/)?.[0] ?? ''
    expect(baseRule).not.toContain('!important')
    expect(satRule).not.toContain('!important')
  })
})
