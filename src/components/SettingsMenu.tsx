import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import AppLogo from '@/components/AppLogo'
import CompactBackButton from '@/components/CompactBackButton'
import type { UserPrefs } from '@/hooks/useUserPrefs'

interface MenuRowProps {
  to: string
  title: string
  subtitle: string
  color: string
  children: ReactNode
  testId?: string
}

function MenuRow({ to, title, subtitle, color, children, testId }: MenuRowProps) {
  const external = to.startsWith('https://')
  const content = (
    <>
      <span
        aria-hidden="true"
        className="grid size-7 shrink-0 place-items-center rounded-[10px] bg-gradient-to-b from-white/15 to-transparent text-white"
        style={{ backgroundColor: color }}
      >
        <svg viewBox="0 0 24 24" className="size-[19px]" fill="currentColor">
          {children}
        </svg>
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
        <span className="text-base font-medium leading-5 text-text-primary">{title}</span>
        <span className="text-[13px] leading-[18px] text-text-secondary">{subtitle}</span>
      </span>
      {external && (
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="ml-auto size-4 shrink-0 text-text-secondary">
          <path d="M5 15 15 5M5 5h10v10" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </>
  )
  const rowClass = 'flex min-h-[58px] items-center gap-4 px-4 py-2 max-[300px]:gap-3 max-[300px]:px-3 hover:bg-surface-muted active:bg-surface-muted'
  return external ? (
    <a className={rowClass} href={to} target="_blank" rel="noopener noreferrer">{content}</a>
  ) : (
    <Link className={rowClass} to={to} data-testid={testId}>{content}</Link>
  )
}

const TIP_ITEMS = [
  { key: 'SplitRow', titleKey: 'settings.tipSplitRowTitle', descKey: 'settings.tipSplitRowDesc' },
  { key: 'Ribbon', titleKey: 'settings.tipRibbonTitle', descKey: 'settings.tipRibbonDesc' },
  { key: 'Divider', titleKey: 'settings.tipDividerTitle', descKey: 'settings.tipDividerDesc' },
  { key: 'Search', titleKey: 'settings.tipSearchTitle', descKey: 'settings.tipSearchDesc' },
  { key: 'Timebar', titleKey: 'settings.tipTimebarTitle', descKey: 'settings.tipTimebarDesc' },
] as const

export default function SettingsMenu({ language, gpsConsent }: {
  language: string
  gpsConsent: UserPrefs['gpsConsent']
}) {
  const { t } = useTranslation()
  const [tipsOpen, setTipsOpen] = useState(false)
  const location = gpsConsent === 'granted' ? t('settings.gpsBadgeLive')
    : gpsConsent === 'denied' ? t('settings.gpsBadgeMock') : t('settings.menuLocation')

  return (
    <>
      <header className="relative flex flex-col items-center pb-1 text-center">
        <CompactBackButton alwaysShow className="absolute left-1 top-0" testId="settings-back-btn" />
        <AppLogo className="mt-1 mb-1.5 size-14 max-[300px]:size-10" />
        <h1 className="text-xl font-bold leading-6 text-text-primary">{t('nav.settings')}</h1>
        <p className="mt-0.5 text-[13px] leading-[18px] text-text-secondary">
          iett-pwa · v{__APP_VERSION__}
        </p>
      </header>

      <nav aria-label={t('nav.settings')} className="settings-group overflow-hidden">
        <MenuRow to="/settings/appearance" testId="settings-menu-appearance" color="#f28a08"
          title={t('settings.menuAppearance')} subtitle={t('settings.menuAppearanceSub')}>
          <path fillRule="evenodd" d="M12 2C6.5 2 2 6.4 2 12s4.5 10 10 10h1a2.6 2.6 0 0 0 2.3-3.8 2 2 0 0 1 1.8-3H19c2 0 3-1.6 3-3.8C22 6.3 17.4 2 12 2ZM7 10a1.6 1.6 0 1 0 0 3.2A1.6 1.6 0 0 0 7 10Zm3.2-4.3a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Zm5.3.8a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2ZM9 15a1.6 1.6 0 1 0 0 3.2A1.6 1.6 0 0 0 9 15Z" />
        </MenuRow>
        <MenuRow to="/settings/stop" testId="settings-menu-stop" color="#098ded"
          title={t('settings.menuStop')} subtitle={t('settings.menuStopSub')}>
          <path fillRule="evenodd" d="M4 6q0-4 8-4t8 4v11q0 1.5-2 2v2a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H9v1a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-2q-2-.5-2-2ZM6 7v5h12V7Zm1.5 7.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z" />
        </MenuRow>
        <MenuRow to="/settings/map" testId="settings-menu-map" color="#32b84a"
          title={t('settings.menuMapGps')} subtitle={t('settings.menuMapGpsSub', { location })}>
          <path fillRule="evenodd" d="M12 22S3.5 14.5 3.5 10a8.5 8.5 0 1 1 17 0C20.5 14.5 12 22 12 22Zm0-15.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" />
        </MenuRow>
        <MenuRow to="/settings/advanced" testId="settings-menu-advanced" color="#396cf4"
          title={t('settings.menuAdvanced')} subtitle={t('settings.menuAdvancedSub')}>
          <path d="M3 5.5h18M3 12h18M3 18.5h18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <circle cx="8" cy="5.5" r="3" /><circle cx="16" cy="12" r="3" /><circle cx="10" cy="18.5" r="3" />
        </MenuRow>
        <MenuRow to="/settings/language" testId="settings-menu-language" color="#af50e7"
          title={t('settings.menuLanguage')} subtitle={language}>
          <g fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="9.5" />
            <ellipse cx="12" cy="12" rx="4" ry="9.5" />
            <path d="M3 9h18M3 15h18" />
          </g>
        </MenuRow>
      </nav>

      <section className="settings-group overflow-hidden" aria-labelledby="settings-tips-heading">
        <button
          type="button"
          data-testid="settings-tips-toggle"
          aria-expanded={tipsOpen}
          aria-controls="settings-tips-content"
          onClick={() => setTipsOpen((prev) => !prev)}
          className="w-full flex min-h-[58px] items-center gap-4 px-4 py-2 max-[300px]:gap-3 max-[300px]:px-3 hover:bg-surface-muted active:bg-surface-muted text-left transition-colors"
        >
          <span
            aria-hidden="true"
            className="grid size-7 shrink-0 place-items-center rounded-[10px] bg-gradient-to-b from-white/15 to-transparent text-white"
            style={{ backgroundColor: '#14b8a6' }}
          >
            <svg viewBox="0 0 24 24" className="size-[19px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2Z" />
            </svg>
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 [overflow-wrap:anywhere]">
            <span id="settings-tips-heading" className="text-base font-medium leading-5 text-text-primary">
              {t('settings.tipsTitle', { defaultValue: 'Kısayollar & İpuçları' })}
            </span>
            <span className="text-[13px] leading-[18px] text-text-secondary">
              {t('settings.tipsSub', { defaultValue: 'Arayüzdeki gizli dokunuşlar ve arama kısayolları' })}
            </span>
          </span>
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className={`size-4 shrink-0 text-text-secondary transition-transform ${tipsOpen ? 'rotate-180' : ''}`}
          >
            <path d="M5 7.5 10 12.5 15 7.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {tipsOpen && (
          <ul
            id="settings-tips-content"
            data-testid="settings-tips-list"
            className="border-t border-surface-muted px-4 py-3 flex flex-col gap-3"
          >
            {TIP_ITEMS.map((item) => (
              <li key={item.key} className="flex flex-col gap-0.5">
                <p className="text-xs font-semibold text-text-primary">{t(item.titleKey)}</p>
                <p className="text-xs leading-relaxed text-text-secondary">{t(item.descKey)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="settings-group overflow-hidden" aria-labelledby="settings-about">
        <h2 id="settings-about" className="settings-heading px-4 pt-3 pb-1">{t('settings.about')}</h2>
        <MenuRow to="/changelog" testId="settings-changelog-link" color="#0faac3"
          title={t('settings.changelog')} subtitle={t('announcements.changelogDesc')}>
          <path d="M3 5v5h5M3 10a9 9 0 1 1 1.8 7.5M12 7v5l3 2" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
        </MenuRow>
        <MenuRow to="/privacy" color="#ed3b52"
          title={t('settings.privacyPolicy')} subtitle="İETT PWA">
          <path fillRule="evenodd" d="M12 2a6 6 0 0 0-6 6v2a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2V8a6 6 0 0 0-6-6Zm0 2.5A3.5 3.5 0 0 1 15.5 8v2h-7V8A3.5 3.5 0 0 1 12 4.5Zm0 9a1.7 1.7 0 0 0-1 3.1V19h2v-2.4a1.7 1.7 0 0 0-1-3.1Z" />
        </MenuRow>
        <MenuRow to="https://github.com/pcislocked/iett-pwa" color="#59677b"
          title="GitHub" subtitle="pcislocked/iett-pwa">
          <path d="m7 7-5 5 5 5m10-10 5 5-5 5m-3-13-4 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </MenuRow>
      </section>

      <footer className="flex flex-col gap-1 px-4 text-[13px] leading-[18px] text-text-secondary">
        <p>{t('settings.aboutDesc')}</p>
        <p>{t('settings.dataSource')}</p>
        <a href="https://data.ibb.gov.tr/license" target="_blank" rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-text-primary">
          {t('settings.licenseInfo')}
        </a>
        <p>{t('settings.backendSource')}</p>
      </footer>
    </>
  )
}
