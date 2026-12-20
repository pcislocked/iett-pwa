import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import tr from '../public/locales/tr.json'
import en from '../public/locales/en.json'
import ku from '../public/locales/ku.json'

const LANG_STORAGE_KEY = 'iett-pwa-lang'

if (!i18n.isInitialized) {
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
        caches: ['localStorage'],
        lookupLocalStorage: LANG_STORAGE_KEY,
      },
      interpolation: {
        escapeValue: false, // React escapes by default
      },
      debug: Boolean(import.meta.env.DEV && !(typeof process !== 'undefined' && process.env?.VITEST)),
    })
}

i18n.on('languageChanged', (lng) => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lng
  }
})

/**
 * Temporarily switch UI language for embed/kiosk URL overrides (`?lang=...`)
 * without persisting the override into `localStorage`. Returns a cleanup
 * function that restores the previous language and storage state on exit.
 */
export function applySessionLanguageOverride(lang: 'tr' | 'en' | 'ku'): () => void {
  const prevLang = i18n.language || 'tr'
  let prevSaved: string | null = null
  try {
    prevSaved = localStorage.getItem(LANG_STORAGE_KEY)
  } catch {
    // Ignore storage access errors in restricted contexts
  }

  const restoreStorage = () => {
    try {
      if (prevSaved !== null) {
        localStorage.setItem(LANG_STORAGE_KEY, prevSaved)
      } else {
        localStorage.removeItem(LANG_STORAGE_KEY)
      }
    } catch {
      // Ignore storage access errors
    }
  }

  if (i18n.language !== lang) {
    void i18n.changeLanguage(lang).finally(restoreStorage)
    restoreStorage()
  }

  return () => {
    if (i18n.language !== prevLang) {
      void i18n.changeLanguage(prevLang).finally(restoreStorage)
    }
    restoreStorage()
  }
}

export default i18n
