import { useState, useCallback, useEffect, useRef } from 'react'
import {
  subscribeAppReset,
  subscribeStorageChange,
  triggerAppResetSync,
} from '@/utils/appResetBus'
import {
  getPersistedPrefsKeyState,
  reconcileRemoteResetState,
} from '@/hooks/useUserPrefs'

export interface FavoriteStop {
  kind: 'stop'
  dcode: string
  name: string
}

export interface FavoriteRoute {
  kind: 'route'
  hat_kodu: string
  name: string
}

export type Favorite = FavoriteStop | FavoriteRoute

const KEY = 'iett_favorites'

function isValidFavorite(item: unknown): item is Favorite {
  if (!item || typeof item !== 'object') return false
  const rec = item as Record<string, unknown>
  if (rec.kind === 'stop') {
    return typeof rec.dcode === 'string' && rec.dcode.length > 0 && typeof rec.name === 'string'
  }
  if (rec.kind === 'route') {
    return typeof rec.hat_kodu === 'string' && rec.hat_kodu.length > 0 && typeof rec.name === 'string'
  }
  return false
}

type FavoritesReadResult =
  | { status: 'missing'; favorites: Favorite[] }
  | { status: 'ok'; favorites: Favorite[] }
  | { status: 'error' }

function loadStrict(): FavoritesReadResult {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    return { status: 'error' }
  }
  if (raw === null) return { status: 'missing', favorites: [] }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { status: 'error' }
    // Reject any array containing malformed elements during read-modify-write paths
    // so partially corrupt items are never silently discarded on mutation.
    if (!parsed.every(isValidFavorite)) return { status: 'error' }
    return { status: 'ok', favorites: parsed }
  } catch {
    return { status: 'error' }
  }
}

function loadForDisplay(): Favorite[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw === null) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isValidFavorite) : []
  } catch {
    return []
  }
}

function save(favs: Favorite[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(favs))
    return true
  } catch (e) {
    console.warn('Failed to save favorites to localStorage', e)
    return false
  }
}

function sameItem(a: Favorite, b: Favorite): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'stop' && b.kind === 'stop') return a.dcode === b.dcode
  if (a.kind === 'route' && b.kind === 'route') return a.hat_kodu === b.hat_kodu
  return false
}

interface FavoritesBroadcast {
  favorites: Favorite[]
  hasPersistedKey: boolean
}

const favoritesListeners = new Set<(payload: FavoritesBroadcast) => void>()
let activeFavKeyKnown = false

function broadcastFavorites(favs: Favorite[], hasPersistedKey: boolean) {
  activeFavKeyKnown = hasPersistedKey
  const payload: FavoritesBroadcast = { favorites: favs, hasPersistedKey }
  favoritesListeners.forEach((listener) => {
    try {
      listener(payload)
    } catch {
      // ignore
    }
  })
}

