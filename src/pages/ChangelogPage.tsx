import { useEffect, useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { getCurrentAppVersion } from '@/utils/appUpdate'
import { writeStoredVersionSafe, normalizeVersion, compareVersions } from '@/hooks/useVersionBanner'
import CompactBackButton from '@/components/CompactBackButton'

export type ChangelogCategory =
  | 'added'
  | 'changed'
  | 'deprecated'
  | 'removed'
  | 'fixed'
  | 'security'

const CHANGELOG_CATEGORIES: readonly ChangelogCategory[] = [
  'added',
  'changed',
  'deprecated',
  'removed',
  'fixed',
  'security',
] as const

export type CategorizedChanges = Partial<Record<ChangelogCategory, string[]>>

export interface ChangelogItem {
  version: string
  date: string
  title?: {
    tr: string
    en: string
  }
  changes: {
    tr: CategorizedChanges | string[]
    en: CategorizedChanges | string[]
  }
  url?: string
}

export interface ChangelogPayload {
  updatedAt?: string
  releases: ChangelogItem[]
}

const CATEGORY_BADGE_CLASSES: Record<ChangelogCategory, string> = {
  added: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  changed: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  deprecated: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  removed: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
  fixed: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  security: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
}

function getCategoryLabel(cat: ChangelogCategory, t: TFunction): string {
  switch (cat) {
    case 'added':
      return t('changelog.catAdded', { defaultValue: 'Yeni' })
    case 'changed':
      return t('changelog.catChanged', { defaultValue: 'Değişti' })
    case 'deprecated':
      return t('changelog.catDeprecated', { defaultValue: 'Kullanımdan Kaldırılacak' })
    case 'removed':
      return t('changelog.catRemoved', { defaultValue: 'Kaldırıldı' })
    case 'fixed':
      return t('changelog.catFixed', { defaultValue: 'Düzeltildi' })
    case 'security':
      return t('changelog.catSecurity', { defaultValue: 'Güvenlik' })
  }
}

const MIN_IN_APP_VERSION = '0.5.0'

const STATIC_FALLBACK_RELEASES: ChangelogItem[] = [
  {
    version: '0.5.2.3',
    date: '2026-12-21',
    title: {
      tr: 'Açılış ve Hız İyileştirmeleri',
      en: 'Startup & Performance Improvements',
    },
    changes: {
      tr: {
        changed: [
          'Ana sayfa açılış hızı ve durak verilerinin yüklenme süresi belirgin şekilde hızlandırıldı.',
          'İlk açılışta indirilen uygulama boyutu küçültüldü ve arka plan yüklemeleri optimize edildi.',
        ],
      },
      en: {
        changed: [
          'Significantly improved Home screen startup speed and stop arrival loading responsiveness.',
          'Reduced initial startup bundle size and optimized background resource loading.',
        ],
      },
    },
    url: 'https://github.com/pcislocked/iett-pwa/releases/tag/v0.5.2.3',
  },
  {
    version: '0.5.2.2',
    date: '2026-12-21',
    title: {
      tr: 'Varsayılan Uydu Haritası ve Normal Harita Yüklenme Düzeltmesi',
      en: 'Default Satellite Map & Normal Map Loading Fix',
    },
    changes: {
      tr: {
        added: [
          'CARTO harita sunucusuna erişilemeyen ağlarda boş ekran yerine otomatik yedek normal harita katmanı devreye girer.',
        ],
        changed: [
          'Harita görünümünde varsayılan katman Uydu olarak ayarlandı (daha önce normal haritayı seçen kullanıcıların tercihi korunur).',
        ],
        fixed: [
          'Normal harita karolarının yüklenmemesine ve hatalı 403 yanıtlarının tarayıcı önbelleğinde takılı kalmasına yol açan Referrer-Policy / Service Worker önbellek sorunu giderildi; eski harita önbelleği otomatik temizlenir.',
        ],
      },
      en: {
        added: [
          'Added automatic fallback normal map tiles when CARTO is unreachable so maps never render blank.',
        ],
        changed: [
          'Set Satellite imagery as the default map layer (existing users who explicitly chose the normal map keep their preference).',
        ],
        fixed: [
          'Fixed blank normal map tiles caused by Referrer-Policy stripping and poisoned Service Worker cache entries; stale tile caches are automatically purged.',
        ],
      },
    },
    url: 'https://github.com/pcislocked/iett-pwa/releases/tag/v0.5.2.2',
  },
]

function formatReleaseDate(raw: string): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  const ymd = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (ymd) {
    return `${ymd[3]}/${ymd[2]}/${ymd[1]}`
  }
  return trimmed
}

const HEADING_TO_CATEGORY: Record<string, ChangelogCategory> = {
  added: 'added',
  new: 'added',
  changed: 'changed',
  deprecated: 'deprecated',
  removed: 'removed',
  fixed: 'fixed',
  security: 'security',
}

