import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './en.json'
import km from './km.json'

export const LANGUAGES = ['en', 'km'] as const
export type Language = (typeof LANGUAGES)[number]

const STORAGE_KEY = 'kiri.lang'

function storedLanguage(): Language {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    if (value === 'en' || value === 'km') return value
  } catch {
    // storage unavailable: fall through to the default
  }
  return 'en'
}

function applyLanguage(language: string): void {
  document.documentElement.lang = language
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, km: { translation: km } },
  lng: storedLanguage(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
})

applyLanguage(i18n.language)
i18n.on('languageChanged', applyLanguage)

export function setLanguage(language: Language): void {
  try {
    localStorage.setItem(STORAGE_KEY, language)
  } catch {
    // ignore: the choice just will not survive a reload
  }
  void i18n.changeLanguage(language)
}

export default i18n
