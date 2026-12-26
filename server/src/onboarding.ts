import { savedLanguages, saveLanguages } from './language-settings.js'
import { isLanguageSettings } from '../shared/languages.js'
import { createHash } from 'node:crypto'
import type { Hono } from 'hono'
import { db, maintenanceMode } from './db.js'
import { ChatGPTResponseError } from './chatgpt-responses.js'
import { ModelSettings, modelMessage } from './model-settings.js'
import { bodyLimit } from 'hono/body-limit'
import { configuredPostCategories } from './post-categories.js'
import { installationCollectors } from './collector-instances.js'
import { accountKey } from './collector-lifecycle.js'
import { readYoutubeAccount } from './youtube-account-status.js'
import type { SetupCapture, SetupStatus, SetupStep } from '../shared/onboarding.js'

type Attempt = {
  started: number
  afterRun: number
  instances: number[]
  receipts: Record<number, { checked: number; failed: boolean }>
}
type Progress = {
  version: 1
  verified?: string
  categories?: string[]
  reviewed?: string
  attempt?: Attempt
  completedAt?: string
  firstCaptureRunId?: number
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const saved = db.prepare("SELECT value_json FROM app_settings WHERE key='onboarding'").get()
let progress: Progress | undefined = saved && JSON.parse(String(saved.value_json))
export const setupRequired = () => !!progress && !progress.completedAt

function save(next: Progress) {
  db.prepare("UPDATE app_settings SET value_json=?,updated_at=? WHERE key='onboarding'").run(
    JSON.stringify(next),
    new Date().toISOString(),
  )
  progress = next
}

export const models = new ModelSettings(db, process.env, { maintenance: maintenanceMode, setup: setupRequired() })
const identity = () => models.identity(models.selection('conversation'))

function candidates() {
  return installationCollectors().map((row) => {
    let active = row.scheduled
    // A disconnected account can retain its previous count. Only manual sources are usable then.
    if (row.kind === 'youtube-api' || row.kind === 'xyz') {
      const manual = db
        .prepare(
          `SELECT 1 FROM crawl_sources s WHERE s.collector_instance_id=? AND s.deleted_at IS NULL AND s.enabled=1 AND s.manual=1 LIMIT 1`,
        )
        .get(row.id)
      active = active && (!!manual || row.authStatus === 'authorized')
    }
    const reason = row.reason || (!active ? '请启用至少一项订阅' : '')
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      subscriptions: row.subscriptions,
      reason,
      revision: row.subscriptionRevision,
    }
  })
}

function reviewKey(rows: ReturnType<typeof candidates>) {
  return hash(rows.map((r) => [r.id, r.revision, r.subscriptions]))
}

function step(rows: ReturnType<typeof candidates>): SetupStep {
  if (!progress?.verified || progress.verified !== identity()) return 1
  if (JSON.stringify(progress.categories) !== JSON.stringify(configuredPostCategories())) return 2
  if (!progress.attempt && progress.reviewed !== reviewKey(rows)) return 3
  return 4
}

// Only scheduled receipts from this attempt can unlock the reader. Reader refreshes,
// historical jobs, connection handshakes and the system context run never qualify.
// X API can resume the same run after a provider rate limit. A resumed source
// qualifies only if its final receipt arrived after this retry started.
function capture(attempt: Attempt): SetupCapture {
  const ids = attempt.instances
  const rows = db
    .prepare(
      `SELECT r.id, r.collector_instance_id AS instance, r.status, s.status AS result, s.unique_new_count AS inserted,
      (SELECT error_code FROM crawl_events WHERE run_id=r.id AND severity IN ('error','fatal') ORDER BY id DESC LIMIT 1) AS code
    FROM crawl_runs r JOIN crawl_run_sources s ON s.run_id=r.id
    JOIN crawl_sources c ON c.id=s.source_id AND c.collector_instance_id=r.collector_instance_id
    WHERE (r.id>? OR (r.extractor_version='x-api-v2' AND s.finished_at>=?))
      AND r.collector_instance_id IN (SELECT value FROM json_each(?))
      AND r.trigger_type IN ('scheduled','scheduled_youtube','scheduled_podcast')
      AND r.run_key IS NOT 'system-context-posts' AND c.enabled=1 AND c.deleted_at IS NULL`,
    )
    .all(attempt.afterRun, new Date(attempt.started).toISOString(), JSON.stringify(ids))
  const success = rows.filter(
    (r) => ['success', 'partial'].includes(String(r.status)) && r.result === 'success',
  )
  const failures = rows.filter((r) => r.result === 'failed' || r.status === 'failed')
  // One platform can report both individual source records and a round total.
  // De-duplicate within each instance, then add the independent results.
  const checked = ids.reduce(
    (n, id) =>
      n + Math.max(success.filter((r) => r.instance === id).length, attempt.receipts[id]?.checked ?? 0),
    0,
  )
  const failed = ids.reduce(
    (n, id) =>
      n + Math.max(failures.filter((r) => r.instance === id).length, attempt.receipts[id]?.failed ? 1 : 0),
    0,
  )
  const inserted = success.reduce((n, r) => n + Number(r.inserted), 0)
  const timeout = Date.now() - attempt.started > 5 * 60_000
  const state = checked ? 'success' : failed || timeout ? 'failed' : 'running'
  const code = failures.find((r) => /^[A-Z0-9_]{1,64}$/.test(String(r.code)))?.code
  const message =
    state === 'success'
      ? inserted
        ? '首次采集成功'
        : '检查成功，暂时没有新内容'
      : state === 'running'
        ? '正在等待采集器完成检查…'
        : timeout && !failed
          ? '还没收到采集结果，请检查采集器连接和版本后重试。'
          : '未能完成检查，请核对订阅地址、授权和采集器连接。' + (code ? '（' + String(code) + '）' : '')
  return {
    state,
    checked,
    failed,
    inserted,
    message,
    runId: success.length ? Number(success[0].id) : undefined,
  }
}

