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
    db.prepare("UPDATE crawl_run_sources SET status='failed',finished_at=? WHERE run_id=?").run(now, r.run_id)
    db.prepare("UPDATE crawl_runs SET status='failed',finished_at=? WHERE id=?").run(now, r.run_id)
  }
}
type Capture = {
  xPostId: string
  publishedAt: string
  authorId?: string
  authorHandle?: string
  repostPost?: { xPostId: string; authorId?: string }
}
type Input = Record<string, unknown>
type Hooks = {
  ingest: (input: Input, machine: Machine) => { threadFetchPostIds?: string[]; originalFetchPostIds?: string[] }
  commit: (id: number, stamp: string) => unknown
  enqueue: (runId: number, iid: number, thread: string[], original: string[]) => void
}
const select = `SELECT s.id,s.kind,s.source_version,s.x_list_id,s.x_user_id,s.enabled_at,p.checked_at,p.next_attempt_at,
  COALESCE(p.resume_post_id,p.committed_post_id) anchor,COALESCE(p.checked_at,p.resume_published_at,p.committed_published_at,s.enabled_at) boundary,
  rs.id rsid,rs.run_id,rs.page_cursor,rs.last_accepted_screen,rs.newest_post_id,rs.candidate_time,rs.raw_count
  FROM crawl_sources s JOIN crawl_progress p ON p.source_id=s.id
  LEFT JOIN crawl_run_sources rs ON rs.source_id=s.id AND rs.status='running' AND s.source_version=rs.source_version
  WHERE s.enabled=1 AND s.deleted_at IS NULL AND s.collector_instance_id=?`
type Row = ReturnType<ReturnType<typeof db.prepare>['all']>[number]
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
  }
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
      if (!instance || !instance.account_id || instance.kind !== 'x-api' || !m.ready)
        throw Error('实例未授权')
      if (input.action === 'apiPlan') {
        const sources = []
        for (const row of db.prepare(select + ' ORDER BY s.id').all(iid)) {
          if (Number(row.next_attempt_at) > time) continue
          if (!row.run_id) {
            if (!instance.enabled) continue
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
        }
        return { sources }
      }
      const runId = Number(input.runId),
        sid = Number(input.sourceId),
        page = Number(input.page)
      const row = db.prepare(select + ' AND s.id=?').get(iid, sid)
      if (!row || row.source_version !== input.version) throw Error('来源已更新')
      const receipt = db
        .prepare(
          'SELECT receipt FROM x_api_pages WHERE run_id=? AND page=? AND EXISTS(SELECT 1 FROM crawl_run_sources WHERE run_id=? AND source_id=? AND source_version=?)',
        )
        .get(runId, page, runId, sid, row.source_version)
      if (receipt) return JSON.parse(String(receipt.receipt))
      if (row.run_id !== runId || page !== Number(row.last_accepted_screen) + 1) throw Error('分页请求失效')
      if (input.action === 'apiFailure') {
        const error = String(input.error || '本次读取失败').slice(0, 240)
        db.prepare('UPDATE collector_instances SET last_error=? WHERE id=?').run(error, iid)
        db.prepare(
          "INSERT INTO crawl_events(run_id,run_source_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt) VALUES(?,?,?,'warning','collector','API_PAGE_FAILED',?,1,0)",
        ).run(runId, row.rsid, now, error)
        if (input.resetCursor) stopApiSource(sid)
        db.prepare('UPDATE crawl_progress SET next_attempt_at=? WHERE source_id=?').run(
          Math.max(time + 60000, Number(input.retryAfter) || 0),
          sid,
        )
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
          input.next.length > 4096 ||
          input.next === row.page_cursor)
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
      const more = !reached && !!input.next && total < limit
      const oldest = data.at(-1)?.publishedAt || now
      const gap =
        !more &&
        !reached &&
        (total >= limit || (row.kind === 'following' && time - Date.parse(String(row.boundary)) > 7 * 86400000))
      const stored = hooks.ingest({ runId, sourceId: sid, screenIndex: page, observations: eligible }, m)
      for (const p of eligible) {
        const original = p.repostPost || p
        if (original.authorId)
          db.prepare('UPDATE posts SET x_author_id=? WHERE x_post_id=? AND x_author_id IS NULL').run(
            original.authorId,
            original.xPostId,
          )
        if (
          row.kind === 'author' &&
          p.authorId === row.x_user_id &&
          p.authorHandle &&
          p.authorHandle !== row.x_list_id &&
          /^@\w{1,15}$/.test(p.authorHandle)
        ) {
          db.prepare('UPDATE crawl_sources SET name=?,x_list_id=?,source_url=? WHERE id=?').run(
            p.authorHandle,
            p.authorHandle,
            'https://x.com/' + p.authorHandle.slice(1),
            sid,
          )
        }
      }
      db.prepare(
        'UPDATE crawl_run_sources SET raw_count=?,newest_post_id=?,candidate_time=?,page_cursor=? WHERE id=?',
      ).run(total, candidate, candidateTime, more ? String(input.next) : null, row.rsid)
      dispatch = () => hooks.enqueue(runId, iid, stored.threadFetchPostIds || [], stored.originalFetchPostIds || [])
      db.prepare('UPDATE crawl_progress SET next_attempt_at=NULL WHERE source_id=?').run(sid)
      if (!more) {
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
        more: more ? wire(db.prepare(select + ' AND s.id=?').get(iid, sid)!, instance.account_id) : null,
      }
      db.prepare('INSERT INTO x_api_pages VALUES(?,?,?)').run(runId, page, JSON.stringify(response))
      return response
    })
    dispatch?.()
    return result
  }
}
