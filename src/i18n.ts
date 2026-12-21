import i18n, { type BackendModule } from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import tr from '../public/locales/tr.json'

const lazyLocaleBackend: BackendModule = {
  type: 'backend',
  init() {},
  read(language, _namespace, callback) {
    if (language === 'tr') {
      callback(null, tr)
      return
    }
    if (language === 'en') {
      import('../public/locales/en.json')
        .then((mod) => callback(null, mod.default))
        .catch((err) => callback(err as Error, null))
      return
    }
    if (language === 'ku') {
      import('../public/locales/ku.json')
        .then((mod) => callback(null, mod.default))
        .catch((err) => callback(err as Error, null))
      return
    }
    callback(null, tr)
  },
}

if (!i18n.isInitialized) {
  void i18n
    .use(lazyLocaleBackend)
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
      resources: {
        tr: { translation: tr },
      },
      partialBundledLanguages: true,
      supportedLngs: ['tr', 'en', 'ku'],
      fallbackLng: 'tr',
      detection: {
        order: ['localStorage', 'navigator'],
        // Only explicit user selections are persisted. Embed language overrides are transient.
        caches: [],
        lookupLocalStorage: 'iett-pwa-lang',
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

export function selectLanguage(language: string) {
  try { localStorage.setItem('iett-pwa-lang', language) } catch { /* storage blocked */ }
  void i18n.changeLanguage(language)
}

export default i18n
