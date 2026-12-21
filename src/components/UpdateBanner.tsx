import React from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { triggerHaptic } from '@/utils/haptics'

import type { VersionTransitionDirection } from '@/hooks/useVersionBanner'

export interface UpdateBannerProps {
  oldVersion: string
  newVersion: string
  direction?: VersionTransitionDirection
  onDismiss: () => void
  hapticFeedback?: boolean
}

export const UpdateBanner: React.FC<UpdateBannerProps> = ({
  oldVersion,
  newVersion,
  direction = 'upgrade',
  onDismiss,
  hapticFeedback = true,
}) => {
  const { t } = useTranslation()
  const isRollback = direction === 'rollback'

  const handleNavigate = () => {
    triggerHaptic('light', hapticFeedback)
    onDismiss()
  }

  const handleClose = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    triggerHaptic('light', hapticFeedback)
    onDismiss()
  }

  const message = isRollback
    ? t('updateBanner.rollbackMessage', {
        old: oldVersion,
        new: newVersion,
        defaultValue: `↩️ Önceki sürüme geçici dönüş (v${oldVersion} > v${newVersion})`,
      })
    : t('updateBanner.message', {
        old: oldVersion,
        new: newVersion,
        defaultValue: `✨ Uygulama güncellendi (v${oldVersion} > v${newVersion})`,
      })

  const containerTone = isRollback
    ? 'bg-amber-500/10 dark:bg-amber-950/40 border-b border-amber-500/30 text-amber-900 dark:text-amber-100'
    : 'bg-pink-500/10 dark:bg-pink-950/40 border-b border-pink-500/30 text-pink-900 dark:text-pink-100'
  const linkTone = isRollback
    ? 'text-amber-900 dark:text-amber-100 hover:text-amber-950 dark:hover:text-white focus-visible:ring-amber-500'
    : 'text-pink-900 dark:text-pink-100 hover:text-pink-950 dark:hover:text-white focus-visible:ring-pink-500'
  const closeTone = isRollback
    ? 'text-amber-700 dark:text-amber-200 hover:bg-amber-500/20 hover:text-amber-900 dark:hover:text-white focus-visible:ring-amber-500'
    : 'text-pink-700 dark:text-pink-200 hover:bg-pink-500/20 hover:text-pink-900 dark:hover:text-white focus-visible:ring-pink-500'

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="app-update-banner"
      data-transition-direction={direction}
      className={`h-7 max-h-7 px-4 flex items-center justify-between gap-2 whitespace-nowrap overflow-hidden select-none ${containerTone}`}
    >
      <Link
        to="/changelog"
        onClick={handleNavigate}
        title={message}
        className={`flex-1 min-w-0 truncate text-[11px] font-medium leading-none tracking-tight hover:underline focus:outline-none focus-visible:ring-1 rounded ${linkTone}`}
      >
        {message}
      </Link>

      <button
        type="button"
        onClick={handleClose}
        aria-label={t('updateBanner.dismiss', { defaultValue: 'Bildirimi kapat' })}
        data-testid="app-update-banner-close"
        className={`shrink-0 w-6 h-6 flex items-center justify-center rounded focus:outline-none focus-visible:ring-1 active:scale-95 transition cursor-pointer ${closeTone}`}
      >
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  )
}

export default UpdateBanner
