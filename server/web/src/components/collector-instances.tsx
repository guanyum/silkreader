import { t, locale } from '../i18n.ts';
import {
  collectionIntervals,
  envFile,
  serverAddress,
  tokenKeys,
  type CollectorKind,
  type Placement,
} from '../../../shared/collector-setup'
import { matchesPlatform, subscriptionOptions, type Membership } from '@/lib/author-actions'
import { useSettingsField, type SettingsMemory } from '@/lib/settings-memory'
import { SourceCategorySelect } from './source-category-select'
import { Switch } from './ui/switch'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { XPlatformIcon } from './x-platform-icon'
import { YouTubePlatformIcon } from './youtube-platform-icon'
import { XiaoyuzhouPlatformIcon } from './xiaoyuzhou-platform-icon'
import { useEffect, useState, useRef, useCallback, useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, ChevronLeft, ChevronRight, Plus, RadioTower, X } from 'lucide-react'
import { checkInstance, resolveUpdate, type CheckReason, type InstanceReview } from './collector-review'
import { SettingsListHeader } from './settings-list-header'
import './collector-instances.css'

type Capability =
  | 'fetch_author_history'
  | 'fetch_post'
  | 'fetch_author'
  | 'keyword_search'
  | 'fetch_article'
  | 'subscribe_author'
