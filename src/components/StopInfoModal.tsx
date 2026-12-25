import { useState, useEffect, useRef, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { QueryClientContext } from '@tanstack/react-query'
import { api, type CacheInfo } from '@/api/client'
import CacheInfoSection from '@/components/CacheInfoSection'
import { invalidateStopQueries, STATIC_ENTITY_STALE_TIME_MS } from '@/utils/queryCache'
import { purgeSwApiCacheForEntity } from '@/utils/swCachePurge'

interface Props {
  dcode: string
  isOpen: boolean
  onClose: () => void
}

interface StopInfoData {
  ilce: string | null
  fiziki_durum: string | null
  akilli_durak: boolean | null
  cache_info?: CacheInfo | null
}

export default function StopInfoModal({ dcode, isOpen, onClose }: Props) {
  const { t } = useTranslation()
  const queryClient = useContext(QueryClientContext)
  const [data, setData] = useState<StopInfoData | null>(null)
  const [loading, setLoading] = useState(false)
  const modalRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const refreshAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      refreshAbortRef.current?.abort()
      refreshAbortRef.current = null
    }
  }, [dcode, isOpen])

  useEffect(() => {
    if (!isOpen) return
    const cached = queryClient?.getQueryState<StopInfoData>(['stopInfo', dcode])
    if (
      cached?.data !== undefined &&
      !cached.isInvalidated &&
      Date.now() - cached.dataUpdatedAt < STATIC_ENTITY_STALE_TIME_MS
    ) {
      setData(cached.data)
      setLoading(false)
      return
    }
    let mounted = true
    const controller = new AbortController()
    setData(null)
    setLoading(true)
    api.stops.info(dcode, { signal: controller.signal })
      .then(res => {
        queryClient?.setQueryData(['stopInfo', dcode], res)
        if (mounted) setData(res)
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return
        if (mounted) setData(null)
      })
      .finally(() => {
        if (mounted) setLoading(false)
      })
    return () => {
      mounted = false
      controller.abort()
    }
  }, [dcode, isOpen, queryClient])

  // Focus restoration & Escape listener & Focus trap
  useEffect(() => {
    if (!isOpen) return
    const previouslyFocused = document.activeElement
    closeBtnRef.current?.focus()

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusable = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
        if (focusable.length === 0) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault()
            last.focus()
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault()
            first.focus()
          }
        }
      }
    }

    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('keydown', handleKey)
      if (previouslyFocused instanceof HTMLElement) {
        previouslyFocused.focus()
      }
    }
  }, [isOpen, onClose])

  const handleForceRefresh = async (): Promise<CacheInfo | null> => {
    const targetCode = dcode
    refreshAbortRef.current?.abort()
    const controller = new AbortController()
    refreshAbortRef.current = controller

    const res = await api.stops.refreshCache(targetCode, { signal: controller.signal })
    const nextCacheInfo = res.cache_info ?? null
    const isStillActive = () => !controller.signal.aborted

    if (isStillActive()) {
      setData((prev) => (prev ? { ...prev, cache_info: nextCacheInfo } : prev))
    }
    await purgeSwApiCacheForEntity('stop', targetCode)
    if (queryClient) {
      await invalidateStopQueries(queryClient, targetCode)
    }
    if (!isStillActive()) {
      return nextCacheInfo
    }
    try {
      const freshInfo = await api.stops.info(targetCode, { signal: controller.signal })
      queryClient?.setQueryData(['stopInfo', targetCode], freshInfo)
      if (isStillActive()) {
        setData(freshInfo)
      }
    } catch {
      // Keep updated cache_info even if info re-fetch fails or aborts
    }
    return nextCacheInfo
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-[11000] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="stop-info-title"
        className="relative bg-surface-card w-full max-w-sm rounded-2xl shadow-xl overflow-hidden border border-surface-muted p-5"
      >
        <div className="flex justify-between items-center mb-4">
          <h2 id="stop-info-title" className="text-lg font-bold text-text-primary">
            {dcode} - {t('stops.info', { defaultValue: 'Durak Bilgisi' })}
          </h2>
          <button
            ref={closeBtnRef}
            onClick={onClose}
            aria-label={t('common.close', { defaultValue: 'Kapat' })}
            className="p-1 rounded-lg hover:bg-surface-muted text-text-muted transition-colors"
          >
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        
        {loading ? (
          <div className="flex justify-center py-8 text-brand-500">
            <svg className="w-8 h-8 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </div>
        ) : data ? (
          <div className="space-y-4">
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-text-muted uppercase tracking-wider">{t('stops.district', { defaultValue: 'Ilçe' })}</span>
              <span className="text-base text-text-primary">{data.ilce || '-'}</span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-text-muted uppercase tracking-wider">{t('stops.physicalStatus', { defaultValue: 'Fiziki Durum' })}</span>
              <span className="text-base text-text-primary">{data.fiziki_durum || '-'}</span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-text-muted uppercase tracking-wider">{t('stops.smartStatus', { defaultValue: 'Akilli Durak' })}</span>
              <span className="text-base text-text-primary">{data.akilli_durak ? t('common.yes', { defaultValue: 'Var' }) : (data.akilli_durak === false ? t('common.no', { defaultValue: 'Yok' }) : '-')}</span>
            </div>
            {data.cache_info && (
              <CacheInfoSection key={dcode} cacheInfo={data.cache_info} onRefresh={handleForceRefresh} />
            )}
          </div>
        ) : (
          <div className="py-4 text-center text-text-secondary">
            {t('stops.infoError', { defaultValue: 'Bilgi alinamadi.' })}
          </div>
        )}
      </div>
    </div>
  )
}