function parseGitHubReleaseChanges(
  rawBody: string,
  fallbackLine: string,
): CategorizedChanges | string[] {
  const categorized: CategorizedChanges = {}
  let activeCategory: ChangelogCategory | null = null
  let foundCategoryBullet = false
  const plainLines: string[] = []

  for (const rawLine of rawBody.split('\n')) {
    const line = rawLine.trim()
    const headingMatch = line.match(/^#{2,4}\s+([A-Za-z]+)\s*$/)
    if (headingMatch) {
      const mapped = HEADING_TO_CATEGORY[headingMatch[1].toLowerCase()]
      activeCategory = mapped ?? null
      continue
    }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      const bullet = line.replace(/^[-*]\s+/, '').trim()
      if (!bullet) continue
      plainLines.push(bullet)
      if (activeCategory) {
        const list = categorized[activeCategory] ?? []
        list.push(bullet)
        categorized[activeCategory] = list
        foundCategoryBullet = true
      }
    }
  }

  if (foundCategoryBullet) {
    return categorized
  }
  return plainLines.length > 0 ? plainLines : [fallbackLine]
}

interface NormalizedChangeSections {
  categorized: Array<{ category: ChangelogCategory; items: string[] }>
  legacyItems: string[]
}

function normalizeChangeSections(
  raw: CategorizedChanges | string[] | undefined,
): NormalizedChangeSections {
  if (!raw) return { categorized: [], legacyItems: [] }
  if (Array.isArray(raw)) {
    return {
      categorized: [],
      legacyItems: raw.filter((s): s is string => typeof s === 'string' && s.trim().length > 0),
    }
  }
  if (typeof raw === 'object') {
    const categorized: Array<{ category: ChangelogCategory; items: string[] }> = []
    for (const cat of CHANGELOG_CATEGORIES) {
      const arr = raw[cat]
      if (Array.isArray(arr)) {
        const items = arr.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        if (items.length > 0) {
          categorized.push({ category: cat, items })
        }
      }
    }
    return { categorized, legacyItems: [] }
  }
  return { categorized: [], legacyItems: [] }
}

