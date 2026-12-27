import { db, immediate } from './db.js'
import { instanceRow, type Machine } from './collector-instances.js'
import { randomUUID } from 'node:crypto'

export function stopApiSource(sourceId: number) {
  const now = new Date().toISOString()
  const rows = db
    .prepare(
      `SELECT rs.run_id FROM crawl_run_sources rs JOIN crawl_runs r ON rs.run_id=r.id
    WHERE rs.source_id=? AND r.extractor_version='x-api-v2' AND r.status='running'`,
    )
    .all(sourceId)
  for (const r of rows) {
    db.prepare("UPDATE x_api_run_state SET retry_at=NULL,reason='来源或采集状态已变更' WHERE run_id=?").run(r.run_id)
    db.prepare("UPDATE crawl_run_sources SET status='failed',finished_at=? WHERE run_id=?").run(now, r.run_id)
    db.prepare("UPDATE crawl_runs SET status='failed',finished_at=? WHERE id=?").run(now, r.run_id)
  }
}
type Capture = {
  xPostId: string
  publishedAt: string
  authorId?: string
  authorHandle?: string
  deferredReason?: string
  isRepost?: boolean
  repostPost?: { xPostId: string; authorId?: string; authorHandle?: string; publishedAt?: string }
}
type Input = Record<string, unknown>
type Hooks = {
  ingest: (input: Input, machine: Machine, recovered: Capture[]) => { threadFetchPostIds?: string[]; originalFetchPostIds?: string[] }
  commit: (id: number, stamp: string) => unknown
  enqueue: (runId: number, iid: number, thread: string[], original: string[]) => void
}
const select = `SELECT s.id,s.kind,s.source_version,s.x_list_id,u.external_id AS x_user_id,s.enabled_at,p.checked_at,p.next_attempt_at,
  COALESCE(p.resume_post_id,p.committed_post_id) anchor,COALESCE(p.checked_at,p.resume_published_at,p.committed_published_at,s.enabled_at) boundary,
  rs.id rsid,rs.run_id,rs.page_cursor,rs.last_accepted_screen,rs.newest_post_id,rs.candidate_time,rs.raw_count
  FROM crawl_sources s JOIN crawl_progress p ON p.source_id=s.id
  LEFT JOIN subscriptions u ON u.id=s.subscription_id AND u.platform='x'
  LEFT JOIN crawl_run_sources rs ON rs.source_id=s.id AND rs.status='running' AND s.source_version=rs.source_version
  WHERE s.enabled=1 AND s.deleted_at IS NULL AND s.collector_instance_id=?
    AND (s.kind<>'author' OR (s.manual=1 AND u.external_id IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM blocked_authors b WHERE b.x_user_id=u.external_id OR
        (b.x_user_id IS NULL AND b.author_handle=u.identifier COLLATE NOCASE))))`
