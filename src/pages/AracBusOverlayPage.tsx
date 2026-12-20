import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { MapContainer, TileLayer, Marker } from 'react-leaflet'
import * as L from 'leaflet'

import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'
import { clearAracSession, loadAracSession, saveAracSession } from '@/api/aracSession'
import {
  api,
  ApiHttpError,
  isAbortError,
  isDispatchGuardError,
  type AracMissionItem,
  type AracMissionsResponse,
  type AracSessionCredentials,
  type BusPosition,
} from '@/api/client'
import { useTranslation } from 'react-i18next'
import { TFunction } from 'i18next'
import { AnimatePresence } from 'framer-motion'
import { useMapTiles } from '@/hooks/useMapTiles'
import MapTileToggle from '@/components/MapTileToggle'
import PullToRefresh from '@/components/PullToRefresh'
import { StopTimebar } from '@/components/StopTimebar'
import TimestampInfoModal from '@/components/TimestampInfoModal'
import { useUserPrefs } from '@/hooks/useUserPrefs'
import { formatPlate } from '@/utils/plateUtils'
import { getResetGeneration, subscribeAppReset, subscribeStorageChange } from '@/utils/appResetBus'
import { SETTINGS_KEY, resolveStrictApiDestination } from '@/utils/settings'

type ViewState =
  | 'booting'
  | 'manual-required'
  | 'manual-submitting'
  | 'loading-data'
  | 'ready'
  | 'reset'
  | 'error'



function boolBadge(value: boolean | null | undefined, t: TFunction) {
  if (value === true) return { text: t('common.yes', { defaultValue: 'Evet' }), className: 'text-emerald-500 dark:text-emerald-400 bg-emerald-500/10 dark:bg-emerald-950/30 border-emerald-500/30 dark:border-emerald-800/50' }
  if (value === false) return { text: t('common.no', { defaultValue: 'Hayır' }), className: 'text-text-secondary bg-surface-muted border-surface-border' }
  return { text: t('common.unknown', { defaultValue: 'Bilinmiyor' }), className: 'text-text-secondary bg-surface-muted border-surface-border' }
}

function errorText(error: unknown, t: TFunction): string {
  if (isDispatchGuardError(error)) {
    return t('arac.dispatchGuardFailed', {
      defaultValue: 'Sunucu ayarı geçici olarak doğrulanamadı. Lütfen yeniden deneyin.',
    })
  }
  if (error instanceof ApiHttpError) {
    if (error.status === 429) {
      return t('arac.rateLimitError', { defaultValue: 'İETT sistemi şu an çok yoğun. Lütfen biraz bekleyip tekrar deneyin. (429)' })
    }
    if (error.status === 502 || error.status === 503 || error.status === 504) {
      let msg = (error.responseText || '').trim()
      if (msg.startsWith('<') || msg.includes('<!DOCTYPE') || msg.includes('<html')) {
        msg = t('arac.iettServerDownDefault', { defaultValue: 'İETT sunucusunda geçici bir arıza/kesinti yaşanıyor.' })
      }
      return t('arac.iettServerDown', { msg: msg || t('arac.iettServerDownDefault'), defaultValue: `İETT kaynaklı hata: "${msg}"` })
    }
    const raw = (error.responseText || error.message || '').trim()
    if (raw.startsWith('<') || raw.includes('<!DOCTYPE') || raw.includes('<html')) {
      const fallbackMsg = t('arac.iettServerDownDefault', { defaultValue: 'İETT sunucusunda geçici bir arıza/kesinti yaşanıyor.' })
      return t('arac.iettServerDown', { msg: fallbackMsg, defaultValue: `İETT kaynaklı hata: "${fallbackMsg}"` })
    }
    return raw
  }
  if (error instanceof Error) {
    return error.message
  }
  return t('arac.unknownError', { defaultValue: 'Bilinmeyen hata' })
}

function hasSessionError(error: unknown): boolean {
  return error instanceof ApiHttpError && (error.status === 401 || error.status === 403)
}

function toCaptchaSrc(base64: string): string {
  if (base64.startsWith('data:image')) return base64
  return `data:image/jpeg;base64,${base64}`
}