function status(): SetupStatus {
  if (!setupRequired()) return { required: false }
  const rows = candidates()
  const { model, configured } = models.status('conversation')
  const stage = step(rows)
  return {
    required: true,
    step: stage,
    model,
    configured,
    models: models.view(),
    categories: configuredPostCategories(),
    sources: rows.map(({ revision, ...row }) => row),
    capture: stage === 4 && progress?.attempt ? capture(progress.attempt) : undefined,
  }
}

export function mayCollect(id: number) {
  if (!setupRequired()) return true
  const attempt = progress?.attempt
  if (
    !attempt ||
    !attempt.instances.includes(id) ||
    attempt.receipts[id] ||
    Date.now() - attempt.started > 5 * 60_000 ||
    progress?.verified !== identity()
  )
    return false
  // A collector reconnect or a second snapshot must not start a second first run.
  return !db
    .prepare(
      `SELECT 1 FROM crawl_runs WHERE id>? AND collector_instance_id=?
    AND trigger_type='scheduled' AND status IN ('success','partial','failed') LIMIT 1`,
    )
    .get(attempt.afterRun, id)
}

// Called only after ownership of a live platform round has been checked.
// YouTube can check account-only channels without finding a new video.
export function platformReceipt(id: number, kind: string, checked: unknown) {
  const attempt = progress?.attempt
  if (!attempt || !mayCollect(id)) return false
  let count = 0
  if (kind === 'xyz') {
    const row = db
      .prepare(
        `SELECT count(*) AS n FROM podcast_sources p JOIN crawl_sources s ON s.id=p.source_id
      WHERE s.collector_instance_id=? AND s.enabled=1 AND s.deleted_at IS NULL AND p.error IS NULL
      AND p.checked_at>=? AND (p.manual=1 OR p.account=1)`,
      )
      .get(id, new Date(attempt.started).toISOString())
    count = Number(row?.n ?? 0)
  } else {
    const account = readYoutubeAccount(db, accountKey('youtube-api', id))
    if (
      account?.connected &&
      account.count > 0 &&
      Date.parse(account.checkedAt) >= attempt.started &&
      typeof checked === 'number' &&
      Number.isSafeInteger(checked) &&
      checked > 0
    )
      count = Math.min(checked, account.count)
  }
  const failed =
    !count &&
    !db
      .prepare(
        `SELECT 1 FROM crawl_runs r JOIN crawl_run_sources s ON s.run_id=r.id
    WHERE r.collector_instance_id=? AND r.id>? AND r.trigger_type='scheduled_youtube' AND s.status='success'`,
      )
      .get(id, attempt.afterRun)
  save({
    ...progress!,
    attempt: { ...attempt, receipts: { ...attempt.receipts, [id]: { checked: count, failed } } },
  })
  return !failed
}

