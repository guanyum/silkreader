import { useState } from 'react'
import { languageDirection, languages, type Language, type LanguageSettings } from '../../../shared/languages'
import { activateLanguages, languageLabel, languageSettings, t } from '../i18n'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from './ui/alert-dialog'
import { Button } from './ui/button'

export function LanguageSettingsPanel({ onPending }: { onPending?: (pending: boolean) => void }) {
  const current = languageSettings()
  const [pending, setPending] = useState<Language>()
  const [draft, setDraft] = useState<LanguageSettings>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  async function save(pair: LanguageSettings) {
    onPending?.(true)
    setPending(undefined)
    setDraft(pair)
    setSaving(true)
    setError('')
    try {
      await activateLanguages(pair, true)
      setDraft(undefined)
      onPending?.(false)
    } catch (e) {
      setError(e instanceof Error && e.name === 'Error' ? t(e.message) : t('无法保存语言设置'))
    } finally {
      setSaving(false)
    }
  }
  function cancel() {
    setError('')
    setDraft(undefined)
    setPending(undefined)
    onPending?.(false)
  }
  function select(key: keyof LanguageSettings, label: string) {
    const pair = draft || current
    return (
      <label className="flex items-center justify-between gap-2 px-4 py-3 text-sm font-medium">
        {label}
        <select className="min-w-0 max-w-[55%] rounded-xl bg-muted p-2 font-normal" disabled={saving || !!pending}
          value={key === 'interfaceLanguage' && pending ? pending : pair[key]}
          onChange={event => {
            const value = event.target.value as Language
            if (key === 'interfaceLanguage' && value !== pair.translationLanguage) {
              onPending?.(true)
              setPending(value)
            } else void save({ ...pair, [key]: value })
          }}>
          {languages.map(lang => <option key={lang} value={lang} lang={lang} dir={languageDirection(lang)}>
            {lang === 'zh' ? '简体中文' : languageLabel(lang, lang).replace(/^./u, c => c.toLocaleUpperCase(lang))}
          </option>)}
        </select>
      </label>
    )
  }
  return (
    <section className="mb-5 divide-y rounded-2xl border bg-card">
      {select('interfaceLanguage', t('页面语言'))}
      {select('translationLanguage', t('翻译目标语言'))}
      <AlertDialog open={!!pending} onOpenChange={open => { if (!open) cancel() }}>
        {pending && (
          <AlertDialogContent className="settings-ui w-[calc(100%-2rem)] data-[size=default]:sm:max-w-[420px] max-h-[90dvh] overflow-y-auto">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-balance">
                {t('也将翻译目标语言切换为{language}吗？', { language: languageLabel(pending) })}
              </AlertDialogTitle>
              <AlertDialogDescription>{t('已有译文不会自动更新。')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="sm:flex-wrap">
              <AlertDialogCancel variant="ghost">{t('取消')}</AlertDialogCancel>
              <AlertDialogAction variant="outline" onClick={() => void save({ ...(draft || current), interfaceLanguage: pending })}>
                {t('仅切换页面')}
              </AlertDialogAction>
              <AlertDialogAction onClick={() => void save({ interfaceLanguage: pending, translationLanguage: pending })}>
                {t('一起切换')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
      {!pending && error && draft ? (
        <div role="alert" className="p-3 text-sm text-destructive">
          {error}
          <Button variant="link" onClick={() => void save(draft)}>{t('重试')}</Button>
          <Button variant="ghost" onClick={cancel}>{t('取消')}</Button>
        </div>
      ) : null}
    </section>
  )
}
