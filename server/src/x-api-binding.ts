import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie } from 'hono/cookie'
import { randomBytes } from 'node:crypto'
import { db } from './db.js'
import { addSource, instanceRow, machines, ownsLease, rpc, type Machine } from './collector-instances.js'

export function redirectAddress(mode: string, port: number, base = process.env.SILK_PUBLIC_BASE_URL) {
  if (mode === 'manual') return 'http://127.0.0.1:8080/callback'
  if (mode === 'local') return 'http://127.0.0.1:' + port + '/oauth/x/callback'
  if (mode !== 'https' || !base) throw Error('请先设置 HTTPS 站点基址')
  const u = new URL(base)
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) throw Error('HTTPS 站点基址无效')
  return u.href.replace(/\/+$/, '') + '/oauth/x/callback'
}
export function readCallback(value: string, expected: string, state: string) {
  if (typeof value !== 'string' || value.length > 4096) throw Error('请粘贴完整回跳地址')
  let u: URL
  try {
    u = new URL(value)
  } catch {
    throw Error('请粘贴完整回跳地址')
  }
  const q = u.searchParams,
    code = q.get('code')
  if (
    value.split('?')[0] !== expected ||
    u.hash ||
    u.username ||
    u.password ||
    !code ||
    q.getAll('code').length !== 1 ||
    q.has('error') ||
    q.getAll('state').length !== 1 ||
    q.get('state') !== state
  )
    throw Error('回跳地址不匹配或授权已取消')
  return code
}
type Session = {
  m: Machine
  key: string
  redirect: string
  nonce: string
  expires: number
  phase: string
  accountId?: string
  handle?: string
}
const nonce = () => randomBytes(32).toString('base64url')
export function bindingRoutes(port: number, onReady: (m: Machine) => void) {
  const flows = new Map<number, Session>()
  const router = new Hono()
  router.onError((err, c) => c.json({ error: err.message }, 400))
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    await next()
  })
  // Forward application credentials only to the instance holding this lease.
  // Never store them on Server or include them in the response or diagnostics.
  const editing = new Set<number>()
  router.post(
    '/:id/application',
    bodyLimit({ maxSize: 4096, onError: (c) => c.json({ error: '应用配置过长' }, 413) }),
    async (c) => {
      const id = Number(c.req.param('id'))
      const input = await c.req.json().catch(() => null)
      const row = instanceRow(id),
        m = machines.get(id)
      if (!row?.enabled || !m || m.kind !== 'x-api' || !ownsLease(m))
        return c.json({ error: '请先启用并连接 X API 采集器' }, 409)
      if (!m.appRevision) return c.json({ error: '请先升级 X API 采集器' }, 409)
      if (input?.step !== 'configure' && input?.step !== 'discard')
        return c.json({ error: '应用配置请求无效' }, 400)
      if (input.appRevision !== m.appRevision) return c.json({ error: '配置已变化，请刷新后重试' }, 409)
      const flow = flows.get(id)
      if (editing.has(id) || (flow?.m === m && flow.phase === 'saving'))
        return c.json({ error: '正在保存，请稍后重试' }, 409)
      const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : ''
      const clientSecret = input.clientSecret === undefined ? '' : input.clientSecret
      if (input.step === 'configure') {
        if (!/^[\x21-\x7e]{1,512}$/.test(clientId) || clientId.includes(':'))
          return c.json({ error: '请填写正确的 Client ID' }, 400)
        if (typeof clientSecret !== 'string' || !/^[\x21-\x7e]{0,1024}$/.test(clientSecret))
          return c.json({ error: '请检查 Client Secret' }, 400)
        const url = new URL(c.req.url)
        const secure =
          url.protocol === 'https:' ||
          c.req.header('x-forwarded-proto') === 'https' ||
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        if (clientSecret && (!secure || !m.allowAppSecret))
          return c.json({ error: '保存 Client Secret 需要网页和采集器都通过 HTTPS 或本机连接' }, 400)
      }
      editing.add(id)
      try {
        const saved = await rpc(m, {
          step: input.step,
          appRevision: m.appRevision,
          ...(input.step === 'configure' ? { clientId, clientSecret } : {}),
        })
        if (!ownsLease(m) || !saved.saved || saved.appRevision !== m.appRevision)
          return c.json({ error: '未能确认保存结果，请刷新状态' }, 409)
        flows.delete(id)
        return c.json({ saved: true })
      } catch {
        return c.json({ error: '未能确认保存结果，请刷新状态并检查采集器连接和数据目录' }, 502)
      } finally {
        editing.delete(id)
      }
    },
  )
  router.get('/:id/oauth', (c) => {
    const options: Record<string, string> = {}
    for (const mode of ['manual', 'local', 'https'])
      try {
        options[mode] = redirectAddress(mode, port)
      } catch {}
    return c.json(options)
  })
  router.post('/:id/oauth', async (c) => {
    const id = Number(c.req.param('id')),
      row = instanceRow(id),
      m = machines.get(id)
    if (!row?.enabled || !m || m.kind !== 'x-api' || !m.configured || !ownsLease(m))
      return c.json({ error: '请先配置并连接 X API 采集器' }, 409)
    const input = await c.req.json(),
      cookie = 'silk_x_' + id
    const current = (s: Session) => flows.get(id) === s && s.m === m && ownsLease(m) && s.expires > Date.now()
    if (editing.has(id)) return c.json({ error: '正在保存应用配置，请稍后重试' }, 409)
    if (input.step === 'start') {
      if ((m.pendingApp || input.appRevision) && input.appRevision !== m.appRevision)
        return c.json({ error: '应用配置已变化，请刷新后重试' }, 409)
      const previous = flows.get(id)
      if (previous?.phase === 'saving' && current(previous)) throw Error('请等待绑定完成')
      const redirect = redirectAddress(input.mode, port)
      const s: Session = {
        m,
        key: nonce(),
        redirect,
        nonce: nonce(),
        expires: Date.now() + 300000,
        phase: 'prepare',
      }
      flows.set(id, s)
      setTimeout(() => {
        if (flows.get(id) === s) flows.delete(id)
      }, 300000).unref()
      const data = await rpc(m, { step: 'prepare', session: s.nonce, redirect, appRevision: m.appRevision })
      if (!current(s) || !data.clientId || !data.challenge) throw Error('绑定请求已失效')
      setCookie(c, cookie, s.key, {
        httpOnly: true,
        sameSite: 'Lax',
        path: '/',
        maxAge: 300,
        secure: new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https',
      })
      s.phase = 'waiting'
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: data.clientId,
        redirect_uri: redirect,
        scope: 'tweet.read users.read list.read offline.access',
        state: s.nonce,
        code_challenge: data.challenge,
        code_challenge_method: 'S256',
      })
      return c.json({ url: 'https://x.com/i/oauth2/authorize?' + params })
    }
    const s = flows.get(id)
    if (!s || !current(s) || s.key !== getCookie(c, cookie)) throw Error('授权会话失效，请从原实例重新发起')
    if (s.phase === 'saving') return c.json({ error: '正在确认授权，请稍后刷新状态' }, 409)
    if (input.step === 'cancel') {
      flows.delete(id)
      void rpc(m, { step: 'cancel', session: s.nonce }).catch(() => {})
      return c.json({ cancelled: true })
    }
    if (input.step === 'exchange' && s.phase === 'waiting') {
      const code = readCallback(input.callback, s.redirect, s.nonce)
      s.phase = 'exchanging'
      const account = await rpc(m, { step: 'exchange', session: s.nonce, code, expectedId: row.account_id })
      if (
        !current(s) ||
        !/^\d+$/.test(account.accountId) ||
        !/^@\w{1,15}$/.test(account.handle) ||
        (row.account_id && account.accountId !== row.account_id)
      )
        throw Error('账号不匹配或授权失效')
      s.accountId = account.accountId
      s.handle = account.handle
      s.phase = 'confirm'
      return c.json({ accountId: s.accountId, handle: s.handle })
    }
    if (
      input.step === 'confirm' &&
      s.phase === 'confirm' &&
      s.accountId &&
      s.handle &&
      s.accountId === input.accountId
    ) {
      s.phase = 'saving'
      const saved = await rpc(m, { step: 'confirm', session: s.nonce, expectedId: s.accountId })
      if (!current(s) || saved.accountId !== s.accountId) throw Error('采集器未确认账号，请重新授权')
      db.prepare(
        "UPDATE collector_instances SET account_id=?,handle=?,auth_status='authorized',x_reauth_required=0,last_error=NULL WHERE id=?",
      ).run(s.accountId, s.handle, id)
      if (
        !row.account_id &&
        !db.prepare("SELECT 1 FROM crawl_sources WHERE collector_instance_id=? AND kind='following'").get(id)
      )
        addSource(id, 'following', 'following', '我的关注', undefined, s.accountId, false)
      flows.delete(id)
      // Already active instances continue working while an application is replaced.
      // Do not re-dispatch their outstanding jobs on confirmation.
      if (!m.ready) {
        m.ready = m.keywordSearchV1 = m.keywordIngestV2 = true
        onReady(m)
      }
      return c.json({ bound: true })
    }
    throw Error('授权步骤无效或已使用')
  })
  return router
}
// Never relay the code through storage, a query log, or a third party.
export const callbackPage = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Silk · X 授权</title><body>请返回发起授权的 Silk 页面。<script>
const callback=location.href;history.replaceState(null,'',location.pathname);
if(window.opener)window.opener.postMessage({type:'silk-x-callback',callback},location.origin);
window.onmessage=e=>{if(e.origin===location.origin&&e.source===window.opener&&e.data==='silk-x-ack')window.close()}
</script></body></html>`
