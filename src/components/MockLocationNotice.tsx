import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'

interface Props {
  titleId: string
  titleRef?: Ref<HTMLHeadingElement>
  onConfirm: () => void
}

export default function MockLocationNotice({ titleId, titleRef, onConfirm }: Props) {
  const { t } = useTranslation()
  return (
    <>
      <div className="flex items-center justify-center w-12 h-12 bg-amber-600/20 rounded-2xl mx-auto">
        <svg aria-hidden="true" className="w-6 h-6 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        </svg>
      </div>
      <div className="text-center">
        <h2
          id={titleId}
          ref={titleRef}
          tabIndex={-1}
          className="text-base font-bold text-text-primary mb-1 focus:outline-none"
        >
          {t('nearby.mockLocationTitle')}
        </h2>
        <p className="text-xs text-text-secondary leading-relaxed">
          {t('nearby.mockLocationDesc')}
        </p>
      </div>
      <button
        type="button"
        onClick={onConfirm}
        className="w-full bg-amber-700 hover:bg-amber-800 text-white font-semibold py-3 rounded-xl text-sm transition-colors focus-visible:ring-2 focus-visible:ring-amber-500 focus:outline-none"
      >
        {t('common.gotIt')}
      </button>
    </>
  )
}