export function installSetup(app: Hono, wake: () => void) {
  app.use('/api/onboarding', bodyLimit({ maxSize: 16384 }))
  let busy = false
  app.use('/api/*', async (c, next) => {
    const route = c.req.path
    if (route.startsWith('/api/onboarding')) c.header('Cache-Control', 'no-store')
    if (
      !setupRequired() ||
      [
        '/api/version',
        '/api/health',
        '/api/v1/collector',
        '/api/v1/collector/control',
        '/api/onboarding',
      ].includes(route)
    )
      return next()
    const stage = step(candidates())
    const configuring =
      stage >= 3 &&
      (/^\/api\/collector-instances(?:\/\d+(?:\/(?:application|oauth|reissue|sources(?:\/\d+)?))?)?$/.test(
        route,
      ) ||
        route === '/api/sources' ||
        /^\/api\/(?:podcast|youtube)-sources(?:\/(?:\d+(?:\/(?:titles|avatar))?|pending|search|login(?:\/[\w-]+)?))?$/.test(
          route,
        ) ||
        (route === '/api/settings' && c.req.method === 'GET'))
    const editingCategories = stage >= 2 && route === '/api/categories'
    if ((configuring || editingCategories) && (!progress?.attempt || c.req.method === 'GET'))
      return next()
    return c.json({ code: 'SETUP_REQUIRED', error: '请先完成 Silk 初始化' }, 409)
  })
  app.get('/api/onboarding', (c) => c.json({ ...status(), languages: savedLanguages() }))
  app.patch('/api/onboarding', async (c) => {
    const input: unknown = await c.req.json().catch(() => null)
    if (busy || maintenanceMode || (setupRequired() && step(candidates()) !== 1))
      return c.json({ error: '初始化状态已变化，请刷新' }, 409)
    if (!isLanguageSettings(input)) return c.json({ error: '不支持此语言' }, 400)
    return c.json(saveLanguages(input))
  })
  app.post('/api/onboarding', async (c) => {
    const input = await c.req.json().catch(() => null)
    if (busy || !setupRequired() || maintenanceMode) return c.json({ error: '初始化状态已变化，请刷新' }, 409)
    busy = true
    try {
      const current = progress!
      const rows = candidates()
      const stage = step(rows)
      const action = input?.action
      if (action === 'connect' && stage === 1) {
        return c.json(await models.connect())
      }
      if (action === 'verify' && stage === 1) {
        if (input.languages !== undefined && !isLanguageSettings(input.languages))
          return c.json({ error: '不支持此语言' }, 400)
        await models.save(input, true)
        const verified = identity()
        if (!verified) return c.json({ error: '模型未通过连接测试，请重试' }, 409)
        if (input.languages && !savedLanguages()) saveLanguages(input.languages)
        save({ version: 1, verified })
      } else if (
        action === 'categories' &&
        stage === 2 &&
        JSON.stringify(input.labels) === JSON.stringify(configuredPostCategories())
      ) {
        save({ version: 1, verified: current.verified, categories: configuredPostCategories() })
      } else if (action === 'review' && stage === 3 && rows.some((r) => !r.reason)) {
        save({ ...current, reviewed: reviewKey(rows) })
      } else if (action === 'start' && stage === 4) {
        if (current.attempt && capture(current.attempt).state !== 'failed') return c.json(status())
        const instances = rows.filter((r) => !r.reason).map((r) => r.id)
        if (!instances.length) return c.json({ error: '请先连接采集器并启用订阅' }, 409)
        if (
          db
            .prepare(
              'SELECT 1 FROM collector_instances WHERE id IN (SELECT value FROM json_each(?)) AND round_until>?',
            )
            .get(JSON.stringify(instances), Date.now())
        )
          return c.json({ error: '上一轮仍在结束中，请稍后重试' }, 409)
        const afterRun = Number(db.prepare('SELECT IFNULL(MAX(id),0) AS id FROM crawl_runs').get()!.id)
        save({ ...current, attempt: { started: Date.now(), afterRun, instances, receipts: {} } })
        wake()
      } else if (
        action === 'finish' &&
        stage === 4 &&
        current.attempt &&
        capture(current.attempt).state === 'success'
      ) {
        save({
          ...current,
          firstCaptureRunId: capture(current.attempt).runId,
          completedAt: new Date().toISOString(),
        })
        wake()
      } else if (
        action === 'back' &&
        stage > 1 &&
        (!current.attempt || capture(current.attempt).state === 'failed')
      ) {
        save({
          version: 1,
          verified: stage > 2 ? current.verified : undefined,
          categories: stage > 3 ? current.categories : undefined,
        })
        wake()
      } else return c.json({ error: '请检查当前步骤是否已完成，刷新后重试' }, 409)
      return c.json(status())
    } catch (error) {
      return c.json(
        { error: modelMessage(error) },
        error instanceof ChatGPTResponseError && error.code === 'MODEL_CHECK' ? 409 : 400,
      )
    } finally {
      busy = false
    }
  })
}
