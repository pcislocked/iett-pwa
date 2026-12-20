import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import AppLogo from '@/components/AppLogo'
import { useTheme, type Theme } from '@/hooks/useTheme'
import { triggerHaptic } from '@/utils/haptics'

export type OnboardingLocationChoice = 'gps' | 'skip'

interface WelcomeOnboardingModalProps {
  hapticFeedback?: boolean
  onComplete: (locationChoice: OnboardingLocationChoice) => void
}

/**
 * First-run welcome screen replacing the abrupt browser geolocation prompt on fresh profiles.
 * Styled natively with iett-pwa's Metro flat cards and Sarı Hat mark.
 */
export default function WelcomeOnboardingModal({
  hapticFeedback = true,
  onComplete,
}: WelcomeOnboardingModalProps) {
  const { t, i18n } = useTranslation()
  const { theme, setTheme } = useTheme()
  const [locationChoice, setLocationChoice] = useState<OnboardingLocationChoice>('gps')

  const themes: Array<{ value: Theme; label: string }> = [
    { value: 'dark', label: t('settings.themes.dark', { defaultValue: 'Koyu' }) },
    { value: 'amoled', label: t('settings.themes.amoled', { defaultValue: 'AMOLED' }) },
    { value: 'light', label: t('settings.themes.light', { defaultValue: 'Açık' }) },
  ]

  const langs: Array<{ value: string; label: string }> = [
    { value: 'tr', label: 'Türkçe' },
    { value: 'en', label: 'English' },
    { value: 'ku', label: 'Kürtçe' },
  ]

  return (
    <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-onboarding-title"
        data-testid="welcome-onboarding-modal"
        className="w-full max-w-md bg-surface-card border border-surface-border p-5 flex flex-col gap-4 shadow-2xl"
      >
        {/* Header with Sarı Hat logo */}
        <div className="flex items-center gap-3 pb-3 border-b border-surface-border">
          <AppLogo className="w-11 h-11 shrink-0" />
          <div className="min-w-0">
            <h2 id="welcome-onboarding-title" className="text-lg font-bold text-text-primary leading-tight">
              {t('onboarding.title', { defaultValue: 'iett-pwa’ya Hoş Geldiniz' })}
            </h2>
            <p className="text-xs text-text-secondary mt-0.5">
              {t('onboarding.subtitle', {
                defaultValue: 'İstanbul canlı otobüs, durak ve metrobüs takibi',
              })}
            </p>
          </div>
        </div>

        {/* Language */}
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-text-secondary">
            {t('settings.language', { defaultValue: 'Dil / Language' })}
          </span>
          <div className="grid grid-cols-3 gap-2">
            {langs.map((l) => {
              const active = i18n.language === l.value
              return (
                <button
                  key={l.value}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection', hapticFeedback)
                    void i18n.changeLanguage(l.value)
                    document.documentElement.lang = l.value
                  }}
                  className={`py-2 px-2 text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-[var(--wp-accent)] border-[var(--wp-accent)] text-black font-bold'
                      : 'bg-surface border-surface-border text-text-secondary hover:text-text-primary'
                  }`}
                >
                  {l.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Theme */}
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-text-secondary">
            {t('settings.theme', { defaultValue: 'Tema' })}
          </span>
          <div className="grid grid-cols-3 gap-2">
            {themes.map((opt) => {
              const active = theme === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection', hapticFeedback)
                    setTheme(opt.value)
                  }}
                  className={`py-2 px-2 text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-[var(--wp-accent)] border-[var(--wp-accent)] text-black font-bold'
                      : 'bg-surface border-surface-border text-text-secondary hover:text-text-primary'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Location preference */}
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-text-secondary">
            {t('onboarding.locationTitle', { defaultValue: 'Konum Tercihi (Yakın Duraklar)' })}
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection', hapticFeedback)
                setLocationChoice('gps')
              }}
              className={`py-2 px-2 text-xs font-semibold border transition-colors ${
                locationChoice === 'gps'
                  ? 'bg-[var(--wp-accent)] border-[var(--wp-accent)] text-black font-bold'
                  : 'bg-surface border-surface-border text-text-secondary hover:text-text-primary'
              }`}
            >
              {t('onboarding.useGps', { defaultValue: 'GPS Kullan' })}
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection', hapticFeedback)
                setLocationChoice('skip')
              }}
              className={`py-2 px-2 text-xs font-semibold border transition-colors ${
                locationChoice === 'skip'
                  ? 'bg-[var(--wp-accent)] border-[var(--wp-accent)] text-black font-bold'
                  : 'bg-surface border-surface-border text-text-secondary hover:text-text-primary'
              }`}
            >
              {t('onboarding.skipLocation', { defaultValue: 'Şimdilik Geç' })}
            </button>
          </div>
          <p className="text-[11px] text-text-muted leading-relaxed">
            {t('onboarding.locationNote', {
              defaultValue: 'Konum yalnızca yakındaki durakları listelemek için kullanılır; dilediğiniz zaman Ayarlar’dan değiştirebilirsiniz.',
            })}
          </p>
        </div>

        <button
          type="button"
          data-testid="welcome-onboarding-start"
          onClick={() => {
            triggerHaptic('success', hapticFeedback)
            onComplete(locationChoice)
          }}
          className="w-full py-2.5 text-sm font-bold bg-amber-400 hover:bg-amber-300 text-black transition-colors"
        >
          {t('onboarding.start', { defaultValue: 'Başla' })}
        </button>
      </div>
    </div>
  )
}