export function ChangelogPage() {
  const { t, i18n } = useTranslation()
  const [releases, setReleases] = useState<ChangelogItem[]>(STATIC_FALLBACK_RELEASES)
  const [loading, setLoading] = useState(true)

  const currentVersion = useMemo(() => normalizeVersion(getCurrentAppVersion()), [])
  const lang = (i18n.language?.startsWith('en') ? 'en' : 'tr') as 'tr' | 'en'

  useEffect(() => {
    // When user visits changelog, mark current version as seen so the update banner doesn't persist
    if (currentVersion) {
      writeStoredVersionSafe(currentVersion)
    }
  }, [currentVersion])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    async function loadChangelog() {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}changelog.json?t=${Date.now()}`, { signal })
        if (res.ok) {
          const data = (await res.json()) as ChangelogPayload
          if (!signal.aborted && Array.isArray(data?.releases) && data.releases.length > 0) {
            setReleases(data.releases)
          }
        }
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return
        // Silently use static fallback releases on fetch failure or offline mode
      } finally {
        if (!signal.aborted) setLoading(false)
      }

      // Optional: Enrich with GitHub releases in the background (cached in sessionStorage)
      try {
        const cacheKey = 'iett:github-releases-cache'
        const cached = sessionStorage.getItem(cacheKey)
        if (cached) {
          const parsed = JSON.parse(cached) as ChangelogItem[]
          if (!signal.aborted && Array.isArray(parsed) && parsed.length > 0) {
            mergeGitHubReleases(parsed)
          }
          return
        }

        const ghRes = await fetch(
          'https://api.github.com/repos/pcislocked/iett-pwa/releases?per_page=10',
          {
            signal,
            headers: { Accept: 'application/vnd.github+json' },
          },
        )
        if (ghRes.ok) {
          const items = (await ghRes.json()) as Array<{
            tag_name: string
            name?: string
            body?: string
            published_at?: string
            html_url?: string
          }>

          const parsedList: ChangelogItem[] = items.map((it) => {
            const ver = normalizeVersion(it.tag_name)
            const dateStr = it.published_at ? it.published_at.slice(0, 10) : ''
            const parsedChanges = parseGitHubReleaseChanges(
              it.body || '',
              it.name || `v${ver}`,
            )

            return {
              version: ver,
              date: dateStr,
              title: {
                tr: it.name || `Sürüm v${ver}`,
                en: it.name || `Release v${ver}`,
              },
              changes: {
                tr: parsedChanges,
                en: parsedChanges,
              },
              url: it.html_url || `https://github.com/pcislocked/iett-pwa/releases/tag/${it.tag_name}`,
            }
          })

          try {
            sessionStorage.setItem(cacheKey, JSON.stringify(parsedList))
          } catch {
            // Ignore quota errors
          }

          if (!signal.aborted && parsedList.length > 0) {
            mergeGitHubReleases(parsedList)
          }
        }
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return
        // Silently ignore GitHub API failures (offline, rate limit, CORS)
      }
    }

    function mergeGitHubReleases(incoming: ChangelogItem[]) {
      setReleases((prev) => {
        const existingVersions = new Set(prev.map((r) => normalizeVersion(r.version)))
        const newOnes = incoming.filter(
          (r) =>
            compareVersions(r.version, MIN_IN_APP_VERSION) >= 0 &&
            !existingVersions.has(normalizeVersion(r.version)),
        )
        if (newOnes.length === 0) return prev
        return [...prev, ...newOnes].sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      })
    }

    void loadChangelog()
    return () => {
      controller.abort()
    }
  }, [])

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="page-container px-4 py-4 pb-20">
      <header className="mb-6 pt-2 border-b border-surface-border pb-4 flex items-center gap-3">
        <CompactBackButton alwaysShow testId="changelog-back-btn" />
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-text-primary">
            {t('changelog.title', { defaultValue: 'Sürüm Geçmişi' })}
          </h1>
          <p className="text-xs text-text-muted mt-1">
            {t('changelog.subtitle', { defaultValue: 'Uygulama güncellemeleri ve yenilikler' })}
          </p>
        </div>
      </header>

      {loading && releases.length === 0 ? (
        <div className="py-12 text-center text-sm text-text-muted">
          ⌛ {t('common.loading', { defaultValue: 'Yükleniyor...' })}
        </div>
      ) : releases.length === 0 ? (
        <div className="py-12 text-center text-sm text-text-muted">
          {t('changelog.empty', { defaultValue: 'Henüz sürüm kaydı bulunamadı.' })}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {releases.map((rel) => {
            const relVersion = normalizeVersion(rel.version)
            const isCurrent = relVersion === currentVersion
            const title = rel.title?.[lang] || rel.title?.tr || `v${relVersion}`
            const { categorized, legacyItems } = normalizeChangeSections(
              rel.changes?.[lang] ?? rel.changes?.tr,
            )

            return (
              <article
                key={relVersion}
                data-testid={`changelog-item-${relVersion}`}
                className={`p-4 rounded-xl border transition-colors ${
                  isCurrent
                    ? 'border-pink-500/40 bg-pink-500/5 dark:bg-pink-500/10'
                    : 'border-surface-border bg-surface-card'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-sm text-text-primary">
                      v{relVersion}
                    </span>
                    {isCurrent && (
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-pink-500/20 text-pink-600 dark:text-pink-300 border border-pink-500/30">
                        {t('changelog.currentBadge', { defaultValue: 'Aktif Sürüm' })}
                      </span>
                    )}
                  </div>
                  {rel.date && (
                    <time className="text-xs text-text-muted font-mono">
                      {formatReleaseDate(rel.date)}
                    </time>
                  )}
                </div>

                {title && (
                  <h2 className="text-sm font-semibold text-text-primary mb-2.5">
                    {title}
                  </h2>
                )}

                {categorized.length > 0 && (
                  <div className="flex flex-col gap-3">
                    {categorized.map(({ category, items }) => (
                      <div
                        key={category}
                        data-testid={`changelog-cat-${relVersion}-${category}`}
                        className="flex flex-col gap-1.5"
                      >
                        <div>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded-md border ${CATEGORY_BADGE_CLASSES[category]}`}
                          >
                            {getCategoryLabel(category, t)}
                          </span>
                        </div>
                        <ul className="space-y-1.5 list-disc list-inside text-xs text-text-secondary leading-relaxed">
                          {items.map((item, idx) => (
                            <li key={idx} className="pl-1">
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}

                {categorized.length === 0 && legacyItems.length > 0 && (
                  <ul className="space-y-1.5 list-disc list-inside text-xs text-text-secondary leading-relaxed">
                    {legacyItems.map((item, idx) => (
                      <li key={idx} className="pl-1">
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {rel.url && /^https?:\/\//i.test(rel.url) && (
                  <div className="mt-3 pt-2.5 border-t border-surface-border/50 text-right">
                    <a
                      href={rel.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${t('changelog.viewOnGithub', { defaultValue: 'GitHub üzerinde incele' })} (opens in new tab)`}
                      className="text-xs text-brand hover:underline font-medium inline-flex items-center gap-1 py-1"
                    >
                      {t('changelog.viewOnGithub', { defaultValue: 'GitHub üzerinde incele' })} →
                    </a>
                  </div>
                )}
              </article>
            )
          })}

          <div className="mt-2 pt-3 border-t border-surface-border/60">
            <a
              href="https://github.com/pcislocked/iett-pwa/blob/master/CHANGELOG.md"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="changelog-full-github-link"
              className="w-full p-3.5 rounded-xl border border-surface-border bg-surface-card hover:border-brand/50 text-xs font-semibold text-text-secondary hover:text-text-primary transition-colors inline-flex items-center justify-center gap-1.5"
            >
              <span>{t('changelog.allReleasesOnGithub', { defaultValue: 'Tüm sürüm geçmişini GitHub üzerinde görüntüle' })}</span>
              <span>↗</span>
            </a>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}

export default ChangelogPage
