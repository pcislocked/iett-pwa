import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api, type OfficialAnnouncementItem } from '@/api/client'
import { useGlobalNotices } from '@/hooks/useGlobalNotices'
import { usePwaAnnouncements } from '@/hooks/usePwaAnnouncements'
import AnnouncementCard from '@/components/AnnouncementCard'
import PullToRefresh from '@/components/PullToRefresh'
import CompactBackButton from '@/components/CompactBackButton'

const SECTION_HEADING_CLASS =
  'text-[11px] font-semibold uppercase tracking-wider text-text-secondary'

const RESOURCE_CARD_CLASS =
  'flex items-center justify-between p-3.5 bg-surface-card border border-surface-border hover:border-brand-500/40 rounded-xl transition-colors shadow-sm group'

export default function AnnouncementsPage() {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState<'all' | 'official' | 'system' | 'pwa'>('all')

  // Official IETT Announcements (Page 0)
  const {
    data: officialData,
    isLoading: isOfficialLoading,
    isError: isOfficialError,
    refetch: refetchOfficial,
  } = useQuery({
    queryKey: ['announcements', 'official'],
    queryFn: ({ signal }) => api.notices.official(0, { signal }),
    staleTime: 5 * 60 * 1000,
  })

  // System / Global Notices
  const {
    data: globalNotices,
    isLoading: isGlobalLoading,
    isError: isGlobalError,
    refetch: refetchGlobal,
  } = useGlobalNotices()

  // PWA Admin Announcements (all announcements shown in history)
  const { announcements: pwaAnnouncements } = usePwaAnnouncements({ includeAll: true })

  const handleRefresh = async () => {
    await Promise.allSettled([refetchOfficial(), refetchGlobal()])
    await new Promise((r) => setTimeout(r, 600))
  }

  const officialItems = officialData?.items || []
  const globalItems = globalNotices || []
  const officialCount = officialItems.length
  const globalCount = globalItems.length
  const pwaCount = pwaAnnouncements.length
  const hasAnyItems = officialCount + globalCount + pwaCount > 0

  const renderSkeleton = (count: number) => (
    <div className="space-y-2.5 pt-1">
      {[...Array(count)].map((_, i) => (
        <div
          key={i}
          className="h-20 bg-surface-card rounded-xl border border-surface-border animate-pulse"
        />
      ))}
    </div>
  )

  const renderPwaList = () =>
    pwaAnnouncements.map((pwa) => (
      <AnnouncementCard
        key={`pwa-${pwa.id}`}
        testId={`pwa-announcement-${pwa.id}`}
        toggleTestId={`pwa-announcement-toggle-${pwa.id}`}
        badge="iett-pwa"
        badgeVariant="pwa"
        date={pwa.date}
        title={pwa.title}
        content={pwa.content}
        isMarkdown={true}
      />
    ))

  const renderGlobalList = () =>
    globalItems.map((notice) => (
      <AnnouncementCard
        key={notice.notice_noticeid}
        testId={`global-notice-${notice.notice_noticeid}`}
        badge={notice.page_name || t('announcements.alert', { defaultValue: 'Sefer Uyarısı' })}
        badgeVariant="alert"
        title={notice.notice_title}
        content={notice.notice_body}
        isMarkdown={false}
      />
    ))

  const renderOfficialList = () =>
    officialItems.map((item: OfficialAnnouncementItem) => {
      const safeHref = /^https?:\/\//i.test(item.url)
        ? item.url
        : 'https://iett.istanbul/announcement/Index'
      return (
        <AnnouncementCard
          key={item.id}
          testId={`official-announcement-${item.id}`}
          badge={t('common.iettBadge', { defaultValue: 'İETT' })}
          badgeVariant="official"
          date={item.date}
          title={item.title}
          href={safeHref}
        />
      )
    })

  const renderOfficialExternalAnchor = (compact = false) => (
    <a
      href="https://iett.istanbul/announcement/Index"
      target="_blank"
      rel="noopener noreferrer"
      className={
        compact
          ? 'inline-flex items-center gap-1 py-1 -my-1 text-[11px] font-semibold text-brand-500 hover:text-brand-400 transition-colors shrink-0'
          : 'inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-surface-card border border-surface-border hover:border-brand-500/40 text-xs font-semibold text-brand-500 hover:text-brand-400 transition-colors shadow-sm'
      }
    >
      <span>{t('announcements.allOfficialLink', { defaultValue: 'Tüm Duyurular (İETT)' })}</span>
      <svg
        className="w-3.5 h-3.5"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
        />
      </svg>
    </a>
  )

  const renderFareTariffCard = () => (
    <a
      href="https://iett.istanbul/icerik/IETT-Toplu-Ulasim-ucret-Tarifesi"
      target="_blank"
      rel="noopener noreferrer"
      className={RESOURCE_CARD_CLASS}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className="w-9 h-9 rounded-lg bg-brand-500/15 text-brand-500 flex items-center justify-center shrink-0 text-lg"
          aria-hidden="true"
        >
          💳
        </div>
          <div className="min-w-0">
            <h3 className="text-[13px] font-bold text-text-primary group-hover:text-brand-500 transition-colors">
              {t('announcements.fareTariffTitle', { defaultValue: 'Toplu Ulaşım Ücret Tarifesi' })}
            </h3>
            <p className="text-xs text-text-secondary truncate">
              {t('announcements.fareTariffDesc', { defaultValue: 'Güncel bilet, abonman ve aktarma ücretleri' })}
            </p>
          </div>
        </div>
        <svg
          className="w-4 h-4 text-text-muted group-hover:text-brand-500 transition-colors shrink-0 ml-2"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
          />
        </svg>
      </a>
    )

    const renderChangelogCard = () => (
      <Link to="/changelog" className={RESOURCE_CARD_CLASS}>
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-9 h-9 rounded-lg bg-brand-500/15 text-brand-500 flex items-center justify-center shrink-0 text-lg"
            aria-hidden="true"
          >
            📋
          </div>
          <div className="min-w-0">
            <h3 className="text-[13px] font-bold text-text-primary group-hover:text-brand-500 transition-colors">
              {t('announcements.changelogTitle', { defaultValue: 'Sürüm Geçmişi & Yenilikler' })}
            </h3>
          <p className="text-xs text-text-secondary truncate">
            {t('announcements.changelogDesc', { defaultValue: 'Uygulama güncellemeleri ve sürüm notları' })}
          </p>
        </div>
      </div>
      <svg
        className="w-4 h-4 text-text-muted group-hover:text-brand-500 transition-colors shrink-0 ml-2"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
        aria-hidden="true"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
      </svg>
    </Link>
  )

  const renderResourcesSection = () => (
    <section className="pt-3 border-t border-surface-border/60 space-y-2.5">
      <h2 className={SECTION_HEADING_CLASS}>
        {t('announcements.sectionResources', { defaultValue: 'Kaynaklar' })}
      </h2>
      {renderFareTariffCard()}
      {renderChangelogCard()}
    </section>
  )

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-surface-base text-text-primary">
      {/* Top Header */}
      <div className="shrink-0 bg-surface-card/90 backdrop-blur border-b border-surface-border">
        <div className="page-container px-4 py-3 flex items-center gap-3">
          <CompactBackButton testId="announcements-back-btn" />
          <div className="min-w-0">
            <h1 className="text-base font-bold truncate">
              {t('announcements.title', { defaultValue: 'İETT Duyuruları & Uyarılar' })}
            </h1>
            <p className="text-xs text-text-muted truncate">
              {t('announcements.subtitle', { defaultValue: 'Resmi duyurular, güzergah ve tarife bilgileri' })}
            </p>
          </div>
        </div>
      </div>

      {/* Content Area with PullToRefresh */}
      <div className="flex-1 min-h-0 flex flex-col">
        <PullToRefresh onRefresh={handleRefresh}>
          <div className="page-container px-4 py-3 space-y-5 pb-8">
            {/* All Announcements Tab */}
            {activeTab === 'all' && (
              <>
                {!isOfficialLoading &&
                  !isGlobalLoading &&
                  !isOfficialError &&
                  !isGlobalError &&
                  !hasAnyItems && (
                    <div className="py-10 text-center text-text-muted text-sm">
                      {t('announcements.allEmpty', { defaultValue: 'Aktif bir duyuru bulunmuyor.' })}
                    </div>
                  )}

                {pwaCount > 0 && (
                  <section className="space-y-2.5">
                    <h2 className={SECTION_HEADING_CLASS}>
                      {t('announcements.pwaTab', { defaultValue: 'Geliştiriciden' })}
                    </h2>
                    {renderPwaList()}
                  </section>
                )}

                {(isGlobalLoading || globalCount > 0) && (
                  <section className="space-y-2.5">
                    <h2 className={SECTION_HEADING_CLASS}>
                      {t('announcements.sectionServiceAlerts', { defaultValue: 'Sefer Uyarıları' })}
                    </h2>
                    {isGlobalLoading ? renderSkeleton(2) : renderGlobalList()}
                  </section>
                )}

                {(isOfficialLoading || officialCount > 0 || isOfficialError) && (
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className={SECTION_HEADING_CLASS}>
                        {t('announcements.sectionRecentOfficial', { defaultValue: 'Son İETT Duyuruları' })}
                      </h2>
                      {renderOfficialExternalAnchor(true)}
                    </div>
                    {isOfficialLoading ? (
                      renderSkeleton(3)
                    ) : isOfficialError ? (
                      <div className="p-4 text-center bg-surface-card rounded-xl border border-surface-border">
                        <p className="text-xs text-text-secondary mb-2.5">
                          {t('announcements.loadError', { defaultValue: 'Resmi duyurular yüklenemedi.' })}
                        </p>
                        <button
                          type="button"
                          onClick={() => refetchOfficial()}
                          className="px-3.5 py-1.5 bg-brand-600 text-white text-xs font-semibold rounded-lg hover:bg-brand-500 transition-colors"
                        >
                          {t('common.retry', { defaultValue: 'Tekrar Dene' })}
                        </button>
                      </div>
                    ) : (
                      renderOfficialList()
                    )}
                  </section>
                )}

                {renderResourcesSection()}
              </>
            )}

            {/* Official Announcements Tab */}
            {activeTab === 'official' && (
              <div className="space-y-3">
                {isOfficialLoading && renderSkeleton(4)}

                {isOfficialError && (
                  <div className="p-6 text-center bg-surface-card rounded-xl border border-surface-border my-2">
                    <p className="text-sm text-text-secondary mb-3">
                      {t('announcements.loadError', { defaultValue: 'Resmi duyurular yüklenemedi.' })}
                    </p>
                    <button
                      type="button"
                      onClick={() => refetchOfficial()}
                      className="px-4 py-2 bg-brand-600 text-white text-xs font-semibold rounded-xl hover:bg-brand-500 transition-colors"
                    >
                      {t('common.retry', { defaultValue: 'Tekrar Dene' })}
                    </button>
                  </div>
                )}

                {!isOfficialLoading && officialCount === 0 && !isOfficialError && (
                  <div className="py-12 text-center text-text-muted text-sm">
                    {t('announcements.empty', { defaultValue: 'Duyuru bulunamadı.' })}
                  </div>
                )}

                {renderOfficialList()}

                <div className="pt-1 text-center">{renderOfficialExternalAnchor(false)}</div>

                <div className="pt-3 border-t border-surface-border/60">
                  {renderFareTariffCard()}
                </div>
              </div>
            )}

            {/* System / NTC Notices Tab */}
            {activeTab === 'system' && (
              <div className="space-y-2.5">
                {isGlobalLoading && renderSkeleton(4)}

                {isGlobalError && (
                  <div className="p-6 text-center bg-surface-card rounded-xl border border-surface-border my-2">
                    <p className="text-sm text-text-secondary mb-3">
                      {t('announcements.systemLoadError', { defaultValue: 'Sefer uyarıları yüklenemedi.' })}
                    </p>
                    <button
                      type="button"
                      onClick={() => refetchGlobal()}
                      className="px-4 py-2 bg-brand-600 text-white text-xs font-semibold rounded-xl hover:bg-brand-500 transition-colors"
                    >
                      {t('common.retry', { defaultValue: 'Tekrar Dene' })}
                    </button>
                  </div>
                )}

                {!isGlobalLoading && globalCount === 0 && !isGlobalError && (
                  <div className="py-12 text-center text-text-muted text-sm">
                    {t('announcements.systemEmpty', { defaultValue: 'Aktif bir sefer uyarısı bulunmuyor.' })}
                  </div>
                )}

                {renderGlobalList()}
              </div>
            )}

            {/* Developer / PWA Announcements Tab */}
            {activeTab === 'pwa' && (
              <div className="space-y-3">
                {pwaCount === 0 && (
                  <div className="py-12 text-center text-text-muted text-sm">
                    {t('announcements.pwaEmpty', { defaultValue: 'Aktif bir bildirim bulunmuyor.' })}
                  </div>
                )}

                {renderPwaList()}

                <div className="pt-3 border-t border-surface-border/60">
                  {renderChangelogCard()}
                </div>
              </div>
            )}
          </div>
        </PullToRefresh>
      </div>

      {/* Bottom Tabs (Üst Content, Alt Tuşlar) */}
      <div className="shrink-0 bg-surface-card border-t border-surface-border">
        <div
          role="tablist"
          aria-label={t('announcements.tabsLabel', { defaultValue: 'Duyuru sekmeleri' })}
          className="page-container px-4 py-2.5 grid grid-cols-4 gap-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'all'}
            onClick={() => setActiveTab('all')}
            className={`py-2 px-1 text-[11px] sm:text-xs font-semibold rounded-xl transition-all text-center truncate ${
              activeTab === 'all'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'bg-surface-base text-text-secondary hover:bg-surface-muted'
            }`}
          >
            {t('announcements.allTab', { defaultValue: 'Tümü' })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'official'}
            onClick={() => setActiveTab('official')}
            className={`py-2 px-1 text-[11px] sm:text-xs font-semibold rounded-xl transition-all text-center truncate ${
              activeTab === 'official'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'bg-surface-base text-text-secondary hover:bg-surface-muted'
            }`}
          >
            {t('announcements.officialTab', { defaultValue: 'Genel' })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'system'}
            onClick={() => setActiveTab('system')}
            className={`py-2 px-1 text-[11px] sm:text-xs font-semibold rounded-xl transition-all text-center truncate ${
              activeTab === 'system'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'bg-surface-base text-text-secondary hover:bg-surface-muted'
            }`}
          >
            {t('announcements.systemTab', { defaultValue: 'Sefer' })}
            {globalCount > 0 ? ` (${globalCount})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pwa'}
            onClick={() => setActiveTab('pwa')}
            className={`py-2 px-1 text-[11px] sm:text-xs font-semibold rounded-xl transition-all text-center truncate ${
              activeTab === 'pwa'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'bg-surface-base text-text-secondary hover:bg-surface-muted'
            }`}
          >
            {t('announcements.pwaTab', { defaultValue: 'Geliştiriciden' })}
            {pwaCount > 0 ? ` (${pwaCount})` : ''}
          </button>
        </div>
      </div>
    </div>
  )
}
