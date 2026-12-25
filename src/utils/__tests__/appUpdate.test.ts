import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import pkg from '../../../package.json'
import {
  cleanupReloadQueryParams,
  clearOriginCaches,
  forceReloadForNewVersion,
  getCurrentAppVersion,
  setupAppUpdateChecks,
} from '@/utils/appUpdate'

async function flushAsync(turns = 32): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve()
  }
}

describe('appUpdate utilities', () => {
  const origLocation = window.location
  const origServiceWorkerDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker')
  const origCachesDescriptor = Object.getOwnPropertyDescriptor(window, 'caches')
  const origVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
  let activeCleanup: (() => void) | null = null

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  afterEach(() => {
    activeCleanup?.()
    activeCleanup = null
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()

    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: origLocation,
    })

    if (origServiceWorkerDescriptor) {
      Object.defineProperty(navigator, 'serviceWorker', origServiceWorkerDescriptor)
    } else {
      Reflect.deleteProperty(navigator, 'serviceWorker')
    }

    if (origCachesDescriptor) {
      Object.defineProperty(window, 'caches', origCachesDescriptor)
    } else {
      Reflect.deleteProperty(window, 'caches')
    }

    if (origVisibilityDescriptor) {
      Object.defineProperty(document, 'visibilityState', origVisibilityDescriptor)
    } else {
      Reflect.deleteProperty(document, 'visibilityState')
    }
  })

  function setVisibility(state: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => state,
    })
  }

  function mockLocationReplace(href = 'https://iett.example/') {
    const replace = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: {
        ...origLocation,
        href,
        replace,
      },
    })
    return replace
  }

  function mockServiceWorkerApi(value: Partial<ServiceWorkerContainer>) {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value,
    })
  }

  describe('getCurrentAppVersion', () => {
    it('returns __APP_VERSION__ when defined and falls back to package.json version otherwise', () => {
      vi.stubGlobal('__APP_VERSION__', '9.8.7')
      expect(getCurrentAppVersion()).toBe('9.8.7')

      vi.stubGlobal('__APP_VERSION__', undefined)
      expect(getCurrentAppVersion()).toBe(pkg.version)
    })
  })

  describe('cleanupReloadQueryParams and clearOriginCaches edge cases', () => {
    it('does nothing when reload query params are absent and ignores replaceState failures', () => {
      const replaceSpy = vi.spyOn(window.history, 'replaceState')
      window.history.pushState({}, '', '/stops/301341?tab=arrivals')
      replaceSpy.mockClear()

      cleanupReloadQueryParams()
      expect(replaceSpy).not.toHaveBeenCalled()

      window.history.pushState({}, '', '/stops/301341?v=1.0.0&reload=42')
      replaceSpy.mockImplementationOnce(() => {
        throw new Error('SecurityError')
      })
      expect(() => cleanupReloadQueryParams()).not.toThrow()
    })

    it('handles missing caches API and cache deletion failures gracefully', async () => {
      Reflect.deleteProperty(window, 'caches')
      await expect(clearOriginCaches()).resolves.toBeUndefined()

      vi.stubGlobal('caches', {
        keys: vi.fn().mockRejectedValue(new Error('Storage unavailable')),
        delete: vi.fn(),
      })
      await expect(clearOriginCaches()).resolves.toBeUndefined()
    })
  })

  describe('forceReloadForNewVersion resilience and SW activation states', () => {
    it('suppresses duplicate reload within cooldown window and allows reload after cooldown', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-25T10:00:00Z'))
      const navigate = vi.fn()
      Reflect.deleteProperty(navigator, 'serviceWorker')
      Reflect.deleteProperty(window, 'caches')

      await forceReloadForNewVersion('0.5.3', null, { navigate })
      expect(navigate).toHaveBeenCalledTimes(1)
      expect(navigate).toHaveBeenCalledWith(expect.stringContaining('v=0.5.3'))

      // Within 60s cooldown for same version: blocked
      vi.advanceTimersByTime(30_000)
      await forceReloadForNewVersion('0.5.3', null, { navigate })
      expect(navigate).toHaveBeenCalledTimes(1)

      // Past 60s cooldown: allowed again
      vi.advanceTimersByTime(31_000)
      await forceReloadForNewVersion('0.5.3', null, { navigate })
      expect(navigate).toHaveBeenCalledTimes(2)
    })

    it('falls back to sessionStorage guard when localStorage throws, and survives both failing', async () => {
      const navigate = vi.fn()
      Reflect.deleteProperty(navigator, 'serviceWorker')
      Reflect.deleteProperty(window, 'caches')

      const origGetItem = Storage.prototype.getItem
      const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
        if (this === localStorage) {
          throw new DOMException('Denied', 'SecurityError')
        }
        return origGetItem.call(this, key)
      })

      await forceReloadForNewVersion('0.5.4', null, { navigate })
      expect(navigate).toHaveBeenCalledTimes(1)
      expect(sessionStorage.getItem('iett:update-reloaded-version')).toBe('0.5.4')

      // Second call hits sessionStorage guard
      await forceReloadForNewVersion('0.5.4', null, { navigate })
      expect(navigate).toHaveBeenCalledTimes(1)

      // Both storages failing still attempts reload without throwing
      getItemSpy.mockImplementation(() => {
        throw new DOMException('Denied', 'SecurityError')
      })
      await forceReloadForNewVersion('0.5.4', null, { navigate })
      expect(navigate).toHaveBeenCalledTimes(2)
    })

    it('resolves immediately when waiting worker is already activated', async () => {
      const navigate = vi.fn()
      const postMessage = vi.fn()
      const unregister = vi.fn().mockResolvedValue(true)
      const oldController = { state: 'activated' } as ServiceWorker
      const alreadyActivatedWorker = {
        state: 'activated',
        postMessage,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      } as unknown as ServiceWorker

      mockServiceWorkerApi({
        controller: oldController,
        getRegistrations: vi.fn().mockResolvedValue([
          {
            waiting: alreadyActivatedWorker,
            installing: null,
            update: vi.fn().mockRejectedValue(new Error('transient update failure')),
            unregister,
          },
        ]),
      })
      vi.stubGlobal('caches', {
        keys: vi.fn().mockResolvedValue(['workbox-precache-v2', 'iett-api']),
        delete: vi.fn().mockResolvedValue(true),
      })

      // Omit controllerBeforeCheck so it reads navigator.serviceWorker.controller directly
      await forceReloadForNewVersion('0.5.5', undefined, { navigate })

      expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
      expect(unregister).not.toHaveBeenCalled()
      expect(navigate).toHaveBeenCalledTimes(1)
    })

    it('unregisters stale controller when waiting worker is redundant or becomes redundant', async () => {
      const navigate = vi.fn()
      const oldController = { state: 'activated' } as ServiceWorker
      const listeners = new Set<() => void>()
      const turningRedundantWorker = {
        state: 'installed',
        postMessage: vi.fn(() => {
          turningRedundantWorker.state = 'redundant'
          listeners.forEach((cb) => cb())
        }),
        addEventListener: vi.fn((_ev: string, cb: () => void) => listeners.add(cb)),
        removeEventListener: vi.fn((_ev: string, cb: () => void) => listeners.delete(cb)),
      }
      const alreadyRedundantWorker = {
        state: 'redundant',
        postMessage: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      } as unknown as ServiceWorker

      const unregister1 = vi.fn().mockRejectedValue(new Error('unregister error'))
      const unregister2 = vi.fn().mockResolvedValue(true)

      mockServiceWorkerApi({
        controller: oldController,
        getRegistrations: vi.fn().mockResolvedValue([
          {
            waiting: turningRedundantWorker as unknown as ServiceWorker,
            installing: null,
            update: vi.fn().mockResolvedValue(undefined),
            unregister: unregister1,
          },
          {
            waiting: alreadyRedundantWorker,
            installing: null,
            update: vi.fn().mockResolvedValue(undefined),
            unregister: unregister2,
          },
        ]),
      })
      Reflect.deleteProperty(window, 'caches')

      await forceReloadForNewVersion('0.5.6', oldController, { navigate })

      expect(turningRedundantWorker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
      expect(unregister1).toHaveBeenCalledTimes(1)
      expect(unregister2).toHaveBeenCalledTimes(1)
      expect(navigate).toHaveBeenCalledTimes(1)
    })

    it('survives getRegistrations rejection during refresh and unregister', async () => {
      const navigate = vi.fn()
      const oldController = { state: 'activated' } as ServiceWorker
      mockServiceWorkerApi({
        controller: oldController,
        getRegistrations: vi.fn().mockRejectedValue(new Error('SW blocked')),
      })
      Reflect.deleteProperty(window, 'caches')

      await forceReloadForNewVersion('0.5.7', oldController, { navigate })
      expect(navigate).toHaveBeenCalledTimes(1)
    })
  })

  describe('setupAppUpdateChecks lifecycle', () => {
    it('returns the same singleton cleanup until cleaned up and skips reload when up-to-date', async () => {
      vi.stubGlobal('__APP_VERSION__', '0.5.3')
      setVisibility('visible')
      const replace = mockLocationReplace('https://iett.example/')
      const regUpdate = vi.fn().mockResolvedValue(undefined)
      const waitingPostMessage = vi.fn()
      mockServiceWorkerApi({
        controller: null,
        getRegistrations: vi.fn().mockResolvedValue([
          {
            waiting: { postMessage: waitingPostMessage } as unknown as ServiceWorker,
            installing: null,
            update: regUpdate,
            unregister: vi.fn(),
          },
        ]),
      })

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ version: '0.5.3' }), { status: 200 }),
      )

      const cleanup1 = setupAppUpdateChecks()
      const cleanup2 = setupAppUpdateChecks()
      activeCleanup = cleanup1
      expect(cleanup2).toBe(cleanup1)

      await flushAsync()
      expect(regUpdate).toHaveBeenCalledTimes(1)
      // Passive check must NOT force SKIP_WAITING when versions match
      expect(waitingPostMessage).not.toHaveBeenCalled()
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(fetchSpy.mock.calls[0]?.[0]).toContain('version.json?t=')
      expect(replace).not.toHaveBeenCalled()

      cleanup1()
      activeCleanup = null

      // After cleanup, events do not trigger more checks
      window.dispatchEvent(new Event('pageshow'))
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      // Calling setup again creates a fresh active registration
      const cleanup3 = setupAppUpdateChecks()
      activeCleanup = cleanup3
      expect(cleanup3).not.toBe(cleanup1)
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(2)
    })

    it('detects a new build version, activates waiting SW via SKIP_WAITING, and reloads', async () => {
      vi.stubGlobal('__APP_VERSION__', '0.5.2')
      setVisibility('visible')
      const replace = mockLocationReplace('https://iett.example/stops/301341')

      const listeners = new Set<() => void>()
      const waitingWorker = {
        state: 'installed',
        postMessage: vi.fn(() => {
          waitingWorker.state = 'activated'
          listeners.forEach((cb) => cb())
        }),
        addEventListener: vi.fn((_ev: string, cb: () => void) => listeners.add(cb)),
        removeEventListener: vi.fn((_ev: string, cb: () => void) => listeners.delete(cb)),
      }
      const regUpdate = vi.fn().mockResolvedValue(undefined)
      const oldController = { state: 'activated' } as ServiceWorker

      mockServiceWorkerApi({
        controller: oldController,
        getRegistrations: vi.fn().mockResolvedValue([
          {
            waiting: waitingWorker as unknown as ServiceWorker,
            installing: null,
            update: regUpdate,
            unregister: vi.fn(),
          },
        ]),
      })
      vi.stubGlobal('caches', {
        keys: vi.fn().mockResolvedValue(['workbox-precache-v2', 'iett-api']),
        delete: vi.fn().mockResolvedValue(true),
      })

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ version: '0.5.3' }), { status: 200 }),
      )

      activeCleanup = setupAppUpdateChecks()

      await vi.waitFor(() => {
        expect(replace).toHaveBeenCalledTimes(1)
      })
      expect(waitingWorker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
      expect(replace).toHaveBeenCalledWith(expect.stringContaining('v=0.5.3'))
    })

    it('backs off on fetch failures and non-OK/invalid manifests, then recovers when online', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
      vi.stubGlobal('__APP_VERSION__', '0.5.3')
      setVisibility('visible')
      Reflect.deleteProperty(navigator, 'serviceWorker')
      const replace = mockLocationReplace('https://iett.example/')

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(new Error('Offline'))
        .mockResolvedValueOnce(new Response('Server Error', { status: 503 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ builtAt: '2026-12-25' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ version: '0.5.3' }), { status: 200 }))

      activeCleanup = setupAppUpdateChecks()
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      // Immediate retry blocked by 15s backoff after 1st failure
      window.dispatchEvent(new Event('pageshow'))
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      // Advance past 15s backoff -> 2nd failure (503) triggers 30s backoff
      vi.advanceTimersByTime(15_001)
      window.dispatchEvent(new Event('focus'))
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(2)

      // 20s later still inside 30s backoff
      vi.advanceTimersByTime(20_000)
      document.dispatchEvent(new Event('visibilitychange'))
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(2)

      // Advance past 30s backoff -> 3rd failure (missing version field) triggers 45s backoff
      vi.advanceTimersByTime(10_001)
      document.dispatchEvent(new Event('visibilitychange'))
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(3)

      // Advance past 45s backoff -> succeeds with matching version, resets backoff
      vi.advanceTimersByTime(45_001)
      window.dispatchEvent(new Event('pageshow'))
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(4)
      expect(replace).not.toHaveBeenCalled()
    })

    it('respects visibilityState for focus/visibilitychange/interval and skips concurrent overlapping checks', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-25T13:00:00Z'))
      vi.stubGlobal('__APP_VERSION__', '0.5.3')
      setVisibility('visible')
      Reflect.deleteProperty(navigator, 'serviceWorker')

      let resolveFirstFetch!: (res: Response) => void
      const firstFetchPromise = new Promise<Response>((resolve) => {
        resolveFirstFetch = resolve
      })

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockReturnValueOnce(firstFetchPromise)
        .mockResolvedValue(new Response(JSON.stringify({ version: '0.5.3' }), { status: 200 }))

      activeCleanup = setupAppUpdateChecks()
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      // Overlapping trigger while first check is still pending must be ignored
      window.dispatchEvent(new Event('pageshow'))
      await flushAsync()
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      resolveFirstFetch(new Response(JSON.stringify({ version: '0.5.3' }), { status: 200 }))
      await flushAsync()

      // Hidden tab: focus, visibilitychange, and 60s interval do NOT fetch
      setVisibility('hidden')
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(60_000)
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      // Visible tab: 60s interval DOES fetch
      setVisibility('visible')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(fetchSpy).toHaveBeenCalledTimes(2)
    })
  })
})
