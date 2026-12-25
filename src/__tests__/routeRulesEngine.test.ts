import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  BUNDLED_ROUTE_RULES,
  applyDirectionTabOverrides,
  classifyRouteSchedule,
  classifyRouteVariant,
  filterDirectionsByRule,
  filterMetadataByRule,
  filterStopsByRule,
  formatRuleArrivalDestination,
  getPreferredVariantForDirection,
  getRouteRule,
  getRuleRingLeg,
  isGhostVariant,
  isHiddenDirection,
  isRuleRingBus,
  isRuleTurnaroundStop,
  isUnifiedRingRule,
  mergeRouteRules,
  resolveVisibleDeparCode,
  selectRuleLoopStops,
  validateRouteRulesConfig,
  type RouteRule,
} from '@/utils/routeRulesEngine'
import { fetchRemoteRouteRules, useRouteRules } from '@/hooks/useRouteRules'
import { VariantSelect } from '@/components/VariantSelect'
import type { RouteMetadata, RouteStop, ScheduledDeparture } from '@/api/client'

const PWA_ROOT = path.resolve(__dirname, '../..')

describe('Declarative Route Rules Engine', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps public/route-rules.json 1:1 synced with BUNDLED_ROUTE_RULES and schema-valid', () => {
    const rawJson = JSON.parse(
      fs.readFileSync(path.join(PWA_ROOT, 'public/route-rules.json'), 'utf-8'),
    ) as unknown
    const validated = validateRouteRulesConfig(rawJson)
    expect(validated).not.toBeNull()
    expect(validated).toEqual(BUNDLED_ROUTE_RULES)
  })

  it('enforces Home Startup Zero-Overhead Invariant (no critical entry imports)', () => {
    const criticalFiles = [
      'src/main.tsx',
      'src/App.tsx',
      'src/pages/Home.tsx',
      'src/utils/routeDirectionLabels.ts',
    ]
    for (const rel of criticalFiles) {
      const src = fs.readFileSync(path.join(PWA_ROOT, rel), 'utf-8')
      expect(src, `${rel} must not import routeRulesEngine`).not.toContain('routeRulesEngine')
      expect(src, `${rel} must not import useRouteRules`).not.toContain('useRouteRules')
      expect(src, `${rel} must not import StartupTracePanel`).not.toContain('StartupTracePanel')
    }
  })

  describe('UK rule', () => {
    const uk = getRouteRule('uk')!

    it('matches unified ring, turnaround stops, return leg, and ghost filtering', () => {
      expect(isUnifiedRingRule(uk)).toBe(true)
      expect(uk.primaryRingVariant).toBe('UK_G_D0')
      expect(isGhostVariant(uk, 'UK_G_D7178')).toBe(true)
      expect(isRuleTurnaroundStop(uk, '292212')).toBe(true)
      expect(isRuleTurnaroundStop(uk, '266891')).toBe(true)
      expect(isRuleTurnaroundStop(uk, '414031')).toBe(false)

      const loop: RouteStop[] = [
        { route_code: 'UK_G_D0', direction: 'G', sequence: 1, stop_code: '414031', stop_name: 'KADIKÖY', latitude: 41, longitude: 29, district: null },
        { route_code: 'UK_G_D0', direction: 'G', sequence: 2, stop_code: '292212', stop_name: 'UZUNÇAYIR', latitude: 41, longitude: 29, district: null },
        { route_code: 'UK_G_D0', direction: 'G', sequence: 3, stop_code: '266891', stop_name: 'UZUNÇAYIR', latitude: 41, longitude: 29, district: null },
        { route_code: 'UK_G_D0', direction: 'G', sequence: 4, stop_code: '414031', stop_name: 'KADIKÖY', latitude: 41, longitude: 29, district: null },
      ]
      expect(getRuleRingLeg(uk, 2, loop)).toBe('to')
      expect(getRuleRingLeg(uk, 3, loop)).toBe('from')
    })

    it('formats UK arrival destinations by route_variant or destination text', () => {
      expect(
        formatRuleArrivalDestination({
          route_code: 'UK',
          route_variant: 'UK_G_D7104',
          destination: 'UZUNÇAYIR - KADIKÖY',
        }),
      ).toBe('Kadıköy → Uzunçayır')
      expect(
        formatRuleArrivalDestination({
          route_code: 'UK',
          route_variant: 'UK_D_D7105',
          destination: 'UZUNÇAYIR - KADIKÖY',
        }),
      ).toBe('Uzunçayır → Kadıköy')
      expect(
        formatRuleArrivalDestination({
          route_code: 'UK',
          destination: 'UZUNÇAYIR - KADIKÖY',
        }),
      ).toBe('Ring · Kadıköy > Uzunçayır > Kadıköy')
    })
  })

  describe('98D rule', () => {
    const rule98d = getRouteRule('98D')!

    it('selects 98D_G_D7754 loop, filters 4 ghosts, and classifies 3 trip kinds', () => {
      expect(isUnifiedRingRule(rule98d)).toBe(true)
      expect(rule98d.primaryRingVariant).toBe('98D_G_D7754')
      expect(rule98d.primaryVariantByDirection).toEqual({ G: '98D_G_D7754' })

      for (const ghost of ['98D_G_D8217', '98D_G_D8958', '98D_D_D8218', '98D_D_D8959']) {
        expect(isGhostVariant(rule98d, ghost)).toBe(true)
        expect(classifyRouteVariant(rule98d, ghost, ghost.includes('_D_') ? 'D' : 'G')).toBe('ghost')
      }

      const full = classifyRouteVariant(rule98d, '98D_G_D7754', 'G')
      expect(full !== 'ghost' && full?.id).toBe('full_ring')
      expect(full !== 'ghost' && full?.shortBadge).toBe('Ring')

      const ziraat = classifyRouteVariant(rule98d, '98D_G_D0', 'G')
      expect(ziraat !== 'ghost' && ziraat?.id).toBe('short_ziraat')
      expect(ziraat !== 'ghost' && ziraat?.shortBadge).toBe('YM→ZO')

      const bakirkoy = classifyRouteVariant(rule98d, '98D_D_D0', 'D')
      expect(bakirkoy !== 'ghost' && bakirkoy?.id).toBe('short_bakirkoy')
      expect(bakirkoy !== 'ghost' && bakirkoy?.shortBadge).toBe('B→YM')

      const schedule: ScheduledDeparture[] = [
        { route_code: '98D', route_name: '98D', route_variant: '98D_G_D7754', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '07:00' },
        { route_code: '98D', route_name: '98D', route_variant: '98D_G_D0', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '06:30' },
        { route_code: '98D', route_name: '98D', route_variant: '98D_D_D0', direction: 'D', day_type: 'H', service_type: 'Normal', departure_time: '06:45' },
        { route_code: '98D', route_name: '98D', route_variant: '98D_G_D8217', direction: 'G', day_type: 'H', service_type: 'Normal', departure_time: '06:15' },
        { route_code: '98D', route_name: '98D', route_variant: '98D_D_D8959', direction: 'D', day_type: 'H', service_type: 'Normal', departure_time: '06:20' },
      ]
      const merged = classifyRouteSchedule(rule98d, schedule, 'H', 'all')
      expect(merged.map((d) => `${d.departure_time}:${d.tripKindId}`)).toEqual([
        '06:30:short_ziraat',
        '06:45:short_bakirkoy',
        '07:00:full_ring',
      ])
      expect(classifyRouteSchedule(rule98d, schedule, 'H', 'full_ring')).toHaveLength(1)

      const stops: RouteStop[] = [
        { route_code: '98D_G_D0', direction: 'G', sequence: 1, stop_code: '1', stop_name: 'SHORT', latitude: 41, longitude: 28.8, district: null },
        { route_code: '98D_G_D8217', direction: 'G', sequence: 1, stop_code: '2', stop_name: 'GHOST', latitude: 41, longitude: 28.8, district: null },
        { route_code: '98D_G_D7754', direction: 'G', sequence: 2, stop_code: '200', stop_name: 'BAKIRKÖY', latitude: 40.98, longitude: 28.87, district: null },
        { route_code: '98D_G_D7754', direction: 'G', sequence: 1, stop_code: '100', stop_name: 'YENİ MAHALLE', latitude: 41.02, longitude: 28.85, district: null },
      ]
      expect(selectRuleLoopStops(rule98d, '98D', stops).map((s) => s.stop_code)).toEqual(['100', '200'])
    })

    it('formats 98D arrival destinations cleanly', () => {
      expect(
        formatRuleArrivalDestination({ route_code: '98D', route_variant: '98D_G_D7754', destination: 'BAKIRKÖY' }),
      ).toBe('Ring · Yeni Mahalle > Bakırköy > Yeni Mahalle')
      expect(
        formatRuleArrivalDestination({ route_code: '98D', route_variant: '98D_G_D0', destination: 'ZİRAAT ODASI' }),
      ).toBe('Yeni Mahalle → Ziraat Odası')
      expect(
        formatRuleArrivalDestination({ route_code: '98D', route_variant: '98D_D_D0', destination: 'YENİ MAHALLE' }),
      ).toBe('Bakırköy → Yeni Mahalle')
      expect(
        formatRuleArrivalDestination({ route_code: '98D', destination: 'ZİRAAT ODASI' }),
      ).toBe('Yeni Mahalle → Ziraat Odası')
    })
  })

  describe('UM13 rule', () => {
    const um13 = getRouteRule('UM13')!

    it('hides direction D, filters UM13_D_D0 ghost, and classifies ring + short_eah', () => {
      expect(isUnifiedRingRule(um13)).toBe(true)
      expect(um13.primaryRingVariant).toBe('UM13_G_D3186')
      expect(isHiddenDirection(um13, 'D')).toBe(true)
      expect(isHiddenDirection(um13, 'G')).toBe(false)
      expect(isGhostVariant(um13, 'UM13_D_D0')).toBe(true)
      expect(classifyRouteVariant(um13, 'UM13_D_D0', 'D')).toBe('ghost')
      expect(classifyRouteVariant(um13, 'UM13_D_D999', 'D')).toBe('ghost')

      const ring = classifyRouteVariant(um13, 'UM13_G_D3186', 'G')
      expect(ring !== 'ghost' && ring?.id).toBe('full_ring')
      const eah = classifyRouteVariant(um13, 'UM13_G_D0', 'G')
      expect(eah !== 'ghost' && eah?.id).toBe('short_eah')
      expect(eah !== 'ghost' && eah?.shortBadge).toBe('K→EAH')

      expect(isRuleRingBus(um13, { route_code: 'UM13', route_variant: 'UM13_G_D3186', direction_letter: 'G' })).toBe(true)
      expect(isRuleRingBus(um13, { route_code: 'UM13', route_variant: 'UM13_D_D0', direction_letter: 'D' })).toBe(false)
      expect(isRuleRingBus(um13, { route_code: 'UM13', route_variant: null, direction_letter: 'D' })).toBe(false)

      expect(
        formatRuleArrivalDestination({ route_code: 'UM13', route_variant: 'UM13_G_D0', destination: 'ÜMRANİYE E.A.H.' }),
      ).toBe('Küçüksu Kasrı → Ümraniye E.A.H.')
      expect(
        formatRuleArrivalDestination({ route_code: 'UM13', route_variant: 'UM13_G_D3186', destination: 'KÜÇÜKSU KASRI' }),
      ).toBe('Ring · Küçüksu Kasrı > Ümraniye > Küçüksu Kasrı')
    })
  })

  describe('directional ">" vs "-" separator formatting', () => {
    it('replaces " - " with " > " only when direction is confirmed', () => {
      expect(
        formatRuleArrivalDestination({
          route_code: '15F',
          destination: 'KADIKÖY - YENİ CAMİİ',
          destination_is_directional: true,
        }),
      ).toBe('KADIKÖY > YENİ CAMİİ')

      expect(
        formatRuleArrivalDestination({
          route_code: '15F',
          destination: 'KADIKÖY - YENİ CAMİİ',
          route_variant: '15F_G_D0',
          destination_is_directional: false,
        }),
      ).toBe('KADIKÖY - YENİ CAMİİ')

      expect(
        formatRuleArrivalDestination({
          route_code: '15F',
          destination: 'KADIKÖY - YENİ CAMİİ',
          route_variant: '15F_G_D0',
        }),
      ).toBe('KADIKÖY > YENİ CAMİİ')

      expect(
        formatRuleArrivalDestination({
          route_code: '15F',
          destination: 'KADIKÖY - YENİ CAMİİ',
        }),
      ).toBe('KADIKÖY - YENİ CAMİİ')
    })
  })

  describe('OOB merge, standard overrides & VariantSelect integration', () => {
    it('merges valid OOB standard rules, supports disabled kill-switch, and rejects malformed payloads', () => {
      expect(mergeRouteRules(BUNDLED_ROUTE_RULES, null)).toBe(BUNDLED_ROUTE_RULES)
      expect(mergeRouteRules(BUNDLED_ROUTE_RULES, { version: 0, routes: {} })).toBe(BUNDLED_ROUTE_RULES)
      expect(mergeRouteRules(BUNDLED_ROUTE_RULES, { version: 2, routes: {} })).toBe(BUNDLED_ROUTE_RULES)
      expect(mergeRouteRules(BUNDLED_ROUTE_RULES, { version: 1, routes: 'invalid' })).toBe(BUNDLED_ROUTE_RULES)

      const merged = mergeRouteRules(BUNDLED_ROUTE_RULES, {
        version: 1,
        routes: {
          '15X': {
            mode: 'standard',
            primaryVariantByDirection: { G: '15X_G_D500' },
            hideDirections: ['D'],
            ghostVariants: ['15X_G_D9999'],
            ringLegs: {
              toColor: 'red"><img src=x onerror=alert(1)>',
              fromColor: '#059669',
            },
            directionTabOverrides: {
              G: { stopName: 'KADIKÖY RİHTIM', tagKind: 'departure' },
            },
          },
          UK: {
            mode: 'standard',
            disabled: true,
          },
        },
      })

      expect(merged.version).toBe(1)
      expect(getRouteRule('UK', merged)).toBeNull()
      expect(getRouteRule('98D', merged)).not.toBeNull()

      const rule15x = getRouteRule('15X', merged)!
      expect(rule15x.ringLegs?.toColor).toBeUndefined()
      expect(rule15x.ringLegs?.fromColor).toBe('#059669')
      expect(rule15x.mode).toBe('standard')
      expect(isUnifiedRingRule(rule15x)).toBe(false)
      expect(filterDirectionsByRule(['G', 'D'], rule15x)).toEqual(['G'])
      expect(
        getPreferredVariantForDirection(rule15x, 'G', ['15X_G_D0', '15X_G_D500']),
      ).toBe('15X_G_D500')

      const meta: RouteMetadata[] = [
        { hat_kodu: '15X', variant_code: '15X_G_D0', direction: 0, direction_name: 'A - B', full_name: 'A - B', depar_no: 0 },
        { hat_kodu: '15X', variant_code: '15X_G_D500', direction: 0, direction_name: 'A - C', full_name: 'A - C', depar_no: 500 },
        { hat_kodu: '15X', variant_code: '15X_G_D9999', direction: 0, direction_name: 'GHOST', full_name: 'GHOST', depar_no: 9999 },
        { hat_kodu: '15X', variant_code: '15X_D_D0', direction: 1, direction_name: 'B - A', full_name: 'B - A', depar_no: 0 },
      ]
      expect(filterMetadataByRule(meta, rule15x)?.map((m) => m.variant_code)).toEqual([
        '15X_G_D0',
        '15X_G_D500',
      ])

      const stops: RouteStop[] = [
        { route_code: '15X_G_D500', direction: 'G', sequence: 1, stop_code: '1', stop_name: 'S1', latitude: 41, longitude: 29, district: null },
        { route_code: '15X_G_D9999', direction: 'G', sequence: 1, stop_code: '2', stop_name: 'S2', latitude: 41, longitude: 29, district: null },
        { route_code: '15X_D_D0', direction: 'D', sequence: 1, stop_code: '3', stop_name: 'S3', latitude: 41, longitude: 29, district: null },
      ]
      expect(filterStopsByRule(stops, rule15x)?.map((s) => s.route_code)).toEqual(['15X_G_D500'])

      const tabs = applyDirectionTabOverrides(rule15x, {
        G: { stopName: 'ESKİ DURAK', tagKind: 'direction' },
      })
      expect(tabs.G).toEqual({ stopName: 'KADIKÖY RİHTIM', tagKind: 'departure' })

      // Colliding override on a 2-direction tab bar is rejected to preserve disjoint terminal invariant
      const baseDisjoint = {
        G: { stopName: 'KADIKÖY RİHTIM', tagKind: 'departure' as const },
        D: { stopName: 'BOSTANCI', tagKind: 'departure' as const },
      }
      const collidingSingle: RouteRule = {
        mode: 'standard',
        directionTabOverrides: { D: { stopName: 'kadıköy rihtım', tagKind: 'departure' } },
      }
      expect(applyDirectionTabOverrides(collidingSingle, baseDisjoint)).toEqual(baseDisjoint)
    })

    it('VariantSelect hides ghostVariants & hideDirections and promotes primaryVariantByDirection first', () => {
      const rule: RouteRule = {
        mode: 'standard',
        primaryVariantByDirection: { G: '15X_G_D500' },
        hideDirections: ['D'],
        ghostVariants: ['15X_G_D9999'],
      }
      const meta: RouteMetadata[] = [
        { hat_kodu: '15X', variant_code: '15X_G_D0', direction: 0, direction_name: 'A - B', full_name: 'A - B', depar_no: 0 },
        { hat_kodu: '15X', variant_code: '15X_G_D500', direction: 0, direction_name: 'Z - Ana', full_name: 'Z - Ana', depar_no: 500 },
        { hat_kodu: '15X', variant_code: '15X_G_D9999', direction: 0, direction_name: 'GHOST', full_name: 'GHOST', depar_no: 9999 },
        { hat_kodu: '15X', variant_code: '15X_D_D0', direction: 1, direction_name: 'Dönüş', full_name: 'Dönüş', depar_no: 0 },
      ]
      render(
        React.createElement(VariantSelect, {
          metadata: meta,
          stopsDirections: ['G', 'D'],
          selectedVariant: '15X_G_D500',
          selectedDirection: 'G',
          rule,
          onChange: vi.fn(),
        }),
      )
      fireEvent.click(screen.getByRole('button'))
      const options = screen.getAllByRole('option')
      expect(options).toHaveLength(2)
      expect(options[0]).toHaveTextContent('Z > Ana')
      expect(options[1]).toHaveTextContent('A > B')
      expect(screen.queryByText(/GHOST/)).toBeNull()
      expect(screen.queryByText(/Dönüş Yönü/)).toBeNull()
    })

    it('useRouteRules merges remote OOB JSON and falls back silently on error', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            version: 1,
            routes: {
              '77A': {
                mode: 'standard',
                hideDirections: ['D'],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      vi.stubGlobal('fetch', fetchMock)

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(QueryClientProvider, { client: qc }, children)
      const { result } = renderHook(() => useRouteRules(), { wrapper })
      // Synchronously has bundled rules immediately
      expect(getRouteRule('98D', result.current.rules)).not.toBeNull()

      await waitFor(() => {
        expect(getRouteRule('77A', result.current.rules)?.hideDirections).toEqual(['D'])
      })
      expect(getRouteRule('UM13', result.current.rules)).not.toBeNull()

      // Network failure falls back silently
      vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('offline')))
      const fallback = await fetchRemoteRouteRules()
      expect(fallback).toBe(BUNDLED_ROUTE_RULES)
    })

    it('enforces non-vacuous CI post-build Home bundle isolation check and verifier rules', async () => {
      // 1. Ensure CI `npm run build` always runs the hard-failing post-build verifier
      const pkgJson = JSON.parse(
        fs.readFileSync(path.join(PWA_ROOT, 'package.json'), 'utf-8'),
      ) as { scripts?: Record<string, string> }
      expect(pkgJson.scripts?.build).toContain('node scripts/verify-home-bundle.mjs')

      // 2. Unit-test the verifier directly (never vacuous even when vitest runs before vite build)
      const verifierPath = path.join(PWA_ROOT, 'scripts/verify-home-bundle.mjs')
      const verifier = (await import(/* @vite-ignore */ verifierPath)) as {
        assertHomeBundleIsolated: (arg: {
          html: string
          entryJs: string
          entryRelPath?: string
        }) => void
        verifyHomeBundle: (distDir: string) => void
      }

      // Missing dist directory must fail hard (never skip silently)
      expect(() => verifier.verifyHomeBundle(path.join(PWA_ROOT, 'dist-nonexistent-check'))).toThrow(
        /Missing build output/,
      )

      // Eager modulepreload in HTML must fail
      expect(() =>
        verifier.assertHomeBundleIsolated({
          html: '<script type="module" src="/assets/index-abc.js"></script><link rel="modulepreload" href="/assets/vendor-map-123.js">',
          entryJs: 'import "./vendor-react-123.js";',
        }),
      ).toThrow(/forbidden lazy chunk/)

      // Static ESM import in Home entry chunk must fail
      expect(() =>
        verifier.assertHomeBundleIsolated({
          html: '<script type="module" src="/assets/index-abc.js"></script>',
          entryJs: 'import "./vendor-motion-123.js";console.log("boot");',
        }),
      ).toThrow(/static ESM import/)

      // Inert lazy dynamic-import preload table (__vite__mapDeps) without static import must pass
      expect(() =>
        verifier.assertHomeBundleIsolated({
          html: '<script type="module" src="/assets/index-abc.js"></script><link rel="modulepreload" href="/assets/vendor-react-123.js">',
          entryJs:
            'import "./vendor-react-123.js";const __vite__fileDeps=["assets/StopPage-1.js","assets/vendor-map-1.js"];',
        }),
      ).not.toThrow()

      // 3. Also verify live dist/ if already present in workspace
      if (fs.existsSync(path.join(PWA_ROOT, 'dist/index.html'))) {
        expect(() => verifier.verifyHomeBundle(path.join(PWA_ROOT, 'dist'))).not.toThrow()
      }
    })

    it('resolveVisibleDeparCode & VariantSelect suppress DEPAR on _D0-identical and primary ring variants (Madde 24)', () => {
      const rule98D = getRouteRule('98D', BUNDLED_ROUTE_RULES)
      const ruleUM13 = getRouteRule('UM13', BUNDLED_ROUTE_RULES)
      const ruleUK = getRouteRule('UK', BUNDLED_ROUTE_RULES)

      // Primary ring / regular UK leg variants are suppressed for passengers, visible in dev detail
      expect(resolveVisibleDeparCode({ routeVariant: '98D_G_D7754', rule: rule98D })).toBeNull()
      expect(resolveVisibleDeparCode({ routeVariant: 'UM13_G_D3186', rule: ruleUM13 })).toBeNull()
      expect(resolveVisibleDeparCode({ routeVariant: 'UK_G_D7104', rule: ruleUK })).toBeNull()
      expect(
        resolveVisibleDeparCode({
          routeVariant: '98D_G_D7754',
          rule: rule98D,
          devMode: true,
          allowDevRaw: true,
        }),
      ).toBe('D7754')

      // Backend isTrueDepar=false suppressed for passengers, raw code allowed in dev detail
      expect(resolveVisibleDeparCode({ routeVariant: '15KB_G_D6642', isTrueDepar: false })).toBeNull()
      expect(
        resolveVisibleDeparCode({
          routeVariant: '15KB_G_D6642',
          isTrueDepar: false,
          devMode: true,
          allowDevRaw: true,
        }),
      ).toBe('D6642')
      expect(resolveVisibleDeparCode({ routeVariant: '15KB_G_D6233', isTrueDepar: true })).toBe('D6233')

      // VariantSelect suppresses DEPAR pill when a variant's ordered stop_codes match _G0
      const meta: RouteMetadata[] = [
        { hat_kodu: '15KB', direction_name: 'KAVACIK - KADIKÖY', full_name: 'KAVACIK - KADIKÖY', variant_code: '15KB_G_D0', direction: 0, depar_no: 0 },
        { hat_kodu: '15KB', direction_name: 'KAVACIK - KADIKÖY', full_name: 'KAVACIK - KADIKÖY', variant_code: '15KB_G_D6642', direction: 0, depar_no: 6642 },
        { hat_kodu: '15KB', direction_name: 'KAVACIK - ÜMRANİYE', full_name: 'KAVACIK - ÜMRANİYE', variant_code: '15KB_G_D6233', direction: 0, depar_no: 6233 },
      ]
      const stops: RouteStop[] = [
        { route_code: '15KB_G_D0', direction: 'G', sequence: 1, stop_code: '100', stop_name: 'A', latitude: 41, longitude: 29, district: null },
        { route_code: '15KB_G_D0', direction: 'G', sequence: 2, stop_code: '200', stop_name: 'B', latitude: 41, longitude: 29, district: null },
        { route_code: '15KB_G_D6642', direction: 'G', sequence: 1, stop_code: '100', stop_name: 'A', latitude: 41, longitude: 29, district: null },
        { route_code: '15KB_G_D6642', direction: 'G', sequence: 2, stop_code: '200', stop_name: 'B', latitude: 41, longitude: 29, district: null },
        { route_code: '15KB_G_D6233', direction: 'G', sequence: 1, stop_code: '100', stop_name: 'A', latitude: 41, longitude: 29, district: null },
        { route_code: '15KB_G_D6233', direction: 'G', sequence: 2, stop_code: '999', stop_name: 'C', latitude: 41, longitude: 29, district: null },
      ]

      render(
        React.createElement(VariantSelect, {
          metadata: meta,
          stopsDirections: ['G'],
          selectedDirection: 'G',
          selectedVariant: '15KB_G_D6642',
          stops,
          onChange: () => {},
        }),
      )
      // Trigger has D6642 (identical to D0) -> NO DEPAR pill
      expect(screen.queryByTestId('variant-depar-pill')).toBeNull()
      // Open listbox -> only D6233 gets option DEPAR pill (1 pill total, not 2)
      fireEvent.click(screen.getByRole('button', { expanded: false }))
      expect(screen.getAllByTestId('variant-option-depar-pill')).toHaveLength(1)
    })
  })
})