type Row = ReturnType<ReturnType<typeof db.prepare>['all']>[number]
const retryDelays = [15, 60, 360, 1440].map((minutes) => minutes * 60_000)
const pendingReasons = new Set(['发帖人资料缺失', '转发原帖缺失或不可见', '转发原作者资料缺失'])
function dueIds(row: Row, time: number) {
  if (row.last_accepted_screen) return []
  return db
    .prepare(
      `SELECT event_id FROM x_api_pending
    WHERE source_id=? AND source_version=? AND retry_at<=?
    ORDER BY retry_at,event_id LIMIT 20`,
    )
    .all(row.id, row.source_version, time)
    .map((p) => String(p.event_id))
}
function wire(row: Row, account: string) {
  return {
    sourceId: row.id,
    kind: row.kind,
    listId: row.x_list_id,
    userId: row.kind === 'following' ? account : row.x_user_id,
    runId: row.run_id,
    version: row.source_version,
    page: Number(row.last_accepted_screen || 0) + 1,
    cursor: row.page_cursor,
    enabledAt: row.enabled_at,
    sinceId: row.anchor,
    pendingIds: dueIds(row, Date.now()),
    checkBeforeRead:true,
  }
}
// Page receipts, live rows, deferred IDs and recovered rows share the caller's
// transaction. Keep the queue independent of the live pagination boundary.
function processPending(row: Row, input: Input, eligible: Capture[], time: number) {
  const attempted = (input.attemptedIds ?? []) as string[]
  const recovered = (input.recovered ?? []) as Capture[]
  const due = attempted.length ? dueIds(row, time) : []
  if (
    !Array.isArray(attempted) ||
    attempted.length > 20 ||
    new Set(attempted).size !== attempted.length ||
    attempted.some((id) => !due.includes(id)) ||
    !Array.isArray(recovered) ||
    recovered.length > attempted.length ||
    recovered.some(
      (p) =>
        !attempted.includes(p?.xPostId) ||
        !p.authorHandle ||
        p.deferredReason ||
        !Number.isFinite(Date.parse(p.publishedAt)) ||
        Date.parse(p.publishedAt) < Date.parse(String(row.enabled_at)) ||
        (p.isRepost &&
          (!p.repostPost?.authorHandle || !Number.isFinite(Date.parse(p.repostPost.publishedAt || '')))),
    ) ||
    new Set(recovered.map((p) => p.xPostId)).size !== recovered.length
  )
    throw Error('待补事件与当前来源不匹配')
  const now = new Date(time).toISOString()
  const warn = (code: string, message: string, retryable = true) =>
    db
      .prepare(
        `INSERT INTO crawl_events(run_id,run_source_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt)
      VALUES(?,?,?,'warning','collector',?,?,?,0)`,
      )
      .run(row.run_id, row.rsid, now, code, message, +retryable)
  const ready = eligible.filter((p) => !p.deferredReason)
  const resolved = new Set([...ready, ...recovered].map((p) => p.xPostId))
  const counts = new Map<string, number>()
  const insert =
    db.prepare(`INSERT OR IGNORE INTO x_api_pending(source_id,source_version,event_id,reason,retry_at)
    VALUES(?,?,?,?,?)`)
  for (const p of eligible) {
    if (!p.deferredReason || resolved.has(p.xPostId)) continue
    if (!pendingReasons.has(p.deferredReason)) throw Error('未知待补原因')
    if (insert.run(row.id, row.source_version, p.xPostId, p.deferredReason, time + retryDelays[0]).changes)
      counts.set(p.deferredReason, (counts.get(p.deferredReason) || 0) + 1)
  }
  for (const [reason, count] of counts) warn('X_API_PENDING', reason + '，' + count + ' 条已单独待补')
  if (resolved.size) {
    db.prepare(
      `DELETE FROM x_api_pending WHERE source_id=? AND source_version=?
      AND event_id IN (SELECT value FROM json_each(?))`,
    ).run(row.id, row.source_version, JSON.stringify([...resolved]))
  }
  let exhausted = 0
  for (const id of attempted) {
    if (resolved.has(id)) continue
    const key = [row.id, row.source_version, id]
    const next =
      Number(
        db
          .prepare('SELECT attempts FROM x_api_pending WHERE source_id=? AND source_version=? AND event_id=?')
          .get(...key)!.attempts,
      ) + 1
    const retryAt = next < retryDelays.length ? time + retryDelays[next] : null
    if (!retryAt) exhausted++
    db.prepare(
      'UPDATE x_api_pending SET attempts=?,retry_at=? WHERE source_id=? AND source_version=? AND event_id=?',
    ).run(next, retryAt, ...key)
  }
  if (exhausted)
    warn('X_API_PENDING_EXHAUSTED', exhausted + ' 条多次补查仍不可用，保留记录并停止自动重试', false)
  if (input.recoveryError)
    warn('X_API_RECOVERY_FAILED', '待补查询失败，' + String(input.recoveryError).slice(0, 160))
  const live = new Set(ready.map((p) => p.xPostId))
  return { ready, restored: recovered.filter((p) => !live.has(p.xPostId)) }
}
const minute = 60_000
const pageDelays = [1, 3, 10]
const idleLimit = 20 * minute

