import { db } from './db.js'
import { isLanguageSettings, legacyLanguages, type Language, type LanguageSettings } from '../shared/languages.js'

export function savedLanguages(): LanguageSettings | undefined {
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key='languages'").get()
  if (!row) return
  const data: unknown = JSON.parse(String(row.value_json))
  if (isLanguageSettings(data)) return data
}

export function getTranslationLanguage(): Language {
  return (savedLanguages() ?? legacyLanguages).translationLanguage
}

export function saveLanguages({ interfaceLanguage, translationLanguage }: LanguageSettings) {
  const pair = { interfaceLanguage, translationLanguage }
  db.prepare(`INSERT INTO app_settings(key,value_json,updated_at) VALUES('languages',?,?)
    ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`)
    .run(JSON.stringify(pair), new Date().toISOString())
  return pair
}
