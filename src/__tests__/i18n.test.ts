import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import i18n from '@/i18n'
import en from '../../public/locales/en.json'
import tr from '../../public/locales/tr.json'
import ku from '../../public/locales/ku.json'

function collectLeafKeys(obj: unknown, prefix = '', checkBlank = false): string[] {
  let keys: string[] = []
  if (!obj || typeof obj !== 'object') return keys
  const record = obj as Record<string, unknown>
  for (const key in record) {
    const val = record[key]
    if (typeof val === 'object' && val !== null) {
      keys = keys.concat(collectLeafKeys(val, `${prefix}${key}.`, checkBlank))
    } else {
      if (checkBlank) expect(val, `${prefix}${key}`).toBe('\u2800')
      keys.push(`${prefix}${key}`)
    }
  }
  return keys
}

function walkSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      results.push(...walkSourceFiles(fullPath))
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath)
    }
  }
  return results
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
    const trKeys = collectLeafKeys(tr).sort()
    expect(collectLeafKeys(en).sort()).toEqual(trKeys)
    expect(collectLeafKeys(ku, '', true).sort()).toEqual(trKeys)
  })

  it('all_static_translation_keys_in_source_exist_in_all_locales', () => {
    const trKeySet = new Set(collectLeafKeys(tr))
    const enKeySet = new Set(collectLeafKeys(en))
    const kuKeySet = new Set(collectLeafKeys(ku))
    const srcRoot = path.resolve(__dirname, '..')
    const files = walkSourceFiles(srcRoot)
    const missing: string[] = []
    const tCallRe = /\bt\(\s*['"]([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)['"]/g

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8')
      let match: RegExpExecArray | null
      while ((match = tCallRe.exec(content)) !== null) {
        const key = match[1]
        if (!trKeySet.has(key) || !enKeySet.has(key) || !kuKeySet.has(key)) {
          missing.push(`${path.relative(srcRoot, file)} -> ${key}`)
        }
      }
    }

    expect(missing).toEqual([])
  })
})
