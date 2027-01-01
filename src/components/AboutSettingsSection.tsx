import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import AppLogo from '@/components/AppLogo'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-inset'

const ECOSYSTEM: ReadonlyArray<{ repo: string; descKey: string; testId: string }> = [
  { repo: 'pcislocked/iett-pwa', descKey: 'aboutPage.ecoPwaDesc', testId: 'about-eco-pwa' },
  { repo: 'pcislocked/iett-middle', descKey: 'aboutPage.ecoMiddleDesc', testId: 'about-eco-middle' },
  { repo: 'pcislocked/iett-hacs', descKey: 'aboutPage.ecoHacsDesc', testId: 'about-eco-hacs' },
]

function ExternalIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      className="ml-auto size-4 shrink-0 text-text-secondary"
    >
      <path d="M5 15 15 5M5 5h10v10" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function Section({ id, title, testId, children }: {
  id: string
  title: string
  testId: string
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={id}
      data-testid={testId}
      className="settings-group overflow-hidden"
    >
      <h2 id={id} className="settings-heading px-4 pt-3 pb-1">{title}</h2>
      {children}
    </section>
  )
}

function Item({ title, desc, accent }: { title: string; desc: string; accent: string }) {
  return (
    <li className="flex gap-3 px-4 py-2.5 max-[300px]:px-3">
      <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full" style={{ backgroundColor: accent }} />
      <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
        <span className="text-[15px] font-semibold leading-5 text-text-primary">{title}</span>
        <span className="text-[13px] leading-[18px] text-text-secondary">{desc}</span>
      </span>
    </li>
  )
}

export default function AboutSettingsSection() {
  const { t } = useTranslation()
  const newTab = t('aboutPage.newTab')

  const pillars = [
    { key: 'NoAds', accent: '#32b84a' },
    { key: 'NoPaywall', accent: '#098ded' },
    { key: 'NoFake', accent: '#ed3b52' },
    { key: 'NoBloat', accent: '#f28a08' },
  ] as const

  const states = [
    { key: 'Live', accent: '#32b84a' },
    { key: 'Scheduled', accent: '#59677b' },
    { key: 'Stuck', accent: '#f28a08' },
    { key: 'Cache', accent: '#0faac3' },
  ] as const

  return (
    <div data-testid="settings-about-page" className="flex flex-col gap-3">
      <div className="settings-group flex flex-col items-center gap-1.5 px-4 py-4 text-center">
        <AppLogo className="size-14 max-[300px]:size-10" />
        <p className="text-lg font-bold leading-6 text-text-primary">iett-pwa</p>
        <span
          data-testid="about-version-badge"
          className="rounded-full border border-surface-border bg-surface-muted px-2.5 py-0.5 text-xs font-semibold text-text-primary"
        >
          v{__APP_VERSION__}
        </span>
        <p className="text-[13px] leading-[18px] text-text-secondary">{t('aboutPage.tagline')}</p>
        <div className="mt-1 flex w-full flex-wrap justify-center gap-2">
          <Link
            to="/changelog"
            data-testid="about-changelog-link"
            className={`flex-1 min-w-[8rem] rounded-lg border border-surface-border px-3 py-2 text-sm font-semibold text-text-primary hover:bg-surface-muted active:bg-surface-muted ${FOCUS_RING}`}
          >
            {t('aboutPage.releaseNotes')}
          </Link>
          <a
            href="https://github.com/pcislocked/iett-pwa"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="about-github-link"
            className={`flex-1 min-w-[8rem] rounded-lg border border-surface-border px-3 py-2 text-sm font-semibold text-text-primary hover:bg-surface-muted active:bg-surface-muted ${FOCUS_RING}`}
          >
            {t('aboutPage.github')}
            <span className="sr-only"> {newTab}</span>
          </a>
        </div>
      </div>

      <Section id="about-why" title={t('aboutPage.whyTitle')} testId="about-manifesto">
        <p className="px-4 pb-1 text-[13px] leading-[18px] text-text-secondary max-[300px]:px-3">
          {t('aboutPage.whyBody')}
        </p>
        <ul className="pb-2">
          {pillars.map(({ key, accent }) => (
            <Item
              key={key}
              accent={accent}
              title={t(`aboutPage.pillar${key}Title`)}
              desc={t(`aboutPage.pillar${key}Desc`)}
            />
          ))}
        </ul>
      </Section>

      <Section id="about-honesty" title={t('aboutPage.honestyTitle')} testId="about-data-honesty">
        <p className="px-4 pb-1 text-[13px] leading-[18px] text-text-secondary max-[300px]:px-3">
          {t('aboutPage.honestyIntro')}
        </p>
        <ul className="pb-2">
          {states.map(({ key, accent }) => (
            <Item
              key={key}
              accent={accent}
              title={t(`aboutPage.state${key}Title`)}
              desc={t(`aboutPage.state${key}Desc`)}
            />
          ))}
        </ul>
      </Section>

      <Section id="about-ecosystem" title={t('aboutPage.ecosystemTitle')} testId="about-ecosystem">
        <ul className="pb-1">
          {ECOSYSTEM.map(({ repo, descKey, testId }) => (
            <li key={repo}>
              <a
                href={`https://github.com/${repo}`}
                target="_blank"
                rel="noopener noreferrer"
                data-testid={testId}
                className={`flex min-h-[58px] items-center gap-4 px-4 py-2 max-[300px]:gap-3 max-[300px]:px-3 hover:bg-surface-muted active:bg-surface-muted ${FOCUS_RING}`}
              >
                <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
                  <span className="text-base font-medium leading-5 text-text-primary">{repo}</span>
                  <span className="text-[13px] leading-[18px] text-text-secondary">{t(descKey)}</span>
                </span>
                <span className="sr-only">{newTab}</span>
                <ExternalIcon />
              </a>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  )
}
