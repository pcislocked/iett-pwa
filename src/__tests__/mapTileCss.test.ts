import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

describe('Map tile filter CSS (BUG-03)', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf-8')

  it('scopes filters to TileLayer classes without immutable container overrides or :has()', () => {
    expect(css).toContain('.leaflet-layer.leaflet-tiles-base .leaflet-tile')
    expect(css).toContain('.leaflet-layer.leaflet-tiles-satellite .leaflet-tile')
    expect(css).not.toContain('.map-satellite .leaflet-tile')
    expect(css).not.toContain('.map-base .leaflet-tile-pane')
    expect(css).not.toContain(':has(.leaflet-tiles-satellite)')
  })
})