export function useFavorites() {
  const [favorites, setFavorites] = useState<Favorite[]>(loadForDisplay)
  const favoritesRef = useRef<Favorite[]>(favorites)
  const hadStoredFavKeyRef = useRef<boolean>(false)
  const hadPrefsKeyRef = useRef<boolean>(false)

  useEffect(() => {
    favoritesRef.current = favorites
  }, [favorites])

  useEffect(() => {
    const res = loadStrict()
    if (res.status !== 'error') {
      const hasKey = res.status === 'ok'
      hadStoredFavKeyRef.current = hasKey || activeFavKeyKnown
      if (hadStoredFavKeyRef.current) {
        activeFavKeyKnown = true
      }
    }
    if (getPersistedPrefsKeyState() === 'present') {
      hadPrefsKeyRef.current = true
    }
  }, [])

  useEffect(() => {
    const sync = (payload: FavoritesBroadcast) => {
      favoritesRef.current = payload.favorites
      hadStoredFavKeyRef.current = payload.hasPersistedKey
      setFavorites(payload.favorites)
    }
    favoritesListeners.add(sync)

    const unsubStorage = subscribeStorageChange((e) => {
      if (e.key === null || e.key === KEY) {
        // Reconcile against live storage so delayed/superseded StorageEvents never overwrite newer writes
        const live = loadStrict()
        if (live.status === 'error') return
        const hasKey = live.status === 'ok'
        sync({ favorites: live.favorites, hasPersistedKey: hasKey })
        activeFavKeyKnown = hasKey
      }
      if (e.key === 'iett-prefs' && e.newValue !== null) {
        hadPrefsKeyRef.current = true
      }
    })

    const unsubReset = subscribeAppReset(() => {
      hadPrefsKeyRef.current = false
      activeFavKeyKnown = false
      sync({ favorites: [], hasPersistedKey: false })
    })

    const onFavoritesSync = () => {
      const live = loadStrict()
      if (live.status === 'error') return
      const hasKey = live.status === 'ok'
      const prefsKeyState = getPersistedPrefsKeyState()
      if (prefsKeyState !== 'error') {
        hadPrefsKeyRef.current = prefsKeyState === 'present'
      }
      activeFavKeyKnown = hasKey
      sync({ favorites: live.favorites, hasPersistedKey: hasKey })
    }
    window.addEventListener('iett:favorites-sync', onFavoritesSync)

    return () => {
      favoritesListeners.delete(sync)
      unsubStorage()
      unsubReset()
      window.removeEventListener('iett:favorites-sync', onFavoritesSync)
      if (favoritesListeners.size === 0) {
        activeFavKeyKnown = false
      }
    }
  }, [])

  const toggle = useCallback((item: Favorite) => {
    // Detect confirmed cross-tab factory reset before mutating favorites;
    // abort without triggering false reset if storage reads fail.
    const remoteState = reconcileRemoteResetState()
    if (remoteState === 'reset') {
      hadStoredFavKeyRef.current = false
      hadPrefsKeyRef.current = false
      activeFavKeyKnown = false
      return
    }
    if (remoteState === 'error') {
      return
    }
    const prefsKeyState = getPersistedPrefsKeyState()
    if (prefsKeyState === 'error') {
      return
    }
    if (hadPrefsKeyRef.current && prefsKeyState === 'missing') {
      hadStoredFavKeyRef.current = false
      hadPrefsKeyRef.current = false
      activeFavKeyKnown = false
      triggerAppResetSync()
      return
    }
    if (prefsKeyState === 'present') {
      hadPrefsKeyRef.current = true
    }

    const live = loadStrict()
    // Never overwrite existing favorites if storage cannot be read reliably or contains invalid data
    if (live.status === 'error') {
      return
    }
    const hasKey = live.status === 'ok'
    const wasFavoritedInUi = favoritesRef.current.some((f) => sameItem(f, item))

    // If another tab deleted favorites before StorageEvent arrived and user clicked to remove,
    // reconcile to empty without recreating the deleted key.
    if (!hasKey && (hadStoredFavKeyRef.current || activeFavKeyKnown) && wasFavoritedInUi) {
      hadStoredFavKeyRef.current = false
      activeFavKeyKnown = false
      favoritesRef.current = []
      setFavorites([])
      broadcastFavorites([], false)
      return
    }

    const livePrev = live.favorites
    const next = wasFavoritedInUi
      ? livePrev.filter((f) => !sameItem(f, item))
      : livePrev.some((f) => sameItem(f, item))
        ? livePrev
        : [...livePrev, item]

    const ok = save(next)
    const hasPersistedKey = ok || hasKey
    hadStoredFavKeyRef.current = hasPersistedKey
    favoritesRef.current = next
    setFavorites(next)
    broadcastFavorites(next, hasPersistedKey)
  }, [])

  const isFavorite = useCallback(
    (item: Favorite) => favorites.some((f) => sameItem(f, item)),
    [favorites],
  )

  const reorder = useCallback((newFavorites: Favorite[]) => {
    const remoteState = reconcileRemoteResetState()
    if (remoteState === 'reset') {
      hadStoredFavKeyRef.current = false
      hadPrefsKeyRef.current = false
      activeFavKeyKnown = false
      return
    }
    if (remoteState === 'error') {
      return
    }
    const prefsKeyState = getPersistedPrefsKeyState()
    if (prefsKeyState === 'error') {
      return
    }
    if (hadPrefsKeyRef.current && prefsKeyState === 'missing') {
      hadStoredFavKeyRef.current = false
      hadPrefsKeyRef.current = false
      activeFavKeyKnown = false
      triggerAppResetSync()
      return
    }

    const live = loadStrict()
    if (live.status === 'error') {
      return
    }
    const hasKey = live.status === 'ok'
    if (!hasKey && (hadStoredFavKeyRef.current || activeFavKeyKnown)) {
      hadStoredFavKeyRef.current = false
      activeFavKeyKnown = false
      favoritesRef.current = []
      setFavorites([])
      broadcastFavorites([], false)
      return
    }

    // Reorder strictly against live persisted items so deleted entries are never resurrected
    const livePrev = live.favorites
    const orderedExisting = newFavorites.filter((nf) => livePrev.some((lf) => sameItem(lf, nf)))
    const newlyAddedRemotely = livePrev.filter(
      (lf) => !orderedExisting.some((of) => sameItem(of, lf)),
    )
    const next = [...orderedExisting, ...newlyAddedRemotely]

    const ok = save(next)
    const hasPersistedKey = ok || hasKey
    hadStoredFavKeyRef.current = hasPersistedKey
    favoritesRef.current = next
    setFavorites(next)
    broadcastFavorites(next, hasPersistedKey)
  }, [])

  return { favorites, toggle, isFavorite, reorder }
}
