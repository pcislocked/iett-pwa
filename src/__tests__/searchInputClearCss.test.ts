import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

describe('Search input native clear button suppression (BUG-10)', () => {
  const rawCss = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf-8')
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '')

  it('hides WebKit/Chromium native search cancel and decoration pseudo-elements', () => {
    expect(css).toContain('input[type="search"]::-webkit-search-decoration')
    expect(css).toContain('input[type="search"]::-webkit-search-cancel-button')
    expect(css).toContain('input[type="search"]::-webkit-search-results-button')
    expect(css).toContain('input[type="search"]::-webkit-search-results-decoration')

    const ruleMatch = css.match(/input\[type="search"\]::-webkit-search-decoration[\s\S]*?\{([^}]*)\}/)
    expect(ruleMatch).not.toBeNull()
    const block = ruleMatch![1]
    expect(block).toContain('-webkit-appearance: none;')
    expect(block).toContain('appearance: none;')
    expect(block).toContain('display: none;')
  })
})
