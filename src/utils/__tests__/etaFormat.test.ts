import { describe, it, expect } from 'vitest'
import i18n from '@/i18n'
import {
  extractDeparCode,
  extractHHMM,
  extractVariantDirectionLetter,
  formatLocalizedEtaRaw,
  formatRelativeAgeSeconds,
  normalizeKapino,
} from '../etaFormat'

describe('etaFormat utilities', () => {
  it('localizes Turkish dk and Yaklaşıyor strings in EN and TR', async () => {
    await i18n.changeLanguage('en')
    try {
      expect(formatLocalizedEtaRaw('4 dk', i18n.t)).toBe('4 min')
      expect(formatLocalizedEtaRaw('4 dk.', i18n.t)).toBe('4 min')
      expect(formatLocalizedEtaRaw('(00:10) 4 dk', i18n.t)).toBe('(00:10) 4 min')
      expect(formatLocalizedEtaRaw('Yaklaşıyor', i18n.t)).toBe('Approaching')
      expect(formatLocalizedEtaRaw('YAKLAŞIYOR', i18n.t)).toBe('Approaching')
      expect(formatLocalizedEtaRaw('00:10', i18n.t)).toBe('00:10')
      expect(formatLocalizedEtaRaw(null, i18n.t)).toBe('')
      expect(formatLocalizedEtaRaw(undefined, i18n.t)).toBe('')
    } finally {
      await i18n.changeLanguage('tr')
    }

    expect(formatLocalizedEtaRaw('4 dk', i18n.t)).toBe('4 dk')
    expect(formatLocalizedEtaRaw('Yaklaşıyor', i18n.t)).toBe('Yaklaşıyor')
  })

  it('extracts Depar branch codes only for non-canonical variants', () => {
    expect(extractDeparCode(null)).toBeNull()
    expect(extractDeparCode('')).toBeNull()
    expect(extractDeparCode('15KB_G_D0')).toBeNull()
    expect(extractDeparCode('15KB_D_G0')).toBeNull()
    expect(extractDeparCode('15TY')).toBeNull()
    expect(extractDeparCode('15TY_D_D2886')).toBe('D2886')
    expect(extractDeparCode('98D_G_D7754')).toBe('D7754')
  })

  it('extracts direction letters, HH:MM times, relative ages, and normalized kapino', async () => {
    expect(extractVariantDirectionLetter('15TY_D_D2886')).toBe('D')
    expect(extractVariantDirectionLetter('15KB_G_D0')).toBe('G')
    expect(extractVariantDirectionLetter('15KB')).toBeNull()

    expect(extractHHMM('2026-12-24 09:30:12')).toBe('09:30')
    expect(extractHHMM('09:30:00')).toBe('09:30')
    expect(extractHHMM(null)).toBeNull()

    expect(normalizeKapino('m-4742')).toBe('M4742')
    expect(normalizeKapino(' C-233 ')).toBe('C233')

    await i18n.changeLanguage('tr')
    expect(formatRelativeAgeSeconds(45, i18n.t)).toBe('45 sn önce')
    expect(formatRelativeAgeSeconds(720, i18n.t)).toBe('12 dk önce')
    expect(formatRelativeAgeSeconds(3600, i18n.t)).toBe('1 sa önce')
    expect(formatRelativeAgeSeconds(3 * 3600 + 57 * 60, i18n.t)).toBe('3 sa 57 dk önce')

    await i18n.changeLanguage('en')
    try {
      expect(formatRelativeAgeSeconds(45, i18n.t)).toBe('45s ago')
      expect(formatRelativeAgeSeconds(720, i18n.t)).toBe('12m ago')
      expect(formatRelativeAgeSeconds(3600, i18n.t)).toBe('1h ago')
      expect(formatRelativeAgeSeconds(3 * 3600 + 57 * 60, i18n.t)).toBe('3 hr 57 min ago')
    } finally {
      await i18n.changeLanguage('tr')
    }
  })
})
