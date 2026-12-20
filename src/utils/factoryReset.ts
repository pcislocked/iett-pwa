/**
 * Factory Reset ("Tümünü Sıfırla") helper for iett-pwa.
 * Clears app localStorage keys, sessionStorage keys, and runtime Cache Storage entries.
 */

const APP_KEYS = new Set([
  'iett-prefs', 'iett_favorites', 'iett_recent', 'iett_settings', 'iett-pwa-settings',
  'iett-pwa-theme', 'iett-pwa-lang', 'map-satellite', 'iett_satellite', 'iett-install-dismissed',
  'iett_dismissed_pwa_announcements', 'iett_seen_single_pwa_announcements',
  'iett_orientation_guard_dismissed', 'iett:last-seen-version', 'iett:previous-version',
  'iett:update-reloaded-version', 'iett:update-reloaded-timestamp', 'iett:chunk-reload-attempted',
  'iett:github-releases-cache',
])

/** Preserve unrelated storage and the service worker's offline application shell. */
export async function performFactoryReset(): Promise<void> {
  let failed = false
  for (const kind of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = window[kind]
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i)
        if (key && (APP_KEYS.has(key) || (kind === 'sessionStorage' && key.startsWith('arac-session-')))) {
          try { storage.removeItem(key) } catch { failed = true }
        }
      }
    } catch { failed = true }
  }
  if ('caches' in window) {
    try {
      for (const name of await window.caches.keys()) {
        if (name === 'iett-api' || /^map-tiles(-v\d+)?$/.test(name)) {
          try { await window.caches.delete(name) } catch { failed = true }
        }
      }
    } catch { failed = true }
  }
  if (failed) throw new Error('Incomplete factory reset')
}
