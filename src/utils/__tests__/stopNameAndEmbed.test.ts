import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  backfillStopNameInStorage,
  isPlaceholderStopName,
  resolveDisplayStopName,
} from '@/utils/stopNameUtils'
import { parseEmbedConfig } from '@/hooks/useEmbedConfig'
import { validateBackupPayload } from '@/utils/backupValidation'
import { performFactoryReset } from '@/utils/factoryReset'

describe('stopNameUtils placeholder detection & backfill', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('detects placeholder stop names while preserving custom nicknames', () => {
    expect(isPlaceholderStopName('Durak #114071', '114071')).toBe(true)
    expect(isPlaceholderStopName('Stop #114071', '114071')).toBe(true)
    expect(isPlaceholderStopName('114071', '114071')).toBe(true)
    expect(isPlaceholderStopName('\u2800', '114071')).toBe(true)
    expect(isPlaceholderStopName('Ev Durağı', '114071')).toBe(false)
    expect(resolveDisplayStopName('Durak #114071', 'HACIOSMAN METRO', '114071')).toBe('HACIOSMAN METRO')
    expect(resolveDisplayStopName('Ev Durağı', 'HACIOSMAN METRO', '114071')).toBe('Ev Durağı')
  })

  it('backfills localStorage recents, favorites, and pinnedStops without overwriting custom nicknames', () => {
    localStorage.setItem('iett_recent', JSON.stringify([
      { kind: 'stop', code: '114071', name: 'Durak #114071' },
    ]))
    localStorage.setItem('iett_favorites', JSON.stringify([
      { kind: 'stop', dcode: '114071', name: 'Durak #114071' },
    ]))
    localStorage.setItem('iett-prefs', JSON.stringify({
      pinnedStops: [
        { dcode: '114071', nick: 'Durak #114071', order: 0 },
        { dcode: '223001', nick: 'İş Durağı', order: 1 },
      ],
      nicknames: { '223001': 'İş Durağı' },
      favStops: [{ dcode: '114071', name: '114071' }],
    }))

    expect(backfillStopNameInStorage('114071', 'HACIOSMAN METRO')).toBe(true)
    expect(backfillStopNameInStorage('223001', 'HAREM İSKELE')).toBe(false)

    expect(JSON.parse(localStorage.getItem('iett_recent')!)[0].name).toBe('HACIOSMAN METRO')
    expect(JSON.parse(localStorage.getItem('iett_favorites')!)[0].name).toBe('HACIOSMAN METRO')
    const prefs = JSON.parse(localStorage.getItem('iett-prefs')!)
    expect(prefs.pinnedStops[0].nick).toBe('HACIOSMAN METRO')
    expect(prefs.pinnedStops[1].nick).toBe('İş Durağı')
    expect(prefs.favStops[0].name).toBe('HACIOSMAN METRO')
  })
})

describe('parseEmbedConfig', () => {
  it('parses and clamps all 16 embed/kiosk URL parameters', () => {
    const cfg = parseEmbedConfig(
      '/embed/stops/401031',
      '?theme=amoled&lang=en&refresh=2&map=split&mapHeight=95&density=compact&routes=14M,19F&max=999&announcements=0&timebar=1&header=0&satellite=1&wakelock=0&interactive=1',
    )
    expect(cfg.isHeadless).toBe(true)
    expect(cfg.embed).toBe(true)
    expect(cfg.theme).toBe('amoled')
    expect(cfg.lang).toBe('en')
    expect(cfg.refreshSec).toBe(5)
    expect(cfg.map).toBe('split')
    expect(cfg.mapHeight).toBe(70)
    expect(cfg.density).toBe('compact')
    expect(cfg.routes).toEqual(['14M', '19F'])
    expect(cfg.max).toBe(50)
    expect(cfg.announcements).toBe(false)
    expect(cfg.timebar).toBe(true)
    expect(cfg.header).toBe(false)
    expect(cfg.satellite).toBe(true)
    expect(cfg.wakelock).toBe(false)
    expect(cfg.interactive).toBe(true)
  })
})

describe('validateBackupPayload & performFactoryReset', () => {
  it('rejects malformed or unsafe backup payloads and accepts valid v2 backups', () => {
    expect(validateBackupPayload(null).valid).toBe(false)
    expect(validateBackupPayload({ _schemaVersion: 2, _app: 'iett-pwa', preferences: { nearbyRadius: 999999 } }).valid).toBe(false)
    expect(validateBackupPayload({
      _schemaVersion: 2,
      _app: 'iett-pwa',
      preferences: {},
      settings: { apiBase: 'javascript:alert(1)' },
    }).valid).toBe(false)
    expect(validateBackupPayload({
      _schemaVersion: 2,
      _app: 'iett-pwa',
      preferences: { pinnedStops: [{ dcode: '401031', nick: 'Kadıköy' }], nearbyRadius: 1000 },
      settings: { apiBase: '/proxy' },
      ui: { theme: 'amoled', language: 'tr' },
    }).valid).toBe(true)
  })

  it('clears app storage keys on factory reset', async () => {
    localStorage.setItem('iett-prefs', '{}')
    localStorage.setItem('iett_favorites', '[]')
    localStorage.setItem('iett_recent', '[]')
    localStorage.setItem('map-satellite', '1')
    sessionStorage.setItem('arac-session-global', 'value')
    sessionStorage.setItem('iett:github-releases-cache', '[]')
    sessionStorage.setItem('another-app', 'keep')
    localStorage.setItem('iett-unrelated', 'keep')
    await performFactoryReset()
    expect(sessionStorage.getItem('arac-session-global')).toBeNull()
    expect(sessionStorage.getItem('iett:github-releases-cache')).toBeNull()
    expect(sessionStorage.getItem('another-app')).toBe('keep')
    expect(localStorage.getItem('iett-unrelated')).toBe('keep')
    expect(localStorage.getItem('iett-prefs')).toBeNull()
    expect(localStorage.getItem('iett_favorites')).toBeNull()
    expect(localStorage.getItem('iett_recent')).toBeNull()
    expect(localStorage.getItem('map-satellite')).toBeNull()
  })

  it('reports a partial reset and only attempts application runtime caches', async () => {
    const remove = vi.fn().mockRejectedValueOnce(new Error('blocked')).mockResolvedValue(true)
    vi.stubGlobal('caches', { keys: async () => ['other-iett', 'iett-api', 'workbox-precache', 'map-tiles-v2'], delete: remove })
    try {
      await expect(performFactoryReset()).rejects.toThrow('Incomplete factory reset')
      expect(remove.mock.calls).toEqual([['iett-api'], ['map-tiles-v2']])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
