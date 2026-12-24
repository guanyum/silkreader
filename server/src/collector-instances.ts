import { readYoutubeAccount } from './youtube-account-status.js'
import {
  firstSetup,
  jobs,
  lifecycle,
  registered,
  retire,
  supportedKinds,
  accountKey,
} from './collector-lifecycle.js'
import { collectionInterval, serverAddress } from '../shared/collector-setup.js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { db, immediate } from './db.js'
import { configuredPostCategories } from './post-categories.js'

export type Machine = {
  instanceId: number
  kind: 'x-api'
  ownerId: string
  leaseToken: string
  ip: string
  instance: string | null
  ws: { send(data: string): void; close(code?: number, reason?: string): void }
  ackedRevision?: number
  articleRefreshV1?: boolean
  keywordSearchV1?: boolean
  keywordIngestV2?: boolean
  authorHistoryV1?: boolean
  configured?: boolean
  appRevision?: string
  pendingApp?: boolean
  allowAppSecret?: boolean
  ready?: boolean
}
type Instance = {
  id: number
  kind: 'x-api' | 'youtube-api' | 'xyz'
  name: string
  enabled: number
  registered: number
  placement: 'same' | 'other' | null
  server_url: string | null
  auth_status: string
  account_id: string | null
  handle: string | null
  last_seen: number | null
  x_cooldown_until: number | null
  x_reauth_required: number
  interval_minutes: number
  last_error: string | null
}
export const instanceRow = (id: number) =>
  db.prepare('SELECT * FROM collector_instances WHERE id=? AND deleted_at IS NULL').get(id) as
    | Instance
    | undefined
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const text = (v: unknown, n = 80) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
function requireValue(condition: unknown, reason: string): asserts condition {
  if (!condition) throw Error(reason)
}
const stamp = () => new Date().toISOString()
// Policy is defined here, never read from per-instance settings. Version
// negotiation can temporarily narrow actions while a collector is upgraded.
const actions = {
  'x-api': ['fetch_author', 'fetch_post', 'keyword_search', 'subscribe_author', 'fetch_author_history', 'fetch_article'],
  'youtube-api': ['keyword_search', 'fetch_author_history', 'subscribe_author'],
  xyz: ['subscribe_author', 'fetch_author_history'],
}
const actionCaps = Object.values(actions).flat()
const readers = new Map<number,number>()
export function readerHeartbeat(id:number, supported=true) {
  if (supported) readers.set(id,Date.now())
  else readers.delete(id)
}
export function readerOnline(id:number) { return Date.now()-(readers.get(id)??0)<120000 }

