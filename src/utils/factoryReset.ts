/**
 * Factory Reset ("Tümünü Sıfırla") helper for iett-pwa.
 * Clears app localStorage keys, sessionStorage keys, and runtime Cache Storage entries.
 */

const EXACT_STORAGE_KEYS = [
  'iett-prefs',
  'iett_favorites',
  'iett_recent',
  'iett-pwa-settings',
  'iett-pwa-theme',
  'iett-pwa-lang',
  'map-satellite',
  'iett_satellite',
]

const PREFIX_STORAGE_KEYS = ['iett-', 'iett_']

export async function performFactoryReset(): Promise<void> {
  if (typeof localStorage !== 'undefined') {
    try {
      const toRemove = new Set<string>(EXACT_STORAGE_KEYS)
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (key && PREFIX_STORAGE_KEYS.some((p) => key.startsWith(p))) {
          toRemove.add(key)
        }
      }
      for (const key of toRemove) {
        localStorage.removeItem(key)
      }
    } catch { /* ignore storage errors */ }
  }

  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.clear()
    } catch { /* ignore */ }
  }

  if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
    try {
      const names = await caches.keys()
      await Promise.all(
        names
          .filter((name) => name.includes('iett') || name.includes('map-tiles'))
          .map((name) => caches.delete(name)),
      )
    } catch { /* ignore cache errors */ }
  }
}