// Use this round's event IDs, including deferred reposts. Other sources can
// already have stored all of them, so the number of DB inserts is irrelevant.
function paginationFailure(runId: number, next: string, eventIds: string[]) {
  const seen = new Set<string>()
  let stalled = 0
  const count = (ids: string[]) => {
    const before = seen.size
    for (const id of ids) seen.add(id)
    stalled = seen.size === before ? stalled + 1 : 0
  }
  const receipts = db.prepare('SELECT receipt FROM x_api_pages WHERE run_id=? ORDER BY page')
  for (const row of receipts.iterate(runId)) {
    const page = JSON.parse(String(row.receipt))
    if (page.more?.cursor === next)
      return { code: 'X_API_CURSOR_REPEAT', reason: 'X API 返回本轮已使用的翻页游标，已停止翻页' }
    if (page.eventIds) count(page.eventIds)
    else stalled = 0 // Rounds started before upgrade have no stored event IDs.
  }
  count(eventIds)
  if (stalled >= 3)
    return { code: 'X_API_PAGE_STALLED', reason: 'X API 连续 3 页没有新的帖子 ID，已停止翻页' }
}

// All changes to this round, its checkpoint and its instance gate share one transaction.
function finishFailure(row: Row, time: number, reason: string, next: number, code: string) {
  const now = new Date(time).toISOString()
  db.prepare("UPDATE crawl_run_sources SET status='failed',finished_at=? WHERE id=? AND status='running'").run(now, row.rsid)
  db.prepare("UPDATE crawl_runs SET status='failed',finished_at=? WHERE id=? AND status='running'").run(now, row.run_id)
  db.prepare('UPDATE x_api_run_state SET retry_at=NULL,reason=? WHERE run_id=?').run(reason, row.run_id)
  db.prepare('UPDATE crawl_progress SET next_attempt_at=? WHERE source_id=?').run(next, row.id)
  db.prepare(`INSERT INTO crawl_events(run_id,run_source_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt)
    VALUES(?,?,?,'error','collector',?,?,0,0)`).run(row.run_id, row.rsid, now, code, reason)
}

function expireStalled(time: number) {
  const rows = db.prepare(`SELECT rs.id rsid,rs.run_id,rs.source_id id,i.interval_minutes,p.next_attempt_at
    FROM crawl_runs r JOIN crawl_run_sources rs ON rs.run_id=r.id
    JOIN collector_instances i ON i.id=r.collector_instance_id
    JOIN crawl_progress p ON p.source_id=rs.source_id
    LEFT JOIN x_api_run_state t ON t.run_id=r.id
    WHERE r.extractor_version='x-api-v2' AND r.status='running' AND rs.status='running'
    AND COALESCE(t.progress_at,unixepoch(rs.started_at)*1000)<=?`).all(time-idleLimit)
  for (const row of rows)
    finishFailure(row, time, '连续 20 分钟没有新页，本轮已结束', Number(row.next_attempt_at)>time ? Number(row.next_attempt_at) : time+Number(row.interval_minutes)*minute, 'X_API_NO_PROGRESS')
}
export function expireApiRuns() {
  immediate(() => expireStalled(Date.now()))
}

// Older collectors only sent the human-readable error.
function failureStatus(input: Input, error: string) {
  if (Number(input.httpStatus)) return Number(input.httpStatus)
  if (/额度不足/.test(error)) return 402
  if (/请求受限/.test(error)) return 429
  if (/授权已失效/.test(error)) return 401
  if (/主记录|翻页游标|有效结果/.test(error)) return 422
  return Number(error.match(/[(（](\d{3})[)）]/)?.[1]) || 0
}
export function applyGate(iid: number, status: number, retry: unknown, time: number) {
  if (status === 401)
    db.prepare("UPDATE collector_instances SET x_reauth_required=1,auth_status='reauth' WHERE id=?").run(iid)
  if (status !== 402 && status !== 429) return 0
  const until = Number.isSafeInteger(retry) && Number(retry)>time && Number(retry)<8640000000000000 ? Number(retry) : 0
  const next = status === 402 ? Math.max(until,time+60*minute) : until || time+15*minute
  db.prepare('UPDATE collector_instances SET x_cooldown_until=?,x_cooldown_status=? WHERE id=? AND COALESCE(x_cooldown_until,0)<=?').run(next,status,iid,next)
  return next
}