export type Collector = {
  id: number
  name: string
  kind: CollectorKind
  scheduled: boolean
  subscriptions: number
  subscriptionRevision?: string
  canDelete: boolean
  serverUrl?: string
  placement?: Placement
  canReissue: boolean
  handle?: string
  accountId?: string
  enabled: boolean
  online: boolean
  authStatus: string
  configured?: boolean
  appRevision?: string
  pendingApp?: boolean
  allowAppSecret?: boolean
  reason: string
  available: boolean
  intervalMinutes: number
  lastSeen?: number
  lastError?: string
  pending: number
  latest?: { id?: number; status: string; finishedAt: string }
  capabilities: Capability[]
}
type Source = {
  id: number
  kind: string
  name: string
  category: string | null
  enabled: number | boolean
  target: string | null
  url: string
  gaps: number
  checkedAt?: string
}
const labels = { 'x-api': 'X API', 'youtube-api': 'YouTube', xyz: '小宇宙' }
const taskLabels: Record<string, string> = {
  success: '完成',
  failed: '失败',
  running: '采集中',
  partial: '部分完成',
  queued: '待处理',
}
const statusNames: Record<string, string> = {
  authorized: '已授权',
  unbound: '待绑定',
  reauth: '需要重新授权',
  sync_failed: '账号同步失败',
  optional: '未连接可选账号',
  unknown: '未上报',
}
const date = (v?: string | number) =>
  v
    ? new Date(v).toLocaleString(locale(), {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : t('暂无')
const base = '/api/collector-instances'
async function api<T = any>(url = '', body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
  const authorLookup = method === 'POST' && url.endsWith('/sources') && (body as {kind?: string} | undefined)?.kind === 'author'
  const response = await fetch(base + url, {
    method,
    signal: AbortSignal.timeout(url.includes('/oauth') ? 90_000 : authorLookup ? 65_000 : 30_000),
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw Error(data?.error || t('服务器未返回有效结果，请重试'))
  return data
}

function failure(error: unknown) {
  if (error instanceof Error && error.name === 'TimeoutError') return t('请求超时，请先核对当前状态')
  return error instanceof TypeError ? t('无法连接服务器，请检查网络') : (error as Error).message
}

function Retry({ reason, busy, retry }: { reason: string; busy: boolean; retry: () => void }) {
  return (
    <div className="ci-line">
      <small role="alert">{t('保存失败，')}{t(reason)}</small>
      <button type="button" disabled={busy} onClick={retry}>{t('重试')}</button>
    </div>
  )
}

// Keep each failed choice independent of other successful writes and status refreshes.
function useAutoSave<T>(confirmed: T, save: (value: T) => Promise<void>, busy: boolean) {
  const [draft, setDraft] = useState<T>()
  const [error, setError] = useState('')
  async function change(value: T) {
    setDraft(value)
    setError('')
    try {
      await save(value)
      setDraft(undefined)
    } catch (e) {
      setError(failure(e))
    }
  }
  return {
    value: draft ?? confirmed,
    change,
    retry: error && draft !== undefined && (
      <div className="flex items-center gap-2">
        <Retry reason={t(error)} busy={busy} retry={() => void change(draft)} />
        <button type="button" disabled={busy} onClick={()=>{setError('');setDraft(undefined)}}>{t('放弃')}</button>
      </div>
    ),
  }
}

export function useCollectors(cap?: Capability, onRows?: (rows: Collector[], reason: CheckReason) => void, pollMs = 30000) {
  const [rows, setRows] = useState<Collector[]>([])
  const [error, setError] = useState('')
  const [setup, setSetup] = useState<{
    firstSetup: boolean
    supportedKinds: CollectorKind[]
    serverPort: number
  }>()
  const rev = useRef(0)
  // A focus check can supersede an in-flight save readback. Keep its intent until the newest response.
  const intent = useRef<CheckReason>('background')
  const refresh = useCallback(
    async (reason: CheckReason = 'background') => {
      if (typeof reason === 'object' || (reason === 'manual' && intent.current === 'background'))
        intent.current = reason
      const n = ++rev.current
      try {
        const r = await api(cap ? '?capability=' + cap : '')
        if (rev.current === n) {
          onRows?.(r.instances, intent.current)
          setRows(r.instances)
          if (!cap)
            setSetup({
              firstSetup: r.firstSetup,
              supportedKinds: r.supportedKinds ?? [],
              serverPort: r.serverPort,
            })
          setError('')
        }
      } catch (e) {
        if (n === rev.current) setError((e as Error).message)
      } finally {
        if (n === rev.current) intent.current = 'background'
      }
    },
    [cap, onRows],
  )
  useEffect(() => {
    void refresh()
    const update = (event?: Event) => {
      if (event instanceof CustomEvent && event.detail?.savedId)
        void refresh({ savedId: event.detail.savedId })
      else if (!document.hidden) void refresh()
    }
    const timer = setInterval(update, pollMs)
    window.addEventListener('silk-collectors', update)
    window.addEventListener('focus', update)
    return () => {
      rev.current++
      clearInterval(timer)
      window.removeEventListener('silk-collectors', update)
      window.removeEventListener('focus', update)
    }
  }, [refresh, pollMs])
  return { rows, refresh, error, setup }
}
function Modal({
  title,
  children,
  close,
  back,
  settings = false,
}: {
  settings?: boolean
  title: string
  children: ReactNode
  close: () => void
  back?: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return createPortal(
    <dialog
      className={settings ? 'ci-modal settings-ui' : 'ci-modal'}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section>
        <header>
          {back && (
            <button aria-label={t('返回')} onClick={back}>
              <ChevronLeft />
            </button>
          )}
          <strong className={settings ? 'settings-page-title' : undefined}>{title}</strong>
          <button onClick={close} aria-label={t('关闭')}>
            <X />
          </button>
        </header>
        <div className="ci-main">{children}</div>
      </section>
    </dialog>,
    document.body,
  )
}
const display = (m: Collector) => [m.name, m.handle].filter(Boolean).join(' · ')
export function useSelectCollector() {
  const [pick, setPick] = useState<{ rows: Collector[]; finish: (id?: number) => void }>()
  const choose = useCallback(
    async (cap: Capability, platform: 'x' | 'youtube' = 'x') => {
      const { instances } = await api<{ instances: Collector[] }>('?capability=' + cap)
      const rows = instances.filter(row => matchesPlatform(row, platform))
      if (!rows.length) throw Error(t('没有可用的采集器'))
      if (rows.length === 1) {
        if (!rows[0].available) throw Error(rows[0].reason)
        return rows[0].id
      }
      return new Promise<number | undefined>((resolve) =>
        setPick({
          rows,
          finish(id) {
            setPick(undefined)
            resolve(id)
          },
        }),
      )
    },
    [],
  )
  return {
    choose,
    menu: pick && (
      <Modal title={t('选择采集器')} close={() => pick.finish()}>
        {pick.rows.map((m) => (
          <button className="ci-row" key={m.id} disabled={!m.available} onClick={() => pick.finish(m.id)}>
            <span>
              {display(m)}
              <small>
                {t(labels[m.kind])} {t(m.reason)}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </Modal>
    ),
  }
}

function Binding({ m, done }: { m: Collector; done: () => void }) {
  // Keep the registered callback when a save replaces the credential form.
  const [mode, setMode] = useState('manual')
  return <AppAuthorization key={m.appRevision} m={m} mode={mode} setMode={setMode} done={done} />
}
function AppAuthorization({
  m,
  mode,
  setMode,
  done,
}: {
  m: Collector
  mode: string
  setMode: (value: string) => void
  done: () => void
}) {
  const path = '/' + m.id + '/oauth'
  const [panel, setPanel] = useState<'summary' | 'edit' | 'authorize'>(
    !m.configured ? 'edit' : m.accountId && !m.pendingApp ? 'summary' : 'authorize',
  )
  const switching = Boolean(m.accountId && m.pendingApp)
  const secretId = useId()
  const canSendSecret =
    m.allowAppSecret &&
    (location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))
  const [options, setOptions] = useState<Record<string, string>>({})
  const [stage, setStage] = useState<'idle' | 'waiting' | 'confirm'>('idle')
  const [account, setAccount] = useState<{ accountId: string; handle: string }>()
  const [message, setMessage] = useState('')
  const [failedAction, setFailedAction] = useState<'configure' | 'discard'>()
  const [busy, setBusy] = useState(false)
  const popup = useRef<Window | null>(null)
  const alive = useRef(true)
  const active = useRef(false)
  const exchanging = useRef(false)
  async function cancel() {
    if (active.current) {
      active.current = false
      await api(path, { step: 'cancel' }).catch(() => {})
    }
  }
  useEffect(() => {
    alive.current = true
    api(path)
      .then(setOptions)
      .catch((e) => setMessage(e.message))
    return () => {
      alive.current = false
      void cancel()
    }
  }, [path])
  async function exchange(callback: string) {
    if (exchanging.current) return
    exchanging.current = true
    setBusy(true)
    try {
      const result = await api(path, { step: 'exchange', callback })
      if (alive.current) {
        setAccount(result)
        setStage('confirm')
        setMessage('')
      }
    } catch (e) {
      setMessage((e as Error).message)
      setStage('idle')
    } finally {
      exchanging.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    const receive = (e: MessageEvent) => {
      if (
        stage !== 'waiting' ||
        mode === 'manual' ||
        e.source !== popup.current ||
        e.origin !== location.origin ||
        e.data?.type !== 'silk-x-callback'
      )
        return
      popup.current?.postMessage('silk-x-ack', e.origin)
      void exchange(e.data.callback)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  })
  async function saveApp(form?: HTMLFormElement) {
    if (busy) return
    if (!form && !window.confirm(switching
      ? t('放弃更换 X 应用？待授权的新配置将被删除，原应用和订阅保留。')
      : t('撤销 X 应用配置？待授权的应用配置将被删除。'))) return
    setFailedAction(undefined)
    setBusy(true)
    setMessage('')
    const values = form && new FormData(form)
    try {
      const result = await api('/' + m.id + '/application', {
        appRevision: m.appRevision,
        ...(values
          ? {
              step: 'configure',
              clientId: String(values.get('clientId')).trim(),
              clientSecret: String(values.get('clientSecret') || '').trim(),
            }
          : { step: 'discard' }),
      })
      if (!result.saved) throw Error(t('未收到保存确认'))
      form?.reset()
      done()
    } catch (e) {
      setFailedAction(form ? 'configure' : 'discard')
      setMessage(t('保存失败，') + failure(e))
    } finally {
      setBusy(false)
    }
  }
  async function start() {
    setBusy(true)
    setMessage('')
    const w = window.open('about:blank', '_blank')
    try {
      if (!w) throw Error(t('请允许浏览器打开授权页面'))
      popup.current = w
      const data = await api(path, { step: 'start', mode, appRevision: m.appRevision })
      active.current = true
      if (!alive.current) {
        w.close()
        await cancel()
        return
      }
      setStage('waiting')
      w.location.replace(data.url)
    } catch (e) {
      w?.close()
      setMessage((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function confirm() {
    setBusy(true)
    try {
      await api(path, { step: 'confirm', accountId: account?.accountId })
      active.current = false
      done()
    } catch (e) {
      setStage('idle')
      setMessage((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (panel === 'summary') {
    return (
      <div className="ci-block">
        <b>{t('X 应用')}</b>
        <div className="ci-line">
          <button onClick={() => setPanel('authorize')}>{t('重新授权')}</button>
          {m.appRevision && <button onClick={() => setPanel('edit')}>{t('更换 X 应用')}</button>}
        </div>
      </div>
    )
  }
  if (!m.configured && !m.appRevision) {
    return (
      <div className="ci-block">
        <b>{t('配置 X 应用')}</b>
        <small>{t('采集器尚不支持网页配置，请先升级采集器。')}</small>
      </div>
    )
  }
  return (
    <div className="ci-block ci-application">
      <b>
        {panel === 'edit'
          ? m.accountId
            ? t('更换 X 应用')
            : t('配置 X 应用')
          : switching
            ? t('授权新应用')
            : m.accountId
              ? t('重新授权')
              : t('绑定 X 账号')}
      </b>
      {m.accountId && (switching || panel === 'edit') && (
        <small>{t('请使用原账号')} {m.handle} {t('授权。确认切换前仍由原应用采集，订阅和进度保留。')}</small>
      )}
      {stage === 'idle' ? (
        <>
          <select aria-label={t('授权方式')} disabled={busy} value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="manual">{t('手动回填 · 手机或 NAS')}</option>
            <option value="local">{t('本机自动回调')}</option>
            <option value="https" disabled={!options.https}>
              {t('HTTPS 自动回调')}
            </option>
          </select>
          <small>{t('请先在自己的 X 应用中登记以下回调地址')}</small>
          <code>{options[mode]}</code>
          {panel === 'edit' ? (
            <form
              method="post"
              className="ci-app-form"
              autoComplete="off"
              onSubmit={(event) => {
                event.preventDefault()
                void saveApp(event.currentTarget)
              }}
            >
              <label>
                Client ID
                <input
                  required
                  name="clientId"
                  maxLength={512}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={t('X 应用的 OAuth 2.0 Client ID')}
                  disabled={busy}
                />
              </label>
              <div className="grid gap-1">
                <div className="ci-line flex-wrap">
                  <label htmlFor={secretId}>Client Secret</label>
                  <a
                    className="inline-flex items-center gap-1 py-2 font-semibold text-primary"
                    href="https://console.x.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('去 X 生成 Client Secret（新窗口）')}
                  >
                    {t('去 X 生成')}
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </a>
                </div>
                <input
                  id={secretId}
                  aria-describedby={secretId + '-help'}
                  type="password"
                  name="clientSecret"
                  maxLength={1024}
                  autoComplete="new-password"
                  placeholder={t('粘贴 X 签发的密钥')}
                  disabled={busy || !canSendSecret}
                />
                <small id={secretId + '-help'}>{t('公开客户端可留空，机密客户端必填。')}</small>
              </div>
              <small>
                {canSendSecret
                  ? t('密钥仅保存在当前采集器，修改时需重新填写。')
                  : t('如需填写密钥，网页和采集器都须使用 HTTPS 或本机连接。')}
              </small>
              <button className="ci-primary" disabled={busy} type="submit">
                {busy ? t('正在保存…') : failedAction === 'configure' ? t('重试保存并继续') : t('保存并继续')}
              </button>
              <button
                type="reset"
                disabled={busy}
                onClick={() => {
                  setMessage('')
                  setFailedAction(undefined)
                  if (m.configured) setPanel(m.accountId && !m.pendingApp ? 'summary' : 'authorize')
                }}
              >
                {t('取消')}
              </button>
            </form>
          ) : (
            <>
              {m.pendingApp && <small>{t('应用配置已保存，完成 X 授权后生效。')}</small>}
              {mode !== 'manual' && options[mode] && new URL(options[mode]).origin !== location.origin ? (
                <small>{t('请用与回调地址一致的站点打开 Silk，或改用手动回填。')}</small>
              ) : (
                <button
                  className="ci-primary"
                  disabled={busy || !options[mode] || !m.online || !m.configured}
                  onClick={start}
                >
                  {t('前往 X 授权')}
                </button>
              )}
              <div className="ci-line">
                {m.appRevision && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      setMessage('')
                      setPanel('edit')
                    }}
                  >
                    {m.accountId && !m.pendingApp ? t('更换 X 应用') : t('修改应用配置')}
                  </button>
                )}
                {m.pendingApp && (
                  <button disabled={busy} onClick={() => void saveApp()}>
                    {failedAction === 'discard' && t('重试')}{switching ? t('放弃更换') : t('撤销配置')}
                  </button>
                )}
              </div>
            </>
          )}
        </>
      ) : stage === 'waiting' ? (
        <>
          {mode === 'manual' ? (
            <>
              <p>{t('同意后，即使无法打开回跳页，也请立即复制地址栏完整链接并粘贴到这里。授权码仅 30 秒有效。')}</p>
              <input
                autoComplete="off"
                type="password"
                aria-label={t('回跳地址')}
                placeholder={t('粘贴完整回跳地址')}
                disabled={busy}
                onChange={(e) => {
                  const value = e.target.value.trim()
                  if (value.includes('state=') && value.includes('code=')) void exchange(value)
                }}
                onPaste={(e) => {
                  e.preventDefault()
                  void exchange(e.clipboardData.getData('text').trim())
                }}
              />
            </>
          ) : (
            <p>{t('等待 X 授权返回…')}</p>
          )}
        </>
      ) : (
        <>
          <strong>{account?.handle}</strong>
          {!switching && (
            <small>{m.accountId ? t('原有订阅和进度将保留。') : t('绑定后可以搜索和补抓。定时订阅默认关闭。')}</small>
          )}
          <button className="ci-primary" disabled={busy} onClick={confirm}>
            {switching ? t('确认切换') : t('确认绑定')}
          </button>
        </>
      )}
      {stage !== 'idle' && (
        <button
          disabled={busy}
          onClick={() => {
            void cancel()
            setStage('idle')
          }}
        >
          {t('取消授权')}
        </button>
      )}
      {message && <p role="alert">{t(message)}</p>}
    </div>
  )
}
type SourcePatch = { enabled: boolean } | { category: string } | { remove: true }

function SourceRow({ source, categories, busy, save }: {
  source: Source
  categories: string[]
  busy: boolean
  save: (patch: SourcePatch) => Promise<void>
}) {
  const enabled = useAutoSave(!!source.enabled, value => save({ enabled: value }), busy)
  const category = useAutoSave(source.category ?? '', value => save({ category: value }), busy)
  const [error, setError] = useState('')
  const author = source.kind === 'author'
  const builtin = source.kind === 'following'
  async function remove() {
    if (!window.confirm(t('移除「') + source.name + t('」？已收录的帖子会保留。'))) return
    setError('')
    try { await save({ remove: true }) } catch (e) { setError(t('移除失败，') + failure(e)) }
  }
  const select = <SourceCategorySelect id={'source-category-' + source.id} sourceName={source.name}
    categories={categories} value={category.value} disabled={busy} onChange={value => void category.change(value)} />
  return <div className="px-4 py-3">
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1 truncate font-medium" title={source.name}>{source.name}</span>
      {builtin ? <div className="max-w-[43%]">{select}</div> :
        <button disabled={busy} className="shrink-0 text-destructive disabled:opacity-50"
          aria-label={t('移除') + ' ' + source.name} onClick={remove}>{t('移除')}</button>}
      <span className="whitespace-nowrap text-xs text-muted-foreground">{enabled.value ? t('已启用') : t('已暂停')}</span>
      <Switch disabled={busy} checked={enabled.value} aria-label={(enabled.value ? t('暂停') + ' ' : t('启用') + ' ') + source.name}
        onCheckedChange={value => void enabled.change(value)} />
    </div>
    {!builtin && <div className="mt-2 flex items-center justify-between gap-2">
      <small className="min-w-0 truncate text-muted-foreground">
        {author ? source.target : source.url?.replace('https://', '')}
        {source.checkedAt && <span className="block">{t('最近检查')} {date(source.checkedAt)}</span>}
      </small>
      <div className="max-w-[43%]">{select}</div>
    </div>}
    {source.gaps > 0 && <small className="text-muted-foreground">{t('可能有缺口')} {source.gaps} {t('次')}</small>}
    {enabled.retry}
    {category.retry}
    {error && <small role="alert">{t(error)}</small>}
  </div>
}

export function Sources({ m, done, categoryRevision, memory, openCategories }: {
  m: Collector
  done: () => void
  categoryRevision?: number
  memory?: SettingsMemory
  openCategories: () => void
}) {
  const [expanded, setExpanded] = useSettingsField(memory,'x.groups.'+m.id,{ list:false, author:false })
  const [adding, setAdding] = useState(false)
  const bound = m.kind !== 'x-api' || !!m.accountId
  const request = useRef(0)
  const writing = useRef(false)
  const path = '/' + m.id + '/sources'
  const [list, setList] = useState<Source[]>([])
  const [authorCount, setAuthorCount] = useState<number>()
  const [categories, setCategories] = useState<string[]>([])
  const [kind, setKind] = useState('list')
  const [readError, setReadError] = useState('')
  const [addError, setAddError] = useState('')
  const [busy, setBusy] = useState(false)
  const canResolve = m.capabilities.includes('subscribe_author')
  const load = useCallback(async () => {
    const current = ++request.current
    setReadError('')
    setBusy(true)
    try {
      const r = await api(path)
      if (current !== request.current) return
      setList(r.sources)
      setAuthorCount(r.authorCount)
      setCategories(r.categories)
    } catch (e) {
      if (current === request.current) setReadError(t('未能读取订阅，') + failure(e))
    } finally {
      if (current === request.current) setBusy(false)
    }
  }, [path])
  useEffect(() => {
    if (bound && !writing.current) void load()
    return () => { request.current++ }
  }, [load, bound, categoryRevision, m.subscriptionRevision])
  // Object defaults are shared. A save in either group must refresh its sibling.
  useEffect(() => {
    const refresh = (event: Event) => {
      if ((event as CustomEvent).detail !== m.id && bound && !writing.current) void load()
    }
    window.addEventListener('silk-x-sources',refresh)
    return () => window.removeEventListener('silk-x-sources',refresh)
  }, [bound,m.id,load])
  async function change(data: SourcePatch | { kind: string; [key: string]: unknown }, id?: number) {
    if (writing.current) throw Error(t('请等待当前操作完成'))
    writing.current = true
    setBusy(true)
    try {
      try {
        const result = await api(path + (id ? '/' + id : ''), data, id ? 'PATCH' : 'POST')
        if (id ? !result.saved : !result.id) throw Error(t('未收到保存确认'))
      } catch (error) {
        // A transport error may follow a committed change. Never repeat a PATCH automatically.
        if ('kind' in data && (data.kind!=='list' || !(error instanceof TypeError || error instanceof DOMException))) throw error
        const state = await api<{sources:Source[]}>(path)
        setList(state.sources)
        if ('kind' in data) {
          const target=String(data.target).trim().match(/\/lists\/(\d+)/)?.[1]
          const confirmed=target && state.sources.some(row=>row.kind==='list' && row.target===target &&
            row.name===String(data.name).trim() && (row.category??'')===data.category && !list.some(old=>old.id===row.id))
          if (!confirmed) throw Error(t('未能确认结果，已保留输入。请检查后重试。'))
        } else {
          const actual = state.sources.find(row => row.id === id)
          if ('remove' in data ? !!actual : 'enabled' in data ? !actual || !!actual.enabled !== data.enabled :
            !actual || (actual.category ?? '') !== data.category) throw error
        }
      }
      if (id) setList(current => 'remove' in data ? current.filter(item => item.id !== id) :
        current.map(item => item.id === id ? { ...item, ...data } : item))
      await load()
      done()
      window.dispatchEvent(new CustomEvent('silk-x-sources', {detail:m.id}))
    } finally {
      writing.current = false
      setBusy(false)
    }
  }
  function close() {
    setKind('list')
    setAdding(false)
    setAddError('')
  }
  const render = (source: Source) =>
    <SourceRow key={source.id} source={source} busy={busy} categories={categories}
      save={data => change(data, source.id)} />
  function group(type: 'author' | 'list', label: string) {
    const items = list.filter(s => s.kind === type)
    const unit = type === 'author' ? t('人') : t('个')
    const paused = items.filter(s => !s.enabled).length
    return <div className="divide-y divide-border">
      <button type="button" className="flex w-full items-center gap-2 px-4 py-3 text-left"
        aria-expanded={expanded[type]} onClick={() => setExpanded(old => ({ ...old, [type]: !old[type] }))}>
        <b className="flex-1 font-medium">{label}</b>
        <span className="text-muted-foreground">{items.length} {unit}{paused > 0 && ' · ' + paused + ' ' + unit + t('已暂停')}</span>
        {expanded[type] ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4 text-muted-foreground" />}
      </button>
      {expanded[type] && (items.length ? items.map(render) :
        <p className="p-4 text-muted-foreground">{t('还没有')}{label}。</p>)}
    </div>
  }
  const resolveDisabled = kind === 'author' && (!m.available || !canResolve)
  return <section aria-label={t(labels[m.kind])+' ' + t('订阅')}>
    <SettingsListHeader icon={XPlatformIcon} title={t(labels[m.kind])} action={t('添加订阅')}
      disabled={busy || !m.enabled || !bound || !!readError} onAdd={() => setAdding(true)} />
    {bound && !canResolve && <p className="mb-2 text-sm text-muted-foreground">{t('请升级采集器以新增作者和启用作者采集。已有订阅仍可管理。')}</p>}
    {readError && <div className="ci-line"><small role="alert">{readError}</small>
      <button disabled={busy} onClick={load}>{t('重试读取')}</button></div>}
    {!m.enabled && <p className="mb-2 text-sm text-muted-foreground">{t('实例已暂停，可管理订阅。恢复采集后按最新设置运行。')}</p>}
    {!bound ? <p className="text-sm text-muted-foreground">{t('请先在实例管理中绑定 X 账号。')}</p> :
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border text-sm">
        {list.filter(s => s.kind === 'following').map(render)}
        {group('list', t('手动列表'))}
        {group('author', t('手动订阅'))}
        <button className="flex w-full items-center gap-2 px-4 py-3 text-left" onClick={openCategories}>
          <b className="flex-1 font-medium">{t('作者分类')}</b>
          <span className="text-muted-foreground">{authorCount === undefined ? '—' : authorCount + ' ' + t('人')}</span>
          <ChevronRight className="size-4 text-muted-foreground" />
        </button>
      </div>}
    {adding && m.enabled && bound && <Modal settings title={t('添加') + ' ' + t(labels[m.kind]) + ' ' + t('订阅')}
      close={() => { if (!busy) close() }}>
      <form className="ci-block" onSubmit={async event => {
        event.preventDefault()
        if (resolveDisabled || busy || writing.current) return
        const data = Object.fromEntries(new FormData(event.currentTarget))
        if (kind === 'author' && !data.category) delete data.category
        setAddError('')
        try {
          await change({kind,...data})
          setExpanded(old=>({...old,[kind]:true}))
          close()
        } catch (error) {
          setAddError(t('添加失败，') + failure(error))
        }
      }}>
        {canResolve && <select disabled={busy} aria-label={t('来源类型')} value={kind}
          onChange={event=>{ setKind(event.target.value); setAddError('') }}>
          <option value="list">List</option><option value="author">{t('作者')}</option>
        </select>}
        {kind === 'list' && <input disabled={busy} name="name" placeholder={t('列表名称')} required />}
        <input disabled={busy} key={kind} name="target"
          placeholder={kind === 'list' ? t('粘贴 X List 链接') : t('@账号或 X 主页地址')} required />
        <select key={kind+'-category'} disabled={busy} name="category" aria-label={kind === 'list' ? t('来源默认分类') : t('作者默认分类')} defaultValue="">
          <option value="">{kind === 'list' ? t('未设置') : t('沿用作者默认分类')}</option>
          {categories.map(v => <option key={v}>{v}</option>)}
        </select>
        {resolveDisabled && <small>{t(m.reason) || t('请先升级采集器')}</small>}
        {addError && <small role="alert">{addError}</small>}
        <div className="ci-line">
          <button type="button" disabled={busy} onClick={close}>{t('取消')}</button>
          <button type="submit" className="ci-primary" disabled={busy || resolveDisabled}>
            {busy ? t('保存中…') : addError ? t('重试添加订阅') : t('添加订阅')}
          </button>
        </div>
      </form>
    </Modal>}
  </section>
}
export function AuthorSubscription({
  handle,
  userId,
  rows,
  categories,
  channelName,
  revision,
  onChange,
}: {
  handle: string
  userId?: string
  rows: Collector[]
  categories: string[] | null
  channelName?: string
  revision?: number
  onChange: (id: number, verifiedUserId?: string) => void
}) {
  const youtube = handle.startsWith('yt:')
  const platform = youtube ? 'youtube' : handle.startsWith('xyz:') ? 'xyz' : 'x'
  const [members, setMembers] = useState<Membership[]>()
  const [verifiedId, setVerifiedId] = useState<string>()
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [target, setTarget] = useState<{ instanceId: number; existing?: Membership }>()
  const [savedCategory, setSavedCategory] = useState('')
  const [category, setCategory] = useState('')
  const [picking, setPicking] = useState(false)
  const signature = rows
    .filter((row) => matchesPlatform(row, platform))
    .map((r) => r.id + '.' + r.subscriptions + '.' + r.subscriptionRevision)
    .join(',')
  const version = useRef(0)
  useEffect(() => {
    if (!signature) return
    const controller = new AbortController()
    const attempt = ++version.current
    const params = new URLSearchParams({ author: handle, ...(userId ? { userId } : {}) })
    void fetch('/api/author-subscriptions?' + params, {
      cache: 'no-store',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
    })
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok || !Array.isArray(data.subscriptions)) throw Error(data.error || t('暂时无法读取订阅状态'))
        if (controller.signal.aborted || attempt !== version.current) return
        setMembers(data.subscriptions)
        setSavedCategory(data.category || '')
        setVerifiedId(platform === 'x' && typeof data.userId === 'string' && /^[1-9]\d{0,24}$/.test(data.userId)
          && (!userId || userId === data.userId) ? data.userId : undefined)
        setMessage('')
      })
      .catch((error) => {
        if (!controller.signal.aborted && attempt === version.current)
          setMessage(error instanceof TypeError ? t('暂时无法读取订阅状态') : failure(error))
      })
    return () => controller.abort()
  }, [handle, userId, signature, retry, revision])
  const choices = subscriptionOptions(rows, platform, members ?? [], !!verifiedId)
  if (!signature || (members && !choices.length && !message)) return null
  // Keep confirmation scoped to the exact action shown, even if a status refresh arrives.
  const selected = choices.find(({row, existing}) =>
    row.id === target?.instanceId && existing?.sourceId === target.existing?.sourceId &&
    existing?.manual === target.existing?.manual && existing?.enabled === target.existing?.enabled &&
    existing?.account === target.existing?.account,
  )
  const needsCategory = youtube && !selected?.existing?.manual
  const subject = platform === 'x' ? (handle === userId ? handle : '@' + handle.replace(/^@/, '')) :
    channelName || handle.slice(handle.indexOf(':') + 1)
  const close = () => {
    setTarget(undefined)
    setCategory('')
    setPicking(false)
  }
  const select = (option: (typeof choices)[number]) => {
    if (!option.available || busy) return
    setPicking(false)
    setMessage('')
    if (option.subscribed || youtube || option.blocked) {
      setCategory(categories?.includes(savedCategory) ? savedCategory : '')
      setTarget({instanceId: option.row.id, existing: option.existing})
    } else void save(option)
  }
  async function save(option: (typeof choices)[number]) {
    if (busy || !members || !option.available) return
    const { row, existing, subscribed, blocked } = option
    if (existing && !existing.sourceId) return
    ++version.current
    const id = row.id
    setBusy(true)
    setMessage('')
    try {
      let resolved: string | undefined
      let sourceId = existing?.sourceId
      let account = !!existing?.account
      if (platform === 'x') {
        if (existing) {
          const patch = subscribed ? { remove: true } : { enabled: true }
          const result = await api('/' + id + '/sources/' + existing.sourceId, patch, 'PATCH')
          if (!result.saved) throw Error(subscribed ? t('未收到取消订阅确认') : t('未收到订阅确认'))
        } else {
          const result = await api('/' + id + '/sources', {
            kind: 'author', target: handle, userId, expectedUserId: userId ? undefined : verifiedId,
          })
          sourceId = result.id
          resolved = result.userId
        }
      } else {
        const base = youtube ? '/api/youtube-sources' : '/api/podcast-sources'
        const path = base + (subscribed ? '/' + sourceId : '') + '?collectorInstanceId=' + id
        const response = await fetch(path, subscribed ? {method: 'DELETE'} : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            channel: handle.slice(handle.indexOf(':') + 1),
            category: youtube && !existing?.manual ? category : undefined,
            fromAuthor: true,
            resumeSourceId: blocked ? sourceId : undefined,
          }),
        })
        const result = await response.json()
        if (!response.ok) throw Error(result.error || t('请稍后重试'))
        if (subscribed) {
          if (youtube ? result.id !== sourceId : !result.ok) throw Error(t('未收到取消订阅确认'))
        } else {
          if (!result.enabled || !result.manual || !result.id) throw Error(t('未收到订阅确认'))
          sourceId = result.id
          account = !!result.account
        }
      }
      const rest = members.filter((m) => m.instanceId !== id)
      if (sourceId && (!subscribed || account))
        rest.push({instanceId:id, sourceId, enabled:true, manual:!subscribed, account})
      setMembers(rest)
      onChange(id, resolved)
      window.dispatchEvent(new Event('silk-collectors'))
      close()
    } catch (error) {
      setMessage((subscribed ? t('取消订阅失败，') : t('订阅失败，')) + failure(error))
    } finally {
      setBusy(false)
    }
  }
  const any = choices.some((option) => option.subscribed)
  const single = choices.length === 1 ? choices[0] : null
  const issue = message && (
    <span role="alert" className="col-start-2 col-end-[-1] min-w-0 break-words text-xs text-destructive">
      {t(message)}
      {!members && (
        <button type="button" className="ml-2 text-primary" onClick={() => setRetry((n) => n + 1)}>
          {t('重试')}
        </button>
      )}
    </span>
  )
  return (
    <>
      {members && choices.length > 0 && (
        <button
          type="button"
          data-author-subscription
          disabled={busy || (!!single && !single.available)}
          className="col-start-3 row-start-1 inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-full border border-primary/40 px-2 text-xs font-medium sm:px-3 text-primary disabled:opacity-60"
          onClick={() => (single ? select(single) : setPicking(true))}
        >
          {!any && !busy && <Plus size={14} />}
          {busy ? t('处理中…') : any ? t('已订阅') : t('订阅')}
        </button>
      )}
      {!selected && issue}
      {single && !single.available && !any && (
        <span className="col-start-2 col-end-[-1] min-w-0 break-words text-xs">{t(single.row.reason)}</span>
      )}
      {picking && (
        <Modal title={t('选择订阅实例')} close={close}>
          {choices.map((option) => {
            const { row, subscribed, available } = option
            return (
              <button key={row.id} className="ci-row" disabled={!available} onClick={() => select(option)}>
                <span>
                  {display(row)}
                  <small>
                    {t(labels[row.kind])} {platform === 'x' && !row.enabled ? t('实例已暂停') : t(row.reason)}
                  </small>
                </span>
                <small>{subscribed ? t('已订阅') : t('订阅')}</small>
              </button>
            )
          })}
        </Modal>
      )}
      {selected && (
        <Modal
          title={selected.subscribed ? t('取消作者订阅') : selected.blocked ? t('解除屏蔽并订阅') : t('订阅 YouTube 频道')}
          close={() => {
            if (!busy) close()
          }}
        >
          <b>{display(selected.row)}</b>
          {selected.subscribed ? (
            <>
              <p>{t('确认取消对')} {subject} {t('的订阅？')}</p>
              <small>{selected.existing?.account && t('账号订阅仍会继续采集。')}{t('已收录的帖子和分类会保留。')}</small>
              <button className="ci-remove" disabled={busy} onClick={() => void save(selected)}>
                {busy ? t('处理中…') : t('取消订阅')}
              </button>
            </>
          ) : (
            <>
              {selected.blocked && <p>{subject} {t('已屏蔽，是否解除屏蔽并订阅？')}</p>}
              {needsCategory && (
                <>
                  <label htmlFor="author-subscription-category">{t('默认分类')}</label>
                  <select
                    id="author-subscription-category"
                    value={category}
                    disabled={busy}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    <option value="" disabled>{t('请选择分类')}</option>
                    {categories?.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  {!categories?.length && <p role="alert">{t('暂时无法加载分类，请刷新后重试')}</p>}
                </>
              )}
              <div className="ci-line">
                <button disabled={busy} onClick={close}>{t('取消')}</button>
                <button disabled={busy || (needsCategory && !category) || !selected.available} onClick={() => void save(selected)}>
                  {busy ? t('正在订阅…') : selected.blocked ? t('解除屏蔽并订阅') : t('确认订阅')}
                </button>
              </div>
            </>
          )}
          {issue}
        </Modal>
      )}
    </>
  )
}
const guide = {
  'x-api': {
    summary: '通过官方 API 读取关注、列表和作者',
    prepare: '连接成功后，在这里配置 X 应用并绑定账号。',
    commands: [],
  },
  'youtube-api': {
    summary: '同步账号订阅，或单独添加频道',
    prepare: '在配置文件中填写 COLLECTOR_YOUTUBE_API_KEY。账号订阅还需配置 OAuth，频道订阅可只用 API Key。安装 Python 3 后可辅助识别 Shorts。',
    commands: [],
  },
  xyz: {
    summary: '扫码同步账号订阅，或单独添加节目',
    prepare: '手动添加节目无需登录。扫码前请在配置文件中填写 COLLECTOR_XYZ_CHROMIUM_PATH 指向本机 Chromium 或 Chrome。',
    commands: [],
  },
}

function Platform({ kind }: { kind: CollectorKind }) {
  const Icon =
    kind === 'xyz' ? XiaoyuzhouPlatformIcon : kind === 'youtube-api' ? YouTubePlatformIcon : XPlatformIcon
  return <Icon className="size-5 shrink-0" />
}
function stateLabel(m: Collector) {
  if (!m.enabled) return m.pending ? t('暂停中') : t('已暂停')
  if (m.pending) return t('采集中')
  if (m.scheduled) return t('已启用')
  if (!m.lastSeen && !m.online) return t('待连接')
  return t('未采集')
}
function statusLine(m: Collector) {
  return [
    t(labels[m.kind]) === m.name ? '' : t(labels[m.kind]),
    m.online ? t('在线') : m.lastSeen ? t('离线') : '',
    stateLabel(m),
  ]
    .filter(Boolean)
    .join(' · ')
}

function NewInstance({
  kind,
  port,
  busy,
  failed,
  create,
  cancel,
}: {
  kind: CollectorKind
  port: number
  busy: boolean
  failed: boolean
  cancel: () => void
  create: (body: object) => void
}) {
  const local = 'http://127.0.0.1:' + port
  const [place, setPlace] = useState<Placement>('same')
  const [address, setAddress] = useState(local)
  const [error, setError] = useState('')
  return (
    <form
      className="ci-form"
      onSubmit={(e) => {
        e.preventDefault()
        const name = String(new FormData(e.currentTarget).get('name') || '').trim()
        try {
          if (!name) throw Error(t('请填写实例名称'))
          const serverUrl = serverAddress(address, place)
          setError('')
          create({ kind, name, placement: place, serverUrl })
        } catch (e) {
          setError((e as Error).message)
        }
      }}
    >
      <div className="flex items-center gap-2">
        <Platform kind={kind} />
        <b>{t(labels[kind])}</b>
      </div>
      <small>{t(guide[kind].prepare)}</small>
      <label>
        {t('实例名称')}
        <input disabled={busy} name="name" required maxLength={60} defaultValue={t(labels[kind])} autoComplete="off" />
      </label>
      <fieldset disabled={busy}>
        <legend>{t('采集器装在哪里？')}</legend>
        <div className="ci-toggle">
          {(['same', 'other'] as const).map((p) => (
            <button
              type="button"
              key={p}
              aria-pressed={place === p}
              onClick={() => {
                if (place === p) return
                setPlace(p)
                setError('')
                setAddress(p === 'same' ? local : location.protocol === 'https:' ? location.origin : '')
              }}
            >
              {p === 'same' ? t('与 Server 同机') : t('另一台设备')}
            </button>
          ))}
        </div>
      </fieldset>
      <label>
        {t('采集器访问的 Server 地址')}
        <input
          required
          autoComplete="off"
          spellCheck={false}
          type="url"
          disabled={busy}
          placeholder="https://silk.example.org"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      </label>
      <small>
        {place === 'same'
          ? t('端口以 Server 实际监听端口为准。')
          : t('填写采集机能访问的 HTTPS 地址，可以使用内网域名。')}
      </small>
      {error && <p role="alert">{t(error)}</p>}
      <div className="ci-line">
        <button type="button" disabled={busy} onClick={cancel}>{t('取消')}</button>
        <button className="ci-primary" disabled={busy}>
          {failed ? t('重试创建实例') : t('创建实例并获取配置')}
        </button>
      </div>
    </form>
  )
}

function Install({
  m,
  secret,
  busy,
  failed,
  reissue,
}: {
  m: Collector
  secret?: string
  busy: boolean
  failed: boolean
  reissue: () => void
}) {
  const [saved, setSaved] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const { kind, id } = m
  const file = 'silk-' + kind + '-' + id + '.env'
  const dir = 'collector-' + kind
  function download() {
    if (!secret || !m.serverUrl || !m.placement) return
    const blob = new Blob([envFile(kind, m.serverUrl, m.placement, secret)], { type: 'text/plain' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = file
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    setSaved(true)
  }
  return (
    <>
      <div className="ci-line">
        <b>{m.name}</b>
        <span className="ci-tag">{t('等待首次连接')}</span>
      </div>
      <small>
        {t('在')}{m.placement === 'same' ? t('本机') : t('另一台设备')}{t('上使用')} {dir}。
      </small>
      <div className="ci-block">
        <b>{file}</b>
        <div>
          <small>SILK_SERVER_URL</small>
          {m.serverUrl}
        </div>
        {secret ? (
          <>
            <div>
              <small>{tokenKeys[kind]}</small>••••••••••••••••
            </div>
            <button className="ci-primary" onClick={download}>
              {saved ? t('再次下载配置文件') : t('下载实例配置文件')}
            </button>
            <small>{t('包含专用连接令牌。离开后无法再次查看，请妥善保管。')}</small>
          </>
        ) : (
          <>
            <b>{t('继续安装')}</b>
            <small>{t('使用已保存的文件启动采集器。文件遗失时可重新生成。')}</small>
            {confirm ? (
              <>
                <p>{t('保留当前实例，原连接令牌将立即失效。')}</p>
                <div className="ci-line">
                  <button onClick={() => setConfirm(false)}>{t('取消')}</button>
                  <button disabled={busy} onClick={reissue}>
                    {failed ? t('重试重新生成') : t('确认重新生成')}
                  </button>
                </div>
              </>
            ) : (
              <button onClick={() => setConfirm(true)}>{t('重新生成配置')}</button>
            )}
          </>
        )}
      </div>
      <details open={saved || !secret}>
        <summary>{t('在采集机上启动')} {t(labels[kind])}</summary>
        {m.placement === 'same' ? <small>
          {t('将下载的文件保存到数据目录，命名为 {kind}.env，权限设为 600。默认目录为 ~/.local/share/silkreader。', {kind})}{' '}
          {kind !== 'x-api' && t(guide[kind].prepare)}{' '}
          {t('停止当前服务后重新运行 ./start.sh。')}{' '}{kind === 'x-api' && t(guide[kind].prepare)}
        </small> : <>
        <small>
          {t('准备 Node.js 24。')}{' '}{t(guide[kind].prepare)}{' '}
          {t('将配置文件放入解压目录下的 {dir} 目录，勿提交到仓库。', {dir})}
        </small>
        <pre>
          {[
            'cd ' + dir,
            'chmod 600 ' + file,
            ...guide[kind].commands,
            'node --env-file=' + file + ' service.mjs',
          ].join('\n')}
        </pre>
        </>}
      </details>
      <small>{t('连接后本页自动更新，也可稍后从设置继续。')}</small>
    </>
  )
}

type InstancePatch = { name: string } | { intervalMinutes: number } | { enabled: boolean }
function InstanceEditor({ m, busy, save, needsSetup }: {
  m: Collector
  busy: boolean
  needsSetup: boolean
  save: (patch: InstancePatch) => Promise<void>
}) {
  const [name, setName] = useState<string>()
  const [nameError, setNameError] = useState('')
  const interval = useAutoSave(m.intervalMinutes, (intervalMinutes) => save({ intervalMinutes }), busy)
  const [toggleError, setToggleError] = useState('')
  async function toggle() {
    setToggleError('')
    try {
      await save({ enabled: !m.enabled })
    } catch (e) {
      setToggleError(failure(e))
    }
  }
  return (
    <>
      <button className="ci-primary" disabled={busy} onClick={toggle}>
        {m.enabled ? t('暂停采集') : needsSetup ? t('启用实例') : t('恢复采集')}
      </button>
      {toggleError && <Retry reason={toggleError} busy={busy} retry={toggle} />}
      {!m.enabled && (
        <small>
          {m.pending
            ? t('已暂停新任务，等待现有任务结束。')
            : needsSetup
              ? t('启用实例后可继续配置。')
              : t('已暂停接收新任务，订阅保留。')}
        </small>
      )}
      <form
        className="ci-line"
        onReset={() => {
          setName(undefined)
          setNameError('')
        }}
        onSubmit={async (e) => {
          e.preventDefault()
          setNameError('')
          try {
            await save({ name: (name ?? m.name).trim() })
            setName(undefined)
          } catch (e) {
            setNameError(failure(e))
          }
        }}
      >
        <input
          name="name"
          aria-label={t('采集器名称')}
          value={name ?? m.name}
          onChange={(e) => setName(e.target.value)}
          disabled={busy}
          maxLength={60}
          required
        />
        {name !== undefined && <button type="reset" disabled={busy}>{t('取消')}</button>}
        <button type="submit" disabled={busy}>{nameError ? t('重试保存') : t('保存')}</button>
      </form>
      {nameError && <small role="alert">{t('名称保存失败，')}{nameError}</small>}
      {(m.kind === 'x-api') && (
        <>
          <label className="ci-line">
            {t('采集间隔')}
            <select
              name="intervalMinutes"
              aria-label={t('采集间隔')}
              disabled={busy}
              value={interval.value}
              onChange={(e) => void interval.change(Number(e.target.value))}
            >
              {collectionIntervals.map((v) => <option key={v} value={v}>{v} {t('分钟')}</option>)}
            </select>
          </label>
          {interval.retry}
        </>
      )}
    </>
  )
}

type Screen = 'list' | 'pick' | 'create' | 'manage'
export function CollectorSettings({ onSetupRows }: {
  onSetupRows?: (rows: Collector[]) => void
}) {
  const [review, setReview] = useState<InstanceReview>()
  const receive = useCallback((rows: Collector[], reason: CheckReason) => {
    onSetupRows?.(rows)
    setReview((current) => {
      if (!current) return current
      const next = rows.find((row) => row.id === current.id)
      return checkInstance(current, next, reason)
    })
  }, [onSetupRows])
  const { rows, setup, error, refresh } = useCollectors(undefined, receive, onSetupRows ? 4000 : undefined)
  const [screen, setScreen] = useState<Screen>('list')
  const [deleting, setDeleting] = useState(false)
  const [selected, setSelected] = useState<number>()
  const [kind, setKind] = useState<CollectorKind>('x-api')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const live = rows.find((x) => x.id === selected)
  const m = review ? review.shown : live
  const update = review?.update
  const revision = review?.revision ?? 0
  const free = setup?.supportedKinds.filter((k) => !rows.some((x) => x.kind === k)) ?? []
  const waiting = !!m?.canReissue && m.enabled
  const appReady = live?.online && live.configured !== undefined
  const needsSetup = m?.canReissue || (m?.kind === 'x-api' && !m.accountId)
  const fast = screen === 'manage' && (waiting || !!live?.pending || (!!secret && !m))
  useEffect(() => {
    if (!fast) return
    const handle = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 2500)
    return () => clearInterval(handle)
  }, [fast, refresh])
  const awaiting = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (waiting) awaiting.current = m?.id
    if (m?.lastSeen) {
      setSecret('')
      if (awaiting.current === m.id) {
        awaiting.current = undefined
        window.dispatchEvent(new Event('silk-collectors'))
      }
    }
  }, [m?.id, m?.lastSeen, waiting])
  function cancelDelete() {
    if (busy) return
    setDeleting(false)
    setMessage('')
  }
  function open(view: Screen, id?: number) {
    setDeleting(false)
    setSecret('')
    setMessage('')
    setSelected(id)
    setReview(
      view === 'manage' && id !== undefined
        ? { id, shown: rows.find((row) => row.id === id), revision: 0 }
        : undefined,
    )
    setScreen(view)
    if (view === 'manage' || view === 'pick') void refresh()
  }
  function reload() {
    window.dispatchEvent(new Event('silk-collectors'))
  }
  function saved(savedId = m?.id) {
    window.dispatchEvent(new CustomEvent('silk-collectors', { detail: { savedId } }))
  }
  function resolve(accept: boolean) {
    setReview((r) => r && resolveUpdate(r, accept))
    if (accept) {
      setDeleting(false)
      setMessage('')
      reload()
    }
  }
  async function saveFields(patch: InstancePatch) {
    if (!m || busy) throw Error(t('请稍后重试'))
    setBusy(true)
    try {
      const result = await api('/' + m.id, patch, 'PATCH')
      if (!result.saved) throw Error(t('未收到保存确认'))
      setReview((current) => current?.shown?.id === m.id
        ? { ...current, shown: { ...current.shown, ...patch } }
        : current)
      saved(m.id)
    } finally {
      setBusy(false)
    }
  }
  async function change(path: string, method: string, body?: object) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (path === '' && method === 'POST') {
        const current = await api()
        if (current.instances.some((r: Collector) => r.kind === kind)) {
          open('list')
          setMessage(t('这种类型已添加，请在采集器管理列表中查看。'))
          reload()
          return
        }
      }
      const data = await api(path, body, method)
      if (data.token) {
        setSelected(data.id)
        setReview({ id: data.id, revision: 0 })
        setSecret(data.token)
        setScreen('manage')
      } else if (method === 'DELETE') {
        open('list')
        setMessage(t('已删除「') + m?.name + t('」，可重新添加。'))
      }
      saved(data.token ? data.id : m?.id)
    } catch (e) {
      setMessage(t('操作失败，') + failure(e))
      void refresh()
    } finally {
      setBusy(false)
    }
  }
  const existing = rows.map((row) => (
    <button type="button" className="ci-row" key={row.id} onClick={() => open('manage', row.id)}>
      <Platform kind={row.kind} />
      <span className="grow">
        <b>{display(row)}</b>
        <small>{statusLine(row)}</small>
      </span>
      <ChevronRight size={17} />
    </button>
  ))
  const close = () => {
    if (!busy) open('list')
  }
  const alert = (message || error) && (
    <div className="ci-line">
      <small role={screen === 'list' && message ? 'status' : 'alert'}>{message || error}</small>
      {!message && <button disabled={busy} onClick={() => void refresh('manual')}>{t('重试读取')}</button>}
    </div>
  )
  return (
    <section className="ci-manager">
      <SettingsListHeader
        icon={RadioTower}
        title={t('采集器管理')}
        action={t('添加实例')}
        disabled={!free.length || !!error}
        onAdd={() => open('pick')}
      />
      <div className="ci-list">
        {existing}
        {!rows.length && (
          <div className="p-4">
            <b>{setup ? t('还没有采集器') : error ? t('采集器暂不可用') : t('正在读取…')}</b>
            {setup && <small>{t('点右上角的「添加实例」，选择要连接的类型。')}</small>}
          </div>
        )}
      </div>
      {screen === 'list' && alert}
      {screen !== 'list' && (
        <Modal
          settings={!onSetupRows}
          key={screen}
          close={close}
          title={screen === 'manage' ? waiting ? t('部署采集器') : t('实例管理') : t('添加实例')}
          back={
            screen === 'pick'
              ? undefined
              : () => {
                  if (!busy) open(screen === 'create' ? 'pick' : 'list')
                }
          }
        >
          {screen === 'pick' && (
            <>
              <b>{free.length ? t('选择采集器类型') : t('已添加全部可用类型')}</b>
              {free.map((k) => (
                <button
                  key={k}
                  className="ci-row"
                  onClick={() => {
                    setKind(k)
                    open('create')
                  }}
                >
                  <Platform kind={k} />
                  <span className="grow">
                    {t(labels[k])}
                    <small>{t(guide[k].summary)}</small>
                  </span>
                  <Plus size={18} />
                </button>
              ))}
            </>
          )}
          {screen === 'create' && (
            <NewInstance
              kind={kind}
              port={setup?.serverPort ?? 3000}
              busy={busy}
              failed={!!message}
              cancel={() => open('pick')}
              create={(body) => void change('', 'POST', body)}
            />
          )}
          {screen === 'manage' && !m && (
            <p>{busy || secret ? t('正在读取实例…') : t('实例已移除')}</p>
          )}
          {screen === 'manage' && m && (
            <>
              {waiting ? (
                <Install
                  m={m}
                  secret={secret}
                  busy={busy}
                  failed={!!message}
                  reissue={() => void change('/' + m.id + '/reissue', 'POST')}
                />
              ) : (
                <>
                  <div className="ci-line">
                    <b>{m.name}</b>
                    <span className="ci-tag">{stateLabel(m)}</span>
                  </div>
                  <div className="ci-block ci-application">
                    <div className="ci-line">
                      <b>
                        {t(labels[m.kind])} · {m.online ? t('在线') : m.lastSeen ? t('离线') : t('待连接')}
                      </b>
                      <button onClick={() => void refresh('manual')}>{t('刷新状态')}</button>
                    </div>
                    <small>
                      {m.handle} {t(statusNames[m.authStatus])} {t('· 最近连接')} {date(m.lastSeen)}
                    </small>
                    <div className="ci-line">
                      <span>{t('订阅')}</span>
                      <b>{m.subscriptions} {t('项')}</b>
                    </div>
                    <div className="ci-line">
                      <span>{t('进行中的任务')}</span>
                      <b>{m.pending} {t('个')}</b>
                    </div>
                    {m.latest && (
                      <small>
                        {t('最近任务')} {t(taskLabels[m.latest.status] || m.latest.status)}{' '}
                        {m.latest.finishedAt && date(m.latest.finishedAt)}
                      </small>
                    )}
                    {m.lastError && <p role="alert">{m.lastError}</p>}
                  </div>
                  <InstanceEditor
                    key={'edit-' + m.id + '-' + revision}
                    m={m}
                    busy={busy}
                    needsSetup={needsSetup}
                    save={saveFields}
                  />
                  {m.kind === 'x-api' && m.enabled && (
                    <>
                      {/* Preserve the draft when the socket temporarily loses its application report. */}
                      {m.configured !== undefined && (
                        <div hidden={!appReady}>
                          <Binding key={'binding-' + m.id + '-' + revision} m={m} done={saved} />
                        </div>
                      )}
                      {!appReady && <small>{t('实例上线后可配置 X 应用。')}</small>}
                    </>
                  )}
                </>
              )}
              <div className="ci-danger">
                <button disabled={busy || !m.canDelete} onClick={() => {
                  setMessage('')
                  setDeleting(true)
                }}>
                  {t('删除实例')}
                </button>
                {!m.canDelete && (
                  <small>{m.scheduled ? t('请先暂停采集，再删除实例。') : t('请等待进行中的任务结束。')}</small>
                )}
              </div>
            </>
          )}
          {!deleting && alert}
        </Modal>
      )}
      {deleting && m && (
        <Modal settings={!onSetupRows} title={t('删除实例')} close={cancelDelete} back={cancelDelete}>
          <b>{t('删除「')}{m.name}」？</b>
          <div className="ci-block">
            <b>
              {m.subscriptions
                ? t('同时移除这台采集器的') + ' ' + m.subscriptions + ' ' + t('项订阅。')
                : t('这个实例没有订阅。')}
            </b>
            <p>{t('连接令牌立即失效。重建实例后需重新配置订阅。')}</p>
            <p>{t('保留历史帖子、已读状态和收藏。')}</p>
          </div>
          <small>{t('不会卸载采集机上的程序。')}</small>
          <div className="ci-line">
            <button disabled={busy} onClick={cancelDelete}>{t('取消')}</button>
            <button
              className="ci-remove"
              disabled={busy || !m.canDelete}
              onClick={() => void change('/' + m.id, 'DELETE')}
            >
              {message ? t('重试删除') : t('确认删除')}
            </button>
          </div>
          {alert}
        </Modal>
      )}
      {update && !update.dismissed && !busy && (
        <Modal settings={!onSetupRows} title={t('实例信息有变化')} close={() => resolve(false)}>
          <p>
            {update.next && m
              ? t('服务器上的') + update.changes.map(key => t(key)).join(locale() === 'zh-CN' ? '、' : ', ') + t('有变化。')
              : update.changes[0] + '。'}
          </p>
          <small>{t('确认后将用服务器数据覆盖所有字段，未保存的输入会丢失。')}</small>
          <div className="ci-line">
            <button onClick={() => resolve(false)}>{t('取消')}</button>
            <button className="ci-primary" onClick={() => resolve(true)}>
              {t('确认更新')}
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
