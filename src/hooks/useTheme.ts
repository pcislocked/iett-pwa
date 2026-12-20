import { useState, useEffect, useCallback } from 'react'

export type Theme = 'dark' | 'amoled' | 'light'
const STORAGE_KEY = 'iett-pwa-theme'

const listeners = new Set<(t: Theme) => void>()
let sessionThemeOverride: Theme | null = null

function applyThemeToDom(theme: Theme): void {
  if (typeof document === 'undefined') return
  document.documentElement.setAttribute('data-theme', theme)
  if (theme === 'light') {
    document.documentElement.classList.remove('dark')
  } else {
    document.documentElement.classList.add('dark')
  }
}

export function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'dark' || saved === 'amoled' || saved === 'light') return saved
  } catch { /* storage blocked */ }
  if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) return 'light'
  return 'amoled'
}

export function getEffectiveTheme(): Theme {
  return sessionThemeOverride ?? getInitialTheme()
}

export function applyTheme(theme: Theme): void {
  try { localStorage.setItem(STORAGE_KEY, theme) } catch { /* storage blocked */ }
  const effective = sessionThemeOverride ?? theme
  applyThemeToDom(effective)
  listeners.forEach(l => l(effective))
}

/**
 * Temporarily override the active theme for embed/kiosk sessions (?theme=...)
 * without persisting to localStorage. Syncs both `data-theme`, `.dark` class,
 * and `useTheme()` subscribers (including map tiles). Restores the latest
 * stored theme on cleanup so concurrent changes from other tabs are preserved.
 */
export function applySessionThemeOverride(theme: Theme): () => void {
  sessionThemeOverride = theme
  applyThemeToDom(theme)
  listeners.forEach(l => l(theme))

  return () => {
    if (sessionThemeOverride === theme) {
      sessionThemeOverride = null
      const restored = getInitialTheme()
      applyThemeToDom(restored)
      listeners.forEach(l => l(restored))
    }
  }
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(getEffectiveTheme)

  useEffect(() => {
    const effective = sessionThemeOverride ?? theme
    applyThemeToDom(effective)
  }, [theme])

  useEffect(() => {
    const onChange = (t: Theme) => setThemeState(t)
    listeners.add(onChange)

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const stored: Theme =
          e.newValue === 'dark' || e.newValue === 'amoled' || e.newValue === 'light'
            ? e.newValue
            : getInitialTheme()
        const effective = sessionThemeOverride ?? stored
        setThemeState(effective)
        applyThemeToDom(effective)
      } else if (e.key === null) {
        const effective = getEffectiveTheme()
        setThemeState(effective)
        applyThemeToDom(effective)
      }
    }
    window.addEventListener('storage', onStorage)

    return () => {
      listeners.delete(onChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const setTheme = useCallback((t: Theme) => {
    applyTheme(t)
  }, [])

  return { theme: sessionThemeOverride ?? theme, setTheme }
}
