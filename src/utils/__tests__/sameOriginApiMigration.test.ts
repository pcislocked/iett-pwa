import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  isRetiredApiBase,
  loadSettings,
  migrateRetiredApiBase,
  sanitizeApiBase,
} from '@/utils/settings'
import { api, PWA_CLIENT_HEADER, PWA_CLIENT_HEADER_VALUE } from '@/api/client'

describe('same-origin /v1/ migration and PWA client header (v0.5.0.1)', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('detects and strips retired iettapi.pcislocked.net URLs in sanitizeApiBase', () => {
    expect(isRetiredApiBase('https://iettapi.pcislocked.net')).toBe(true)
    expect(isRetiredApiBase('https://IETTAPI.PCISLOCKED.NET/')).toBe(true)
    expect(isRetiredApiBase('http://iettapi.pcislocked.net/v1')).toBe(true)
    expect(sanitizeApiBase('https://iettapi.pcislocked.net')).toBe('')
    expect(sanitizeApiBase('https://iettapi.pcislocked.net/')).toBe('')
    // Preserves non-retired custom self-hosted URLs and relative paths
    expect(sanitizeApiBase('https://my-middle.example.com/')).toBe('https://my-middle.example.com')
    expect(sanitizeApiBase('/local-proxy')).toBe('/local-proxy')
  })

  it('automatically migrates saved iettapi.pcislocked.net in localStorage to same-origin empty string', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        apiBase: 'https://iettapi.pcislocked.net',
        refreshInterval: 45,
        autoLocate: true,
      }),
    )

    expect(migrateRetiredApiBase()).toBe(true)
    const persisted = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
    expect(persisted.apiBase).toBe('')
    expect(persisted.refreshInterval).toBe(45)
    expect(persisted.autoLocate).toBe(true)
    expect(migrateRetiredApiBase()).toBe(false)
  })

  it('clears retired iettapi.pcislocked.net transparently on loadSettings()', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        ...DEFAULT_SETTINGS,
        apiBase: 'https://iettapi.pcislocked.net/',
      }),
    )

    const loaded = loadSettings()
    expect(loaded.apiBase).toBe('')
    const persisted = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
    expect(persisted.apiBase).toBe('')
  })

  it('sends relative same-origin /v1/ requests with X-IETT-Client: iett-pwa header', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'ok',
          iso: '2026-12-20T09:00:00Z',
          time: '12:00:00',
          timestamp: 1797757200,
          timestamp_ms: 1797757200000,
          timezone: 'Europe/Istanbul',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    globalThis.fetch = fetchSpy

    await api.system.time()

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/v1/time')
    const headers = new Headers(init?.headers)
    expect(headers.get(PWA_CLIENT_HEADER)).toBe(PWA_CLIENT_HEADER_VALUE)
  })
})
