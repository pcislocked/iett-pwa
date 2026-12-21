import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import i18n from '@/i18n'
import { api } from '@/api/client'
import { useMapTiles, resetCartoFallbackForTests } from '@/hooks/useMapTiles'
import {
  buildCanonicalHomeBundleKey,
  consumeEarlyHomeBundle,
  discardEarlyHomeBundle,
} from '@/utils/earlyHomeBundle'
import {
  completeStartupColdBatch,
  getStartupTraceReport,
  onStartupSettled,
  registerStartupColdBatches,
  resetStartupTraceForTests,
} from '@/utils/startupTrace'
import type { HomeBundleRequest } from '@/api/client'

const PWA_ROOT = path.resolve(__dirname, '../..')

describe('v0.5.2.3 PWA performance optimizations', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_CARTO_API_KEY', '')
    localStorage.clear()
    delete window.__RUNTIME_CONFIG__
    delete window.__IETT_EARLY_BUNDLE__
    resetCartoFallbackForTests()
    resetStartupTraceForTests({ initialHome: true })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    delete window.__RUNTIME_CONFIG__
    delete window.__IETT_EARLY_BUNDLE__
    vi.useRealTimers()
  })

  it('PWA-1: index.html loads /runtime-config.js asynchronously without blocking parser', () => {
    const html = fs.readFileSync(path.join(PWA_ROOT, 'index.html'), 'utf-8')
    expect(html).toMatch(/<script[^>]*\basync\b[^>]*src="\/runtime-config\.js"/s)
    expect(html).not.toContain('<script src="/runtime-config.js"></script>')
  })

  it('PWA-1: useMapTiles reactively picks up async runtime-config CARTO key', () => {
    localStorage.setItem('map-satellite', '0')
    const { result } = renderHook(() => useMapTiles({ themeOverride: 'dark' }))
    expect(result.current.currentUrl).not.toContain('key=')

    act(() => {
      window.__RUNTIME_CONFIG__ = { cartoApiKey: 'cb1_async_loaded_key' }
      window.dispatchEvent(new Event('iett:runtime-config'))
    })

    expect(result.current.currentUrl).toContain('key=cb1_async_loaded_key')
  })

  it('PWA-2 & PWA-3 & PWA-6: static entry graph excludes leaflet.css, framer-motion in AppBar, and eager Search/Privacy pages', () => {
    const mainTsx = fs.readFileSync(path.join(PWA_ROOT, 'src/main.tsx'), 'utf-8')
    const mapConstantsTs = fs.readFileSync(path.join(PWA_ROOT, 'src/utils/mapConstants.ts'), 'utf-8')
    const appBarTsx = fs.readFileSync(path.join(PWA_ROOT, 'src/components/AppBar.tsx'), 'utf-8')
    const appTsx = fs.readFileSync(path.join(PWA_ROOT, 'src/App.tsx'), 'utf-8')

    expect(mainTsx).not.toContain('leaflet/dist/leaflet.css')
    expect(mapConstantsTs).toContain("import 'leaflet/dist/leaflet.css'")
    expect(appBarTsx).not.toContain('framer-motion')
    expect(appTsx).not.toMatch(/^import\s+SearchPage\s+from\b/m)
    expect(appTsx).not.toMatch(/^import\s+PrivacyPolicyPage\s+from\b/m)
  })

  it('PWA-4: consumeEarlyHomeBundle adopts matching handle and records startup span', () => {
    const payload: HomeBundleRequest = {
      stop_codes: ['301341', '301342'],
      route_codes: ['500T'],
      lat: 41.019553,
      lon: 29.00823,
      radius_m: 500,
      nearby_limit: 5,
      include_nearby_arrivals: true,
      include_global_notices: true,
      include_official_announcements: true,
    }
    const controller = new AbortController()
    const promise = Promise.resolve(new Response('', { status: 200 }))
    window.__IETT_EARLY_BUNDLE__ = {
      url: '/v1/home/bundle/stream',
      key: buildCanonicalHomeBundleKey(payload),
      controller,
      promise,
      sentWallMs: Date.now() - 20,
      sentPerfMs: 5,
    }

    const adopted = consumeEarlyHomeBundle(payload, '')
    expect(adopted).not.toBeNull()
    expect(adopted?.promise).toBe(promise)
    expect(adopted?.controller).toBe(controller)
    expect(controller.signal.aborted).toBe(false)
    expect(window.__IETT_EARLY_BUNDLE__).toBeUndefined()

    const report = getStartupTraceReport()
    expect(report.spans.some((s) => s.name === 'boot:bundle-early-adopted')).toBe(true)
  })

  it('PWA-4: consumeEarlyHomeBundle aborts mismatched or stale handles', () => {
    const payload: HomeBundleRequest = {
      stop_codes: ['301341'],
      route_codes: [],
      lat: null,
      lon: null,
      radius_m: 500,
      nearby_limit: 5,
      include_nearby_arrivals: false,
      include_global_notices: true,
      include_official_announcements: true,
    }

    // Mismatched payload
    const ctrl1 = new AbortController()
    window.__IETT_EARLY_BUNDLE__ = {
      url: '/v1/home/bundle/stream',
      key: buildCanonicalHomeBundleKey({ ...payload, stop_codes: ['999999'] }),
      controller: ctrl1,
      promise: Promise.resolve(new Response('')),
      sentWallMs: Date.now(),
      sentPerfMs: 4,
    }
    expect(consumeEarlyHomeBundle(payload, '')).toBeNull()
    expect(ctrl1.signal.aborted).toBe(true)

    // Stale handle (> 8s)
    const ctrl2 = new AbortController()
    window.__IETT_EARLY_BUNDLE__ = {
      url: '/v1/home/bundle/stream',
      key: buildCanonicalHomeBundleKey(payload),
      controller: ctrl2,
      promise: Promise.resolve(new Response('')),
      sentWallMs: Date.now() - 10_000,
      sentPerfMs: 4,
    }
    expect(consumeEarlyHomeBundle(payload, '')).toBeNull()
    expect(ctrl2.signal.aborted).toBe(true)

    // Explicit discard
    const ctrl3 = new AbortController()
    window.__IETT_EARLY_BUNDLE__ = {
      url: '/v1/home/bundle/stream',
      key: buildCanonicalHomeBundleKey(payload),
      controller: ctrl3,
      promise: Promise.resolve(new Response('')),
      sentWallMs: Date.now(),
      sentPerfMs: 4,
    }
    discardEarlyHomeBundle()
    expect(ctrl3.signal.aborted).toBe(true)
    expect(window.__IETT_EARLY_BUNDLE__).toBeUndefined()
  })

  it('PWA-5: onStartupSettled waits for cold-start completion before firing', () => {
    vi.useFakeTimers()
    registerStartupColdBatches({ stopCodes: ['301341'], batchCount: 1 })

    const fired = vi.fn()
    const unsub = onStartupSettled(fired, 4000)

    vi.advanceTimersByTime(500)
    expect(fired).not.toHaveBeenCalled()

    completeStartupColdBatch({ ok: true })
    expect(fired).toHaveBeenCalledTimes(1)

    unsub()
  })

  it('PWA-1: 40-runtime-config.sh redirects both key and empty-key branches to OUT_FILE', () => {
    const sh = fs.readFileSync(
      path.join(PWA_ROOT, 'docker-entrypoint.d/40-runtime-config.sh'),
      'utf-8',
    )
    const redirectMatches = sh.match(/>\s*"\$OUT_FILE"/g) ?? []
    expect(redirectMatches.length).toBe(2)
  })

  it('PWA-2: Leaflet theme overrides in index.css outrank (0,1,0) lazy leaflet.css selectors', () => {
    const css = fs.readFileSync(path.join(PWA_ROOT, 'src/index.css'), 'utf-8')
    expect(css).toContain(':root .leaflet-container')
    expect(css).toContain('.leaflet-container .leaflet-popup-content-wrapper')
    expect(css).toContain('.leaflet-container .leaflet-popup-content')
    expect(css).toContain('.leaflet-container .leaflet-popup-tip-container')
  })

  it('PWA-1: duplicate iett:runtime-config event with same key does not reset tripped CARTO fallback', () => {
    localStorage.setItem('map-satellite', '0')
    window.__RUNTIME_CONFIG__ = { cartoApiKey: 'cb1_same_key' }
    const { result } = renderHook(() => useMapTiles({ themeOverride: 'dark' }))

    act(() => {
      result.current.tileEventHandlers.tileerror()
      result.current.tileEventHandlers.tileerror()
      result.current.tileEventHandlers.tileerror()
    })
    expect(result.current.cartoFallback).toBe(true)

    act(() => {
      window.dispatchEvent(new Event('iett:runtime-config'))
    })
    expect(result.current.cartoFallback).toBe(true)
  })

  it('PWA-4: adoptedEarly stream propagates TimeoutError reason instead of silent AbortError', async () => {
    const earlyController = new AbortController()
    const earlyPromise = new Promise<Response>((_resolve, reject) => {
      earlyController.signal.addEventListener('abort', () => {
        reject(earlyController.signal.reason)
      })
    })
    const timeoutErr = new DOMException('Timed out', 'TimeoutError')
    const userCtrl = new AbortController()
    userCtrl.abort(timeoutErr)

    await expect(
      api.home.bundleStream(
        { stop_codes: ['301341'] },
        () => {},
        { signal: userCtrl.signal },
        undefined,
        { promise: earlyPromise, controller: earlyController },
      ),
    ).rejects.toMatchObject({
      message: expect.stringContaining('Sunucuya baglanilamadi'),
      cause: expect.objectContaining({ name: 'TimeoutError' }),
    })
  })

  it('PWA-6: lazy i18n backend loads en and ku Braille resources on demand', async () => {
    await i18n.changeLanguage('en')
    expect(i18n.t('nav.settings')).toBe('Settings')

    await i18n.changeLanguage('ku')
    expect(i18n.t('nav.settings')).toBe('\u2800')

    await i18n.changeLanguage('tr')
    expect(i18n.t('nav.settings')).toBe('Ayarlar')
  })
})
