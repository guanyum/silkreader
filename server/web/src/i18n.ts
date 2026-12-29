import { defaultPostCategories } from '../../shared/post-categories.ts'
import {
  isLanguageSettings, languageDirection, legacyLanguages, preferredLanguage,
  type Language, type LanguageSettings,
} from '../../shared/languages.ts'

type Messages = Record<string, string>
let settings = legacyLanguages
let messages: Messages = {}
const listeners = new Set<() => void>()

export const languageSettings = () => settings
export const translationLanguage = () => settings.translationLanguage
export const locale = () => settings.interfaceLanguage === 'zh' ? 'zh-CN' : settings.interfaceLanguage
export function subscribeLanguages(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function initialLanguages(stored: unknown, firstStep: boolean, preferences: readonly string[]) {
  if (isLanguageSettings(stored)) return stored
  if (!firstStep) return legacyLanguages
  const lang = preferredLanguage(preferences)
  return { interfaceLanguage: lang, translationLanguage: lang }
}

export function languageLabel(lang: Language, displayIn: Language = settings.interfaceLanguage) {
  if (displayIn === 'zh' && lang === 'zh') return '中文'
  return new Intl.DisplayNames([displayIn], { type: 'language' }).of(lang) || lang
}

// The Chinese source string is the key. Only UI copy is looked up, never post text or user input.
export function t(key: string, args?: Record<string, string | number>): string {
  const value = Object.hasOwn(messages, key) ? messages[key] : key
  return args ? value.replace(/\{(\w+)\}/g, (token, name) =>
    Object.hasOwn(args, name) ? String(args[name]) : token) : value
}

export async function activateLanguages(pair: LanguageSettings, persist = false) {
  return applyLanguages(pair, persist ? async () => {
    const res = await fetch('/api/onboarding', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(pair), signal: AbortSignal.timeout(12000),
    })
    const response = await res.json()
    if (!res.ok) throw Error(response.error || '无法保存语言设置')
    if (!isLanguageSettings(response) || response.interfaceLanguage !== pair.interfaceLanguage ||
        response.translationLanguage !== pair.translationLanguage) throw Error('无法保存语言设置')
  } : undefined)
}

export async function applyLanguages(pair: LanguageSettings, beforeApply?: () => Promise<void>) {
  const lang = pair.interfaceLanguage
  const next = lang === settings.interfaceLanguage ? messages : lang === 'zh' ? {} :
    (await import(`./locales/${lang}.json`, { with: { type: 'json' } })).default as Messages
  if (beforeApply) await beforeApply()
  settings = pair
  messages = next
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale()
    document.documentElement.dir = languageDirection(lang)
    document.querySelector('meta[name="description"]')?.setAttribute('content', t('个人信息时间线与采集管理'))
  }
  listeners.forEach(listener => listener())
}

// Category ids also serve as stored filters. Localize built-in names only at display time.
const builtInCategories = new Set<string>([...defaultPostCategories, '全部', '待分类'])
export function categoryLabel(name: string) {
  return builtInCategories.has(name) ? t(name) : name
}
