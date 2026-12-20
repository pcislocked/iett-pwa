import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import tr from '../public/locales/tr.json'
import en from '../public/locales/en.json'
import ku from '../public/locales/ku.json'

const LANG_STORAGE_KEY = 'iett-pwa-lang'
const SUPPORTED_LANGS = new Set(['tr', 'en', 'ku'])

let sessionOverrideDepth = 0
let suppressStoragePersist = false

function readStoredLanguage(): string | null {
  try {
    const raw = localStorage.getItem(LANG_STORAGE_KEY)?.trim().toLowerCase()
    return raw && SUPPORTED_LANGS.has(raw) ? raw : null
  } catch {
    return null
  }
}

if (!i18n.isInitialized) {
  suppressStoragePersist = true
  void i18n
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
      resources: {
        tr: { translation: tr },
        en: { translation: en },
        ku: { translation: ku },
      },
      supportedLngs: ['tr', 'en', 'ku'],
      fallbackLng: 'tr',
      detection: {
        order: ['localStorage', 'navigator'],
        // Persist manually in languageChanged listener so session-only overrides never touch localStorage
        caches: [],
        lookupLocalStorage: LANG_STORAGE_KEY,
      },
      interpolation: {
        escapeValue: false, // React escapes by default
      },
      debug: Boolean(import.meta.env.DEV && !(typeof process !== 'undefined' && process.env?.VITEST)),
    })
    .finally(() => {
      suppressStoragePersist = false
    })
}

i18n.on('languageChanged', (lng) => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lng
  }
  if (sessionOverrideDepth === 0 && !suppressStoragePersist && SUPPORTED_LANGS.has(lng)) {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lng)
    } catch {
      // Ignore storage access errors in restricted contexts
    }
  }
})

/**
 * Temporarily switch UI language for embed/kiosk URL overrides (`?lang=...`)
 * without ever writing to `localStorage`. On cleanup, reads the latest stored
 * language (preserving concurrent changes made in other tabs) without clobbering storage.
 */
export function applySessionLanguageOverride(lang: 'tr' | 'en' | 'ku'): () => void {
  const prevLang = i18n.language || 'tr'
  sessionOverrideDepth += 1

  if (i18n.language !== lang) {
    void i18n.changeLanguage(lang)
  }

  let cleaned = false
  return () => {
    if (cleaned) return
    cleaned = true
    sessionOverrideDepth = Math.max(0, sessionOverrideDepth - 1)
    if (sessionOverrideDepth === 0) {
      const targetLang = readStoredLanguage() ?? prevLang
      if (i18n.language !== targetLang) {
        suppressStoragePersist = true
        void i18n.changeLanguage(targetLang).finally(() => {
          suppressStoragePersist = false
        })
      }
    }
  }
}

export default i18n
