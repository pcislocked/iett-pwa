import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const PAGES_DIR = path.resolve(__dirname, '../pages')
const INDEX_CSS_PATH = path.resolve(__dirname, '../index.css')

const CONTENT_PAGES = [
  'Home.tsx',
  'SearchPage.tsx',
  'SettingsPage.tsx',
  'ChangelogPage.tsx',
  'AracQueryPage.tsx',
  'AnnouncementsPage.tsx',
  'PinnedManagePage.tsx',
  'AracBusOverlayPage.tsx',
  'StopPage.tsx',
  'RoutePage.tsx',
  'FavoritesPage.tsx',
  'NearbyPage.tsx',
]

describe('Desktop page width consistency (BUG-09)', () => {
  it('defines .page-container with w-full max-w-2xl mx-auto in src/index.css', () => {
    const rawCss = fs.readFileSync(INDEX_CSS_PATH, 'utf-8')
    const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/\.page-container\s*\{[^}]*@apply[^}]*w-full[^}]*max-w-2xl[^}]*mx-auto/)
  })

  it('uses the unified max-w-2xl / page-container width across all content pages', () => {
    for (const file of CONTENT_PAGES) {
      const src = fs.readFileSync(path.join(PAGES_DIR, file), 'utf-8')
      const usesUnifiedWidth = src.includes('page-container') || src.includes('max-w-2xl')
      expect(usesUnifiedWidth, `${file} must use page-container or max-w-2xl`).toBe(true)
    }
  })

  it('removes mismatched legacy page root max-width classes from Settings, Changelog, and AracQuery', () => {
    const settingsSrc = fs.readFileSync(path.join(PAGES_DIR, 'SettingsPage.tsx'), 'utf-8')
    const changelogSrc = fs.readFileSync(path.join(PAGES_DIR, 'ChangelogPage.tsx'), 'utf-8')
    const aracQuerySrc = fs.readFileSync(path.join(PAGES_DIR, 'AracQueryPage.tsx'), 'utf-8')

    expect(settingsSrc).not.toContain('max-w-lg mx-auto')
    expect(changelogSrc).not.toContain('max-w-xl mx-auto')
    expect(aracQuerySrc).not.toContain('max-w-md mx-auto')
  })

  it('keeps MapPage intentionally full-bleed (no root page-container wrapper)', () => {
    const mapSrc = fs.readFileSync(path.join(PAGES_DIR, 'MapPage.tsx'), 'utf-8')
    expect(mapSrc).not.toContain('page-container')
  })
})
