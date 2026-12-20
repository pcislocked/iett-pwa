import { describe, it, expect, beforeEach } from 'vitest'
import i18n from '@/i18n'
import en from '../../public/locales/en.json'
import tr from '../../public/locales/tr.json'
import ku from '../../public/locales/ku.json'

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
    const getKeys = (obj: unknown, prefix = '', checkBlank = false): string[] => {
      let keys: string[] = []
      if (!obj || typeof obj !== 'object') return keys
      const record = obj as Record<string, unknown>
      for (const key in record) {
        const val = record[key]
        if (typeof val === 'object' && val !== null) {
          keys = keys.concat(getKeys(val, `${prefix}${key}.`, checkBlank))
        } else {
          if (checkBlank) expect(val, `${prefix}${key}`).toBe('\u2800')
          keys.push(`${prefix}${key}`)
        }
      }
      return keys
    }

    const trKeys = getKeys(tr).sort()
    expect(getKeys(en).sort()).toEqual(trKeys)
    expect(getKeys(ku, '', true).sort()).toEqual(trKeys)
  })
})
