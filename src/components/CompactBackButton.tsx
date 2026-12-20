import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useIsAppBarHidden } from '@/hooks/useCompactViewport'

export interface CompactBackButtonProps {
  testId?: string
  className?: string
  /** When true (e.g. detail views like RoutePage / MetrobusPage / UzuncayirPage), always render regardless of AppBar visibility. */
  alwaysShow?: boolean
}

/**
 * Shared accessible back button rendered on detail screens (`alwaysShow`) or whenever
 * the bottom AppBar is hidden (ultra-compact viewports / user hideBottomBar pref).
 * Falls back safely to '/' if the page was opened via direct deep-link / reload.
 */
export default function CompactBackButton({
  testId,
  className = '',
  alwaysShow = false,
}: CompactBackButtonProps) {
  const hideAppBar = useIsAppBarHidden()
  const navigate = useNavigate()
  const { t } = useTranslation()

  if (!alwaysShow && !hideAppBar) return null

  const handleBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx
    if (typeof idx === 'number' && idx > 0) {
      navigate(-1)
    } else {
      navigate('/')
    }
  }

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={handleBack}
      aria-label={t('nav.back', { defaultValue: 'Geri' })}
      className={`shrink-0 w-9 h-9 max-[300px]:w-8 max-[300px]:h-8 -ml-1.5 flex items-center justify-center rounded-full text-text-secondary hover:text-text-primary hover:bg-surface-muted transition-colors ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.2}
        className="w-5 h-5"
        aria-hidden="true"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
      </svg>
    </button>
  )
}