const after = (a: string, b: string) => BigInt(a) > BigInt(b)
export function createApiSchedule(hooks: Hooks) {
  return (m: Machine, input: Input) => {
    let dispatch: (() => void) | undefined
    const result = immediate(() => {
      const iid = m.instanceId,
        instance = instanceRow(iid),
        time = Date.now(),
        now = new Date(time).toISOString()
      if (!instance || !instance.account_id || instance.kind !== 'x-api' || (!m.ready && input.action !== 'apiFailure' && !(input.action === 'apiPage' && input.recoveryStatus === 401)))
        throw Error('实例未授权')
      if (input.action === 'apiPlan') {
        expireStalled(time)
        if (!instance.enabled || instance.x_reauth_required || Number(instance.x_cooldown_until)>time)
          return { sources: [] }
        const sources = []
        for (const row of db.prepare(select + ' ORDER BY s.id').all(iid)) {
          if (Number(row.next_attempt_at) > time) continue
          if (!row.run_id) {
            if (
              !row.next_attempt_at &&
              row.checked_at &&
              Date.parse(String(row.checked_at)) + instance.interval_minutes * 60000 > time
            )
              continue
            const id = db
              .prepare(
                `INSERT INTO crawl_runs(run_key,collector_instance_id,collector_owner_id,collector_instance,trigger_type,
            started_at,status,extractor_version,filter_version,created_at) VALUES(?,?,?,?,'scheduled',?,'running','x-api-v2','rules-v2+luna-v2',?)`,
              )
              .run(randomUUID(), iid, m.ownerId, instance.name, now, now).lastInsertRowid
            row.run_id = id
            db.prepare('INSERT INTO x_api_run_state(run_id,progress_at) VALUES(?,?)').run(id,time)
            const rs = db
              .prepare(
                `INSERT INTO crawl_run_sources(run_id,source_id,source_version,started_at,status,created_at) VALUES(?,?,?,?,'running',?)`,
              )
              .run(id, row.id, row.source_version, now, now)
            db.prepare('UPDATE crawl_progress SET last_run_source_id=? WHERE source_id=?').run(
              rs.lastInsertRowid,
              row.id,
            )
          }
          sources.push(wire(row, instance.account_id))
          // Do not start sibling rounds before the collector can actually read them.
          break
        }
        return { sources }
      }
      const runId = Number(input.runId),
        sid = Number(input.sourceId),
        page = Number(input.page)
      const row = db.prepare(select + ' AND s.id=?').get(iid, sid)
      if(input.action==='apiCheck')return {allowed:!!(instance.enabled && !instance.x_reauth_required &&
        !(Number(instance.x_cooldown_until)>time) && row && row.source_version===input.version &&
        row.run_id===runId && page===Number(row.last_accepted_screen)+1 && !(Number(row.next_attempt_at)>time))}
      if (!row || row.source_version !== input.version) throw Error('来源已更新')
      const receipt = db
        .prepare(
          'SELECT receipt FROM x_api_pages WHERE run_id=? AND page=? AND EXISTS(SELECT 1 FROM crawl_run_sources WHERE run_id=? AND source_id=? AND source_version=?)',
        )
        .get(runId, page, runId, sid, row.source_version)
      if (receipt) {
        const saved = JSON.parse(String(receipt.receipt))
        delete saved.eventIds
        if (saved.more && (!instance.enabled || row.run_id !== runId || Number(row.next_attempt_at)>time ||
            instance.x_reauth_required || Number(instance.x_cooldown_until)>time)) saved.more = null
        return saved
      }
      if (row.run_id !== runId || page !== Number(row.last_accepted_screen) + 1) throw Error('分页请求失效')
      db.prepare(`INSERT OR IGNORE INTO x_api_run_state(run_id,progress_at)
        SELECT run_id,unixepoch(started_at)*1000 FROM crawl_run_sources WHERE id=?`).run(row.rsid)
      const state = db.prepare('SELECT * FROM x_api_run_state WHERE run_id=?').get(runId)!
      if (Number(row.next_attempt_at)>time) return { paused: true }
      if (time-Number(state.progress_at)>=idleLimit) {
        expireStalled(time)
        return { paused: true }
      }
      const nextRound = time + instance.interval_minutes*minute
      if (input.action === 'apiFailure') {
        const error = String(input.error || '本次读取失败').slice(0, 240)
        const status = failureStatus(input,error)
        const gate = applyGate(iid,status,input.retryAfter,time)
        const failures = Number(state.failures)
        const transient = (!status || status >= 500 || status === 408) && !input.resetCursor
        const delay = pageDelays[failures]
        const retryAt = status === 429 ? gate : transient && delay ? time + delay*minute : 0
        db.prepare('UPDATE collector_instances SET last_error=? WHERE id=?').run(error, iid)
        if (!instance.enabled || !retryAt) {
          const reason = !instance.enabled ? '采集已暂停，' + error : transient ? '重试已用尽，' + error : error
          finishFailure(row,time,reason,status === 401 ? time : Math.max(nextRound,gate),'API_PAGE_FAILED')
        } else {
          db.prepare('UPDATE x_api_run_state SET retry_at=?,failures=?,reason=? WHERE run_id=?')
            .run(retryAt,failures+Number(transient),error,runId)
          db.prepare('UPDATE crawl_progress SET next_attempt_at=? WHERE source_id=?').run(retryAt,sid)
          db.prepare(`INSERT INTO crawl_events(run_id,run_source_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt)
            VALUES(?,?,?,'warning','collector','API_PAGE_FAILED',?,1,?)`).run(runId,row.rsid,now,error,failures+1)
        }
        return { paused: true }
      }
      if (input.action !== 'apiPage') throw Error('未知的采集请求')
      const data = input.observations as Capture[]
      if (
        !Array.isArray(data) ||
        data.length > 100 ||
        data.some(
          (p) =>
            typeof p?.xPostId !== 'string' ||
            !/^\d{1,25}$/.test(p.xPostId) ||
            !Number.isFinite(Date.parse(p.publishedAt)),
        )
      )
        throw Error('缺少有效主记录')
      if (
        input.next != null &&
        (typeof input.next !== 'string' ||
          !input.next ||
          input.next.length > 4096)
      )
        throw Error('异常翻页游标')
      const anchor = String(row.anchor || ''),
        threshold = Date.parse(String(row.enabled_at))
      const eligible = data.filter(
        (p) => Date.parse(p.publishedAt) >= threshold && (!anchor || after(p.xPostId, anchor)),
      )
      const reached = row.kind === 'list' && data.length !== eligible.length
      const newest = eligible.reduce<Capture | undefined>(
        (a, b) => (!a || after(b.xPostId, a.xPostId) ? b : a),
        undefined,
      )
      const useNew = newest && (!row.newest_post_id || after(newest.xPostId, String(row.newest_post_id)))
      const candidate = useNew ? newest.xPostId : row.newest_post_id
      const candidateTime = useNew ? newest.publishedAt : row.candidate_time
      const total = Number(row.raw_count) + data.length,
        limit = row.kind === 'list' ? 800 : 3200
      const eventIds = eligible.map(p => p.xPostId)
      const failure = !reached && input.next ? paginationFailure(runId, input.next, eventIds) : undefined
      const more = !failure && !reached && !!input.next && total < limit
      const oldest = data.at(-1)?.publishedAt || now
      const gap =
        !more &&
        !reached &&
        (total >= limit || (row.kind === 'following' && time - Date.parse(String(row.boundary)) > 7 * 86400000))
      const { ready, restored } = processPending(row, input, eligible, time)
      if(row.kind==='author' && [...ready,...restored].some(post=>post.authorId!==row.x_user_id))
        throw Error('作者身份不匹配')
      const stored = hooks.ingest({ runId, sourceId: sid, screenIndex: page, observations: ready }, m, restored)
      db.prepare(
        'UPDATE crawl_run_sources SET raw_count=?,newest_post_id=?,candidate_time=?,page_cursor=? WHERE id=?',
      ).run(total, candidate, candidateTime, more ? String(input.next) : null, row.rsid)
      dispatch = () => hooks.enqueue(runId, iid, stored.threadFetchPostIds || [], stored.originalFetchPostIds || [])
      db.prepare('UPDATE crawl_progress SET next_attempt_at=NULL WHERE source_id=?').run(sid)
      db.prepare('UPDATE x_api_run_state SET progress_at=?,failures=0,retry_at=NULL,reason=NULL WHERE run_id=?').run(time,runId)
      const recovery = Number(input.recoveryStatus)
      const gate = applyGate(iid,recovery,input.recoveryRetryAt,time)
      const interrupted = more && (!instance.enabled || !!gate || recovery === 401 || Number(instance.x_cooldown_until)>time)
      if (failure) {
        // Keep the page, including its pending work, but start the next round at the prior anchor.
        db.prepare('UPDATE collector_instances SET last_error=? WHERE id=?').run(failure.reason, iid)
        finishFailure(row, time, failure.reason, Math.max(nextRound, gate), failure.code)
      } else if (interrupted) {
        finishFailure(row,time,!instance.enabled ? '采集已暂停' : '待补查询受限，本轮结束',gate || time,'X_API_INTERRUPTED')
      } else if (!more) {
        if (gap) {
          db.prepare(
            'INSERT OR IGNORE INTO x_source_gaps(source_id,run_id,from_time,to_time,created_at) VALUES(?,?,?,?,?)',
          ).run(sid, runId, row.boundary, oldest, now)
          db.prepare(
            "INSERT INTO crawl_events(run_id,run_source_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt) VALUES(?,?,?,'warning','watermark','X_API_GAP',?,0,0)",
          ).run(runId, row.rsid, now, '可能有缺口，继续追新。' + row.boundary + ' 至 ' + oldest)
        }
        if (
          gap ||
          db
            .prepare('SELECT 1 FROM x_source_gaps WHERE source_id=? AND created_at>=? LIMIT 1')
            .get(sid, row.enabled_at)
        ) {
          db.prepare(
            'UPDATE crawl_progress SET resume_post_id=COALESCE(?,resume_post_id),resume_published_at=COALESCE(?,?),checked_at=? WHERE source_id=?',
          ).run(candidate, candidateTime, now, now, sid)
        } else
          db.prepare(
            'UPDATE crawl_progress SET committed_post_id=COALESCE(?,committed_post_id),committed_published_at=COALESCE(?,committed_published_at),checked_at=? WHERE source_id=?',
          ).run(candidate, candidateTime, now, sid)
        db.prepare(
          "UPDATE crawl_run_sources SET finished_at=?,status='success',reached_committed_watermark=? WHERE id=?",
        ).run(now, gap ? 0 : 1, row.rsid)
        db.prepare(
          'UPDATE collector_instances SET last_error=NULL WHERE id=? AND NOT EXISTS(SELECT 1 FROM crawl_progress p JOIN crawl_sources s ON s.id=p.source_id WHERE s.collector_instance_id=collector_instances.id AND s.enabled=1 AND p.next_attempt_at IS NOT NULL)',
        ).run(iid)
        hooks.commit(runId, now)
      }
      const response = {
        accepted: true,
        more: more && !interrupted ? wire(db.prepare(select + ' AND s.id=?').get(iid, sid)!, instance.account_id) : null,
      }
      const storedReceipt = response.more ? { ...response, eventIds } : response
      db.prepare('INSERT INTO x_api_pages VALUES(?,?,?)').run(runId, page, JSON.stringify(storedReceipt))
      return response
    })
    dispatch?.()
    return result
  }
}
