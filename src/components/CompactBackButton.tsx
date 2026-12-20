import { useTranslation } from 'react-i18next'
import { useAppBack } from '@/hooks/useAppBack'
import { useIsAppBarHidden } from '@/hooks/useCompactViewport'

export interface CompactBackButtonProps {
  testId?: string
  className?: string
  /** Always render on detail views, regardless of AppBar visibility. */
  alwaysShow?: boolean
  onBeforeBack?: () => void
}

/**
 * Shared accessible back button rendered on detail screens (`alwaysShow`) or whenever
 * the bottom AppBar is hidden (ultra-compact viewports / user hideBottomBar pref).
 */
export default function CompactBackButton({
  testId,
  className = '',
  alwaysShow = false,
  onBeforeBack,
}: CompactBackButtonProps) {
  const hideAppBar = useIsAppBarHidden()
  const goBack = useAppBack()
  const { t } = useTranslation()

  if (!alwaysShow && !hideAppBar) return null

  // Both sizes keep the chevron centered 12px inside the header's content edge.
  const size = alwaysShow ? 'size-11 -ml-2.5' : 'size-9 max-[300px]:size-8 -ml-1.5'

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => {
        onBeforeBack?.()
        goBack()
      }}
      aria-label={t('nav.back', { defaultValue: 'Geri' })}
      className={`shrink-0 ${size} flex items-center justify-center rounded-full text-text-secondary hover:text-text-primary hover:bg-surface-muted transition-colors ${className}`}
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