export const byInstance = (id: number) => machines.get(id)
export const machines = new Map<number, Machine>()
export function enabled(id: number) {
  const row = instanceRow(id)
  return !!row?.enabled && !!(id > 3 || row.registered)
}
export function platformIdentity(header: string | undefined, kind: 'youtube-api' | 'xyz') {
  if (!header?.startsWith('Bearer ') || header.length < 39) return
  return db
    .prepare('SELECT id FROM collector_instances WHERE kind=? AND token_hash=? AND deleted_at IS NULL')
    .get(kind, hash(header.slice(7)))?.id as number | undefined
}
export function ownsLease(m: Machine) {
  return (
    machines.get(m.instanceId) === m &&
    Boolean(
      db
        .prepare(
          'SELECT 1 FROM collector_instance_leases WHERE collector_instance_id=? AND lease_token=? AND expires_at>?',
        )
        .get(m.instanceId, m.leaseToken, Date.now()),
    )
  )
}
type Call = { lease: string; resolve: (value: any) => void; reject: (err: Error) => void }
const calls = new Map<string, Call>()
export function rpc(m: Machine, params: Record<string, unknown>) {
  requireValue(ownsLease(m) && enabled(m.instanceId), '采集器离线或已停用')
  return new Promise<any>((resolve, reject) => {
    const id = randomUUID()
    const timer = setTimeout(() => {
      calls.delete(id)
      reject(Error('采集器响应超时，请重试'))
    }, 25000)
    calls.set(id, {
      lease: m.leaseToken,
      resolve: (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      reject: (e) => {
        clearTimeout(timer)
        reject(e)
      },
    })
    m.ws.send(JSON.stringify({ type: 'api.rpc', id, ...params }))
  })
}
export function onApiMessage(m: Machine, msg: Record<string, unknown>) {
  if (m.kind !== 'x-api' || !ownsLease(m)) return false
  if (msg.type === 'api.reply') {
    const key = text(msg.id),
      call = calls.get(key)
    if (call && call.lease === m.leaseToken) {
      calls.delete(key)
      if (msg.error) call.reject(Error(text(msg.error, 160)))
      else if (msg.data && typeof msg.data === 'object') call.resolve(msg.data)
      else call.reject(Error('采集器未返回有效结果'))
    }
    return false
  }
  if (msg.type !== 'api.status') return false
  const row = instanceRow(m.instanceId)!
  const wasReady = m.ready
  const id = text(msg.accountId),
    handle = text(msg.handle, 32)
  if (
    id &&
    (!/^\d{1,25}$/.test(id) || !/^@\w{1,15}$/.test(handle) || (row.account_id && row.account_id !== id))
  ) {
    m.ws.close(4003, 'account mismatch')
    return false
  }
  m.configured = msg.configured === true
  m.appRevision =
    typeof msg.appRevision === 'string' && /^[a-f0-9-]{36}$/.test(msg.appRevision) ? msg.appRevision : undefined
  m.pendingApp = msg.pendingApp === true
  m.allowAppSecret = msg.allowAppSecret === true
  // Only the explicit browser confirmation creates the initial binding.
  m.ready = !row.x_reauth_required && !!(id && id === row.account_id && msg.authStatus === 'authorized' && m.configured)
  m.authorHistoryV1 = msg.authorHistoryV1 === true
  m.articleRefreshV1 = msg.articleRefreshV1 === true
  m.keywordIngestV2 = m.keywordSearchV1 = m.ready
  db.prepare(
    'UPDATE collector_instances SET auth_status=?,handle=CASE WHEN ? THEN ? ELSE handle END,last_seen=? WHERE id=?',
  ).run(
    m.ready ? 'authorized' : row.account_id ? 'reauth' : 'unbound',
    +m.ready,
    handle,
    Date.now(),
    m.instanceId,
  )
  return !!m.ready && !wasReady
}
export function socketIdentity(header: string | undefined) {
  if (!header?.startsWith('Bearer ')) return
  const secret = header.slice(7)
  if (secret.length < 24) return
  const id = Number(db.prepare('SELECT id FROM collector_instances WHERE token_hash=?').get(hash(secret))?.id)
  if (!id) return
  const row = instanceRow(id)
  return row && row.kind==='x-api' && (row.enabled || jobs(id)) ? row : undefined
}
function publicInstance(row: Instance) {
  const m = machines.get(row.id),
    x = row.kind.startsWith('x-')
  const online = x ? !!m && ownsLease(m) : !!row.last_seen && Date.now() - row.last_seen < 120000
  const caps = actions[row.kind].filter(action=>{
    if (action==='subscribe_author') return true
    if (row.kind==='youtube-api') return readerOnline(row.id)
    if (row.kind==='xyz') return !!row.enabled && online && row.auth_status==='authorized' && readerOnline(row.id)
    if (action==='fetch_author_history') return !!m?.authorHistoryV1
    if (action==='fetch_article') return !!m?.articleRefreshV1
    return true
  })
  // Also normalize reports persisted before the upgrade, even while offline.
  const auth = row.kind === 'youtube-api'
    ? readYoutubeAccount(db, accountKey(row.kind, row.id))?.status ?? row.auth_status
    : row.auth_status
  const reason = !row.enabled
    ? '已停用'
    : !online
      ? '离线'
      : row.kind === 'x-api'
        ? !m?.configured
          ? '未配置 X 应用'
          : !row.account_id
            ? '待绑定'
            : !m.ready
              ? '需重新授权'
              : ''
        : ''
  const last = db
    .prepare(
      'SELECT id,status,finished_at AS finishedAt,trigger_type AS triggerType FROM crawl_runs WHERE collector_instance_id=? ORDER BY id DESC LIMIT 1',
    )
    .get(row.id)
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    enabled: !!row.enabled,
    accountId: row.account_id,
    handle: row.handle,
    online,
    authStatus: auth,
    lastSeen: row.last_seen,
    lastError: row.last_error,
    capabilities: caps,
    available: !reason,
    reason,
    configured: m?.configured,
    appRevision: m?.appRevision,
    pendingApp: m?.pendingApp,
    allowAppSecret: m?.allowAppSecret,
    latest: last,
    ...lifecycle(row),
    serverUrl: row.server_url,
    placement: row.placement,
    canReissue: !!row.server_url && !row.last_seen && !m,
  }
}
export function installationCollectors() {
  return (db.prepare(`SELECT * FROM collector_instances WHERE deleted_at IS NULL AND ${registered} ORDER BY id`)
    .all() as Instance[]).map(publicInstance)
}
export function candidates(capability: string) {
  if (!actionCaps.includes(capability)) return []
  const rows = db
    .prepare(
      "SELECT * FROM collector_instances WHERE enabled=1 AND deleted_at IS NULL AND (kind<>'x-api' OR account_id IS NOT NULL) ORDER BY id",
    )
    .all() as Instance[]
  return rows
    .filter((r) => r.id > 3 || r.registered)
    .map(publicInstance)
    .filter((row) => row.capabilities.includes(capability))
}
export function chooseInstance(capability: string, value: unknown, platform: 'x'|'youtube' = 'x') {
  const pool = candidates(capability).filter(r=>platform==='x'?r.kind.startsWith('x-'):r.kind==='youtube-api')
  const choice = value == null ? (pool.length === 1 ? pool[0] : null) : pool.find((r) => r.id === Number(value))
  // Preserve queued offline requests from the previous single-collector UI.
  if (choice?.id === 1 && value == null && pool.length === 1) return choice.id
  if (!choice || !choice.available) throw Error(choice?.reason || '请重新选择可用的采集器')
  return choice.id
}
export function platformSeen(id: number, kind: 'youtube-api' | 'xyz') {
  const key = accountKey(kind, id)
  let status: string
  if (kind === 'youtube-api') {
    status = readYoutubeAccount(db, key)?.status ?? 'optional'
  } else {
    const data = JSON.parse(
      String(db.prepare('SELECT value_json FROM app_settings WHERE key=?').get(key)?.value_json || '{}'),
    )
    status = data.connected ? 'authorized' : data.failed ? 'reauth' : 'optional'
  }
  db.prepare('UPDATE collector_instances SET last_seen=?,auth_status=? WHERE id=?').run(Date.now(), status, id)
}
function initialSourceCategory(value: unknown) {
  const categories = configuredPostCategories()
  if (value === undefined || value === '') return categories.includes('其他') ? '其他' : ''
  const category = text(value)
  requireValue(categories.includes(category), '分类无效')
  return category
}
export function addSource(
  id: number,
  kind: string,
  target: string,
  name: string,
  category: string | undefined,
  userId: string | null = null,
  active = true,
) {
  const now = stamp()
  const url =
    kind === 'list'
      ? 'https://x.com/i/lists/' + target
      : kind === 'author'
        ? 'https://x.com/' + target.slice(1)
        : 'https://x.com/home'
  const insert = () => {
    requireValue(enabled(id), '实例已暂停或移除')
    const existing = db
      .prepare(
        `SELECT id FROM crawl_sources WHERE collector_instance_id=? AND kind=? AND deleted_at IS NULL
      AND (x_list_id=? OR (x_user_id=? AND kind='author'))`,
      )
      .get(id, kind, target, userId)
    requireValue(!existing, '该实例已订阅此来源')
    const result = db
      .prepare(
        `INSERT INTO crawl_sources(collector_instance_id,kind,name,source_key,x_list_id,x_user_id,source_url,category,enabled,priority,enabled_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        kind,
        name,
        randomUUID(),
        target,
        userId,
        url,
        initialSourceCategory(category),
        +active,
        1000,
        active ? now : null,
        now,
        now,
      )
    db.prepare('INSERT INTO crawl_progress(source_id,updated_at) VALUES(?,?)').run(result.lastInsertRowid, now)
    return Number(result.lastInsertRowid)
  }
  return db.isTransaction ? insert() : immediate(insert)
}
export function instanceRoutes(onChange: () => void, stopSource: (sourceId: number) => void) {
  const router = new Hono()
  router.onError((err, c) => c.json({ error: err.message.includes('SQLITE') ? '保存失败' : err.message }, 400))
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    await next()
  })
  router.get('/', (c) => {
    const cap = c.req.query('capability')
    if (cap) return c.json({ instances: candidates(cap) })
    return c.json({
      instances: installationCollectors(),
      supportedKinds,
      firstSetup: firstSetup(),
      serverPort: Number(process.env.SERVER_PORT || 3000),
    })
  })
  router.post('/', async (c) => {
    const { kind, name, placement, serverUrl } = await c.req.json()
    requireValue(supportedKinds.includes(kind) && text(name, 60), '请选择支持的采集器类型并填写名称')
    const address = placement == null && serverUrl == null ? null : serverAddress(serverUrl, placement)
    const secret = randomBytes(32).toString('base64url')
    const id = immediate(() => {
      const id = Number(
        db
          .prepare(
            `INSERT INTO collector_instances(kind,name,token_hash,auth_status,registered,placement,server_url)
        VALUES(?,?,?,?,1,?,?)`,
          )
          .run(
            kind,
            text(name, 60),
            hash(secret),
            kind === 'x-api' ? 'unbound' : 'unknown',
            placement ?? null,
            address,
          ).lastInsertRowid,
      )
      return id
    })
    return c.json({ id, token: secret }, 201)
  })
  router.post('/:id/reissue', (c) => {
    const id = Number(c.req.param('id'))
    const token = randomBytes(32).toString('base64url')
    const result = db
      .prepare(
        `UPDATE collector_instances SET token_hash=? WHERE id=? AND deleted_at IS NULL
      AND last_seen IS NULL AND token_hash IS NOT NULL AND server_url IS NOT NULL`,
      )
      .run(hash(token), id)
    if (!result.changes) return c.json({ error: '仅等待首次连接的实例可重新生成配置' }, 409)
    return c.json({ id, token })
  })
  router.patch('/:id', async (c) => {
    const id = Number(c.req.param('id')),
      data = await c.req.json(),
      row = instanceRow(id)
    requireValue(row && (id > 3 || row.registered), '实例不存在')
    const name = text(data.name ?? row.name, 60)
    const interval = collectionInterval(data.intervalMinutes)
    requireValue(name, '请填写采集器名称')
    if (data.intervalMinutes !== undefined) {
      requireValue(row.kind === 'x-api', '此采集器不支持设置采集间隔')
      requireValue(interval !== undefined, '采集间隔只支持 15、30 或 60 分钟')
    }
    requireValue(data.enabled === undefined || typeof data.enabled === 'boolean', '开关无效')
    const active = data.enabled === undefined ? row.enabled : +data.enabled
    immediate(() => {
      db.prepare('UPDATE collector_instances SET enabled=?,name=?,interval_minutes=? WHERE id=?').run(
        active, name, interval ?? row.interval_minutes, id,
      )
      if (!active && row.kind === 'x-api') {
        // No request is in flight while a source waits for its next attempt.
        for (const source of db.prepare(`SELECT rs.source_id FROM crawl_run_sources rs
          JOIN crawl_runs r ON r.id=rs.run_id JOIN x_api_run_state t ON t.run_id=r.id
          WHERE r.collector_instance_id=? AND r.status='running' AND t.retry_at>?`).all(id, Date.now()))
          stopSource(Number(source.source_id))
      }
      if (id === 1 && interval !== undefined) {
        db.prepare(`UPDATE app_settings SET value_json=json_set(value_json,'$.interval_minutes',?),updated_at=?
          WHERE key='collector_policy'`).run(interval, stamp())
      }
    })
    if (!active && !jobs(id)) {
      machines.get(id)?.ws.close(4002, 'disabled')
      db.prepare('DELETE FROM collector_instance_leases WHERE collector_instance_id=?').run(id)
    }
    onChange()
    return c.json({ saved: true })
  })
  router.delete('/:id', (c) => {
    const id = Number(c.req.param('id'))
    try {
      immediate(() => {
        const row = instanceRow(id)
        requireValue(row && (id > 3 || row.registered), '实例不存在')
        retire(row, stamp())
      })
    } catch (e) {
      return c.json({ error: (e as Error).message }, 409)
    }
    machines.get(id)?.ws.close(4002, 'removed')
    machines.delete(id)
    onChange()
    return c.json({ removed: true })
  })
  router.get('/:id/sources', (c) => {
    const id = Number(c.req.param('id'))
    const sources = db
      .prepare(
        `SELECT s.id,s.kind,s.name,s.enabled,s.category,s.source_url AS url,s.x_user_id AS userId,s.x_list_id AS target,
      p.checked_at AS checkedAt,p.committed_post_id AS watermark,p.resume_post_id AS resumeId,
      (SELECT COUNT(*) FROM x_source_gaps g WHERE g.source_id=s.id) AS gaps
      FROM crawl_sources s LEFT JOIN crawl_progress p ON p.source_id=s.id
      WHERE s.collector_instance_id=? AND s.deleted_at IS NULL ORDER BY (s.kind='following') DESC,s.priority,s.id`,
      )
      .all(id)
    return c.json({ sources, categories: configuredPostCategories() })
  })
  router.post('/:id/sources', async (c) => {
    const id = Number(c.req.param('id')),
      data = await c.req.json(),
      row = instanceRow(id)
    requireValue(
      row?.enabled && enabled(id) && row.kind === 'x-api' && row.account_id,
      '请先连接 X 实例',
    )
    requireValue(data.kind === 'list' || data.kind === 'author', '请选择列表或作者')
    const category = data.category
    let sourceId
    if (data.kind === 'author') {
      // Reject stale choices before the lookup. Check again at insertion after the asynchronous reply.
      if (category !== undefined && category !== '') initialSourceCategory(category)
      const m = machines.get(id),
        handle = text(data.target, 160)
          .replace(/^https:\/\/(?:www\.)?(?:twitter|x)\.com\//i, '')
          .replace(/\/$/, '')
      requireValue(
        row.kind === 'x-api' && m?.ready && /^@?\w{1,15}$/.test(handle),
        '请输入账号或主页地址，并检查授权',
      )
      const user = await rpc(m, { step: 'user', handle })
      requireValue(ownsLease(m) && /^\d+$/.test(user.id) && /^\w{1,15}$/.test(user.username), '无法确认作者')
      sourceId = addSource(id, 'author', '@' + user.username, '@' + user.username, category, user.id)
    } else {
      const target = text(data.target, 200).match(
        /^https:\/\/(?:www\.)?x\.com\/i\/lists\/(\d{1,25})(?:[/?#].*)?$/,
      )?.[1]
      requireValue(target && text(data.name, 80), '请输入 List 名称和链接')
      sourceId = addSource(id, 'list', target, text(data.name, 80), category)
    }
    onChange()
    return c.json({ id: sourceId }, 201)
  })
  router.patch('/:id/sources/:source', async (c) => {
    const id = Number(c.req.param('id')),
      sid = Number(c.req.param('source')),
      data = await c.req.json()
    const source = db
      .prepare(
        "SELECT * FROM crawl_sources WHERE id=? AND collector_instance_id=? AND deleted_at IS NULL AND kind IN ('author','list','following')",
      )
      .get(sid, id)
    requireValue(source && enabled(id), '实例已暂停或来源不存在')
    if (data.remove) requireValue(['list', 'author'].includes(String(source.kind)), '内置来源不能移除')
    const active = data.remove ? 0 : typeof data.enabled === 'boolean' ? +data.enabled : Number(source.enabled)
    const category = data.category === undefined ? String(source.category) : text(data.category)
    if (data.category !== undefined)
      requireValue(configuredPostCategories().includes(category), '分类无效')
    const now = stamp(),
      transition = source.enabled !== active || data.remove
    immediate(() => {
      if (transition) stopSource(sid)
      db.prepare(
        `UPDATE crawl_sources SET enabled=?,category=?,updated_at=?,deleted_at=?,source_version=source_version+?,
        enabled_at=CASE WHEN enabled=0 AND ?=1 THEN ? ELSE enabled_at END WHERE id=?`,
      ).run(active, category, now, data.remove ? now : null, +!!transition, active, now, sid)
      if (transition && active && instanceRow(id)?.kind === 'x-api')
        db.prepare(
          'UPDATE crawl_progress SET committed_post_id=NULL,committed_published_at=NULL,resume_post_id=NULL,resume_published_at=NULL,checked_at=NULL,next_attempt_at=NULL WHERE source_id=?',
        ).run(sid)
    })
    onChange()
    return c.json({ saved: true })
  })
  return router
}
