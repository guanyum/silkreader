import { activateLanguages, initialLanguages, t, categoryLabel } from '../i18n.ts'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, CircleCheck, LoaderCircle, RefreshCw } from 'lucide-react'
import type { SetupStatus } from '../../../shared/onboarding'
import { defaultPostCategories } from '../../../shared/post-categories'
import { modelName } from '@/lib/model-name'
import { Button } from './ui/button'
import type { SettingsPage, SettingsPanel } from './settings-panel'
import { SettingsContent } from './settings-loader'
import type { ChannelPage } from './youtube-sources-setting'

const steps = ['AI 模型', '分类', '数据源', '首次采集']
const titles = ['连接 AI 模型', '确认阅读分类', '订阅第一条来源', '开始首次采集']
const hints = [
  '验证时会发送一次简短的测试请求。通过后，五个场景会分别关联此模型，之后可在「设置 → AI 模型」逐项更换。',
  '可以使用推荐分类，也可以改名、排序或增删。之后仍可在设置中调整。',
  '添加并启动一个采集器，再启用至少一项订阅。只需配置你想读的平台。',
  '核对配置后再开始。至少有一项订阅检查成功就可以进入时间线，即使暂时没有新内容。',
]

async function request<T>(input?: object) {
  const res = await fetch('/api/onboarding', {
    cache: 'no-store',
    signal: AbortSignal.timeout(input ? 90000 : 12000),
    ...(input && {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  })
  const data = await res.json()
  if (!res.ok) throw Error(data.error || t('请求未完成，请重试'))
  return data as T
}

function SourceSetup({ Panel }: { Panel: typeof SettingsPanel }) {
  const [page, setPage] = useState<SettingsPage>(null)
  const [youtube, setYoutube] = useState<ChannelPage>(null)
  const [podcast, setPodcast] = useState<ChannelPage>(null)
  return (
    <Panel
      setupOnly
      page={page}
      onPage={setPage}
      youtubePage={youtube}
      onYouTubePage={setYoutube}
      podcastPage={podcast}
      onPodcastPage={setPodcast}
    />
  )
}

export function Initialization({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SetupStatus>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [reset, setReset] = useState(false)
  const revision = useRef(0)
  const step = status?.required ? status.step : 0
  const running = !!status?.required && status.capture?.state === 'running'

  async function reload() {
    const id = ++revision.current
    try {
      const current = await request<SetupStatus>()
      if (revision.current === id) {
        if (typeof current.required !== 'boolean') throw Error()
        if (!status) {
          const initial = initialLanguages(current.languages, current.required && current.step === 1, navigator.languages)
          await activateLanguages(initial)
          if (revision.current !== id) return
        }
        setStatus(current)
        setError('')
      }
    } catch {
      if (revision.current === id) setError(t('暂时无法读取初始化进度，请检查网络后重试。'))
    }
  }
  useEffect(() => {
    void reload()
    return () => {
      revision.current++
    }
  }, [])
  useEffect(() => {
    window.scrollTo(0, 0)
    setReset(false)
  }, [step])
  useEffect(() => {
    if (busy || !(step === 3 || running)) return
    const timer = window.setInterval(
      () => {
        if (!document.hidden) void reload()
      },
      running ? 2000 : 4000,
    )
    return () => window.clearInterval(timer)
  }, [step, running, busy])

  if (status && !status.required) return children
  if (!status)
    return (
      <main className="grid min-h-dvh place-content-center justify-items-center gap-4 px-6 text-center text-sm text-muted-foreground">
        {error ? (
          <>
            <p role="alert">{t(error)}</p>
            <Button variant="outline" onClick={() => void reload()}>
              {t('重新连接')}
            </Button>
          </>
        ) : (
          <LoaderCircle aria-label={t('正在打开 Silk')} className="animate-spin text-primary" />
        )}
      </main>
    )

  const { categories, capture, sources, model } = status
  const ready = sources.filter((s) => !s.reason)
  const done = capture?.state === 'success'
  async function submit(action: string) {
    if (busy || editing) return
    ++revision.current
    setBusy(true)
    setError('')
    try {
      if (action === 'reset') {
        const response = await fetch('/api/categories', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ labels: defaultPostCategories, baseLabels: categories }),
          signal: AbortSignal.timeout(15000),
        })
        const result = await response.json()
        if (!response.ok) throw Error(result.error)
        setReset(false)
        await reload()
      } else {
        const input = action === 'categories' ? { labels: categories } : {}
        const next = await request<SetupStatus>({ action, ...input })
        setStatus(next)
        if (!next.required) window.scrollTo(0, 0)
      }
    } catch (e) {
      await reload()
      setError(e instanceof Error && e.name === 'Error' ? e.message : t('请求未完成，请检查网络后重试。'))
    } finally {
      setBusy(false)
    }
  }

  const action = step === 2 ? 'categories' : step === 3 ? 'review' : done ? 'finish' : 'start'
  const primary =
    step === 2
      ? t('确认分类')
      : step === 3
        ? t('确认数据源')
        : done
          ? t('进入 Silk')
          : running
            ? t('正在采集')
            : capture
              ? t('重试首次采集')
              : t('开始首次采集')
  const disabled = busy || editing || running || reset || (step === 3 && !ready.length)
  // Keep the step actions behind the same boundary as the required forms.
  return <SettingsContent>{({ LanguageSettingsPanel, ModelEditor, PostCategoriesSetting, SettingsPanel }) => (
    <main className="mx-auto w-full max-w-2xl px-3 pb-12 pt-6 sm:pt-12">
      <header className="mb-5 flex items-center justify-between px-1">
        <div className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <img src="/favicon-thread.png" alt="" className="size-8 rounded-lg" />
          Silk Reader
        </div>
        <span className="text-sm text-muted-foreground">{t('初始化 ·')} <bdi dir="ltr">{step} / 4</bdi></span>
      </header>
      <section className="rounded-3xl border bg-card px-4 py-6 shadow-sm sm:px-8 sm:py-8">
        <ol className="mb-8 flex items-start" aria-label={t('初始化进度')}>
          {steps.map((name, i) => (
            <li
              key={name}
              aria-current={step === i + 1 ? 'step' : undefined}
              className={
                'relative flex min-w-0 flex-1 flex-col items-center gap-2 px-0.5 text-center text-xs [overflow-wrap:anywhere] font-medium ' +
                (step >= i + 1 ? 'text-primary' : 'text-muted-foreground')
              }
            >
              {i > 0 && (
                <span
                  className={
                    'absolute end-[calc(50%+21px)] top-4 h-px w-[calc(100%-42px)] ' +
                    (step > i ? 'bg-primary' : 'bg-border')
                  }
                />
              )}
              <span
                className={
                  'grid size-8 place-items-center rounded-full text-sm ' +
                  (step > i + 1
                    ? 'bg-primary/10'
                    : step === i + 1
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted')
                }
              >
                {step > i + 1 ? <Check className="size-4" /> : i + 1}
              </span>
              <span className="max-w-full">{t(name)}</span>
            </li>
          ))}
        </ol>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          {done ? t('首次采集已完成') : t(titles[step - 1])}
        </h1>
        {!done && <p className="mb-6 mt-2 text-sm leading-6 text-muted-foreground">{t(hints[step - 1])}</p>}
        {step === 1 &&
          (status.models ? (
            <>
              <LanguageSettingsPanel onPending={setEditing} />
              <fieldset disabled={editing} className="min-w-0">
                <ModelEditor
                  setup
                  view={status.models}
                  finish={(next) => {
                    setError('')
                    setStatus(next)
                  }}
                />
              </fieldset>
            </>
          ) : (
            <p role="alert">{t('无法读取模型配置，请刷新页面。')}</p>
          ))}
        {step === 2 && (
          <>
            <PostCategoriesSetting
              initializing
              labels={categories}
              onReload={() => void reload()}
              onSaving={setEditing}
              onChange={(labels) => setStatus({ ...status, categories: labels })}
            />
            {JSON.stringify(categories) !== JSON.stringify(defaultPostCategories) && (
              <div className="mt-3 text-xs">
                {reset ? (
                  <>
                    <p className="mb-2">{t('将替换目前的分类和顺序，确认恢复推荐分类？')}</p>
                    <Button variant="outline" onClick={() => setReset(false)}>
                      {t('取消')}
                    </Button>
                    <Button className="ml-2" disabled={busy} onClick={() => void submit('reset')}>
                      {t('确认恢复')}
                    </Button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="py-2 text-primary"
                    disabled={editing}
                    onClick={() => setReset(true)}
                  >
                    {t('恢复推荐分类')}
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {step === 3 && <SourceSetup Panel={SettingsPanel} />}
        {step === 4 && (
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex justify-between gap-5">
              <dt>{t('AI 模型')}</dt>
              <dd className="min-w-0 break-all text-right">{modelName(model)} {t('· 已验证')}</dd>
            </div>
            <div className="flex justify-between gap-5">
              <dt className="shrink-0">{t('阅读分类')}</dt>
              <dd className="min-w-0 text-right">
                {categories.map((label, index) => (
                  <span key={label} className="inline-block max-w-full break-all">
                    {categoryLabel(label)}
                    {index < categories.length - 1 && '、'}
                  </span>
                ))}
              </dd>
            </div>
          </dl>
        )}
        {step >= 3 && !!sources.length && (
          <ul className="mt-4 divide-y rounded-xl bg-muted/50 px-3 text-sm">
            {sources.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-2 py-3">
                <span className="min-w-0 truncate">{row.name}</span>
                <span
                  className={'shrink-0 text-xs ' + (row.reason ? 'text-muted-foreground' : 'text-success')}
                >
                  {t(row.reason) || t('已就绪')}
                </span>
              </li>
            ))}
          </ul>
        )}
        {step === 4 && capture && (
          <div
            role="status"
            className={
              'mt-5 rounded-xl p-4 text-sm ' +
              (done
                ? 'bg-success/10 text-success'
                : running
                  ? 'bg-muted'
                  : 'bg-destructive/5 text-destructive')
            }
          >
            <p className="flex items-center gap-2">
              {done && <CircleCheck className="size-4" />}
              {capture.message.replace(/^[^（]+/, message => t(message))}
            </p>
            <p className="mt-2">
              {t('已检查')} {capture.checked} {t('项 · 新增')} {capture.inserted} {t('条 · 失败')} {capture.failed} {t('项')}
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {t(error)}
            <button
              type="button"
              className="ml-2 inline-flex items-center gap-1 text-primary"
              onClick={() => void reload()}
            >
              <RefreshCw className="size-3" />
              {t('刷新')}
            </button>
          </p>
        )}
        {step !== 1 && (
          <footer className="mt-6 flex flex-wrap items-center gap-3 border-t pt-5">
            {step > 1 && !running && !done && (
              <Button
                variant="ghost"
                className="h-11"
                disabled={busy || editing}
                onClick={() => void submit('back')}
              >
                <ArrowLeft />
                {t('上一步')}
              </Button>
            )}
            <Button
              type="button"
              className="ml-auto h-11 min-w-32 rounded-xl px-5"
              disabled={disabled}
              onClick={() => void submit(action)}
            >
              {(busy || running) && <LoaderCircle className="animate-spin" />}
              {primary}
              {!busy && !running && <ArrowRight />}
            </Button>
          </footer>
        )}
      </section>
    </main>
  )}</SettingsContent>
}
