import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Popup,
  Marker,
  useMap,
} from 'react-leaflet'
import { ISTANBUL_BOUNDS, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from '@/utils/mapConstants'
import * as L from 'leaflet'
import { api, isDispatchGuardError, type NearbyStop as ApiNearbyStop } from '@/api/client'
import { distanceLabel } from '@/utils/distance'
import CompactBackButton from '@/components/CompactBackButton'
import { useTranslation } from 'react-i18next'
import {
  useUserPrefs,
  prefersReducedMotionFromBrowser,
  hasActivePersistedPrefsKey,
  authorizeGpsDispatch,
  reconcileLiveConsentStatus,
} from '@/hooks/useUserPrefs'
import { useLocationManager } from '@/hooks/useLocationManager'
import { useKioskMode } from '@/hooks/useKioskMode'
import { useModalFocusTrap } from '@/hooks/useModalFocusTrap'
import { getConsentGeneration, getResetGeneration, subscribeAppReset } from '@/utils/appResetBus'
import { readEphemeralMapCoords } from '@/utils/ephemeralMapCoords'
import WelcomeOnboardingModal from '@/components/WelcomeOnboardingModal'

import { useMapTiles } from '@/hooks/useMapTiles'
import MapTileToggle from '@/components/MapTileToggle'
import MapDpadControls, { MapInstanceBridge, type DpadMapPin } from '@/components/MapDpadControls'
import MockLocationPicker from '@/components/MockLocationPicker'
import PullToRefresh from '@/components/PullToRefresh'

interface NearbyStop extends ApiNearbyStop {
  routes: string[]
}

type Phase = 'idle' | 'loading' | 'done' | 'error'

// ─── Map panner — pans to a coordinate when it changes ────────────────────────
function MapPanner({ lat, lon }: { lat: number; lon: number }) {
  const map = useMap()
  useEffect(() => {
    map.panTo([lat, lon], { animate: !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, duration: 0.2 })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lon])
  return null
}

// ─── Split nearby map component ───────────────────────────────────────────────
function NearbyMapView({
  stops,
  userLat,
  userLon,
  selectedCode,
  onSelect,
}: {
  stops: NearbyStop[]
  userLat: number
  userLon: number
  selectedCode: string | null
  onSelect: (code: string, triggerEl?: HTMLElement | null) => void
}) {
  const { t } = useTranslation()
  
  const { currentUrl, currentAttribution, currentSubdomains, satellite, toggleSatellite, mapClassName, tileClassName } = useMapTiles()
  const userIcon = L.divIcon({
    className: '',
    html: `<div style="
      background:#2563eb;border-radius:50%;
      width:18px;height:18px;
      border:3px solid #fff;
      box-shadow:0 0 0 4px rgba(37,99,235,0.35)">
    </div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  })

  const selectedStop = stops.find((s) => s.stop_code === selectedCode) ?? null
  const mapRef = useRef<L.Map | null>(null)
  const stopPins = useMemo<DpadMapPin[]>(
    () =>
      stops.slice(0, 20).map((s) => ({
        id: `nearby-${s.stop_code}`,
        label: s.stop_name,
        lat: s.latitude,
        lon: s.longitude,
        kind: 'stop' as const,
        onSelect: (triggerEl?: HTMLElement | null) => onSelect(s.stop_code, triggerEl),
      })),
    [stops, onSelect],
  )

  return (
    <div className="relative w-full h-full">
      <MapContainer
        center={[userLat, userLon]}
        zoom={15}
        minZoom={MAP_MIN_ZOOM}
        maxZoom={MAP_MAX_ZOOM}
        maxBounds={ISTANBUL_BOUNDS}
        maxBoundsViscosity={1.0}
        style={{ height: '100%', width: '100%' }}
        className={mapClassName}
      >
        <MapInstanceBridge mapRef={mapRef} />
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

      {/* Smoothly pan to selected stop or user location */}
      <MapPanner
        lat={selectedStop ? selectedStop.latitude : userLat}
        lon={selectedStop ? selectedStop.longitude : userLon}
      />

      {/* User position */}
      <Marker position={[userLat, userLon]} icon={userIcon}>
        <Popup>
          <div className="popup-card" style={{ minWidth: 120 }}>
            <p className="popup-name" style={{ fontWeight: 700 }}>{t('nearby.yourLocation', { defaultValue: 'Konumunuz' })}</p>
          </div>
        </Popup>
      </Marker>

      {/* Stop markers — capped at 20 to limit Leaflet layer count */}
      {stops.slice(0, 20).map((s) => {
        const isSel = s.stop_code === selectedCode
        return (
          <CircleMarker
            key={s.stop_code}
            center={[s.latitude, s.longitude]}
            radius={isSel ? 12 : 7}
            pathOptions={
              isSel
                ? { color: '#f97316', fillColor: '#f97316', fillOpacity: 0.95, weight: 2.5 }
                : { color: '#3b82f6', fillColor: '#3b82f6', fillOpacity: 0.75, weight: 1.5 }
            }
            eventHandlers={{ click: () => { onSelect(s.stop_code) } }}
          >
            <Popup minWidth={190}>
              <div className="popup-card">
                <p className="popup-stop-name">{s.stop_name}</p>
                {s.direction && (
                  <span className="popup-direction-badge">&#8594; {s.direction}</span>
                )}
                <div style={{ display: 'block', marginBottom: 6 }}>
                  <span className="popup-distance-badge">{distanceLabel(s.distance_m)}</span>
                </div>
                {s.routes.length > 0 && (
                  <div className="popup-route-pills">
                    {s.routes.map((r) => (
                      <span key={r} className="popup-route-pill">{r}</span>
                    ))}
                  </div>
                )}
                <Link to={`/stops/${s.stop_code}`} className="popup-link-btn">
                  {t('nearby.arrivals', { defaultValue: 'Varış Saatleri' })}
                </Link>
              </div>
            </Popup>
          </CircleMarker>
        )
      })}
      </MapContainer>
      <div className="absolute bottom-4 left-4 z-[1000] pointer-events-auto">
        <MapTileToggle satellite={satellite} onToggle={toggleSatellite} />
      </div>
      <div className="absolute top-2 right-2 z-[1000] pointer-events-auto max-w-[calc(100%-3rem)]">
        <MapDpadControls mapRef={mapRef} pins={stopPins} compact />
      </div>
    </div>
  )
}

function NearbyLocationModal({
  currentLat,
  currentLon,
  initialFromGps,
  onSelect,
  onClose,
}: {
  currentLat: number
  currentLon: number
  initialFromGps: boolean
  onSelect: (lat: number, lon: number, isManualPick: boolean) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<[number, number]>([currentLat, currentLon])
  const dialogRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const normalizedInitialLat = Number(currentLat.toFixed(6))
  const normalizedInitialLon = Number(currentLon.toFixed(6))

  useModalFocusTrap(dialogRef, true, {
    initialFocusRef: headingRef,
    onEscape: onClose,
  })

  return (
    <div
      data-dpad-escape-trap="true"
      className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="nearby-modal-title"
        data-testid="nearby-location-modal"
        className="bg-surface-card border border-surface-border rounded-2xl max-w-lg w-full p-4 shadow-2xl flex flex-col gap-3 max-h-[90vh] overflow-y-auto focus:outline-none"
      >
        <div className="flex items-center justify-between">
          <h2
            ref={headingRef}
            tabIndex={-1}
            id="nearby-modal-title"
            className="text-sm font-bold text-text-primary focus:outline-none"
          >
            📍 {t('nearby.pickFromMap', 'Haritadan Konum Seç')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Kapat')}
            className="text-text-muted hover:text-text-primary text-lg font-bold p-1 leading-none"
          >
            &times;
          </button>
        </div>

        <p className="text-[11px] text-text-muted">
          {t('nearby.mapInstruction', 'Haritaya uzun bas veya tıkla → pin bırak, sonra aramayı başlat')}
        </p>

        <MockLocationPicker
          initialLat={picked[0]}
          initialLon={picked[1]}
          heightClassName="h-[280px]"
          onPick={(lat, lon) => {
            setPicked([lat, lon])
          }}
        />

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary rounded-lg border border-surface-border"
          >
            {t('nearby.closeModal', 'İptal')}
          </button>
          <button
            type="button"
            onClick={() => {
              // Compare the normalized (6-decimal) final point against the normalized GPS seed
              // so unchanged rounded centers or moving away and returning preserve GPS provenance.
              const sameAsNormalizedSeed =
                Number(picked[0].toFixed(6)) === normalizedInitialLat &&
                Number(picked[1].toFixed(6)) === normalizedInitialLon
              const isManualPick = !initialFromGps || !sameAsNormalizedSeed
              onSelect(picked[0], picked[1], isManualPick)
              onClose()
            }}
            className="px-4 py-1.5 text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 rounded-lg shadow cursor-pointer"
          >
            {t('nearby.selectThisPoint', 'Bu Noktayı Seç')}
          </button>
        </div>
      </div>
    </div>
  )
}

interface NearbyOverride {
  lat: number
  lon: number
  resetGen: number
  consentGen: number
  source: 'gps' | 'manual' | 'url'
  origin?: string
  consentRev?: number
  grantId?: string
}

interface NearbyRouterState {
  mapAreaToken?: string
}

interface LocationPickerDraft {
  seedLat: number
  seedLon: number
  source: 'gps' | 'manual'
  resetGen: number
  consentGen: number
  origin?: string
  consentRev?: number
  grantId?: string
}

// ─── Main page ─────────────────────────────────────────────────────────────────
export default function NearbyPage() {
  const { t } = useTranslation()
  const { prefs, resetGeneration, consentGeneration, completeOnboardingWithConsent } = useUserPrefs()
  const isKiosk = useKioskMode()
  const {
    location,
    isGpsLocation,
    locationOrigin,
    locationConsentRev,
    locationGrantId,
    locationResetGen,
    locationConsentGen,
    loading: gpsLoading,
    requestLocation,
  } = useLocationManager()

  const routerLocation = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()

  const [overrideLocation, setOverrideLocation] = useState<NearbyOverride | null>(() => {
    const liveResetGen = getResetGeneration()
    const liveConsentGen = getConsentGeneration()

    // Pure side-effect-free resolution of ephemeral opaque token passed from MapPage "Show as list".
    // Coordinates live only in JS heap memory and are invalidated by factory reset, full reload,
    // origin switch, consent revision bump, or unique grant ID rotation.
    const stateToken = (routerLocation.state as NearbyRouterState | null)?.mapAreaToken
    const stateCoords = readEphemeralMapCoords(stateToken)
    if (stateCoords) {
      return {
        lat: stateCoords.lat,
        lon: stateCoords.lon,
        resetGen: liveResetGen,
        consentGen: stateCoords.consentGen,
        source: stateCoords.source,
        origin: stateCoords.origin,
        consentRev: stateCoords.consentRev,
        grantId: stateCoords.grantId,
      }
    }

    const latParam = Number(searchParams.get('lat'))
    const lonParam = Number(searchParams.get('lon'))
    if (Number.isFinite(latParam) && Number.isFinite(lonParam) && latParam !== 0 && lonParam !== 0) {
      return {
        lat: latParam,
        lon: lonParam,
        resetGen: liveResetGen,
        consentGen: liveConsentGen,
        source: 'url',
      }
    }
    return null
  })
  const [locationPickerDraft, setLocationPickerDraft] = useState<LocationPickerDraft | null>(null)
  // Bind temporary overrides synchronously to resetGeneration AND (for GPS-derived overrides)
  // to consentGeneration + persisted consentRev + unique grantId + original authorized origin
  // so reset, revocation, origin switch, or reset + regrant invalidates them immediately.
  const activeOverride =
    overrideLocation &&
    overrideLocation.resetGen === resetGeneration &&
    (overrideLocation.source !== 'gps' ||
      (prefs.gpsConsent === 'granted' &&
        overrideLocation.consentGen === consentGeneration &&
        overrideLocation.origin !== undefined &&
        overrideLocation.origin === prefs.gpsConsentOrigin &&
        overrideLocation.consentRev !== undefined &&
        overrideLocation.consentRev === (prefs.gpsConsentRev ?? 0) &&
        overrideLocation.grantId !== undefined &&
        overrideLocation.grantId === prefs.gpsConsentGrantId))
      ? overrideLocation
      : null
  const activePickerDraft =
    locationPickerDraft &&
    locationPickerDraft.resetGen === resetGeneration &&
    locationPickerDraft.consentGen === consentGeneration &&
    (locationPickerDraft.source !== 'gps' ||
      (prefs.gpsConsent === 'granted' &&
        locationPickerDraft.origin === prefs.gpsConsentOrigin &&
        locationPickerDraft.consentRev === (prefs.gpsConsentRev ?? 0) &&
        locationPickerDraft.grantId === prefs.gpsConsentGrantId))
      ? locationPickerDraft
      : null
  const effectiveLat = activeOverride ? activeOverride.lat : location ? location[0] : null
  const effectiveLon = activeOverride ? activeOverride.lon : location ? location[1] : null
  const effectiveLocation = useMemo<[number, number] | null>(
    () => (effectiveLat != null && effectiveLon != null ? [effectiveLat, effectiveLon] : null),
    [effectiveLat, effectiveLon],
  )

  const [phase, setPhase] = useState<Phase>('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [allStops, setAllStops] = useState<NearbyStop[]>([])

  // ── Selection state ─────────────────────────────────────────────────────────
  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const [mapSelectSeq, setMapSelectSeq] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  // Track latest selectedCode in a ref so the RAF scroll callback doesn't
  // capture stale closure values (stable callback with no deps).
  const selectedCodeRef = useRef<string | null>(null)
  useEffect(() => {
    selectedCodeRef.current = selectedCode
  }, [selectedCode])

  // Flag that prevents handleListScroll from overriding a programmatic
  // selection triggered by a map-marker click (set before scrollIntoView,
  // cleared after the smooth-scroll animation settles).
  const isProgrammaticScrollRef = useRef(false)

  // RAF token to deduplicate rapid scroll events.
  const scrollRafRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current)
      }
    }
  }, [])

  // When a stop is selected from the map (including re-selecting an already-selected stop),
  // scroll the list to that item and ALWAYS clear isProgrammaticScrollRef once settled.
  useEffect(() => {
    if (!isProgrammaticScrollRef.current) return
    if (!selectedCode || !listRef.current) {
      isProgrammaticScrollRef.current = false
      return
    }
    const el = itemRefs.current.get(selectedCode)
    if (!el) {
      isProgrammaticScrollRef.current = false
      return
    }
    el.scrollIntoView({
      behavior: prefersReducedMotionFromBrowser() ? 'auto' : 'smooth',
      block: 'nearest',
    })
    // Reset flag after smooth-scroll animation settles (~400ms)
    const t = window.setTimeout(() => { isProgrammaticScrollRef.current = false }, 400)
    return () => clearTimeout(t)
  }, [selectedCode, mapSelectSeq])

  // Scroll handler: RAF-throttled, blocked during programmatic scroll,
  // no selectedCode dep needed because we read from a ref.
  const handleListScroll = useCallback(() => {
    if (isProgrammaticScrollRef.current) return
    if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current)
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null
      if (!listRef.current) return
      const containerTop = listRef.current.getBoundingClientRect().top
      let bestCode: string | null = null
      let bestOffset = Infinity
      for (const [code, el] of itemRefs.current.entries()) {
        const offsetFromTop = el.getBoundingClientRect().top - containerTop
        if (offsetFromTop >= -(el.offsetHeight * 0.5) && offsetFromTop < bestOffset) {
          bestOffset = offsetFromTop
          bestCode = code
        }
      }
      if (bestCode && bestCode !== selectedCodeRef.current) setSelectedCode(bestCode)
    })
  }, []) // stable: reads all state from refs

  const handleMapSelect = useCallback((code: string, triggerEl?: HTMLElement | null) => {
    isProgrammaticScrollRef.current = true
    setSelectedCode(code)
    setMapSelectSeq((n) => n + 1)
    if (triggerEl !== undefined) {
      // Keyboard / D-pad pin activation removed the focused pan surface; move focus
      // to the selected stop link (or restore the map trigger) so focus never drops to BODY.
      const stopLink = itemRefs.current.get(code)?.querySelector<HTMLAnchorElement>('a') ?? null
      if (stopLink && document.contains(stopLink)) {
        stopLink.focus()
      } else if (triggerEl && document.contains(triggerEl)) {
        triggerEl.focus()
      }
    }
  }, [])

  const fetchNearby = useCallback(
    async (
      lat: number,
      lon: number,
      signal?: AbortSignal,
      isGpsDerived = false,
      gpsOrigin?: string,
      gpsConsentRev?: number,
      gpsGrantId?: string,
    ) => {
      setPhase('loading')
      setSelectedCode(null)
      const startedWithStoredKey = hasActivePersistedPrefsKey()
      const startResetGen = getResetGeneration()
      const startConsentGen = getConsentGeneration()
      const expectedOrigin = isGpsDerived ? gpsOrigin : undefined
      const expectedRev = isGpsDerived ? gpsConsentRev : undefined
      const expectedGrantId = isGpsDerived ? gpsGrantId : undefined

      const isStillAuthorizedForGps = (targetOrigin?: string): boolean => {
        if (!isGpsDerived) return true
        if (
          !expectedOrigin ||
          expectedRev === undefined ||
          !expectedGrantId ||
          getResetGeneration() !== startResetGen ||
          getConsentGeneration() !== startConsentGen
        ) {
          return false
        }
        if (targetOrigin && targetOrigin !== expectedOrigin) {
          return false
        }
        return authorizeGpsDispatch(
          startedWithStoredKey,
          expectedOrigin,
          expectedRev,
          expectedGrantId,
        )
      }

      const gpsRequestOpts = isGpsDerived
        ? {
            expectedOrigin,
            skipOriginFallback: true,
            beforeDispatch: (targetOrigin: string) => isStillAuthorizedForGps(targetOrigin),
          }
        : {}

      try {
        const nearby = await api.stops.nearby(lat, lon, prefs.nearbyMax, prefs.nearbyRadius, {
          signal,
          ...gpsRequestOpts,
        })
        if (signal?.aborted) return
        // Reauthorize AFTER async boundary BEFORE publishing GPS-derived stops or starting
        // route enrichment so revocation/origin-change never publishes stale stops or discloses
        // location-derived stop IDs to another endpoint.
        if (isGpsDerived && !isStillAuthorizedForGps()) {
          setAllStops([])
          setSelectedCode(null)
          return
        }
        const base: NearbyStop[] = [...nearby]
          .sort((a, b) => (Number(a.distance_m) || 0) - (Number(b.distance_m) || 0))
          .map((s) => ({ ...s, routes: [] }))
        setAllStops(base)
        setSelectedCode(base[0]?.stop_code ?? null)
        setPhase('done')
        // Silently enrich route pills in chunks of 5, reauthorizing before each batch and
        // binding every GPS-derived enrichment request strictly to the original destination.
        const enriched: PromiseSettledResult<string[]>[] = []
        for (let i = 0; i < nearby.length; i += 5) {
          if (signal?.aborted) return
          if (isGpsDerived && !isStillAuthorizedForGps()) return
          const chunk = nearby.slice(i, i + 5)
          const results = await Promise.allSettled(
            chunk.map((s) =>
              api.stops.routes(s.stop_code, {
                signal,
                ...gpsRequestOpts,
              }),
            ),
          )
          if (signal?.aborted) return
          if (isGpsDerived && !isStillAuthorizedForGps()) return
          enriched.push(...results)
        }
        if (signal?.aborted) return
        if (isGpsDerived && !isStillAuthorizedForGps()) return
        // Build stop_code → routes map (enriched is indexed by original nearby order)
        const routeMap = new Map(
          nearby.map((s, i) => [
            s.stop_code,
            enriched[i]?.status === 'fulfilled'
              ? (enriched[i] as PromiseFulfilledResult<string[]>).value
              : [],
          ]),
        )
        setAllStops(
          [...nearby]
            .sort((a, b) => (Number(a.distance_m) || 0) - (Number(b.distance_m) || 0))
            .map((s) => ({
              ...s,
              routes: routeMap.get(s.stop_code) ?? [],
            })),
        )
      } catch (err) {
        if (signal?.aborted) return
        const isGuardRejected = isDispatchGuardError(err)
        if (!isGuardRejected && err instanceof Error && err.name === 'AbortError') return
        setPhase('error')
        setErrorMsg(
          t('nearby.stopsFailed', {
            defaultValue: 'Duraklar yüklenemedi. Lütfen tekrar deneyin.',
          }),
        )
      }
    },
    [prefs.nearbyMax, prefs.nearbyRadius, t],
  )

  const nearbyAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      nearbyAbortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    return subscribeAppReset(() => {
      nearbyAbortRef.current?.abort()
      setOverrideLocation(null)
      setLocationPickerDraft(null)
      setAllStops([])
      setSelectedCode(null)
      setPhase('idle')
      if (searchParams.has('lat') || searchParams.has('lon')) {
        const nextParams = new URLSearchParams(searchParams)
        nextParams.delete('lat')
        nextParams.delete('lon')
        setSearchParams(nextParams, { replace: true })
      }
    })
  }, [searchParams, setSearchParams])

  // Rely on authoritative provenance from either the GPS override token or useLocationManager
  // so an independent preference read failure or origin switch can NEVER reuse old GPS coords.
  const isUsingGpsDerivedCoords =
    (!activeOverride && isGpsLocation) || activeOverride?.source === 'gps'
  const effectiveGpsOrigin =
    activeOverride?.source === 'gps'
      ? activeOverride.origin
      : isGpsLocation
        ? (locationOrigin ?? undefined)
        : undefined
  const effectiveGpsConsentRev =
    activeOverride?.source === 'gps'
      ? activeOverride.consentRev
      : isGpsLocation
        ? (locationConsentRev ?? undefined)
        : undefined
  const effectiveGpsGrantId =
    activeOverride?.source === 'gps'
      ? activeOverride.grantId
      : isGpsLocation
        ? (locationGrantId ?? undefined)
        : undefined

  // Clear GPS-derived overrides and close stale picker drafts whenever consent, rev, grantId, origin, reset, or source changes.
  useEffect(() => {
    if (
      overrideLocation &&
      overrideLocation.source === 'gps' &&
      (prefs.gpsConsent !== 'granted' ||
        overrideLocation.consentGen !== consentGeneration ||
        overrideLocation.origin !== prefs.gpsConsentOrigin ||
        overrideLocation.consentRev !== (prefs.gpsConsentRev ?? 0) ||
        overrideLocation.grantId !== prefs.gpsConsentGrantId)
    ) {
      nearbyAbortRef.current?.abort()
      setOverrideLocation(null)
    }
    if (
      locationPickerDraft &&
      (locationPickerDraft.resetGen !== resetGeneration ||
        locationPickerDraft.consentGen !== consentGeneration ||
        locationPickerDraft.source !== (isUsingGpsDerivedCoords ? 'gps' : 'manual') ||
        (locationPickerDraft.source === 'gps' &&
          (locationPickerDraft.origin !== prefs.gpsConsentOrigin ||
            locationPickerDraft.consentRev !== (prefs.gpsConsentRev ?? 0) ||
            locationPickerDraft.grantId !== prefs.gpsConsentGrantId)))
    ) {
      setLocationPickerDraft(null)
    }
  }, [
    prefs.gpsConsent,
    prefs.gpsConsentOrigin,
    prefs.gpsConsentRev,
    prefs.gpsConsentGrantId,
    resetGeneration,
    consentGeneration,
    overrideLocation,
    locationPickerDraft,
    isUsingGpsDerivedCoords,
  ])

  // ── React to LocationManager ─────────────────────────────────────────────
  useEffect(() => {
    if (effectiveLat == null || effectiveLon == null) {
      nearbyAbortRef.current?.abort()
      setAllStops([])
      setSelectedCode(null)
      setPhase('idle')
      return
    }
    if (isUsingGpsDerivedCoords) {
      if (!effectiveGpsOrigin || effectiveGpsConsentRev === undefined || !effectiveGpsGrantId) {
        nearbyAbortRef.current?.abort()
        return
      }
      const authStatus = reconcileLiveConsentStatus(
        'granted',
        hasActivePersistedPrefsKey(),
        effectiveGpsOrigin,
        effectiveGpsConsentRev,
        effectiveGpsGrantId,
      )
      if (authStatus !== 'authorized') {
        nearbyAbortRef.current?.abort()
        if (authStatus === 'storage_error') {
          setPhase('error')
          setErrorMsg(
            t('nearby.stopsFailed', { defaultValue: 'Duraklar yüklenemedi. Lütfen tekrar deneyin.' }),
          )
        }
        return
      }
    }
    nearbyAbortRef.current?.abort()
    const controller = new AbortController()
    nearbyAbortRef.current = controller
    fetchNearby(
      effectiveLat,
      effectiveLon,
      controller.signal,
      isUsingGpsDerivedCoords,
      effectiveGpsOrigin,
      effectiveGpsConsentRev,
      effectiveGpsGrantId,
    )
    return () => {
      controller.abort()
    }
  }, [
    effectiveLat,
    effectiveLon,
    isUsingGpsDerivedCoords,
    effectiveGpsOrigin,
    effectiveGpsConsentRev,
    effectiveGpsGrantId,
    fetchNearby,
    t,
  ])

  const refetchWithCurrentLocation = useCallback(async () => {
    if (effectiveLat != null && effectiveLon != null) {
      if (isUsingGpsDerivedCoords) {
        if (!effectiveGpsOrigin || effectiveGpsConsentRev === undefined || !effectiveGpsGrantId) {
          nearbyAbortRef.current?.abort()
          setOverrideLocation((prev) => (prev?.source === 'gps' ? null : prev))
          return
        }
        const authStatus = reconcileLiveConsentStatus(
          'granted',
          hasActivePersistedPrefsKey(),
          effectiveGpsOrigin,
          effectiveGpsConsentRev,
          effectiveGpsGrantId,
        )
        if (authStatus !== 'authorized') {
          nearbyAbortRef.current?.abort()
          if (authStatus === 'storage_error') {
            setPhase('error')
            setErrorMsg(
              t('nearby.stopsFailed', { defaultValue: 'Duraklar yüklenemedi. Lütfen tekrar deneyin.' }),
            )
          } else {
            setOverrideLocation((prev) => (prev?.source === 'gps' ? null : prev))
          }
          return
        }
      }
      nearbyAbortRef.current?.abort()
      const controller = new AbortController()
      nearbyAbortRef.current = controller
      await fetchNearby(
        effectiveLat,
        effectiveLon,
        controller.signal,
        isUsingGpsDerivedCoords,
        effectiveGpsOrigin,
        effectiveGpsConsentRev,
        effectiveGpsGrantId,
      )
      return
    }
    requestLocation?.()
  }, [
    effectiveLat,
    effectiveLon,
    isUsingGpsDerivedCoords,
    effectiveGpsOrigin,
    effectiveGpsConsentRev,
    effectiveGpsGrantId,
    fetchNearby,
    requestLocation,
    t,
  ])


  // ── Shared header ────────────────────────────────────────────────────────────
  const headerBar = (
    <div className="bg-surface-card border-b border-surface-muted shrink-0 sticky top-0 z-40">
      <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <CompactBackButton testId="nearby-back-btn" />
          <div className="min-w-0">
            <h1 className="text-base font-bold text-text-primary">{t('home.nearbyStops', { defaultValue: 'Yakın Duraklar' })}</h1>
            {effectiveLocation && (
              <p className="text-[11px] text-text-muted flex items-center gap-1.5 mt-0.5">
                <span>{effectiveLocation[0].toFixed(4)}, {effectiveLocation[1].toFixed(4)}</span>
                {activeOverride && (
                  <span className="text-[9px] bg-brand-500/20 text-brand-700 dark:text-brand-300 font-bold px-1.5 py-0.5 rounded">
                    {t('nearby.temporaryLocation', 'Tek Seferlik')}
                  </span>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {activeOverride && (
            <button
              onClick={() => setOverrideLocation(null)}
              title={t('nearby.resetToGps', 'GPS Konumuna Dön')}
              className="px-2 py-1 text-xs text-text-muted hover:text-text-primary bg-surface-muted hover:bg-surface-muted/80 rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span className="font-bold">&times;</span>
              <span className="text-[11px]">{t('common.reset', 'Sıfırla')}</span>
            </button>
          )}

          <button
            onClick={() => {
              const seedLat = effectiveLocation ? effectiveLocation[0] : 41.015
              const seedLon = effectiveLocation ? effectiveLocation[1] : 28.98
              setLocationPickerDraft({
                seedLat,
                seedLon,
                source: isUsingGpsDerivedCoords ? 'gps' : 'manual',
                resetGen: isUsingGpsDerivedCoords ? locationResetGen : resetGeneration,
                consentGen: isUsingGpsDerivedCoords ? locationConsentGen : consentGeneration,
                origin: isUsingGpsDerivedCoords ? effectiveGpsOrigin : undefined,
                consentRev: isUsingGpsDerivedCoords ? effectiveGpsConsentRev : undefined,
                grantId: isUsingGpsDerivedCoords ? effectiveGpsGrantId : undefined,
              })
            }}
            title={t('nearby.pickFromMap', 'Haritadan Seç')}
            className="px-2.5 py-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-muted transition-colors flex items-center gap-1 border border-surface-border cursor-pointer"
            aria-label={t('nearby.pickFromMap', 'Haritadan Seç')}
          >
            <span className="text-sm">📍</span>
            <span className="text-xs font-semibold">{t('nearby.changeLocation', 'Konum Seç')}</span>
          </button>
        </div>
      </div>
    </div>
  )

  // ── Loading phase ────────────────────────────────────────────────────────
  const showOnboardingForPending =
    !isKiosk && !activeOverride && !prefs.onboardingCompleted && prefs.gpsConsent === 'pending'

  if ((gpsLoading && !activeOverride) || phase === 'loading' || !effectiveLocation) {
    return (
      <div className="flex flex-col flex-1 min-h-0">
        {headerBar}
        <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6">
          <svg className="w-8 h-8 text-brand-500 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          <p className="text-text-secondary text-sm font-medium">
            {gpsLoading && !activeOverride ? t('common.locating', { defaultValue: 'Konum alınıyor...' }) : t('common.loading', { defaultValue: 'Yükleniyor...' })}
          </p>
        </div>
        {showOnboardingForPending && (
          <WelcomeOnboardingModal
            onGrantGps={(guard) => completeOnboardingWithConsent('granted', guard)}
            onUseMockLocation={(guard) => {
              completeOnboardingWithConsent('denied', guard)
            }}
          />
        )}
        {activePickerDraft && (
          <NearbyLocationModal
            key={`${activePickerDraft.resetGen}:${activePickerDraft.consentGen}:${activePickerDraft.source}`}
            currentLat={activePickerDraft.seedLat}
            currentLon={activePickerDraft.seedLon}
            initialFromGps={activePickerDraft.source === 'gps'}
            onSelect={(lat, lon, isManualPick) =>
              setOverrideLocation({
                lat,
                lon,
                resetGen: activePickerDraft.resetGen,
                consentGen: activePickerDraft.consentGen,
                source: isManualPick ? 'manual' : 'gps',
                ...(isManualPick
                  ? {}
                  : {
                      origin: activePickerDraft.origin,
                      consentRev: activePickerDraft.consentRev,
                      grantId: activePickerDraft.grantId,
                    }),
              })
            }
            onClose={() => setLocationPickerDraft(null)}
          />
        )}
      </div>
    )
  }

  // ── Done phase — split layout (map on top, list below) ──────────────────────
  if (phase === 'done' && effectiveLocation !== null) {
    return (
      <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
        {headerBar}

        <div className="flex-1 flex flex-col overflow-hidden min-h-0">

          {/* Map — top 45% */}
          <div className="shrink-0 border-b border-surface-muted" style={{ height: '45%' }}>
            <NearbyMapView
              stops={allStops}
              userLat={effectiveLocation[0]}
              userLon={effectiveLocation[1]}
              selectedCode={selectedCode}
              onSelect={handleMapSelect}
            />
          </div>

          {/* List — remaining 55%, scrollable */}
          <PullToRefresh
            innerRef={listRef}
            onScroll={handleListScroll}
            onRefresh={async () => {
              await refetchWithCurrentLocation()
              await new Promise(r => setTimeout(r, 600))
            }}
          >
            {prefs.gpsConsent === 'denied' && !isGpsLocation && (
              <div className="bg-surface-muted border-b border-surface-border py-1.5 px-4 text-center">
                <span
                  className="text-[10px] font-bold tracking-wider uppercase"
                  style={{ color: 'var(--color-warning)' }}
                >
                  {t('nearby.mockLocationError', { defaultValue: 'Konum izni reddedildi · Mock konum' })}
                </span>
              </div>
            )}

            {allStops.length === 0 && (
              <p className="text-center text-text-muted py-12 text-sm">{t('nearby.noStopsFound', { defaultValue: 'Yakında durak bulunamadı' })}</p>
            )}

            {allStops.map((stop) => {
              const isSel = stop.stop_code === selectedCode
              const isCompact = prefs.arrivalListDensity === 'compact'
              return (
                <div
                  key={stop.stop_code}
                  ref={(el) => {
                    if (el) itemRefs.current.set(stop.stop_code, el)
                    else itemRefs.current.delete(stop.stop_code)
                  }}
                >
                  <Link
                    to={`/stops/${stop.stop_code}`}
                    data-compact={isCompact || undefined}
                    data-selected={isSel ? 'true' : 'false'}
                    aria-current={isSel ? 'true' : undefined}
                    style={
                      isSel
                        ? {
                            backgroundColor: 'var(--color-selected-stop-bg)',
                            borderBottomColor: 'var(--color-selected-stop-border)',
                            borderLeftColor: 'var(--color-selected-stop-border)',
                          }
                        : undefined
                    }
                    className={`flex items-center border-b transition-colors ${
                      isCompact ? 'gap-2 px-3 py-2' : 'gap-3 px-4 py-3.5'
                    } ${
                      isSel
                        ? 'border-l-4'
                        : 'border-surface-muted active:bg-surface-muted/50'
                    }`}
                    onClick={() => {
                      // List click: do NOT set isProgrammaticScrollRef —
                      // no auto-scroll needed and the handler should stay unblocked.
                      setSelectedCode(stop.stop_code)
                    }}
                  >
                    {/* In compact mode replace distance badge with inline direction to save vertical space */}
                    {!isCompact && (
                      <div className={`shrink-0 text-xs font-bold px-2.5 py-1.5 rounded-xl min-w-[58px] text-center ${
                        stop.distance_m < 200
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : stop.distance_m < 500
                          ? 'bg-amber-500/20 text-amber-400'
                          : 'bg-surface-muted text-text-secondary'
                      }`}>
                        {distanceLabel(stop.distance_m)}
                      </div>
                    )}

                    {/* Stop info */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        {isSel && (
                          <span
                            aria-hidden="true"
                            className="inline-block w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: 'var(--color-selected-stop)' }}
                          />
                        )}
                        <p className={`${isCompact ? 'text-xs' : 'text-sm'} font-semibold truncate flex-1 ${isSel ? 'text-[var(--color-selected-stop)]' : 'text-text-primary'}`}>
                          {stop.stop_name}
                        </p>
                        {isCompact && (
                          stop.direction ? (
                            <span
                              data-testid="nearby-compact-direction"
                              className="text-[10px] text-text-muted bg-surface-muted px-1.5 py-0.5 rounded-full shrink-0 max-w-[45%] truncate"
                            >
                              &#8594;&nbsp;{stop.direction}
                            </span>
                          ) : (
                            <span className="text-[10px] text-text-muted bg-surface-muted px-1.5 py-0.5 rounded-full shrink-0">
                              {distanceLabel(stop.distance_m)}
                            </span>
                          )
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        <span className="text-[10px] text-text-muted font-mono">#{stop.stop_code}</span>
                        {!isCompact && stop.direction && (
                          <span className="text-[10px] text-text-muted">&#8594;&nbsp;{stop.direction}</span>
                        )}
                        {stop.routes.slice(0, 5).map((r) => (
                          <span
                            key={r}
                            className="text-[10px] bg-brand-900/60 text-brand-300 px-1 py-0.5 rounded"
                          >
                            {r}
                          </span>
                        ))}
                        {stop.routes.length > 5 && (
                          <span className="text-[10px] text-text-muted">+{stop.routes.length - 5}</span>
                        )}
                      </div>
                    </div>

                    <svg
                      className={`w-4 h-4 shrink-0 ${isSel ? 'text-orange-400' : 'text-text-muted'}`}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                    </svg>
                  </Link>
                </div>
              )
            })}

            {/* Spacer for bottom tab bar */}
            <div className="h-14" aria-hidden="true" />
          </PullToRefresh>
        </div>

        {activePickerDraft && (
          <NearbyLocationModal
            key={`${activePickerDraft.resetGen}:${activePickerDraft.consentGen}:${activePickerDraft.source}`}
            currentLat={activePickerDraft.seedLat}
            currentLon={activePickerDraft.seedLon}
            initialFromGps={activePickerDraft.source === 'gps'}
            onSelect={(lat, lon, isManualPick) =>
              setOverrideLocation({
                lat,
                lon,
                resetGen: activePickerDraft.resetGen,
                consentGen: activePickerDraft.consentGen,
                source: isManualPick ? 'manual' : 'gps',
                ...(isManualPick
                  ? {}
                  : {
                      origin: activePickerDraft.origin,
                      consentRev: activePickerDraft.consentRev,
                      grantId: activePickerDraft.grantId,
                    }),
              })
            }
            onClose={() => setLocationPickerDraft(null)}
          />
        )}
      </div>
    )
  }

  // ── Error phase ────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col flex-1 min-h-0">
      {headerBar}

      <div className="flex-1 max-w-2xl w-full mx-auto px-4 pb-6 pt-4">
        {phase === 'error' && (
          <div className="flex flex-col items-center py-16 gap-4">
            <div
              role="alert"
              className="bg-red-50 border border-red-200 text-red-800 dark:bg-red-950/60 dark:border-red-800/60 dark:text-red-200 rounded-xl px-5 py-4 text-sm font-medium w-full text-center"
            >
              {errorMsg || t('nearby.stopsFailed', { defaultValue: 'Duraklar yüklenemedi. Lütfen tekrar deneyin.' })}
            </div>
            <div className="flex gap-2">
              <button onClick={() => { void refetchWithCurrentLocation() }} className="btn-primary">
                {t('common.retry', { defaultValue: 'Tekrar Dene' })}
              </button>
            </div>
          </div>
        )}
      </div>

      {activePickerDraft && (
        <NearbyLocationModal
          key={`${activePickerDraft.resetGen}:${activePickerDraft.consentGen}:${activePickerDraft.source}`}
          currentLat={activePickerDraft.seedLat}
          currentLon={activePickerDraft.seedLon}
          initialFromGps={activePickerDraft.source === 'gps'}
          onSelect={(lat, lon, isManualPick) =>
            setOverrideLocation({
              lat,
              lon,
              resetGen: activePickerDraft.resetGen,
              consentGen: activePickerDraft.consentGen,
              source: isManualPick ? 'manual' : 'gps',
              ...(isManualPick
                ? {}
                : { origin: activePickerDraft.origin, consentRev: activePickerDraft.consentRev }),
            })
          }
          onClose={() => setLocationPickerDraft(null)}
        />
      )}
    </div>
  )
}
