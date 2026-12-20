import { useState, useCallback, useEffect, useRef } from 'react'
import { APP_RESET_CHANNEL, APP_RESET_EVENT } from '@/utils/nukeAppData'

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

function load(): Favorite[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isValidFavorite) : []
  } catch {
    return []
  }
}

function save(favs: Favorite[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(favs))
  } catch (e) {
    console.warn('Failed to save favorites to localStorage', e)
  }
}

function sameItem(a: Favorite, b: Favorite): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'stop' && b.kind === 'stop') return a.dcode === b.dcode
  if (a.kind === 'route' && b.kind === 'route') return a.hat_kodu === b.hat_kodu
  return false
}

const favoritesListeners = new Set<(favs: Favorite[]) => void>()

function broadcastFavorites(favs: Favorite[]) {
  favoritesListeners.forEach((listener) => {
    try {
      listener(favs)
    } catch {
      // ignore
    }
  })
}

export function useFavorites() {
  const [favorites, setFavorites] = useState<Favorite[]>(load)
  const favoritesRef = useRef<Favorite[]>(favorites)

  useEffect(() => {
    favoritesRef.current = favorites
  }, [favorites])

  useEffect(() => {
    const sync = (next: Favorite[]) => {
      favoritesRef.current = next
      setFavorites(next)
    }
    favoritesListeners.add(sync)

    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === KEY) {
        if (!e.newValue) {
          sync([])
        } else {
          try {
            const parsed: unknown = JSON.parse(e.newValue)
            sync(Array.isArray(parsed) ? parsed.filter(isValidFavorite) : [])
          } catch {
            sync([])
          }
        }
      }
    }

    const onAppReset = () => {
      sync([])
    }

    window.addEventListener('storage', onStorage)
    window.addEventListener(APP_RESET_EVENT, onAppReset)

    let channel: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(APP_RESET_CHANNEL)
        channel.onmessage = (ev) => {
          if (ev.data?.type === 'reset') {
            sync([])
          }
        }
      } catch {
        channel = null
      }
    }

    return () => {
      favoritesListeners.delete(sync)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(APP_RESET_EVENT, onAppReset)
      try {
        channel?.close()
      } catch {
        // ignore
      }
    }
  }, [])

  const toggle = useCallback((item: Favorite) => {
    const prev = favoritesRef.current
    const exists = prev.some((f) => sameItem(f, item))
    const next = exists ? prev.filter((f) => !sameItem(f, item)) : [...prev, item]
    favoritesRef.current = next
    setFavorites(next)
    save(next)
    broadcastFavorites(next)
  }, [])

  const isFavorite = useCallback(
    (item: Favorite) => favorites.some((f) => sameItem(f, item)),
    [favorites],
  )

  const reorder = useCallback((newFavorites: Favorite[]) => {
    favoritesRef.current = newFavorites
    setFavorites(newFavorites)
    save(newFavorites)
    broadcastFavorites(newFavorites)
  }, [])

  return { favorites, toggle, isFavorite, reorder }
}
