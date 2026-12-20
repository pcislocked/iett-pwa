import { describe, it, expect, beforeEach, vi } from 'vitest'
import { sanitizeApiBase, loadSettings, SETTINGS_KEY } from '@/utils/settings'
import { cleanupReloadQueryParams, clearOriginCaches, forceReloadForNewVersion } from '@/utils/appUpdate'

describe('Security & PWA Update Hardening', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('rejects credentials in apiBase URLs', () => {
    expect(sanitizeApiBase('https://user:pass@example.com')).toBe('')
  })

  it('strips query parameters and hashes from apiBase', () => {
    expect(sanitizeApiBase('https://api.example.com/v1/?foo=bar#baz')).toBe('https://api.example.com/v1')
  })

  it('sanitizes tampered localStorage apiBase on loadSettings()', () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ apiBase: 'javascript:alert(1)' }))
    expect(loadSettings().apiBase).toBe('')
  })

  it('cleanupReloadQueryParams strips ?v= and &reload= from window URL', () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState')
    window.history.pushState({}, '', '/?v=0.4.12.3&reload=1700000000&keep=1#section')
    cleanupReloadQueryParams()
    expect(replaceSpy).toHaveBeenCalledWith(expect.anything(), '', '/?keep=1#section')
    replaceSpy.mockRestore()
  })

  it('cleanupReloadQueryParams preserves non-update query parameters and URL hash', () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState')
    window.history.pushState({}, '', '/routes?route=500T&v=0.4.12.3&direction=G&reload=123#map')
    cleanupReloadQueryParams()
    expect(replaceSpy).toHaveBeenCalledWith(expect.anything(), '', '/routes?route=500T&direction=G#map')
    replaceSpy.mockRestore()
  })

  it('blocks remote http endpoints when running under https origin', () => {
    const origLocation = window.location
    try {
      Object.defineProperty(window, 'location', {
        writable: true,
        value: { ...origLocation, protocol: 'https:' },
      })
      expect(sanitizeApiBase('http://remote-api.example.com')).toBe('')
      expect(sanitizeApiBase('http://192.168.1.100:8000')).toBe('')
    } finally {
      Object.defineProperty(window, 'location', {
        writable: true,
        value: origLocation,
      })
    }
  })

  it('allows localhost, 127.0.0.1, and [::1] under https origin', () => {
    const origLocation = window.location
    try {
      Object.defineProperty(window, 'location', {
        writable: true,
        value: { ...origLocation, protocol: 'https:' },
      })
      expect(sanitizeApiBase('http://localhost:8000')).toBe('http://localhost:8000')
      expect(sanitizeApiBase('http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000')
      expect(sanitizeApiBase('http://[::1]:8000')).toBe('http://[::1]:8000')
      expect(sanitizeApiBase('https://api.iett.istanbul')).toBe('https://api.iett.istanbul')
    } finally {
      Object.defineProperty(window, 'location', {
        writable: true,
        value: origLocation,
      })
    }
  })

  it('preserves clean relative paths', () => {
    expect(sanitizeApiBase('/api/v1/')).toBe('/api/v1')
    expect(sanitizeApiBase('//invalid-protocol-relative')).toBe('')
  })

  it('clearOriginCaches preserves cache keys starting with workbox-precache and deletes others', async () => {
    const deletedKeys: string[] = []
    const mockCacheKeys = ['workbox-precache-v2-https://iett.app/', 'iett-api', 'map-tiles-v2']

    const mockCaches = {
      keys: vi.fn().mockResolvedValue(mockCacheKeys),
      delete: vi.fn().mockImplementation((key: string) => {
        deletedKeys.push(key)
        return Promise.resolve(true)
      }),
    }

    vi.stubGlobal('caches', mockCaches)

    try {
      await clearOriginCaches()
      expect(deletedKeys).toContain('iett-api')
      expect(deletedKeys).toContain('map-tiles-v2')
      expect(deletedKeys).not.toContain('workbox-precache-v2-https://iett.app/')

      deletedKeys.length = 0
      await clearOriginCaches({ includePrecache: true })
      expect(deletedKeys).toContain('workbox-precache-v2-https://iett.app/')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('preserves precache and SW when a pending worker activates before timeout', async () => {
    const deletedKeys: string[] = []
    const listeners = new Set<() => void>()
    const pendingMock = {
      state: 'installing',
      postMessage: vi.fn(() => {
        pendingMock.state = 'activated'
        listeners.forEach((cb) => cb())
      }),
      addEventListener: vi.fn((_ev: string, cb: () => void) => listeners.add(cb)),
      removeEventListener: vi.fn((_ev: string, cb: () => void) => listeners.delete(cb)),
    }
    const pendingWorker = pendingMock as unknown as ServiceWorker
    const oldController = { state: 'activated' } as ServiceWorker
    const unregister = vi.fn().mockResolvedValue(true)
    const mockReg = {
      waiting: pendingWorker,
      installing: null,
      update: vi.fn().mockResolvedValue(undefined),
      unregister,
    }
    const navigate = vi.fn()

    vi.stubGlobal('caches', {
      keys: vi.fn().mockResolvedValue(['workbox-precache-v2-test', 'iett-api']),
      delete: vi.fn((k: string) => {
        deletedKeys.push(k)
        return Promise.resolve(true)
      }),
    })
    const swDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: oldController,
        getRegistrations: vi.fn().mockResolvedValue([mockReg]),
      },
    })

    try {
      await forceReloadForNewVersion('0.5.0.5', oldController, { swActivateTimeoutMs: 50, navigate })
      expect(unregister).not.toHaveBeenCalled()
      expect(deletedKeys).toContain('iett-api')
      expect(deletedKeys).not.toContain('workbox-precache-v2-test')
      expect(navigate).toHaveBeenCalledWith(expect.stringContaining('v=0.5.0.5'))
    } finally {
      if (swDescriptor) Object.defineProperty(navigator, 'serviceWorker', swDescriptor)
      vi.unstubAllGlobals()
    }
  })

  it('preserves precache and SW when a new controller already claimed control before reload', async () => {
    const deletedKeys: string[] = []
    const oldController = { state: 'redundant' } as ServiceWorker
    const newController = { state: 'activated' } as ServiceWorker
    const unregister = vi.fn().mockResolvedValue(true)
    const mockReg = {
      waiting: null,
      installing: null,
      update: vi.fn().mockResolvedValue(undefined),
      unregister,
    }
    const navigate = vi.fn()

    vi.stubGlobal('caches', {
      keys: vi.fn().mockResolvedValue(['workbox-precache-v2-test', 'iett-api']),
      delete: vi.fn((k: string) => {
        deletedKeys.push(k)
        return Promise.resolve(true)
      }),
    })
    const swDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: newController,
        getRegistrations: vi.fn().mockResolvedValue([mockReg]),
      },
    })

    try {
      await forceReloadForNewVersion('0.5.0.5', oldController, { swActivateTimeoutMs: 50, navigate })
      expect(unregister).not.toHaveBeenCalled()
      expect(deletedKeys).toContain('iett-api')
      expect(deletedKeys).not.toContain('workbox-precache-v2-test')
      expect(navigate).toHaveBeenCalledTimes(1)
    } finally {
      if (swDescriptor) Object.defineProperty(navigator, 'serviceWorker', swDescriptor)
      vi.unstubAllGlobals()
    }
  })

  it('unregisters stale SW and clears precache when controller stays stuck after activation timeout', async () => {
    const deletedKeys: string[] = []
    const oldController = { state: 'activated' } as ServiceWorker
    const stuckWorker = {
      state: 'installing',
      postMessage: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as ServiceWorker
    const unregister = vi.fn().mockResolvedValue(true)
    const mockReg = {
      waiting: null,
      installing: stuckWorker,
      update: vi.fn().mockResolvedValue(undefined),
      unregister,
    }
    const navigate = vi.fn()

    vi.stubGlobal('caches', {
      keys: vi.fn().mockResolvedValue(['workbox-precache-v2-test', 'iett-api']),
      delete: vi.fn((k: string) => {
        deletedKeys.push(k)
        return Promise.resolve(true)
      }),
    })
    const swDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: oldController,
        getRegistrations: vi.fn().mockResolvedValue([mockReg]),
      },
    })

    try {
      await forceReloadForNewVersion('0.5.0.5', oldController, { swActivateTimeoutMs: 20, navigate })
      expect(unregister).toHaveBeenCalledTimes(1)
      expect(deletedKeys).toContain('workbox-precache-v2-test')
      expect(deletedKeys).toContain('iett-api')
      expect(navigate).toHaveBeenCalledTimes(1)
    } finally {
      if (swDescriptor) Object.defineProperty(navigator, 'serviceWorker', swDescriptor)
      vi.unstubAllGlobals()
    }
  })

  it('preserves precache when no controlling SW exists', async () => {
    const deletedKeys: string[] = []
    const unregister = vi.fn().mockResolvedValue(true)
    const mockReg = {
      waiting: null,
      installing: null,
      update: vi.fn().mockResolvedValue(undefined),
      unregister,
    }
    const navigate = vi.fn()

    vi.stubGlobal('caches', {
      keys: vi.fn().mockResolvedValue(['workbox-precache-v2-test', 'iett-api']),
      delete: vi.fn((k: string) => {
        deletedKeys.push(k)
        return Promise.resolve(true)
      }),
    })
    const swDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        getRegistrations: vi.fn().mockResolvedValue([mockReg]),
      },
    })

    try {
      await forceReloadForNewVersion('0.5.0.5', null, { swActivateTimeoutMs: 20, navigate })
      expect(unregister).not.toHaveBeenCalled()
      expect(deletedKeys).toContain('iett-api')
      expect(deletedKeys).not.toContain('workbox-precache-v2-test')
      expect(navigate).toHaveBeenCalledTimes(1)
    } finally {
      if (swDescriptor) Object.defineProperty(navigator, 'serviceWorker', swDescriptor)
      vi.unstubAllGlobals()
    }
  })
})
