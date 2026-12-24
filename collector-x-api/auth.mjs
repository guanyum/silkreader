import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile, mkdir, rename, writeFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { validId } from './x.mjs'

function validateApp({ clientId, clientSecret = '' }) {
  if (typeof clientId !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(clientId) || clientId.includes(':'))
    throw Error('请检查 Client ID')
  if (typeof clientSecret !== 'string' || !/^[\x21-\x7e]{0,1024}$/.test(clientSecret))
    throw Error('请检查 Client Secret')
  return { clientId, clientSecret }
}

export async function credentials({
  file,
  clientId,
  clientSecret,
  instanceId,
  transport = fetch,
  notify = () => {},
  allowAppSecret = true,
}) {
  const envApp = { clientId, clientSecret }
  let active, draft, pending, refreshing
  let invalid = false
  let appRevision = randomUUID()
  let writes = Promise.resolve()
  try {
    const { draft: savedDraft, ...saved } = JSON.parse(await readFile(file, 'utf8'))
    if (saved.instanceId !== instanceId) throw Error('凭据与当前实例不符，请使用独立数据目录')
    if (savedDraft) draft = validateApp(savedDraft)
    if (saved.id || !draft) {
      if (saved.app) saved.app = validateApp(saved.app)
      if (!validId(saved.id) || saved.clientId !== (saved.app || envApp).clientId)
        throw Error('凭据与当前实例或应用不符，请使用独立数据目录')
      active = saved
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
  const currentApp = () => active?.app || envApp
  const status = () => ({
    configured: Boolean(draft || currentApp().clientId),
    appRevision,
    pendingApp: Boolean(draft),
    allowAppSecret,
    accountId: active?.id,
    handle: active?.handle,
    authStatus: !active ? 'unbound' : invalid ? 'reauth' : 'authorized',
  })

  // Refresh, draft edits and confirmation share one atomic snapshot. Resolve
  // each update against the latest state, including a concurrent token refresh.
  function update(change) {
    const write = writes.then(async () => {
      const next = change()
      if (!next) return
      const temp = file + '.' + randomBytes(10).toString('hex')
      try {
        if (!next.active && !next.draft) {
          await rm(file, { force: true })
        } else {
          await mkdir(dirname(file), { recursive: true, mode: 0o700 })
          const record = { ...next.active, instanceId, draft: next.draft }
          await writeFile(temp, JSON.stringify(record), { mode: 0o600, flag: 'wx', flush: true })
          await rename(temp, file)
        }
      } catch {
        throw Error('保存失败，请检查采集器数据目录')
      } finally {
        await rm(temp, { force: true }).catch(() => {})
      }
      if (active !== next.active) invalid = false
      active = next.active
      draft = next.draft
      if (next.appChanged) {
        appRevision = randomUUID()
        pending = null
      }
      notify(status())
    })
    writes = write.catch(() => {})
    return write
  }

  async function token(fields, app, before) {
    const headers = { 'content-type': 'application/x-www-form-urlencoded' }
    if (app.clientSecret)
      headers.authorization = 'Basic ' + Buffer.from(app.clientId + ':' + app.clientSecret).toString('base64')
    else fields.client_id = app.clientId
    const r = await transport('https://api.x.com/2/oauth2/token', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(14000),
      headers,
      body: new URLSearchParams(fields),
    })
    const data = await r.json().catch(() => null)
    if (!r.ok || !data?.access_token || !(data.refresh_token || before?.refresh)) {
      if (before && active === before && ['invalid_grant', 'invalid_client'].includes(data?.error)) {
        invalid = true
        notify(status())
      }
      throw Error('X 授权未完成，请检查应用、回调地址和授权状态')
    }
    return {
      access: data.access_token,
      refresh: data.refresh_token || before.refresh,
      expires: Date.now() + Number(data.expires_in || 7200) * 1000,
    }
  }
  async function access(force = false, previous) {
    if (!active || invalid) throw Error('请重新授权 X 账号')
    if ((!force && Date.now() < active.expires - 90000) || (previous && active.access !== previous))
      return active.access
    const before = active
    refreshing ??= token({ grant_type: 'refresh_token', refresh_token: before.refresh }, currentApp(), before)
      .then((next) => update(() => (active === before ? { active: { ...before, ...next }, draft } : null)))
      .finally(() => {
        refreshing = null
      })
    await refreshing
    return active.access
  }
  function cancel() {
    pending = null
  }
  async function oauth(msg) {
    if (msg.step === 'configure' || msg.step === 'discard') {
      await update(() => {
        if (msg.appRevision !== appRevision) throw Error('应用配置已变化，请刷新后重试')
        if (msg.step === 'configure' && msg.clientSecret && !allowAppSecret)
          throw Error('请先将采集器连接改为 HTTPS')
        return { active, draft: msg.step === 'configure' ? validateApp(msg) : undefined, appChanged: true }
      })
      return { saved: true, appRevision }
    }
    if (msg.step === 'prepare') {
      await writes
      if (msg.appRevision && msg.appRevision !== appRevision) throw Error('应用配置已变化，请刷新后重试')
      const app = draft || currentApp()
      if (!app.clientId) throw Error('请先配置 X 应用')
      const verifier = randomBytes(48).toString('base64url')
      pending = { id: msg.session, redirect: msg.redirect, app, verifier, expires: Date.now() + 300000 }
      return { clientId: app.clientId, challenge: createHash('sha256').update(verifier).digest('base64url') }
    }
    if (msg.step === 'cancel') {
      if (pending?.id === msg.session) cancel()
      return { cancelled: true }
    }
    const flow = pending
    if (!flow || flow.id !== msg.session || flow.expires < Date.now()) throw Error('授权已失效')
    if (msg.step === 'exchange' && flow.verifier && msg.code) {
      const verifier = flow.verifier
      delete flow.verifier
      const next = await token(
        {
          grant_type: 'authorization_code',
          code: msg.code,
          redirect_uri: flow.redirect,
          code_verifier: verifier,
        },
        flow.app,
      )
      const r = await transport('https://api.x.com/2/users/me', {
        headers: { authorization: 'Bearer ' + next.access },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      })
      const me = (await r.json()).data
      if (!r.ok || !validId(me?.id) || !me.username) throw Error('未能确认授权账号')
      if ((active && me.id !== active.id) || (msg.expectedId && me.id !== msg.expectedId))
        throw Error('账号与原绑定不符，请另建实例')
      if (flow !== pending) throw Error('应用配置已变化，请重新授权')
      flow.next = { ...next, id: me.id, handle: '@' + me.username, instanceId, clientId: flow.app.clientId }
      if (flow.app !== envApp) flow.next.app = flow.app
      return { accountId: me.id, handle: flow.next.handle }
    }
    if (msg.step === 'confirm' && flow.next && flow.next.id === msg.expectedId) {
      if (refreshing) await refreshing.catch(() => {})
      await update(() => {
        if (pending !== flow || flow.expires < Date.now()) throw Error('授权已失效')
        return { active: flow.next, draft: undefined, appChanged: true }
      })
      return status()
    }
    throw Error('授权步骤无效')
  }
  return {
    oauth,
    access,
    cancel,
    status,
    expired() {
      invalid = true
      notify(status())
    },
  }
}
