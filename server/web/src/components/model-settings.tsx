import { languageSettings, t } from '../i18n.ts'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronRight,
  ExternalLink,
  LayoutGrid,
  LoaderCircle,
  Pencil,
  Sparkles,
  Trash2,
} from 'lucide-react'
import {
  assignedTasks,
  effortsFor,
  initialSelection,
  modelKey,
  modelTasks,
  taskIds,
  services,
  validSelection,
  type ModelSettingsView,
  type Effort,
  type Task,
  type Service,
  type Selection,
} from '../../../shared/ai-models'
import type { SetupStatus } from '../../../shared/onboarding'
import { deepseekVersions, modelName } from '@/lib/model-name'
import { SettingsListHeader } from './settings-list-header'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from './ui/alert-dialog'
import { Button } from './ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from './ui/sheet'
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select'

const labels: Record<Effort, string> = {
  none: '关闭思考', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max',
}
const group = 'divide-y overflow-hidden rounded-2xl border bg-card'
const modelAction = 'grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground active:bg-muted disabled:opacity-50'
const caption = 'mb-2 text-sm font-medium text-muted-foreground'
const note = 'mt-2 text-xs leading-5 text-muted-foreground'
const textbox = 'w-full min-w-0 rounded-xl border bg-card px-3 py-3 text-base'
type Binding = { id: string; authorizeUrl: string }

function modelError(message: string) {
  const translated = t(message)
  // The server prefixes shared model-ID errors with the name of the provider.
  if (translated !== message) return translated
  return message.replace(/^(OpenAI|ChatGPT|DeepSeek) (.+)$/, (_, provider, detail) => provider + ' ' + t(detail))
}

