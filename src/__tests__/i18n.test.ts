import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, beforeEach } from 'vitest'
import i18n from '@/i18n'
import en from '../../public/locales/en.json'
import tr from '../../public/locales/tr.json'
import ku from '../../public/locales/ku.json'

function collectKeys(obj: unknown, prefix = '', checkBlank = false): string[] {
  let keys: string[] = []
  if (!obj || typeof obj !== 'object') return keys
  const record = obj as Record<string, unknown>
  for (const key in record) {
    const val = record[key]
    if (typeof val === 'object' && val !== null) {
      keys = keys.concat(collectKeys(val, `${prefix}${key}.`, checkBlank))
    } else {
      if (checkBlank) expect(val, `${prefix}${key}`).toBe('\u2800')
      keys.push(`${prefix}${key}`)
    }
  }
  return keys
}

function walkSourceFiles(dir: string): string[] {
  let out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') out = out.concat(walkSourceFiles(full))
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      out.push(full)
    }
  }
  return out
}

describe('i18n configuration', () => {
  beforeEach(async () => {
    // wait for init
    await i18n.init()
  })

  it('i18n_loads_turkish_by_default', () => {
    expect(i18n.language).toBe('tr')
  })

  it('i18n_switches_language_when_invoked', async () => {
    await i18n.changeLanguage('en')
    expect(i18n.language).toBe('en')
    await i18n.changeLanguage('tr')
    expect(i18n.language).toBe('tr')
  })

  it('translations_json_files_have_matching_keys', () => {
    const trKeys = collectKeys(tr).sort()
    expect(collectKeys(en).sort()).toEqual(trKeys)
    expect(collectKeys(ku, '', true).sort()).toEqual(trKeys)
  })

  it('all static t(...) keys referenced in src exist in locale files', () => {
    const knownKeys = new Set(collectKeys(tr))
    const srcRoot = path.resolve(__dirname, '..')
    const missing: string[] = []
    const pattern = /\bt\(\s*['"]([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)['"]/g

    for (const file of walkSourceFiles(srcRoot)) {
      const content = fs.readFileSync(file, 'utf-8')
      for (const match of content.matchAll(pattern)) {
        const key = match[1]
        if (!knownKeys.has(key)) {
          missing.push(`${key} (${path.relative(srcRoot, file)})`)
        }
      }
    }

    expect(missing).toEqual([])
  })
})