function makeBusIcon(): L.DivIcon {
  return L.divIcon({
    className: '',
    html: `<div style="
      background:var(--color-warning);border-radius:50%;
      width:14px;height:14px;
      border:2px solid var(--color-bg);
      box-shadow:0 1px 4px rgba(0,0,0,0.6);
    "></div>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  })
}

/** Active mission = first mission not yet completed (mirrors arac.iett.gov.tr highlight). */
function findActiveMissionIndex(missions: AracMissionItem[]): number {
  return missions.findIndex(m => m.state !== 'T')
}

function MissionCard({ mission, t, active = false }: { mission: AracMissionItem; index?: number; t: TFunction; active?: boolean }) {
  const isCompleted = mission.state === 'T'
  const isPending = mission.state === 'B'

  return (
    <div
      data-testid={active ? 'arac-mission-active' : undefined}
      aria-current={active ? 'true' : undefined}
      className={`border-b border-surface-border px-4 py-3 flex items-center gap-3 ${active ? 'bg-amber-400/20 border-l-4 border-l-amber-500' : isPending ? 'bg-surface-card border-l-4 border-l-emerald-500' : 'bg-surface-card'}`}
    >
      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${active ? 'bg-amber-500 animate-pulse' : isPending ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-surface-border'}`} />
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-semibold ${isPending ? 'text-text-primary' : 'text-text-secondary'}`}>
          {mission.line_code ?? '—'}
        </p>
        <p className="text-xs text-text-secondary truncate">{mission.first_stop ?? ''}</p>
      </div>
      <div className="text-right shrink-0">
        <p className="text-sm font-mono text-text-primary">{mission.departure_time ?? '—'}</p>
        <p className={`text-[10px] font-semibold ${isPending ? 'text-emerald-600 dark:text-emerald-400' : 'text-text-secondary opacity-60'}`}>
          {active ? t('arac.active', { defaultValue: 'Aktif' }) : isCompleted ? t('arac.completed', { defaultValue: 'Tamamlandı' }) : isPending ? t('arac.pending', { defaultValue: 'Bekliyor' }) : '—'}
        </p>
      </div>
    </div>
  )
}

export default function AracBusOverlayPage() {
  const { kapino } = useParams<{ kapino: string }>()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { currentUrl, currentAttribution, currentSubdomains, satellite, toggleSatellite, mapClassName, tileClassName } = useMapTiles()
  const { prefs } = useUserPrefs()

  const [viewState, setViewState] = useState<ViewState>('booting')
  const [captchaImage, setCaptchaImage] = useState<string | null>(null)
  const [captchaId, setCaptchaId] = useState<string | null>(null)
  const [manualAnswer, setManualAnswer] = useState('')
  const [profile, setProfile] = useState<BusPosition | null>(null)
  const [missionsData, setMissionsData] = useState<AracMissionsResponse | null>(null)
  const [fatalError, setFatalError] = useState<string | null>(null)
  const [inlineWarning, setInlineWarning] = useState<string | null>(null)
  const [captchaInputInvalid, setCaptchaInputInvalid] = useState(false)
  const [lastFetchTime, setLastFetchTime] = useState<number | null>(null)
  const [serverTime, setServerTime] = useState<string | null>(null)
  const [showTimeInfoModal, setShowTimeInfoModal] = useState(false)
  const [showRefreshButton, setShowRefreshButton] = useState(false)


  const aliveRef = useRef(true)
  const abortControllerRef = useRef<AbortController | null>(null)
  const flowGenRef = useRef(0)
  const hasStartedFlowRef = useRef(false)
  const lastKapinoRef = useRef<string | undefined>(undefined)
  const activeFlowOriginRef = useRef<string | null>(null)
  const challengeOriginRef = useRef<string | null>(null)

  const handleOriginChangedAbort = useCallback(() => {
    flowGenRef.current += 1
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    activeFlowOriginRef.current = null
    challengeOriginRef.current = null
    if (kapino) clearAracSession(kapino)
    setCaptchaId(null)
    setCaptchaImage(null)
    setManualAnswer('')
    setInlineWarning(null)
    setCaptchaInputInvalid(false)
    setFatalError(
      t('arac.endpointChanged', {
        defaultValue: 'Sunucu adresi değişti. Lütfen yeniden deneyin.',
      }),
    )
    setViewState('error')
  }, [kapino, t])

  useEffect(() => {
    aliveRef.current = true
    const unsubReset = subscribeAppReset(() => {
      flowGenRef.current += 1
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      activeFlowOriginRef.current = null
      challengeOriginRef.current = null
      if (kapino) clearAracSession(kapino)
      setProfile(null)
      setMissionsData(null)
      setCaptchaId(null)
      setCaptchaImage(null)
      setManualAnswer('')
      setLastFetchTime(null)
      setServerTime(null)
      setInlineWarning(null)
      setCaptchaInputInvalid(false)
      setFatalError(null)
      setViewState('reset')
    })
    const unsubStorage = subscribeStorageChange((e) => {
      if (e.key !== SETTINGS_KEY && e.key !== null) return
      const trackedOrigin = activeFlowOriginRef.current ?? challengeOriginRef.current
      if (!trackedOrigin) return
      const curDest = resolveStrictApiDestination()
      if (!curDest.ok || curDest.origin !== trackedOrigin) {
        handleOriginChangedAbort()
      }
    })
    return () => {
      aliveRef.current = false
      flowGenRef.current += 1
      unsubReset()
      unsubStorage()
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      activeFlowOriginRef.current = null
      challengeOriginRef.current = null
      // Reset flow-start guards on unmount so React StrictMode remounts restart cleanly.
      hasStartedFlowRef.current = false
      lastKapinoRef.current = undefined
    }
  }, [kapino, handleOriginChangedAbort])

  useEffect(() => {
    if (!lastFetchTime || viewState !== 'ready') {
      setShowRefreshButton(false)
      return
    }
    const interval = setInterval(() => {
      if (Date.now() - lastFetchTime > 5 * 60 * 1000) {
        setShowRefreshButton(true)
      } else {
        setShowRefreshButton(false)
      }
    }, 10000)
    return () => clearInterval(interval)
  }, [lastFetchTime, viewState])

  const fetchCaptcha = useCallback(
    async (
      expectedOrigin: string,
      signal?: AbortSignal,
      expectedFlowGen?: number,
      expectedResetGen?: number,
    ) => {
      const challenge = await api.arac.captcha({
        signal,
        expectedOrigin,
        skipOriginFallback: true,
      })
      const curDest = resolveStrictApiDestination()
      if (
        !aliveRef.current ||
        signal?.aborted ||
        (expectedFlowGen !== undefined && flowGenRef.current !== expectedFlowGen) ||
        (expectedResetGen !== undefined && getResetGeneration() !== expectedResetGen)
      ) {
        return challenge
      }
      if (!curDest.ok || curDest.origin !== expectedOrigin) {
        handleOriginChangedAbort()
        return null
      }
      challengeOriginRef.current = expectedOrigin
      setCaptchaId(challenge.captchaId)
      setCaptchaImage(challenge.captchaImageBase64)
      return challenge
    },
    [handleOriginChangedAbort],
  )

  const fetchBusData = useCallback(async (
    credentials: AracSessionCredentials,
    signal?: AbortSignal,
    expectedFlowGen?: number,
    expectedResetGen?: number,
  ) => {
    if (!kapino) return
    setFatalError(null)
    setViewState('loading-data')
    try {
      const res = await api.arac.detail(kapino, credentials, { signal })
      if (
        !aliveRef.current ||
        signal?.aborted ||
        (expectedFlowGen !== undefined && flowGenRef.current !== expectedFlowGen) ||
        (expectedResetGen !== undefined && getResetGeneration() !== expectedResetGen)
      ) {
        return
      }
      const curDest = resolveStrictApiDestination()
      if (!curDest.ok || (credentials.apiOrigin && curDest.origin !== credentials.apiOrigin)) {
        handleOriginChangedAbort()
        return
      }
      activeFlowOriginRef.current = curDest.origin
      setProfile(res.profile)
      setMissionsData(res.missions)
      setServerTime(res.server_time ?? null)
      setLastFetchTime(Date.now())
      setInlineWarning(null)
      setCaptchaInputInvalid(false)
      setFatalError(null)
      setViewState('ready')
    } catch (err) {
      throw err // handled by startFlow or submitManualCaptcha
    }
  }, [kapino, handleOriginChangedAbort])

  const startFlow = useCallback(async (forceReconnect = false) => {
    abortControllerRef.current?.abort()
    const myFlowGen = ++flowGenRef.current
    const startResetGen = getResetGeneration()
    const controller = new AbortController()
    abortControllerRef.current = controller
    const { signal } = controller
    const isStale = () =>
      !aliveRef.current ||
      signal.aborted ||
      flowGenRef.current !== myFlowGen ||
      getResetGeneration() !== startResetGen

    if (!kapino) {
      setViewState('error')
      setFatalError(t('arac.doorCodeMissing', { defaultValue: 'Kapı kodu bulunamadı.' }))
      return
    }
    const startDest = resolveStrictApiDestination()
    if (!startDest.ok) {
      activeFlowOriginRef.current = null
      challengeOriginRef.current = null
      setViewState('error')
      setFatalError(
        t('arac.invalidApiEndpoint', {
          defaultValue: 'Geçersiz veya okunamayan sunucu ayarı. Ayarlar bölümünü kontrol edin.',
        }),
      )
      return
    }
    const startOrigin = startDest.origin
    activeFlowOriginRef.current = startOrigin
    challengeOriginRef.current = null
    setCaptchaId(null)
    setCaptchaImage(null)
    const isOriginCurrent = () => {
      const cur = resolveStrictApiDestination()
      return cur.ok && cur.origin === startOrigin
    }

    setFatalError(null)
    setViewState('booting')
    setInlineWarning(null)
    setCaptchaInputInvalid(false)
    if (forceReconnect) {
      clearAracSession(kapino)
    }
    const existing = forceReconnect ? null : loadAracSession(kapino, startOrigin)
    if (
      existing &&
      existing.sessionId === kapino &&
      (!existing.apiOrigin || existing.apiOrigin === startOrigin)
    ) {
      try {
        await fetchBusData(
          { ...existing, apiOrigin: existing.apiOrigin || startOrigin },
          signal,
          myFlowGen,
          startResetGen,
        )
        return
      } catch (error) {
        if (isStale()) return
        if (!isOriginCurrent()) {
          handleOriginChangedAbort()
          return
        }
        if (hasSessionError(error)) {
          clearAracSession(kapino)
          setInlineWarning(t('arac.sessionExpired', { defaultValue: 'Oturum süresi doldu. Yeniden captcha akışı başlatılıyor.' }))
        } else {
          setViewState('error')
          setFatalError(errorText(error, t))
          return
        }
      }
    }
    
    // Fallback if no valid session: fetch captcha and auto-submit if possible
    try {
      const challenge = await fetchCaptcha(startOrigin, signal, myFlowGen, startResetGen)
      if (isStale() || !challenge) return
      if (!isOriginCurrent()) {
        handleOriginChangedAbort()
        return
      }
      
      if (challenge.suggestedAnswer) {
        setViewState('manual-submitting') // Show loading while auto-submitting
        // Auto-submit dene (max 2 kez)
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const currentChallenge = attempt === 0
              ? challenge
              : await fetchCaptcha(startOrigin, signal, myFlowGen, startResetGen) // 2. denemede yeni captcha al
      
            if (isStale() || !currentChallenge) return
            if (!isOriginCurrent()) {
              handleOriginChangedAbort()
              return
            }
            const answer = currentChallenge.suggestedAnswer
            if (!answer) break // OCR başarısız, manual'e düş
      
            const created = await api.arac.createSession({
              captchaId: currentChallenge.captchaId,
              captchaAnswer: answer,
              kapino,
            }, { signal, expectedOrigin: startOrigin })
            // Verify mount, cancellation, flow ownership, origin, and reset generation BEFORE writing sessionStorage
            if (isStale()) return
            if (!isOriginCurrent()) {
              handleOriginChangedAbort()
              return
            }
            const credentials = saveAracSession(
              {
                sessionId: created.sessionId,
                sessionKey: created.sessionKey,
                apiOrigin: startOrigin,
              },
              kapino,
              startOrigin,
            )
            if (isStale()) return
            if (!isOriginCurrent()) {
              clearAracSession(kapino)
              handleOriginChangedAbort()
              return
            }
            await fetchBusData(
              { ...credentials, apiOrigin: credentials.apiOrigin || startOrigin },
              signal,
              myFlowGen,
              startResetGen,
            )
            return // Başarılı, çık
          } catch (err) {
            if (isStale()) return
            if (!isOriginCurrent()) {
              handleOriginChangedAbort()
              return
            }
            if (isDispatchGuardError(err)) {
              setViewState('error')
              setFatalError(errorText(err, t))
              return
            }
            if (isAbortError(err)) return
            // Devam et, bir sonraki denemeye geç
          }
        }
        if (isStale()) return
        if (!isOriginCurrent()) {
          handleOriginChangedAbort()
          return
        }
        setInlineWarning(t('arac.autoCaptchaFailed', { defaultValue: 'Otomatik doğrulama başarısız oldu, lütfen manuel girin.' }))
        setCaptchaInputInvalid(false)
      }
      
      if (isStale()) return
      if (!isOriginCurrent()) {
        handleOriginChangedAbort()
        return
      }
      setManualAnswer('')
      setViewState('manual-required')
    } catch (error) {
      if (isStale()) return
      if (!isOriginCurrent()) {
        handleOriginChangedAbort()
        return
      }
      if (isDispatchGuardError(error)) {
        setViewState('error')
        setFatalError(errorText(error, t))
        return
      }
      if (isAbortError(error)) return
      setViewState('error')
      setFatalError(errorText(error, t))
    }
  }, [fetchBusData, fetchCaptcha, handleOriginChangedAbort, kapino, t])

  useEffect(() => {
    if (hasStartedFlowRef.current && lastKapinoRef.current === kapino) return
    hasStartedFlowRef.current = true
    lastKapinoRef.current = kapino
    setProfile(null)
    setMissionsData(null)
    setCaptchaId(null)
    setCaptchaImage(null)
    challengeOriginRef.current = null
    activeFlowOriginRef.current = null
    setFatalError(null)
    setInlineWarning(null)
    setCaptchaInputInvalid(false)
    void startFlow()
  }, [kapino, startFlow])

  const handlePullRefresh = useCallback(async () => {
    await startFlow()
  }, [startFlow])

  const submitManualCaptcha = useCallback(async () => {
    const answer = manualAnswer.trim()
    if (!answer) {
      setInlineWarning(t('arac.enterCaptcha', { defaultValue: 'Lütfen captcha yanıtını girin.' }))
      setCaptchaInputInvalid(true)
      return
    }
    if (!captchaId || !challengeOriginRef.current) {
      setInlineWarning(t('arac.captchaStale', { defaultValue: 'Captcha görseli güncel değil. Yeni captcha alın.' }))
      setCaptchaInputInvalid(true)
      return
    }

    const startDest = resolveStrictApiDestination()
    if (!startDest.ok) {
      handleOriginChangedAbort()
      setFatalError(
        t('arac.invalidApiEndpoint', {
          defaultValue: 'Geçersiz veya okunamayan sunucu ayarı. Ayarlar bölümünü kontrol edin.',
        }),
      )
      return
    }
    if (challengeOriginRef.current !== startDest.origin) {
      // Endpoint changed since this manual challenge was issued: discard challenge and recover cleanly
      handleOriginChangedAbort()
      return
    }

    abortControllerRef.current?.abort()
    const myFlowGen = ++flowGenRef.current
    const startResetGen = getResetGeneration()
    const controller = new AbortController()
    abortControllerRef.current = controller
    const { signal } = controller
    const isStale = () =>
      !aliveRef.current ||
      signal.aborted ||
      flowGenRef.current !== myFlowGen ||
      getResetGeneration() !== startResetGen

    const startOrigin = startDest.origin
    activeFlowOriginRef.current = startOrigin
    const isOriginCurrent = () => {
      const cur = resolveStrictApiDestination()
      return cur.ok && cur.origin === startOrigin
    }

    setFatalError(null)
    setViewState('manual-submitting')
    setInlineWarning(null)
    try {
      const created = await api.arac.createSession({
        captchaId,
        captchaAnswer: answer,
        kapino: kapino!,
      }, { signal, expectedOrigin: startOrigin })
      // Verify mount, cancellation, flow ownership, origin, and reset generation BEFORE writing sessionStorage
      if (isStale()) return
      if (!isOriginCurrent()) {
        handleOriginChangedAbort()
        return
      }
      const credentials = saveAracSession(
        {
          sessionId: created.sessionId,
          sessionKey: created.sessionKey,
          apiOrigin: startOrigin,
        },
        kapino!,
        startOrigin,
      )
      if (isStale()) return
      if (!isOriginCurrent()) {
        clearAracSession(kapino!)
        handleOriginChangedAbort()
        return
      }
      await fetchBusData(
        { ...credentials, apiOrigin: credentials.apiOrigin || startOrigin },
        signal,
        myFlowGen,
        startResetGen,
      )
    } catch (error) {
      if (isStale()) return
      if (!isOriginCurrent()) {
        handleOriginChangedAbort()
        return
      }
      if (isDispatchGuardError(error)) {
        setViewState('error')
        setFatalError(errorText(error, t))
        return
      }
      if (isAbortError(error)) return
      setViewState('manual-required')
      setInlineWarning(t('arac.captchaFailed', { defaultValue: 'Captcha doğrulanamadı: {{error}}', error: errorText(error, t) }))
      setCaptchaInputInvalid(true)
      try {
        await fetchCaptcha(startOrigin, signal, myFlowGen, startResetGen)
      } catch (captchaErr) {
        if (isStale()) return
        if (!isOriginCurrent()) {
          handleOriginChangedAbort()
          return
        }
        if (isDispatchGuardError(captchaErr)) {
          setViewState('error')
          setFatalError(errorText(captchaErr, t))
          return
        }
        if (isAbortError(captchaErr)) return
        setViewState('error')
        setFatalError(errorText(captchaErr, t))
      }
    }
  }, [captchaId, manualAnswer, fetchBusData, fetchCaptcha, handleOriginChangedAbort, kapino, t])

  const handleManualRefreshCaptcha = useCallback(async () => {
    const startDest = resolveStrictApiDestination()
    if (!startDest.ok) {
      handleOriginChangedAbort()
      setFatalError(
        t('arac.invalidApiEndpoint', {
          defaultValue: 'Geçersiz veya okunamayan sunucu ayarı. Ayarlar bölümünü kontrol edin.',
        }),
      )
      return
    }
    const startOrigin = startDest.origin
    activeFlowOriginRef.current = startOrigin
    abortControllerRef.current?.abort()
    const myFlowGen = ++flowGenRef.current
    const startResetGen = getResetGeneration()
    const controller = new AbortController()
    abortControllerRef.current = controller
    setInlineWarning(null)
    setCaptchaInputInvalid(false)
    try {
      await fetchCaptcha(startOrigin, controller.signal, myFlowGen, startResetGen)
    } catch (error) {
      if (
        !aliveRef.current ||
        controller.signal.aborted ||
        flowGenRef.current !== myFlowGen ||
        getResetGeneration() !== startResetGen
      ) {
        return
      }
      const curDest = resolveStrictApiDestination()
      if (!curDest.ok || curDest.origin !== startOrigin) {
        handleOriginChangedAbort()
        return
      }
      if (isDispatchGuardError(error)) {
        setViewState('error')
        setFatalError(errorText(error, t))
        return
      }
      if (isAbortError(error)) return
      setInlineWarning(errorText(error, t))
    }
  }, [fetchCaptcha, handleOriginChangedAbort, t])

  const amenities = useMemo(() => {
    if (!profile) return []
    return [
      { label: t('arac.accessible', { defaultValue: 'Engelli' }), icon: '♿', value: profile.accessible },
      { label: t('arac.usb', { defaultValue: 'USB' }), icon: '🔌', value: profile.has_usb },
      { label: t('arac.wifi', { defaultValue: 'Wi-Fi' }), icon: '🛜', value: profile.has_wifi },
      { label: t('arac.bicycle', { defaultValue: 'Bisiklet' }), icon: '🚲', value: profile.has_bicycle_rack },
      { label: t('arac.airConditioned', { defaultValue: 'Klima' }), icon: '❄️', value: profile.is_air_conditioned },
    ]
  }, [profile, t])

  const sortedMissions = useMemo(() => {
    if (!missionsData) return []
    return [...missionsData.missions].sort((a, b) => {
      if (!a.departure_time || !b.departure_time) return 0
      return a.departure_time.localeCompare(b.departure_time)
    })
  }, [missionsData])

  const busIcon = useMemo(() => makeBusIcon(), [])

  return (
    <div className="fixed inset-0 z-[2200] bg-surface-card flex flex-col">
      <div className="safe-area-pt border-b border-surface-border bg-surface-card shrink-0">
        <div className="page-container px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] tracking-[0.14em] text-text-secondary uppercase">{t('arac.fleetDetail', { defaultValue: 'ARAÇ DETAY' })}</p>
            <h1 className="text-base font-semibold text-text-primary truncate">{kapino ? t('arac.busTitle', { defaultValue: 'Araç {{kapino}}', kapino }) : t('arac.busTitleEmpty', { defaultValue: 'Araç Detay' })}</h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void startFlow()}
              disabled={viewState === 'booting' || viewState === 'loading-data' || viewState === 'manual-submitting'}
              className="metro-tilt text-sm px-2.5 py-1.5 border border-surface-border text-text-secondary disabled:opacity-50 flex items-center gap-1.5 hover:bg-surface-muted transition-colors"
              title={t('arac.forceRefresh', { defaultValue: 'Yenile' })}
              aria-label={t('arac.forceRefresh', { defaultValue: 'Yenile' })}
            >
              <svg
                className={`w-4 h-4 ${(viewState === 'booting' || viewState === 'loading-data' || viewState === 'manual-submitting') ? 'animate-spin' : ''}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
              </svg>
              <span className="hidden sm:inline">{t('arac.forceRefresh', { defaultValue: 'Yenile' })}</span>
            </button>
            <button
              onClick={() => navigate(-1)}
              className="metro-tilt text-sm px-3 py-1.5 border border-surface-border text-text-secondary"
            >
              {t('common.close', { defaultValue: 'Kapat' })}
            </button>
          </div>
        </div>
      </div>

      <PullToRefresh onRefresh={handlePullRefresh}>
        <div className="flex-1 overflow-y-auto bg-[var(--color-bg)] flex flex-col min-h-full">
        <div className="page-container flex-1 flex flex-col">
        {(viewState === 'booting' || viewState === 'loading-data' || viewState === 'manual-submitting') && (
          <div className="p-4 flex items-start gap-3">
            <div className="w-4 h-4 mt-1 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            <div>
              <p className="text-sm text-text-primary font-medium">
                {viewState === 'manual-submitting'
                  ? t('arac.verifyingCaptcha', { defaultValue: 'Captcha doğrulanıyor...' })
                  : viewState === 'loading-data'
                  ? t('arac.loadingData', { defaultValue: 'Veriler yükleniyor...' })
                  : t('arac.preparingSession', { defaultValue: 'Oturum hazırlanıyor...' })}
              </p>
              <p className="text-xs text-text-secondary mt-1">{t('arac.stayOnPage', { defaultValue: 'İşlem tamamlanana kadar sayfada kalabilirsiniz.' })}</p>
            </div>
          </div>
        )}

        {viewState === 'reset' && (
          <div className="p-4 flex flex-col items-start gap-3" data-testid="arac-reset-state">
            <p className="text-sm text-text-primary font-medium">
              {t('arac.sessionResetMessage', {
                defaultValue: 'Oturum verileri sıfırlandı. Yeniden bağlanmak için Yenile düğmesine basın.',
              })}
            </p>
            <button
              type="button"
              onClick={() => void startFlow(true)}
              className="metro-tilt px-3 py-1.5 text-xs font-semibold bg-brand-600 hover:bg-brand-500 text-white rounded-lg"
            >
              {t('arac.reconnect', { defaultValue: 'Yeniden Bağlan' })}
            </button>
          </div>
        )}

        {inlineWarning && viewState !== 'ready' && (
          <div
            id="arac-inline-warning"
            role="status"
            aria-live="polite"
            className="px-4 py-3 border-b border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-3"
          >
            <p className="flex-1 min-w-0">{inlineWarning}</p>
            <button
              onClick={() => { void startFlow(true) }}
              className="metro-tilt px-2.5 py-1 border border-amber-500/40 text-amber-700 dark:text-amber-200 shrink-0"
            >
              {t('arac.reconnect', { defaultValue: 'Yeniden Bağlan' })}
            </button>
          </div>
        )}

        {viewState === 'manual-required' && (
          <div className="p-4 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-text-primary">{t('arac.captchaManual', { defaultValue: 'Güvenlik Doğrulaması' })}</h2>
              <p id="arac-captcha-instruction" className="text-xs text-text-secondary mt-1">{t('arac.captchaInstruction', { defaultValue: 'Oturum açmak için koddaki karakterleri girin.' })}</p>
            </div>
            {captchaImage && (
              <img
                src={toCaptchaSrc(captchaImage)}
                alt="captcha"
                className="w-full max-w-[320px] border border-surface-border"
              />
            )}
            <input
              type="text"
              required
              aria-required="true"
              value={manualAnswer}
              onChange={(event) => {
                setManualAnswer(event.target.value.toUpperCase().slice(0, 6))
                if (captchaInputInvalid) setCaptchaInputInvalid(false)
              }}
              placeholder={t('arac.captchaAnswer', { defaultValue: 'Captcha cevabı' })}
              aria-label={t('arac.captchaAnswer', { defaultValue: 'Captcha cevabı' })}
              aria-describedby={
                inlineWarning
                  ? 'arac-captcha-instruction arac-inline-warning'
                  : 'arac-captcha-instruction'
              }
              aria-invalid={captchaInputInvalid}
              className="w-full border border-surface-border bg-surface-card px-3 py-2 text-sm text-text-primary rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:border-brand-600 dark:focus-visible:ring-brand-400"
            />
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => { void submitManualCaptcha() }}
                className="metro-tilt px-3 py-2 bg-primary text-text-on-primary text-sm font-semibold"
              >
                {t('arac.login', { defaultValue: 'Oturumu Aç' })}
              </button>
              <button
                onClick={() => { void handleManualRefreshCaptcha() }}
                className="metro-tilt px-3 py-2 border border-surface-border text-text-primary text-sm"
              >
                {t('arac.newCaptcha', { defaultValue: 'Yenile' })}
              </button>
            </div>
          </div>
        )}

        {(viewState === 'error' || fatalError) && (
          <div
            role="alert"
            aria-live="assertive"
            className="p-4 text-red-700 dark:text-red-200 bg-red-500/10 dark:bg-red-950/20 border-b border-red-500/30 dark:border-red-800/40"
          >
            <p className="text-sm font-semibold">{t('arac.failedToOpen', { defaultValue: 'Bağlantı Hatası' })}</p>
            <p className="text-xs mt-1">{fatalError ?? t('arac.unknownError', { defaultValue: 'Bilinmeyen hata' })}</p>
          </div>
        )}

        {viewState === 'ready' && profile && (
          <>
            <div style={{ height: '33vh', minHeight: '200px' }} className="relative bg-surface-muted/20 shrink-0 border-b border-surface-border">
              <MapContainer
                center={[profile.latitude ?? 41.0082, profile.longitude ?? 28.9784]}
                zoom={16}
                minZoom={MAP_MIN_ZOOM}
                maxZoom={MAP_MAX_ZOOM}
                maxBounds={ISTANBUL_BOUNDS}
                maxBoundsViscosity={1.0}
                style={{ height: '100%', width: '100%' }}
                zoomControl={false}
                className={mapClassName}
              >
                <TileLayer
                  key={currentUrl}
                  className={tileClassName}
                  attribution={currentAttribution}
                  url={currentUrl}
                  {...(currentSubdomains ? { subdomains: currentSubdomains } : {})}
                  keepBuffer={2}
                  updateWhenIdle={true}
                  updateWhenZooming={false}
                />
                {profile.latitude && profile.longitude && (
                  <Marker position={[profile.latitude, profile.longitude]} icon={busIcon} />
                )}
              </MapContainer>
              <div className="absolute right-2 bottom-2 z-[400] pointer-events-auto">
                <MapTileToggle satellite={satellite} onToggle={toggleSatellite} />
              </div>
            </div>

            {/* ── Timebar ── */}
            {prefs.showTimebar && (
              <div className="px-4 py-2 bg-surface-card border-b border-surface-border flex items-center justify-between gap-2 shrink-0">
                <StopTimebar
                  lastUpdated={lastFetchTime ? new Date(lastFetchTime) : null}
                  iettUpdatedAt={serverTime}
                  maxGpsTime={profile.last_seen}
                  timestampMode={prefs.timestampMode}
                  timebarFormat={prefs.timebarFormat}
                  showCurrentTime={prefs.showCurrentTime}
                  onShowInfo={() => setShowTimeInfoModal(true)}
                />
                <button
                  type="button"
                  onClick={() => setShowTimeInfoModal(true)}
                  className="p-1 text-text-muted hover:text-text-primary text-xs shrink-0"
                  aria-label={t('stops.timestamps', { defaultValue: 'Zaman Damgaları' })}
                >
                  ℹ️
                </button>
              </div>
            )}

            <div className="flex flex-col gap-3 p-4">
              {showRefreshButton && (
                <div className="flex items-center justify-between p-3 bg-amber-500/10 border border-amber-500/30 rounded">
                  <p className="text-xs text-amber-700 dark:text-amber-300">{t('arac.staleDataWarning', { defaultValue: 'Bu veri eski (5 dakikadan uzun süredir güncellenmedi).' })}</p>
                  <button onClick={() => startFlow(true)} className="px-3 py-1.5 text-xs font-semibold bg-amber-600 text-white rounded">
                    {t('common.refresh', { defaultValue: 'Yenile' })}
                  </button>
                </div>
              )}

              <div className="border border-surface-border bg-surface-card rounded-lg overflow-hidden">
                <div className="p-4 border-b border-surface-border">
                  <div className="flex justify-between items-start gap-2">
                    <h2 className="text-xl font-bold text-text-primary tracking-tight">
                      🚌 {profile.kapino}
                    </h2>
                    {profile.route_code && (
                      <span className="text-xs font-bold font-mono px-2.5 py-1 rounded-lg bg-brand-500/10 text-brand-400 border border-brand-500/20">
                        {profile.route_code}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-mono text-text-secondary mt-1">{formatPlate(profile.plate)}</p>
                  <p className="text-xs text-text-secondary opacity-75 mt-1">{profile.operator_name}</p>
                </div>
                <div className="p-3 grid grid-cols-5 gap-2 bg-surface-muted/30">
                  {amenities.map(item => {
                    const badge = boolBadge(item.value, t)
                    return (
                      <div key={item.label} className={`flex flex-col items-center justify-center p-2 rounded border ${badge.className}`}>
                        <span className="text-lg">{item.icon}</span>
                        <span className="text-[9px] mt-1 font-semibold uppercase">{badge.text}</span>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="mt-4 flex items-end justify-between">
                <h3 className="text-base font-semibold text-text-primary">{t('arac.missions', { defaultValue: 'Görevler' })}</h3>
                {missionsData && (
                  <span className="text-xs text-text-secondary">
                    {t('arac.missionsSummary', {
                      count: missionsData.summary.mission_count,
                      completed: missionsData.summary.completed_count,
                      defaultValue: `${missionsData.summary.mission_count} sefer, ${missionsData.summary.completed_count} tamamlandı`
                    })}
                  </span>
                )}
              </div>

              <p className="text-[11px] text-text-secondary bg-surface-muted/60 px-3 py-2 rounded border border-surface-border">
                ℹ️ {t('arac.futureMissionsNotice', { defaultValue: 'İETT sistem değişiklikleri sebebiyle gelecek sefer bilgisi sunulmamaktadır.' })}
              </p>

              <div className="border border-surface-border rounded-lg overflow-hidden">
                {sortedMissions.length === 0 ? (
                  <div className="p-4 text-center text-xs text-text-secondary">{t('arac.noMissions', { defaultValue: 'Görev bulunamadı.' })}</div>
                ) : (
                  (() => {
                    const activeIdx = findActiveMissionIndex(sortedMissions)
                    return sortedMissions.map((mission, index) => (
                      <MissionCard key={index} mission={mission} index={index} t={t} active={index === activeIdx} />
                    ))
                  })()
                )}
              </div>


            </div>
          </>
        )}
        </div>
      </div>
    </PullToRefresh>

    <AnimatePresence>
      {showTimeInfoModal && (
        <TimestampInfoModal
          key="time-modal"
          context="vehicle"
          onClose={() => setShowTimeInfoModal(false)}
          onForceRefresh={() => void startFlow(true)}
          lastUpdated={lastFetchTime ? new Date(lastFetchTime) : null}
          iettUpdatedAt={serverTime}
          maxGpsTime={profile?.last_seen ?? null}
          timestampMode={prefs.timestampMode}
        />
      )}
    </AnimatePresence>
  </div>
)
}