async function modelRequest<T>(body?: object, setup = false): Promise<T> {
  const response = await fetch(setup ? '/api/onboarding' : '/api/ai/models', {
    cache: 'no-store',
    signal: AbortSignal.timeout(body ? 90000 : 12000),
    ...(body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error || t('无法更新模型设置'))
  return result
}

type EditorProps = { view: ModelSettingsView } & (
  | { setup: true; finish: (result: SetupStatus) => void }
  | {
      setup: false
      original?: Selection
      finish: (result: ModelSettingsView, message: string) => void
      back: () => void
    }
)

export function ModelEditor(props: EditorProps) {
  const { view, setup } = props
  const { assignments, connections, catalog } = view
  const original = setup ? undefined : props.original
  const previousKey = original && modelKey(original)
  const usedBy = previousKey ? assignedTasks(assignments, previousKey) : []
  function newDraft(provider: Service): Selection {
    const item = initialSelection(provider)
    if (setup) return assignments.conversation.provider === provider ? assignments.conversation : item
    const used = catalog.filter((other) => other.provider === provider && other.model === item.model)
    const effort = [item.effort, ...effortsFor(provider, item.model)].find(
      (level) => !used.some((other) => other.effort === level),
    )
    return effort ? { ...item, effort } : { ...item, model: '' }
  }
  const [draft, setDraft] = useState(() =>
    setup
      ? assignments.conversation
      : (original ?? newDraft(catalog.some((item) => item.provider === 'chatgpt') ? 'deepseek' : 'chatgpt')),
  )
  const [binding, setBinding] = useState<Binding>()
  const [secret, setSecret] = useState('')
  const [retryKeys, setRetryKeys] = useState<Partial<Record<Service, boolean>>>({})
  const [retryAuth, setRetryAuth] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = connections[draft.provider]
  const usesKey = draft.provider !== 'chatgpt'
  const retryKey = !!retryKeys[draft.provider]
  const efforts = effortsFor(draft.provider, draft.model)
  const mappedVersion = draft.provider === 'deepseek' && deepseekVersions.get(draft.model)
  const duplicate =
    !setup && modelKey(draft) !== previousKey && catalog.some((item) => modelKey(item) === modelKey(draft))
  const needsSecret = !current.configured || (usesKey ? retryKey : !!binding || retryAuth)
  const promptForKey = retryKey && !secret.trim() && !busy
  const disabled = busy || duplicate || !validSelection(draft) || (!secret.trim() && needsSecret)
  const changesSharedModel = usedBy.length > 1 && modelKey(draft) !== previousKey
  const changesConnection = !setup && !!secret.trim() && (
    current.configured || current.locked || catalog.some((other) => other.provider === draft.provider)
  )
  const providerTasks = taskIds.filter((id) => assignments[id].provider === draft.provider)
  function choose(provider: Service) {
    if (provider === draft.provider) return
    setDraft(newDraft(provider))
    setSecret('')
    setBinding(undefined)
    setError('')
  }
  async function request(action: 'save' | 'confirm' | 'connect' = 'save') {
    const connect = action === 'connect'
    if (busy || (!connect && disabled)) return
    if (action === 'save' && (changesSharedModel || changesConnection)) {
      setConfirmOpen(true)
      return
    }
    setConfirmOpen(false)
    setBusy(true)
    setError('')
    try {
      if (connect) {
        setSecret('')
        setBinding(await modelRequest<Binding>({ action: 'connect' }, setup))
        return
      }
      const input = {
        action: setup ? 'verify' : 'saveModel',
        ...(setup && { languages: languageSettings() }),
        previousKey,
        revision: view.revision,
        selection: draft,
        ...(!secret.trim()
          ? {}
          : usesKey
            ? { apiKey: secret.trim() }
            : { id: binding?.id, callback: secret.trim() }),
      }
      setSecret('')
      if (props.setup) props.finish(await modelRequest<SetupStatus>(input, true))
      else props.finish(await modelRequest<ModelSettingsView>(input), original ? t('模型已更新') : t('模型已添加'))
    } catch (cause) {
      // An empty field normally reuses the saved key. A failed replacement must never do so implicitly.
      if (usesKey && secret.trim()) setRetryKeys({ ...retryKeys, [draft.provider]: true })
      if (!usesKey) {
        if (connect || binding) setRetryAuth(true)
        setBinding(undefined)
      }
      setError(
        cause instanceof Error && cause.name === 'Error' ? cause.message : t('未收到服务响应，请检查网络后重试'),
      )
    } finally {
      setBusy(false)
    }
  }
  const choice = (selected: boolean, text: string, provider: Service) => (
    <button
      type="button"
      key={text}
      aria-pressed={selected}
      className="flex min-h-12 w-full items-center justify-between px-4 py-3 text-sm"
      onClick={() => choose(provider)}
    >
      {text}
      {selected && <Check className="size-5 text-primary" />}
    </button>
  )
  return (
    <>
      {!props.setup && (
        <header className="sticky top-0 z-10 grid min-h-14 grid-cols-[5.5rem_1fr_5.5rem] items-center border-b bg-card px-2">
          <button className="flex items-center text-sm font-semibold text-primary" disabled={busy} onClick={props.back}>
            <ArrowLeft className="mr-1 size-4" />
            {t('返回')}
          </button>
          <h2 className="settings-page-title text-center">{original ? t('编辑模型') : t('添加模型')}</h2>
          <button
            className="min-h-11 text-sm font-semibold text-primary disabled:opacity-45"
            disabled={disabled}
            onClick={() => void request()}
          >
            {busy ? t('处理中') : t('验证并保存')}
          </button>
        </header>
      )}
      <fieldset disabled={busy} className={'min-w-0 space-y-5 ' + (setup ? '' : 'settings-gutter pt-5')}>
        <div>
          <p className={caption}>{t('使用服务')}</p>
          <div className={group}>
            {original ? (
              <p className="px-4 py-3 text-sm">{t(services[draft.provider].label)}</p>
            ) : (
              (Object.keys(services) as Service[]).map((key) =>
                choice(draft.provider === key, t(services[key].label), key),
              )
            )}
          </div>
        </div>
        <div>
          <label htmlFor="model-id" className={caption + ' block'}>
            {t('模型 ID')}
          </label>
          <input
            id="model-id"
            className={textbox + ' font-mono'}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            value={draft.model}
            placeholder={services[draft.provider].model}
            maxLength={100}
            dir="ltr"
            onChange={(e) => {
              const model = e.target.value.trim()
              const levels = effortsFor(draft.provider, model)
              const effort = levels.includes(draft.effort) ? draft.effort : initialSelection(draft.provider).effort
              setDraft({ ...draft, model, effort })
              setError('')
            }}
          />
          <p className={note}>
            {!validSelection(draft)
              ? t('请填写有效的模型 ID，思考强度请在下方选择。')
              : mappedVersion
                ? t('当前官方映射为') + ' ' + mappedVersion + t('。实际版本可能随官方更新。')
                : draft.model === services[draft.provider].model
                  ? modelName(draft.model)
                  : t('保存时验证自定义模型。')}
          </p>
        </div>
        <div>
          <p className={caption}>{t('思考强度')}</p>
          {!usesKey ? (
            <p className={group + ' px-4 py-3 text-sm'}>
              Low<span className="ml-3 text-xs text-muted-foreground">{t('沿用 ChatGPT 订阅设置')}</span>
            </p>
          ) : (
            <div className="flex flex-wrap rounded-xl bg-muted p-1">
              {efforts.map((e) => (
                <button
                  type="button"
                  key={e}
                  aria-pressed={e === draft.effort}
                  className={
                    'rounded-lg text-sm ' +
                    (efforts.length > 4 ? 'min-h-11 grow basis-1/3 ' : 'min-h-9 flex-1 ') +
                    (draft.effort === e ? 'bg-card font-semibold shadow-sm' : 'text-muted-foreground')
                  }
                  onClick={() => {
                    setDraft({ ...draft, effort: e })
                    setError('')
                  }}
                >
                  {t(labels[e])}
                </button>
              ))}
            </div>
          )}
        </div>
        {usesKey ? (
          <div key={draft.provider}>
            <label htmlFor="model-key" className={caption + ' block'}>
              API Key{current.lastFour && ' · •••• ' + current.lastFour}
            </label>
            <input
              id="model-key"
              className={textbox}
              type="password"
              autoComplete="new-password"
              autoCapitalize="off"
              dir="ltr"
              spellCheck={false}
              aria-describedby="model-key-hint"
              required={needsSecret}
              placeholder={
                retryKey
                  ? t('请重新输入 API Key')
                  : current.configured
                    ? t('留空继续使用已保存的密钥')
                    : draft.provider === 'openai' ? t('粘贴 OpenAI API Key') : t('粘贴 DeepSeek 官方 API Key')
              }
              maxLength={512}
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value)
                setError('')
              }}
            />
            <p id="model-key-hint" className={note}>
              {promptForKey
                ? t('请重新输入 API Key，验证通过后才会保存。')
                : current.locked
                  ? t('无法解锁已保存的密钥。请恢复主密钥或重新填写。')
                  : draft.provider === 'openai'
                    ? t('验证后加密保存。更换密钥只影响 OpenAI API 模型。')
                    : t('验证后加密保存。更换密钥会影响所有 DeepSeek 模型。')}
            </p>
            {promptForKey && current.configured && (
              <button
                type="button"
                className="min-h-11 text-sm font-medium text-primary"
                onClick={() => {
                  setSecret('')
                  setRetryKeys({ ...retryKeys, [draft.provider]: false })
                  setError('')
                }}
              >
                {t('继续使用已保存的密钥')}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3 rounded-2xl border bg-card p-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              {current.configured ? t('已检测到授权') : t('尚未连接')}
              <Button variant="outline" onClick={() => void request('connect')}>
                {binding || current.configured ? t('重新授权') : t('连接 ChatGPT')}
              </Button>
            </div>
            {current.configured && (
              <p className="text-xs leading-5 text-muted-foreground">
                {t('重新授权会更新所有 ChatGPT 模型的连接。')}
              </p>
            )}
            {retryAuth && !binding && (
              <p className="text-xs leading-5 text-muted-foreground">
                {t('请重新发起授权。')}
                {current.configured && (
                  <button
                    type="button"
                    className="min-h-11 text-sm font-medium text-primary"
                    onClick={() => {
                      setRetryAuth(false)
                      setError('')
                    }}
                  >
                    {t('继续使用已有授权')}
                  </button>
                )}
              </p>
            )}
            {binding && (
              <>
                <a
                  className="inline-flex items-center gap-1 font-medium text-primary"
                  target="_blank"
                  rel="noreferrer"
                  href={binding.authorizeUrl}
                >
                  {t('打开 ChatGPT 授权页')}
                  <ExternalLink className="size-4" />
                </a>
                <p className="text-xs leading-5 text-muted-foreground">
                  {t('授权后请在 10 分钟内复制浏览器中以 127.0.0.1 开头的完整回调地址，即使显示无法连接也可粘贴。')}
                </p>
                <input
                  className={textbox}
                  type="password"
                  aria-label={t('回调地址')}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={t('粘贴回调地址')}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </>
            )}
          </div>
        )}
        {usedBy.length > 0 && (
          <p className={note}>
            {usedBy.map((id) => t(modelTasks[id])).join('、')}{t('正在使用此模型。修改会同步到以上场景。')}
          </p>
        )}
        {duplicate && (
          <p role="alert" className="text-sm text-destructive">
            {t('该模型和思考强度已添加。')}
          </p>
        )}
        {error && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-destructive">{modelError(error)}</p>
            {!disabled && (
              <Button variant="outline" size="sm" onClick={() => void request()}>
                {setup ? t('重试验证') : t('重试保存')}
              </Button>
            )}
          </div>
        )}
        {setup && (
          <div className="flex justify-end border-t pt-5">
            <Button className="h-11 rounded-xl" disabled={disabled} onClick={() => void request()}>
              {busy && <LoaderCircle className="size-4 animate-spin" />}{t('验证连接')}
              <ChevronRight />
            </Button>
          </div>
        )}
      </fieldset>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="settings-ui max-h-[90dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('确认更新模型设置？')}</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {changesSharedModel && usedBy.map((id) => t(modelTasks[id])).join('、') + t('将改用') + ' ' + draft.model + ' · ' + t(labels[draft.effort]) + '。'}
              {changesConnection && (draft.provider === 'openai'
                ? t('将更新所有 OpenAI API 模型的密钥。')
                : usesKey ? t('将更新所有 DeepSeek 模型的 API Key。') : t('将更新所有 ChatGPT 模型的授权。'))}
              {changesConnection && providerTasks.length > 0 && t('连接变更会影响') + providerTasks.map((id) => t(modelTasks[id])).join('、') + '。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction disabled={disabled} onClick={() => void request('confirm')}>{t('确认保存')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export type ModelEditorState = { original?: Selection }

function ModelLabel({ item, offline, usage }: { item: Selection; offline?: boolean; usage?: string }) {
  return (
    <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center whitespace-normal text-left leading-5">
      <bdi dir="ltr" className="font-medium wrap-anywhere max-[360px]:col-span-2">{item.model}</bdi>
      <span className="col-start-1 row-start-2 mt-0.5 text-xs text-muted-foreground">
        {t(services[item.provider].label)} · {t(labels[item.effort])}
        {offline && <span className="ml-2 text-destructive">{t('待连接')}</span>}
      </span>
      {usage && (
        <span className="col-start-2 row-span-2 row-start-1 mx-2 text-xs text-muted-foreground max-[360px]:row-span-1 max-[360px]:row-start-2 max-[360px]:mx-1 max-[360px]:mt-0.5">
          {usage}
        </span>
      )}
    </span>
  )
}

function TaskModelSelect({
  id,
  view,
  current,
  disabled,
  pending,
  exclude,
  onChange,
}: {
  id: Task
  view: ModelSettingsView
  current?: Selection
  disabled: boolean
  pending?: boolean
  exclude?: string
  onChange: (key: string) => void
}) {
  const control = (exclude ? 'replacement-' : 'model-') + id
  const key = current && modelKey(current)
  const online = !current || view.connections[current.provider].configured
  const showService = current && view.catalog.some(
    (item) => item.model === current.model && item.provider !== current.provider,
  )
  return (
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={control} className="max-w-1/2 shrink-0 pl-1 font-medium wrap-anywhere">
        {t(modelTasks[id])}
      </label>
      <Select
        value={key ?? null}
        onValueChange={(value) => {
          if (value) onChange(value)
        }}
        disabled={disabled}
      >
        <SelectTrigger
          id={control}
          aria-label={t(modelTasks[id])}
          className="min-h-11 min-w-0 gap-1.5 border-0 bg-muted/70 px-2.5 py-1.5 data-[size=default]:h-auto"
        >
          <span className="min-w-0 whitespace-normal text-end wrap-anywhere">
            {current ? (
              <>
                <bdi dir="ltr">{current.model}</bdi>
                <span className={'text-xs text-muted-foreground ' + (showService ? 'block' : 'ms-1.5 inline-block')}>
                  {showService && t(services[current.provider].label) + ' · '}
                  {t(labels[current.effort])}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">{t('请选择模型')}</span>
            )}
            {!online && <span className="ml-1 text-xs text-destructive">{t('待连接')}</span>}
          </span>
          {pending && <LoaderCircle aria-label={t('正在保存')} className="size-4 animate-spin text-primary" />}
        </SelectTrigger>
        <SelectContent
          align="end"
          alignItemWithTrigger={false}
          className="settings-ui w-64 max-w-[calc(100vw-2rem)] rounded-xl p-1"
        >
          {view.catalog.map((item) => {
            const available = view.connections[item.provider].configured
            if (modelKey(item) === exclude || (!available && modelKey(item) !== key)) return null
            return (
              <SelectItem
                key={modelKey(item)}
                value={modelKey(item)}
                label={[item.model, t(services[item.provider].label), t(labels[item.effort])].join(' · ')}
                disabled={!available}
                className="min-h-12 rounded-lg py-2 pl-3 data-selected:bg-muted [&>span]:min-w-0"
              >
                <ModelLabel item={item} offline={!available} />
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>
    </div>
  )
}

function RemoveModelSheet({
  view,
  item,
  close,
  add,
  finish,
}: {
  view: ModelSettingsView
  item: Selection
  close: () => void
  add: () => void
  finish: (updated: ModelSettingsView) => void
}) {
  const key = modelKey(item)
  const affected = assignedTasks(view.assignments, key)
  const blocked =
    affected.length > 0 &&
    !view.catalog.some((other) => modelKey(other) !== key && view.connections[other.provider].configured)
  const [replacements, setReplacements] = useState<Partial<Record<Task, string>>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = affected.every((id) => replacements[id])
  async function remove() {
    if (busy || blocked || !ready) return
    setBusy(true)
    setError('')
    try {
      const result = await modelRequest<ModelSettingsView>({
        action: 'removeModel',
        revision: view.revision,
        key,
        replacements,
      })
      finish(result)
    } catch (cause) {
      setError(
        cause instanceof Error && cause.name === 'Error'
          ? cause.message
          : t('删除结果未确认，请重新打开 AI 模型核对'),
      )
      setBusy(false)
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!busy && !open) close()
      }}
    >
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="settings-ui mx-auto max-h-[92dvh] max-w-lg gap-0 rounded-t-3xl pt-2"
      >
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 pb-3 pt-2">
          <SheetTitle>
            {blocked ? t('需保留一个可用模型') : affected.length ? t('更换关联并删除模型？') : t('删除此模型配置？')}
          </SheetTitle>
          <div className="flex rounded-xl bg-muted px-3 py-2.5">
            <ModelLabel item={item} />
          </div>
          <SheetDescription className="text-foreground">
            {blocked
              ? view.catalog.length === 1
                ? t('五个场景都在使用此模型。请先添加并验证其他模型，再更换关联。')
                : t('暂无其他已连接的模型。请先添加模型或恢复其他模型的连接。')
              : affected.length
                ? affected.length + ' ' + t('个场景正在使用此模型，请分别选择替代模型。')
                : t('当前没有场景使用此模型。')}
          </SheetDescription>
          {!blocked && affected.length > 0 && (
            <div className={group}>
              {affected.map((id) => (
                <div key={id} className="px-3 py-1">
                  <TaskModelSelect
                    id={id}
                    view={view}
                    exclude={key}
                    disabled={busy}
                    current={view.catalog.find((other) => modelKey(other) === replacements[id])}
                    onChange={(value) => setReplacements((previous) => ({ ...previous, [id]: value }))}
                  />
                </div>
              ))}
            </div>
          )}
          {!blocked && (
            <p className="text-xs leading-5 text-muted-foreground">
              {t('仅删除这项配置，保留服务授权、密钥和已有结果。')}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t(error)}
            </p>
          )}
        </div>
        <div className="grid shrink-0 grid-cols-[1fr_1.35fr] gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button variant="secondary" className="h-11 rounded-xl" disabled={busy} onClick={close}>
            {t('取消')}
          </Button>
          {blocked ? (
            <Button className="h-11 rounded-xl" onClick={add}>
              {t('添加模型')}
            </Button>
          ) : (
            <Button
              className="h-11 rounded-xl bg-destructive text-white hover:bg-destructive/90 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
              disabled={busy || !ready}
              onClick={() => void remove()}
            >
              {busy ? t('正在删除') : error ? t('重试删除') : affected.length ? t('更换并删除') : t('确认删除')}
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

export function ModelSettingsPage({
  screen,
  setScreen,
  afterTask,
}: {
  screen?: ModelEditorState
  setScreen: (next?: ModelEditorState) => void
  afterTask: Partial<Record<Task, ReactNode>>
}) {
  const [view, setView] = useState<ModelSettingsView>()
  const [removing, setRemoving] = useState<Selection>()
  const [message, setMessage] = useState('')
  const [reload, setReload] = useState(0)
  const [saving, setSaving] = useState<Task>()
  const [saved, setSaved] = useState<Task>()
  const [drafts, setDrafts] = useState<Partial<Record<Task, { item: Selection; error?: string }>>>({})
  const assigning = useRef(false)
  useEffect(() => {
    let live = true
    void modelRequest<ModelSettingsView>()
      .then((result) => {
        if (!Array.isArray(result?.catalog) || !result.assignments || !result.connections) {
          throw Error(t('读取模型设置失败'))
        }
        if (live) setView(result)
      })
      .catch(() => {
        if (live) setMessage(t('读取失败，请重试'))
      })
    return () => {
      live = false
    }
  }, [reload])
  function navigate(next?: ModelEditorState) {
    setRemoving(undefined)
    setScreen(next)
    setSaved(undefined)
    setMessage('')
  }
  function finish(data: ModelSettingsView, text: string) {
    setView(data)
    navigate()
    setMessage(text)
  }
  async function assign(task: Task, key: string) {
    if (!view || assigning.current) return
    const item = view.catalog.find((entry) => modelKey(entry) === key)
    if (!item) return
    const clearDraft = () => setDrafts((current) => ({ ...current, [task]: undefined }))
    if (modelKey(view.assignments[task]) === key) {
      clearDraft()
      return
    }
    assigning.current = true
    setSaving(task)
    setSaved(undefined)
    setDrafts((current) => ({ ...current, [task]: { item } }))
    function accept(result: ModelSettingsView) {
      setView(result)
      clearDraft()
      setSaved(task)
      setMessage('')
    }
    try {
      const result = await modelRequest<ModelSettingsView>({
        action: 'assign',
        revision: view.revision,
        task,
        key,
      })
      if (!result?.assignments?.[task] || modelKey(result.assignments[task]) !== key)
        throw Error(t('服务器未确认所选模型'))
      accept(result)
    } catch (cause) {
      // The request may have committed before the response was lost. Read the
      // current revision before offering a retry, without replacing other drafts.
      const latest = await modelRequest<ModelSettingsView>().catch(() => undefined)
      if (latest?.assignments?.[task] && Array.isArray(latest.catalog) && latest.connections) {
        if (modelKey(latest.assignments[task]) === key) return accept(latest)
        setView(latest)
      }
      const error = cause instanceof Error && cause.name === 'Error' ? cause.message : t('网络连接中断，未收到保存结果')
      setDrafts((current) => ({ ...current, [task]: { item, error } }))
    } finally {
      assigning.current = false
      setSaving(undefined)
    }
  }
  return (
    <div className="mx-auto max-w-2xl">
      {view && screen ? (
        <ModelEditor
          setup={false}
          original={screen.original}
          view={view}
          back={() => navigate()}
          finish={finish}
        />
      ) : (
        <>
          <div className="settings-gutter pt-5 text-sm">
            {!view && message && (
              <p className="mt-2 px-2 text-primary" role="status">
                {t(message)}
              </p>
            )}
            {!view ? (
              message ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setMessage('')
                    setReload(reload + 1)
                  }}
                >
                  {t('重试')}
                </Button>
              ) : (
                <LoaderCircle className="mt-4 size-5 animate-spin" />
              )
            ) : (
              <>
                <section aria-labelledby="available-models">
                  <SettingsListHeader
                    icon={Sparkles}
                    title={t('可用模型')}
                    titleId="available-models"
                    action={t('添加模型')}
                    disabled={!!saving}
                    onAdd={() => navigate({})}
                  />
                  <ul className={group}>
                    {view.catalog.map((item) => {
                      const key = modelKey(item)
                      const count = assignedTasks(view.assignments, key).length
                      const name = [item.model, t(services[item.provider].label), t(labels[item.effort])].join(' · ')
                      return (
                        <li key={key} className="flex items-center py-3 pl-4 pr-1 max-[360px]:pl-3">
                          <ModelLabel
                            item={item}
                            offline={!view.connections[item.provider].configured}
                            usage={count ? count + ' ' + t('个场景') : t('未使用')}
                          />
                          <button
                            type="button"
                            className={modelAction + ' hover:text-primary'}
                            aria-label={t('编辑') + ' ' + name}
                            disabled={!!saving}
                            onClick={() => navigate({ original: item })}
                          >
                            <Pencil className="size-[18px]" />
                          </button>
                          <button
                            type="button"
                            className={modelAction + ' hover:text-destructive'}
                            aria-label={t('删除') + ' ' + name}
                            disabled={!!saving}
                            onClick={() => setRemoving(item)}
                          >
                            <Trash2 className="size-[18px]" />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                  {removing && (
                    <RemoveModelSheet
                      view={view}
                      item={removing}
                      close={() => setRemoving(undefined)}
                      add={() => navigate({})}
                      finish={(updated) => finish(updated, t('模型已删除'))}
                    />
                  )}
                </section>
                {message && (
                  <p role="status" className="mt-2 px-2 text-xs text-primary">
                    {t(message)}
                  </p>
                )}
                <section aria-labelledby="model-assignments" className="mt-5">
                  <SettingsListHeader
                    icon={LayoutGrid}
                    title={t('应用场景')}
                    titleId="model-assignments"
                    status={
                      <span role="status" className="text-right text-xs text-muted-foreground">
                        {saved && t(modelTasks[saved]) + t('已保存')}
                      </span>
                    }
                  />
                  <p className="mb-2 text-xs leading-5 text-muted-foreground">
                    {t('五个场景都必须关联模型，可以共用同一个。关闭自动翻译后，手动翻译仍使用「帖子翻译」所选模型。选择后自动保存，从下一批任务或下一轮提问开始生效。')}
                  </p>
                  <div className={group}>
                    {taskIds.map((id) => {
                      const draft = drafts[id]
                      const available = draft && view.catalog.some((item) => modelKey(item) === modelKey(draft.item))
                      return (
                        <div key={id}>
                          <div className="px-3 py-1">
                            <TaskModelSelect
                              id={id}
                              view={view}
                              current={draft?.item ?? view.assignments[id]}
                              disabled={!!saving}
                              pending={saving === id}
                              onChange={(key) => void assign(id, key)}
                            />
                            {draft?.error && (
                              <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
                                <p role="alert" className="text-xs text-destructive">
                                  {t('未保存。')}{available ? t(draft.error) : t('所选模型已更改或删除，请重新选择。')}
                                </p>
                                {available && (
                                  <Button
                                    variant="outline" size="sm" disabled={!!saving}
                                    aria-label={t('重试保存') + t(modelTasks[id])}
                                    onClick={() => void assign(id, modelKey(draft.item))}
                                  >
                                    {t('重试保存')}
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                          {afterTask[id]}
                        </div>
                      )
                    })}
                  </div>
                </section>
              </>
            )}
            {!view && message && (
              <div className={group + ' mt-3'}>
                {taskIds.map((id) => afterTask[id] && <div key={id}>{afterTask[id]}</div>)}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
