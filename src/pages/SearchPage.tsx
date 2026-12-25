import { useState, useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, type StopSearchResult, type RouteSearchResult } from '@/api/client'
import { scheduleAddRecent, clearRecent, getRecent, type RecentSearch } from '@/hooks/useRecentSearches'
import { useFavorites } from '@/hooks/useFavorites'
import { useUserPrefs, prefersReducedMotionFromBrowser } from '@/hooks/useUserPrefs'
import { useTranslation } from 'react-i18next'
import { parseIettShare } from '@/utils/urlResolver'
import CompactBackButton from '@/components/CompactBackButton'
import pkg from '../../package.json'

type SearchResult =
  | ({ kind: 'stop' } & StopSearchResult)
  | ({ kind: 'route' } & RouteSearchResult)
  | { kind: 'stop-direct'; dcode: string }

export default function SearchPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const inputRef = useRef<HTMLInputElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [query, setQuery] = useState(() => searchParams.get('q') ?? '')
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(false)
  // Initialize synchronously so enter/exit crossfade never flashes an empty recents list
  const [recents, setRecents] = useState<RecentSearch[]>(() => getRecent())
  const { prefs } = useUserPrefs()
  const { favorites } = useFavorites()
  const favStops = favorites.filter((f) => f.kind === 'stop')
  const favRoutes = favorites.filter((f) => f.kind === 'route')

  // Delay persisting clicked items past the exit transition (~270ms) so neither the live view
  // nor App's exiting snapshot reorders a clicked recent search to position 0 on the final frame.
  const saveRecentForExit = (item: RecentSearch) => {
    const shouldDelay = prefs.pageTransitions && !prefersReducedMotionFromBrowser()
    scheduleAddRecent(item, shouldDelay ? 270 : 0)
  }

  useEffect(() => {
    // Delay focus slightly so it doesn't fight crossfade; preventScroll avoids jump; never focus exiting overlay
    const id = setTimeout(() => {
      if (!inputRef.current?.closest('[data-dpad-exiting="true"]')) {
        inputRef.current?.focus({ preventScroll: true })
      }
    }, 160)
    return () => clearTimeout(id)
  }, [])

  const abortControllerRef = useRef<AbortController | null>(null)

  const getSearchDebounceMs = (len: number): number => {
    if (len === 1) return 700
    if (len <= 3) return 300
    return 150
  }

  const executeSearch = async (q: string, signal: AbortSignal) => {
    try {
      if (q.length === 1) {
        // Stop search requires min_length=2 on backend (/v1/stops/search returns 422 for 1 char).
        // Only search routes for 1 char.
        const routes = await api.routes.search(q, { signal })
        if (signal.aborted) return
        setResults(routes.map((r) => ({ kind: 'route' as const, ...r })))
      } else {
        const [stopsResult, routesResult] = await Promise.allSettled([
          api.stops.search(q, { signal }),
          api.routes.search(q, { signal }),
        ])
        if (signal.aborted) return
        const stops = stopsResult.status === 'fulfilled' ? stopsResult.value : []
        const routes = routesResult.status === 'fulfilled' ? routesResult.value : []
        const combined: SearchResult[] = [
          ...routes.map((r) => ({ kind: 'route' as const, ...r })),
          ...stops.map((s) => ({ kind: 'stop' as const, ...s })),
        ]
        setResults(combined)
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return
      setResults([])
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }

  const runInstantSearch = () => {
    const q = query.trim().slice(0, 100)
    if (timerRef.current) clearTimeout(timerRef.current)
    if (abortControllerRef.current) abortControllerRef.current.abort()

    if (q.length < 1) {
      setResults([])
      setLoading(false)
      return
    }

    if (/^\d{4,}$/.test(q)) {
      setResults([{ kind: 'stop-direct', dcode: q }])
      setLoading(false)
      return
    }

    setLoading(true)
    const controller = new AbortController()
    abortControllerRef.current = controller
    executeSearch(q, controller.signal)
  }

  useEffect(() => {
    const q = query.trim().slice(0, 100)
    if (q.length < 1) {
      if (timerRef.current) clearTimeout(timerRef.current)
      if (abortControllerRef.current) abortControllerRef.current.abort()
      setResults([])
      setLoading(false)
      return
    }
    // BUG-09 / numeric shortcut: pure digits >= 4 -> directly suggest dcode navigate
    if (/^\d{4,}$/.test(q)) {
      if (timerRef.current) clearTimeout(timerRef.current)
      if (abortControllerRef.current) abortControllerRef.current.abort()
      setResults([{ kind: 'stop-direct', dcode: q }])
      setLoading(false)
      return
    }
    setLoading(true)
    if (timerRef.current) clearTimeout(timerRef.current)
    if (abortControllerRef.current) abortControllerRef.current.abort()

    const controller = new AbortController()
    abortControllerRef.current = controller

    const debounceMs = getSearchDebounceMs(q.length)
    timerRef.current = setTimeout(() => {
      executeSearch(q, controller.signal)
    }, debounceMs)

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      controller.abort()
    }
  }, [query])

  function handleSelect(r: SearchResult) {
    const fadeState = { transition: 'fade' }
    if (r.kind === 'stop-direct') {
      saveRecentForExit({ kind: 'stop', code: r.dcode, name: t('search.stopNumber', { defaultValue: 'Durak #{{code}}', code: r.dcode }) })
      navigate(`/stops/${r.dcode}`, { state: fadeState })
    } else if (r.kind === 'stop') {
      saveRecentForExit({ kind: 'stop', code: r.dcode, name: r.name, direction: r.direction })
      navigate(`/stops/${r.dcode}`, { state: fadeState })
    } else {
      saveRecentForExit({ kind: 'route', code: r.hat_kodu, name: r.name })
      navigate(`/routes/${r.hat_kodu}`, { state: fadeState })
    }
  }

  const showResults = query.trim().length >= 1

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* ── Fixed Title bar + Search input (pixel-aligned with Home.tsx) ─── */}
      <div className="shrink-0 bg-[var(--color-bg)]">
        <div className="page-container">
          <div className="safe-area-pt border-b border-surface-border">
            <div className="px-4 max-[300px]:px-2 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 h-8">
                <CompactBackButton testId="search-back-btn" />
                <h1 className="text-xl font-bold text-text-primary tracking-tight truncate">
                  {t('nav.search', { defaultValue: 'Arama' })}
                </h1>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {pkg.version.startsWith('0.') && (
                  <span className="bg-amber-500/20 text-amber-800 dark:text-amber-400 border border-amber-500/30 dark:border-transparent text-[10px] font-bold px-1.5 py-0.5 rounded uppercase tracking-wider">Beta</span>
                )}
                <span className="text-text-muted font-mono text-xs">v{pkg.version}</span>
              </div>
            </div>
          </div>

        <div className="px-4 max-[300px]:px-2 pt-3 pb-2">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              runInstantSearch()
            }}
            className="relative"
          >
            <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-text-muted pointer-events-none"
                 fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round"
                    d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
            </svg>
            <input
              ref={inputRef}
              type="search"
              inputMode="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  runInstantSearch()
                } else if (e.key === 'Escape' && query.length > 0) {
                  e.preventDefault()
                  setQuery('')
                  setResults([])
                }
              }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text')
                if (pasted && (pasted.includes('iett.istanbul') || pasted.includes('hkod=') || pasted.includes('dkod='))) {
                  const resolved = parseIettShare(pasted)
                  if (resolved?.kind === 'route') {
                    e.preventDefault()
                    saveRecentForExit({ kind: 'route', code: resolved.code, name: resolved.code })
                    navigate(`/routes/${encodeURIComponent(resolved.code)}`, { state: { transition: 'fade' } })
                  } else if (resolved?.kind === 'stop') {
                    e.preventDefault()
                    saveRecentForExit({ kind: 'stop', code: resolved.code, name: t('search.stopNumber', { defaultValue: 'Durak #{{code}}', code: resolved.code }) })
                    navigate(`/stops/${encodeURIComponent(resolved.code)}`, { state: { transition: 'fade' } })
                  }
                }
              }}
              placeholder={t('search.placeholder', { defaultValue: 'Hat kodu, durak adı veya numara...' })}
              aria-label={t('search.placeholder', { defaultValue: 'Hat kodu, durak adı veya numara...' })}
              className="w-full bg-surface-card border border-surface-border rounded-2xl
                         pl-11 pr-10 py-3.5 text-text-primary placeholder-slate-500 text-[15px]
                         transition-shadow duration-200 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {query.length > 0 && (
              <button
                type="button"
                onClick={() => { setQuery(''); setResults([]); inputRef.current?.focus() }}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-secondary"
                aria-label={t('common.clear', { defaultValue: 'Temizle' })}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </form>
        </div>
        </div>
      </div>

      {/* ── Results or discovery ─────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto">
        <div className="page-container px-4 max-[300px]:px-2 pb-4">
        {showResults ? (
          /* Search results list */
          loading ? (
            <div className="space-y-2 mt-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-12 rounded-2xl bg-surface-card animate-pulse" />
              ))}
            </div>
          ) : results.length === 0 ? (
            <p className="text-center text-text-muted mt-10 text-sm">{t('search.noResults', { defaultValue: 'Sonuç bulunamadı' })}</p>
          ) : (
            <div className="rounded-2xl overflow-hidden border border-surface-border divide-y divide-surface-border bg-surface-card mt-1">
              {results.map((r) => (
                <button
                  key={r.kind === 'stop-direct' ? `stop-direct-${r.dcode}` : r.kind === 'stop' ? `stop-${r.dcode}` : `route-${r.hat_kodu}`}
                  onClick={() => handleSelect(r)}
                  className="w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-muted
                             active:bg-surface-muted transition-colors text-left"
                >
                  {r.kind === 'stop-direct' ? (
                    <>
                      <span className="text-[11px] font-bold px-2 py-1 rounded bg-emerald-900 text-emerald-100 font-mono shrink-0">
                        #{r.dcode}
                      </span>
                      <span className="text-sm font-medium text-text-primary flex-1">{t('search.goToStop', { defaultValue: 'Durak sayfasına git' })}</span>
                    </>
                  ) : r.kind === 'stop' ? (
                    <div className="flex items-center gap-3 w-full min-w-0">
                      <span className="text-[11px] font-bold px-2 py-1 rounded bg-brand-900 text-brand-100 font-mono shrink-0">
                        #{r.dcode}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-text-primary truncate">{r.name}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          {r.direction ? (
                            <span className="text-[11px] text-text-secondary truncate flex items-center gap-1">
                              <span>🧭</span> {r.direction}
                            </span>
                          ) : r.district ? (
                            <span className="text-[11px] text-text-muted truncate flex items-center gap-1">
                              <span>📍</span> {r.district}
                            </span>
                          ) : (
                            <span className="text-[11px] text-text-muted">{t('search.stop', { defaultValue: 'Durak' })}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 w-full min-w-0">
                      <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-amber-900/60 text-amber-200 font-mono shrink-0 min-w-[46px] text-center">
                        {r.hat_kodu}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-text-primary truncate">{r.name}</p>
                        <p className="text-xs text-text-muted truncate mt-0.5">{t('search.route', { defaultValue: 'Hat' })}</p>
                      </div>
                    </div>
                  )}
                </button>
              ))}
            </div>
          )
        ) : (
          /* Discovery: recents + fav stops/routes */
          <div className="space-y-5 mt-1">
            {recents.length > 0 && (
              <section>
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-[11px] font-semibold uppercase tracking-widest text-text-muted">
                    {t('home.recentSearches', { defaultValue: 'Son Aramalar' })}
                  </h2>
                  <button
                    onClick={() => { clearRecent(); setRecents([]) }}
                    className="text-[11px] text-text-muted hover:text-text-secondary transition-colors px-2 py-1 -mr-2"
                  >
                    {t('search.clearRecent', { defaultValue: 'Temizle' })}
                  </button>
                </div>
                <div className="rounded-2xl overflow-hidden border border-surface-border divide-y divide-surface-border bg-surface-card">
                  {recents.slice(0, 15).map((r) => (
                    <button
                      key={`${r.kind}-${r.code}`}
                      onClick={() => {
                        saveRecentForExit(r)
                        navigate(r.kind === 'stop' ? `/stops/${r.code}` : `/routes/${r.code}`, {
                          state: { transition: 'fade' },
                        })
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-surface-muted
                                 active:bg-surface-muted transition-colors text-left"
                    >
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 font-mono ${
                        r.kind === 'stop' ? 'bg-brand-900 text-brand-100' : 'bg-amber-900/60 text-amber-200'
                      }`}>
                        {r.code}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-text-primary truncate font-medium">{r.name}</p>
                        {r.direction && (
                          <p className="text-[10px] text-text-muted truncate">🧭 {r.direction}</p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {favStops.length > 0 && (
              <section>
                <h2 className="text-[11px] font-semibold uppercase tracking-widest text-text-muted mb-2">
                  {t('search.favStops', { defaultValue: 'Favori Duraklar' })}
                </h2>
                <div className="rounded-2xl overflow-hidden border border-surface-border divide-y divide-surface-border bg-surface-card">
                  {favStops.map((stop) => (
                    <button
                      key={stop.dcode}
                      onClick={() => navigate(`/stops/${stop.dcode}`, { state: { transition: 'fade' } })}
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-muted
                                 active:bg-surface-muted transition-colors text-left"
                    >
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-brand-900 text-brand-100 font-mono">
                        {stop.dcode}
                      </span>
                      <span className="flex-1 text-sm text-text-primary truncate">{stop.name}</span>
                      <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" className="w-4 h-4 text-rose-500 shrink-0">
                        <path d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z" />
                      </svg>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {favRoutes.length > 0 && (
              <section>
                <h2 className="text-[11px] font-semibold uppercase tracking-widest text-text-muted mb-2">
                  {t('search.favRoutes', { defaultValue: 'Favori Hatlar' })}
                </h2>
                <div className="rounded-2xl overflow-hidden border border-surface-border divide-y divide-surface-border bg-surface-card">
                  {favRoutes.map((fav) => (
                    <button
                      key={fav.hat_kodu}
                      onClick={() => navigate(`/routes/${fav.hat_kodu}`, { state: { transition: 'fade' } })}
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-muted
                                 active:bg-surface-muted transition-colors text-left"
                    >
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-900/60 text-amber-200 font-mono">
                        {fav.hat_kodu}
                      </span>
                      <span className="flex-1 text-sm text-text-primary truncate">{fav.name}</span>
                      <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" className="w-4 h-4 text-rose-500 shrink-0">
                        <path d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z" />
                      </svg>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {recents.length === 0 && favStops.length === 0 && favRoutes.length === 0 && (
              <p className="text-center text-text-muted mt-16 text-sm">
                {t('search.emptyState', { defaultValue: 'Hat kodu, durak adı veya 4+ haneli durak numarası girin' })}
              </p>
            )}

            <p className="text-[11px] text-text-muted/80 text-center leading-relaxed pt-2 pb-4 px-2">
              {t('search.advancedSearchFootnote', {
                defaultValue:
                  'İpucu: Hat ve durak adı dışında plaka (34 HO 1000), kapı no (C-233), #durak_kodu veya iett.istanbul bağlantısı da yapıştırabilirsiniz.',
              })}
            </p>
          </div>
        )}
        </div>
      </div>
    </div>
  )
}
