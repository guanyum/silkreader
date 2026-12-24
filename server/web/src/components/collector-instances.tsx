import {
  collectionIntervals,
  envFile,
  serverAddress,
  tokenKeys,
  type CollectorKind,
  type Placement,
} from '../../../shared/collector-setup'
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
  category: string
  enabled: number | boolean
  target: string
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
    ? new Date(v).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '暂无'
const base = '/api/collector-instances'
async function api<T = any>(url = '', body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
  const response = await fetch(base + url, {
    method,
    signal: AbortSignal.timeout(url.includes('/oauth') ? 90_000 : 30_000),
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw Error(data?.error || '服务器未返回有效结果，请重试')
  return data
}

function failure(error: unknown) {
  if (error instanceof Error && error.name === 'TimeoutError') return '请求超时，请先核对当前状态'
  return error instanceof TypeError ? '无法连接服务器，请检查网络' : (error as Error).message
}

function Retry({ reason, busy, retry }: { reason: string; busy: boolean; retry: () => void }) {
  return (
    <div className="ci-line">
      <small role="alert">保存失败，{reason}</small>
      <button type="button" disabled={busy} onClick={retry}>重试</button>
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
      <Retry reason={error} busy={busy} retry={() => void change(draft)} />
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
            <button aria-label="返回" onClick={back}>
              <ChevronLeft />
            </button>
          )}
          <strong className={settings ? 'settings-page-title' : undefined}>{title}</strong>
          <button onClick={close} aria-label="关闭">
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
    async (cap: Capability, platform: 'x' | 'youtube' = 'x', exclude: number[] = []) => {
      const { instances } = await api<{ instances: Collector[] }>('?capability=' + cap)
      const rows = instances.filter(
        (r) =>
          !exclude.includes(r.id) &&
          (platform === 'youtube' ? r.kind === 'youtube-api' : r.kind.startsWith('x-')),
      )
      if (!rows.length) throw Error('没有可用的采集器')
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
      <Modal title="选择采集器" close={() => pick.finish()}>
        {pick.rows.map((m) => (
          <button className="ci-row" key={m.id} disabled={!m.available} onClick={() => pick.finish(m.id)}>
            <span>
              {display(m)}
              <small>
                {labels[m.kind]} {m.reason}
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
      ? '放弃更换 X 应用？待授权的新配置将被删除，原应用和订阅保留。'
      : '撤销 X 应用配置？待授权的应用配置将被删除。')) return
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
      if (!result.saved) throw Error('未收到保存确认')
      form?.reset()
      done()
    } catch (e) {
      setFailedAction(form ? 'configure' : 'discard')
      setMessage('保存失败，' + failure(e))
    } finally {
      setBusy(false)
    }
  }
  async function start() {
    setBusy(true)
    setMessage('')
    const w = window.open('about:blank', '_blank')
    try {
      if (!w) throw Error('请允许浏览器打开授权页面')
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
        <b>X 应用</b>
        <div className="ci-line">
          <button onClick={() => setPanel('authorize')}>重新授权</button>
          {m.appRevision && <button onClick={() => setPanel('edit')}>更换 X 应用</button>}
        </div>
      </div>
    )
  }
  if (!m.configured && !m.appRevision) {
    return (
      <div className="ci-block">
        <b>配置 X 应用</b>
        <small>采集器尚不支持网页配置，请先升级采集器。</small>
      </div>
    )
  }
  return (
    <div className="ci-block ci-application">
      <b>
        {panel === 'edit'
          ? m.accountId
            ? '更换 X 应用'
            : '配置 X 应用'
          : switching
            ? '授权新应用'
            : m.accountId
              ? '重新授权'
              : '绑定 X 账号'}
      </b>
      {m.accountId && (switching || panel === 'edit') && (
        <small>请使用原账号 {m.handle} 授权。确认切换前仍由原应用采集，订阅和进度保留。</small>
      )}
      {stage === 'idle' ? (
        <>
          <select aria-label="授权方式" disabled={busy} value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="manual">手动回填 · 手机或 NAS</option>
            <option value="local">本机自动回调</option>
            <option value="https" disabled={!options.https}>
              HTTPS 自动回调
            </option>
          </select>
          <small>请先在自己的 X 应用中登记以下回调地址</small>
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
                  placeholder="X 应用的 OAuth 2.0 Client ID"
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
                    aria-label="去 X 生成 Client Secret（新窗口）"
                  >
                    去 X 生成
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
                  placeholder="粘贴 X 签发的密钥"
                  disabled={busy || !canSendSecret}
                />
                <small id={secretId + '-help'}>公开客户端可留空，机密客户端必填。</small>
              </div>
              <small>
                {canSendSecret
                  ? '密钥仅保存在当前采集器，修改时需重新填写。'
                  : '如需填写密钥，网页和采集器都须使用 HTTPS 或本机连接。'}
              </small>
              <button className="ci-primary" disabled={busy} type="submit">
                {busy ? '正在保存…' : failedAction === 'configure' ? '重试保存并继续' : '保存并继续'}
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
                取消
              </button>
            </form>
          ) : (
            <>
              {m.pendingApp && <small>应用配置已保存，完成 X 授权后生效。</small>}
              {mode !== 'manual' && options[mode] && new URL(options[mode]).origin !== location.origin ? (
                <small>请用与回调地址一致的站点打开 Silk，或改用手动回填。</small>
              ) : (
                <button
                  className="ci-primary"
                  disabled={busy || !options[mode] || !m.online || !m.configured}
                  onClick={start}
                >
                  前往 X 授权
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
                    {m.accountId && !m.pendingApp ? '更换 X 应用' : '修改应用配置'}
                  </button>
                )}
                {m.pendingApp && (
                  <button disabled={busy} onClick={() => void saveApp()}>
                    {failedAction === 'discard' && '重试'}{switching ? '放弃更换' : '撤销配置'}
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
              <p>同意后，即使无法打开回跳页，也请立即复制地址栏完整链接并粘贴到这里。授权码仅 30 秒有效。</p>
              <input
                autoComplete="off"
                type="password"
                aria-label="回跳地址"
                placeholder="粘贴完整回跳地址"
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
            <p>等待 X 授权返回…</p>
          )}
        </>
      ) : (
        <>
          <strong>{account?.handle}</strong>
          {!switching && (
            <small>{m.accountId ? '原有订阅和进度将保留。' : '绑定后可以搜索和补抓。定时订阅默认关闭。'}</small>
          )}
          <button className="ci-primary" disabled={busy} onClick={confirm}>
            {switching ? '确认切换' : '确认绑定'}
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
          取消授权
        </button>
      )}
      {message && <p role="alert">{message}</p>}
    </div>
  )
}
type SourcePatch = { enabled: boolean } | { category: string } | { remove: true }

function SourceRow({ source: s, categories, busy, save, mode }: {
  mode?: 'subscription' | 'category'
  source: Source
  categories: string[]
  busy: boolean
  save: (patch: SourcePatch) => Promise<void>
}) {
  const enabled = useAutoSave(!!s.enabled, (enabled) => save({ enabled }), busy)
  const category = useAutoSave(s.category, (category) => save({ category }), busy)
  const [error, setError] = useState('')
  async function remove() {
    if (!window.confirm('移除订阅「' + s.name + '」？已收录的帖子会保留。')) return
    setError('')
    try {
      await save({ remove: true })
    } catch (e) {
      setError('移除失败，' + failure(e))
    }
  }
  if (mode === 'subscription') return (
    <div className="px-4 py-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 break-words font-medium">{s.name}</span>
        {s.kind !== 'following' && <button disabled={busy} className="shrink-0 text-destructive disabled:opacity-50"
          aria-label={'移除' + s.name} onClick={remove}>移除</button>}
        <span className="whitespace-nowrap text-xs text-muted-foreground">{enabled.value ? '已启用' : '已暂停'}</span>
        <Switch disabled={busy} checked={enabled.value} aria-label={(enabled.value ? '暂停' : '启用') + s.name}
          onCheckedChange={(value) => void enabled.change(value)} />
      </div>
      {(s.checkedAt || s.gaps > 0) && <small className="text-muted-foreground">
        {s.checkedAt && '最近检查 ' + date(s.checkedAt)}{s.gaps > 0 && ' · 可能有缺口 ' + s.gaps + ' 次'}
      </small>}
      {enabled.retry}
      {error && <small role="alert">{error}</small>}
    </div>
  )
  if (mode === 'category') return (
    <div className="ci-block">
      <label className="ci-line"><span className="min-w-0 break-words">{s.name}</span>
        <select aria-label={s.name + ' 分类'} disabled={busy} value={category.value}
          onChange={(e) => void category.change(e.target.value)}>
          {!categories.includes(s.category) && <option value={s.category}>{s.category || '未分类'}</option>}
          {categories.map(v => <option key={v}>{v}</option>)}
        </select>
      </label>
      {category.retry}
    </div>
  )
  return (
    <div className="ci-block">
      <div className="ci-line">
        <b>{s.name}</b>
        <label>
          <input
            type="checkbox"
            checked={enabled.value}
            disabled={busy}
            onChange={(e) => void enabled.change(e.target.checked)}
          />{' '}
          采集
        </label>
      </div>
      {enabled.retry}
      <small>
        {s.kind === 'author' ? '单作者' : s.kind === 'list' ? 'List' : '时间线'} ·{' '}
        {s.checkedAt ? date(s.checkedAt) : '尚未检查'}
        {s.gaps ? ' · 可能有缺口 ' + s.gaps + ' 次' : ''}
      </small>
      <div className="ci-line">
          <select
            disabled={busy}
            value={category.value}
            aria-label={s.name + ' 分类'}
            onChange={(e) => void category.change(e.target.value)}
          >
            {!s.category && <option value="">未分类</option>}
            {categories.map((v) => <option key={v}>{v}</option>)}
          </select>
        {['author', 'list'].includes(s.kind) && (
          <button disabled={busy} onClick={remove}>{error ? '重试移除' : '移除'}</button>
        )}
      </div>
      {category.retry}
      {error && <small role="alert">{error}</small>}
    </div>
  )
}

export function Sources({ m, done, categoryRevision }: { m: Collector; done: () => void; categoryRevision?: number }) {
  const [expanded, setExpanded] = useState({ list: false, author: false })
  const [dialog, setDialog] = useState<'add' | 'categories' | null>(null)
  const revision = m.subscriptionRevision
  const bound = m.kind !== 'x-api' || !!m.accountId
  const request = useRef(0)
  const path = '/' + m.id + '/sources'
  const [list, setList] = useState<Source[]>([])
  const [categories, setCategories] = useState<string[]>([])
  const defaultCategory = categories.includes('其他') ? '其他' : ''
  const [kind, setKind] = useState('list')
  const [readError, setReadError] = useState('')
  const [addError, setAddError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const current = ++request.current
    setReadError('')
    setBusy(true)
    try {
      const r = await api(path)
      if (current !== request.current) return
      setList(r.sources)
      setCategories(r.categories)
    } catch (e) {
      if (current === request.current) setReadError('未能读取订阅，' + failure(e))
    } finally {
      if (current === request.current) setBusy(false)
    }
  }, [path])
  useEffect(() => {
    if (bound) void load()
    return () => { request.current++ }
  }, [load, bound, categoryRevision, revision])
  async function change(data: object, id?: number) {
    setBusy(true)
    try {
      const result = await api(path + (id ? '/' + id : ''), data, id ? 'PATCH' : 'POST')
      if (id ? !result.saved : !result.id) throw Error('未收到保存确认')
      if (id) {
        setList((current) => 'remove' in data
          ? current.filter((item) => item.id !== id)
          : current.map((item) => item.id === id ? { ...item, ...data } : item))
      }
      done()
      // A failed readback must not offer to submit an already-added subscription again.
      await load()
    } finally {
      setBusy(false)
    }
  }
  const notice = (
      readError && (
        <div className="ci-line">
          <small role="alert">{readError}</small>
          <button disabled={busy} onClick={load}>重试读取</button>
        </div>
      )
  )
  const form = (
      <form
        className="ci-block"
        onReset={() => {
          setKind('list')
          setDialog(null)
          setAddError('')
        }}
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget
          setAddError('')
          try {
            await change({ kind, ...Object.fromEntries(new FormData(form)) })
            form.reset()
          } catch (e) {
            setAddError('添加失败，' + failure(e))
          }
        }}
      >
        <div className="ci-line">
          <b>添加订阅</b>
          {m.kind === 'x-api' && (
            <select disabled={busy} aria-label="来源类型" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="list">List</option>
              <option value="author">单作者</option>
            </select>
          )}
        </div>
        {kind === 'list' && <input disabled={busy} name="name" placeholder="列表名称" required />}
        <input
          disabled={busy}
          key={kind}
          name="target"
          placeholder={kind === 'list' ? '粘贴 X List 链接' : '@账号或 X 主页地址'}
          required
        />
        <select key={defaultCategory} disabled={busy} name="category" aria-label="默认分类" defaultValue={defaultCategory}>
          {!defaultCategory && categories.length > 0 && <option value="">未分类</option>}
          {categories.map((v) => <option key={v}>{v}</option>)}
        </select>
        {addError && <small role="alert">{addError}</small>}
        <div className="ci-line">
          <button type="reset" disabled={busy}>取消</button>
          <button type="submit" className="ci-primary" disabled={busy || !categories.length}>
            {addError ? '重试添加订阅' : '添加订阅'}
          </button>
        </div>
      </form>
  )
  if (m.kind === 'x-api') {
    const disabled = busy || !m.enabled || !m.accountId
    const render = (s: Source, mode: 'subscription' | 'category') =>
      <SourceRow key={s.id} source={s} mode={mode} busy={disabled} categories={categories} save={data => change(data, s.id)} />
    const group = (type: 'author' | 'list', label: string) => {
      const items = list.filter(s => s.kind === type)
      const paused = items.filter(s => !s.enabled).length
      return <div className="divide-y divide-border">
        <button type="button" className="flex w-full items-center gap-2 px-4 py-3 text-left"
          aria-expanded={expanded[type]} onClick={() => setExpanded(old => ({ ...old, [type]: !old[type] }))}>
          <b className="flex-1 font-medium">{label}</b>
          <span className="text-muted-foreground">{items.length} 个{paused > 0 && ' · ' + paused + ' 个已暂停'}</span>
          {expanded[type] ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4 text-muted-foreground" />}
        </button>
        {expanded[type] && (items.length ? items.map(s => render(s, 'subscription')) :
          <p className="p-4 text-muted-foreground">还没有{label}。</p>)}
      </div>
    }
    return <section aria-label="X API 订阅">
      <SettingsListHeader icon={XPlatformIcon} title="X API" action="添加订阅"
        disabled={disabled || !!readError} onAdd={() => setDialog('add')} />
      {notice}
      {!m.enabled && <p className="mb-2 text-sm text-muted-foreground">实例已暂停，恢复采集后可编辑订阅。</p>}
      {!m.accountId ? <p className="text-sm text-muted-foreground">请先在实例管理中绑定 X 账号。</p> :
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border text-sm">
          {list.filter(s => s.kind === 'following').map(s => render(s, 'subscription'))}
          {group('list', '手动列表')}
          {group('author', '作者订阅')}
          <button className="flex w-full items-center gap-2 px-4 py-3 text-left" disabled={!list.length}
            onClick={() => setDialog('categories')}>
            <b className="flex-1 font-medium">来源分类</b><ChevronRight className="size-4 text-muted-foreground" />
          </button>
        </div>}
      {dialog === 'categories' && <Modal settings title="来源分类" close={() => setDialog(null)}>
        {list.map(s => render(s, 'category'))}
      </Modal>}
      {dialog === 'add' && m.enabled && m.accountId && <Modal settings title="添加 X API 订阅"
        close={() => { if (!busy) { setDialog(null); setAddError(''); setKind('list') } }}>
        {form}
      </Modal>}
    </section>
  }
  return (
    <>
      <b>订阅来源</b>
      {notice}
      {list.map((s) => (
        <SourceRow key={s.id} source={s} categories={categories} busy={busy} save={(data) => change(data, s.id)} />
      ))}
      {form}

    </>
  )
}
type Membership = { instanceId: number; sourceId?: number }
export function AuthorSubscription({
  handle,
  rows,
  categories,
  onChange,
}: {
  handle: string
  rows: Collector[]
  categories: string[] | null
  onChange: (id: number) => void
}) {
  const youtube = handle.startsWith('yt:')
  const podcast = handle.startsWith('xyz:')
  const kind = youtube ? 'youtube-api' : podcast ? 'xyz' : 'x-api'
  const choices = rows.filter(
    (r) =>
      r.kind === kind && r.capabilities.includes('subscribe_author') && (kind !== 'x-api' || r.accountId),
  )
  const [members, setMembers] = useState<Membership[]>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [target, setTarget] = useState<number>()
  const [category, setCategory] = useState('')
  const [picking, setPicking] = useState(false)
  const signature = choices.map((r) => r.id + '.' + r.subscriptions).join(',')
  useEffect(() => {
    if (!signature) return
    const controller = new AbortController()
    void fetch('/api/author-subscriptions?author=' + encodeURIComponent(handle), {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error()
        const data = await r.json()
        if (!controller.signal.aborted) setMembers(data.subscriptions)
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage('暂时无法读取订阅状态')
      })
    return () => controller.abort()
  }, [handle, signature])
  if (!choices.length) return null
  const subscribed = (id: number) => members?.find((m) => m.instanceId === id)
  const available = (r: Collector) => r.enabled && (kind !== 'x-api' || r.available)
  const selected = choices.find((r) => r.id === target)
  const close = () => {
    setTarget(undefined)
    setCategory('')
    setPicking(false)
  }
  async function subscribe(row: Collector, category?: string) {
    if (busy || !members) return
    const id = row.id,
      old = subscribed(id)
    setMessage('')
    setPicking(false)
    if (old) {
      if (kind !== 'x-api' || !old.sourceId || !confirm('取消 ' + handle + ' 在 ' + row.name + ' 的订阅？'))
        return
    } else if (youtube && !category) {
      setTarget(id)
      return
    }
    setBusy(true)
    try {
      if (old) {
        await api('/' + id + '/sources/' + old.sourceId, { remove: true }, 'PATCH')
        setMembers(members.filter((m) => m.instanceId !== id))
      } else {
        let result
        if (kind === 'x-api') result = await api('/' + id + '/sources', { kind: 'author', target: handle })
        else {
          const path = youtube ? '/api/youtube-sources' : '/api/podcast-sources'
          const response = await fetch(path + '?collectorInstanceId=' + id, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              channel: handle.slice(handle.indexOf(':') + 1),
              category,
              fromAuthor: true,
            }),
          })
          result = await response.json()
          if (!response.ok) throw Error(result.error || '请稍后重试')
        }
        setMembers([...members, { instanceId: id, sourceId: result.id }])
      }
      onChange(id)
      window.dispatchEvent(new Event('silk-collectors'))
    } catch (error) {
      setMessage(
        (old ? '取消订阅失败，' : '订阅失败，') + (error instanceof Error ? error.message : '请重试'),
      )
    } finally {
      setBusy(false)
      close()
    }
  }
  const all = !!members && choices.every((r) => subscribed(r.id))
  const single = choices.length === 1 ? choices[0] : null
  const disabled = busy || !members || (all && kind !== 'x-api') || !!(single && !available(single))
  return (
    <>
      {members && (
        <button
          type="button"
          data-author-subscription
          disabled={disabled}
          className="col-start-3 row-start-1 inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-full border border-primary/40 px-2 text-xs font-medium sm:px-3 text-primary disabled:opacity-60"
          onClick={() => (single ? void subscribe(single) : setPicking(true))}
        >
          {!all && !busy && <Plus size={14} />}
          {busy ? '处理中…' : all ? '已订阅' : '订阅'}
        </button>
      )}
      {message ? (
        <span role="alert" className="col-start-2 col-end-[-1] min-w-0 break-words text-xs text-destructive">
          {message}
        </span>
      ) : single && !available(single) && !all ? (
        <span className="col-start-2 col-end-[-1] min-w-0 break-words text-xs">{single.reason}</span>
      ) : null}
      {picking && (
        <Modal title="选择订阅实例" close={close}>
          {choices.map((row) => (
            <button
              key={row.id}
              className="ci-row"
              disabled={!available(row) || (!!subscribed(row.id) && kind !== 'x-api')}
              onClick={() => void subscribe(row)}
            >
              {display(row)}
              <small>{subscribed(row.id) ? '已订阅' : !available(row) ? row.reason : ''}</small>
            </button>
          ))}
        </Modal>
      )}
      {selected && youtube && (
        <Modal
          title="订阅 YouTube 频道"
          close={() => {
            if (!busy) close()
          }}
        >
          <label htmlFor="author-subscription-category">默认分类</label>
          <select
            id="author-subscription-category"
            value={category}
            disabled={busy}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="" disabled>
              请选择分类
            </option>
            {categories?.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {!categories?.length && <p role="alert">暂时无法加载分类，请刷新后重试</p>}
          <div className="ci-line">
            <button disabled={busy} onClick={close}>
              取消
            </button>
            <button
              disabled={busy || !category || !available(selected)}
              onClick={() => void subscribe(selected, category)}
            >
              {busy ? '正在订阅…' : '确认订阅'}
            </button>
          </div>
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
  if (!m.enabled) return m.pending ? '暂停中' : '已暂停'
  if (m.pending) return '采集中'
  if (m.scheduled) return '已启用'
  if (!m.lastSeen && !m.online) return '待连接'
  return '未采集'
}
function statusLine(m: Collector) {
  return [
    labels[m.kind] === m.name ? '' : labels[m.kind],
    m.online ? '在线' : m.lastSeen ? '离线' : '',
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
          if (!name) throw Error('请填写实例名称')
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
        <b>{labels[kind]}</b>
      </div>
      <small>{guide[kind].prepare}</small>
      <label>
        实例名称
        <input disabled={busy} name="name" required maxLength={60} defaultValue={labels[kind]} autoComplete="off" />
      </label>
      <fieldset disabled={busy}>
        <legend>采集器装在哪里？</legend>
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
              {p === 'same' ? '与 Server 同机' : '另一台设备'}
            </button>
          ))}
        </div>
      </fieldset>
      <label>
        采集器访问的 Server 地址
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
          ? '端口以 Server 实际监听端口为准。'
          : '填写采集机能访问的 HTTPS 地址，可以使用内网域名。'}
      </small>
      {error && <p role="alert">{error}</p>}
      <div className="ci-line">
        <button type="button" disabled={busy} onClick={cancel}>取消</button>
        <button className="ci-primary" disabled={busy}>
          {failed ? '重试创建实例' : '创建实例并获取配置'}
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
        <span className="ci-tag">等待首次连接</span>
      </div>
      <small>
        在{m.placement === 'same' ? '本机' : '另一台设备'}上使用 {dir}。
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
              {saved ? '再次下载配置文件' : '下载实例配置文件'}
            </button>
            <small>包含专用连接令牌。离开后无法再次查看，请妥善保管。</small>
          </>
        ) : (
          <>
            <b>继续安装</b>
            <small>使用已保存的文件启动采集器。文件遗失时可重新生成。</small>
            {confirm ? (
              <>
                <p>保留当前实例，原连接令牌将立即失效。</p>
                <div className="ci-line">
                  <button onClick={() => setConfirm(false)}>取消</button>
                  <button disabled={busy} onClick={reissue}>
                    {failed ? '重试重新生成' : '确认重新生成'}
                  </button>
                </div>
              </>
            ) : (
              <button onClick={() => setConfirm(true)}>重新生成配置</button>
            )}
          </>
        )}
      </div>
      <details open={saved || !secret}>
        <summary>在采集机上启动 {labels[kind]}</summary>
        {m.placement === 'same' ? <small>
          将下载的文件保存到数据目录，命名为 {kind}.env，权限设为 600。默认目录为 ~/.local/share/silkreader。
          {kind !== 'x-api' && guide[kind].prepare}停止当前服务后重新运行 ./start.sh。{kind === 'x-api' && guide[kind].prepare}
        </small> : <>
        <small>
          准备 Node.js 24。{guide[kind].prepare}
          将配置文件放入解压目录下的 {dir} 目录，勿提交到仓库。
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
      <small>连接后本页自动更新，也可稍后从设置继续。</small>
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
        {m.enabled ? '暂停采集' : needsSetup ? '启用实例' : '恢复采集'}
      </button>
      {toggleError && <Retry reason={toggleError} busy={busy} retry={toggle} />}
      {!m.enabled && (
        <small>
          {m.pending
            ? '已暂停新任务，等待现有任务结束。'
            : needsSetup
              ? '启用实例后可继续配置。'
              : '已暂停接收新任务，订阅保留。'}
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
          aria-label="采集器名称"
          value={name ?? m.name}
          onChange={(e) => setName(e.target.value)}
          disabled={busy}
          maxLength={60}
          required
        />
        {name !== undefined && <button type="reset" disabled={busy}>取消</button>}
        <button type="submit" disabled={busy}>{nameError ? '重试保存' : '保存'}</button>
      </form>
      {nameError && <small role="alert">名称保存失败，{nameError}</small>}
      {(m.kind === 'x-api') && (
        <>
          <label className="ci-line">
            采集间隔
            <select
              name="intervalMinutes"
              aria-label="采集间隔"
              disabled={busy}
              value={interval.value}
              onChange={(e) => void interval.change(Number(e.target.value))}
            >
              {collectionIntervals.map((v) => <option key={v} value={v}>{v} 分钟</option>)}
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
    if (!m || busy) throw Error('请稍后重试')
    setBusy(true)
    try {
      const result = await api('/' + m.id, patch, 'PATCH')
      if (!result.saved) throw Error('未收到保存确认')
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
          setMessage('这种类型已添加，请在采集器管理列表中查看。')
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
        setMessage('已删除「' + m?.name + '」，可重新添加。')
      }
      saved(data.token ? data.id : m?.id)
    } catch (e) {
      setMessage('操作失败，' + failure(e))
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
      {!message && <button disabled={busy} onClick={() => void refresh('manual')}>重试读取</button>}
    </div>
  )
  return (
    <section className="ci-manager">
      <SettingsListHeader
        icon={RadioTower}
        title="采集器管理"
        action="添加实例"
        disabled={!free.length || !!error}
        onAdd={() => open('pick')}
      />
      <div className="ci-list">
        {existing}
        {!rows.length && (
          <div className="p-4">
            <b>{setup ? '还没有采集器' : error ? '采集器暂不可用' : '正在读取…'}</b>
            {setup && <small>点右上角的「添加实例」，选择要连接的类型。</small>}
          </div>
        )}
      </div>
      {screen === 'list' && alert}
      {screen !== 'list' && (
        <Modal
          settings={!onSetupRows}
          key={screen}
          close={close}
          title={screen === 'manage' ? waiting ? '部署采集器' : '实例管理' : '添加实例'}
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
              <b>{free.length ? '选择采集器类型' : '已添加全部可用类型'}</b>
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
                    {labels[k]}
                    <small>{guide[k].summary}</small>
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
            <p>{busy || secret ? '正在读取实例…' : '实例已移除'}</p>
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
                        {labels[m.kind]} · {m.online ? '在线' : m.lastSeen ? '离线' : '待连接'}
                      </b>
                      <button onClick={() => void refresh('manual')}>刷新状态</button>
                    </div>
                    <small>
                      {m.handle} {statusNames[m.authStatus]} · 最近连接 {date(m.lastSeen)}
                    </small>
                    <div className="ci-line">
                      <span>订阅</span>
                      <b>{m.subscriptions} 项</b>
                    </div>
                    <div className="ci-line">
                      <span>进行中的任务</span>
                      <b>{m.pending} 个</b>
                    </div>
                    {m.latest && (
                      <small>
                        最近任务 {taskLabels[m.latest.status] || m.latest.status}{' '}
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
                      {!appReady && <small>实例上线后可配置 X 应用。</small>}
                    </>
                  )}
                </>
              )}
              <div className="ci-danger">
                <button disabled={busy || !m.canDelete} onClick={() => {
                  setMessage('')
                  setDeleting(true)
                }}>
                  删除实例
                </button>
                {!m.canDelete && (
                  <small>{m.scheduled ? '请先暂停采集，再删除实例。' : '请等待进行中的任务结束。'}</small>
                )}
              </div>
            </>
          )}
          {!deleting && alert}
        </Modal>
      )}
      {deleting && m && (
        <Modal settings={!onSetupRows} title="删除实例" close={cancelDelete} back={cancelDelete}>
          <b>删除「{m.name}」？</b>
          <div className="ci-block">
            <b>
              {m.subscriptions
                ? '同时移除这台采集器的 ' + m.subscriptions + ' 项订阅。'
                : '这个实例没有订阅。'}
            </b>
            <p>连接令牌立即失效。重建实例后需重新配置订阅。</p>
            <p>保留历史帖子、已读状态和收藏。</p>
          </div>
          <small>不会卸载采集机上的程序。</small>
          <div className="ci-line">
            <button disabled={busy} onClick={cancelDelete}>取消</button>
            <button
              className="ci-remove"
              disabled={busy || !m.canDelete}
              onClick={() => void change('/' + m.id, 'DELETE')}
            >
              {message ? '重试删除' : '确认删除'}
            </button>
          </div>
          {alert}
        </Modal>
      )}
      {update && !update.dismissed && !busy && (
        <Modal settings={!onSetupRows} title="实例信息有变化" close={() => resolve(false)}>
          <p>
            {update.next && m
              ? '服务器上的' + update.changes.join('、') + '有变化。'
              : update.changes[0] + '。'}
          </p>
          <small>确认后将用服务器数据覆盖所有字段，未保存的输入会丢失。</small>
          <div className="ci-line">
            <button onClick={() => resolve(false)}>取消</button>
            <button className="ci-primary" onClick={() => resolve(true)}>
              确认更新
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
