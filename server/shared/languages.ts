// BCP 47 identifiers are persisted. The English names are for model instructions.
// Each locale has one matching, lazily loaded file in web/src/locales.
export const languageNames = {
  zh: 'Simplified Chinese',
  en: 'English',
  fr: 'French',
  es: 'Spanish',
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

export function preferredLanguage(preferences: readonly string[]): Language {
  for (const tag of preferences) {
    const normalized = tag.toLowerCase().replaceAll('_', '-')
    if (isLanguage(normalized)) return normalized
    const base = normalized.split('-')[0]
    if (isLanguage(base)) return base
  }
  return 'en'
}
