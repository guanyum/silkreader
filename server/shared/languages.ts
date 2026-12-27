// BCP 47 identifiers are persisted. The English names are for model instructions.
// Each locale has one matching, lazily loaded file in web/src/locales.
export const languageNames = {
  en: 'English',
  zh: 'Simplified Chinese',
  ja: 'Japanese',
  es: 'Spanish',
  ar: 'Arabic',
  pt: 'Portuguese',
  hi: 'Hindi',
  id: 'Indonesian',
  vi: 'Vietnamese',
  th: 'Thai',
  ko: 'Korean',
  tr: 'Turkish',
  fa: 'Persian',
  fr: 'French',
  de: 'German',
} as const
export type Language = keyof typeof languageNames
export const languages = Object.keys(languageNames) as Language[]
export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.hasOwn(languageNames, value)
}
export type LanguageSettings = { interfaceLanguage: Language; translationLanguage: Language }
export const legacyLanguages: LanguageSettings = { interfaceLanguage: 'zh', translationLanguage: 'zh' }
export function isLanguageSettings(value: unknown): value is LanguageSettings {
  if (!value || typeof value !== 'object') return false
  const pair = value as Partial<LanguageSettings>
  return isLanguage(pair.interfaceLanguage) && isLanguage(pair.translationLanguage)
}

// Older browsers and X still use the deprecated code "in" for Indonesian.
export function baseLanguage(tag: string) {
  const base = tag.trim().toLowerCase().split(/[-_]/, 1)[0]
  return base === 'in' ? 'id' : base
}

export function languageDirection(lang: Language) {
  return lang === 'ar' || lang === 'fa' ? 'rtl' : 'ltr'
}

export function preferredLanguage(preferences: readonly string[]): Language {
  for (const tag of preferences) {
    const base = baseLanguage(tag)
    if (isLanguage(base)) return base
  }
  return 'en'
}
