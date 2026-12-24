import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { youtubeChannelId } from '../shared/youtube.js'
import { SearchError } from './x-search.js'

// These are on-demand reads. They have no subscription, schedule or progress row.
const jobs = ` FROM youtube_reader_jobs j JOIN crawl_runs r ON r.id=j.run_id
  LEFT JOIN x_search_runs x ON x.run_id=j.run_id `
export function expireReaderJobs(db: DatabaseSync, now = Date.now()) {
  const rows = db.prepare('SELECT run_id FROM youtube_reader_jobs WHERE deadline>0 AND deadline<=?').all(now)
  for (const { run_id } of rows) finish(db, Number(run_id), 'YouTube 请求超时，请重试')
}

function finish(db: DatabaseSync, runId: number, error: string | null, count = 0, added = 0, more = false) {
  const stamp = new Date().toISOString()
  const status = error ? 'failed' : 'success'
  db.prepare('UPDATE youtube_reader_jobs SET deadline=0,lease=NULL,error=?,has_more=? WHERE run_id=?').run(
    error,
    +more,
    runId,
  )
  db.prepare('UPDATE crawl_runs SET status=?,finished_at=? WHERE id=?').run(status, stamp, runId)
  db.prepare(
    `UPDATE crawl_run_sources SET status=?,finished_at=?,observed_count=?,unique_new_count=?,
      duplicate_count=?,visible_count=? WHERE run_id=?`,
  ).run(status, stamp, count, added, count - added, count, runId)
  db.prepare('UPDATE x_search_runs SET phase=?,error=? WHERE run_id=?').run(
    error ? 'failed' : 'done',
    error,
    runId,
  )
  if (error)
    db.prepare(
      `INSERT INTO crawl_events(run_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt)
      VALUES(?,?,'error','collector','YOUTUBE_READER_FAILED',?,1,0)`,
    ).run(runId, stamp, error)
}
export function enqueueYouTube(
  db: DatabaseSync,
  instanceId: number,
  input: { query: string } | { channelId: string; beforeId: number },
) {
  const query = 'query' in input ? input.query.trim() : null
  const channel = 'channelId' in input ? input.channelId : null
  let before: string | null = null
  if ('channelId' in input) {
    if (!youtubeChannelId.test(input.channelId) || !Number.isSafeInteger(input.beforeId))
      throw new SearchError('频道参数无效', 400)
    const anchor = db
      .prepare(
        `SELECT p.published_at AS time FROM posts p JOIN youtube_videos v ON v.post_id=p.id
      LEFT JOIN youtube_subscriptions s ON s.source_id=p.first_source_id
      WHERE p.id=? AND COALESCE(s.channel_id,s.identifier,v.channel_id)=?`,
      )
      .get(input.beforeId, channel)
    if (typeof anchor?.time !== 'string') throw new SearchError('请刷新频道后重试', 409)
    before = anchor.time
    if (paused(db, instanceId, channel!)) throw new SearchError('频道已暂停，请恢复后重试', 409)
  } else if (!query || query.length > 100 || /[\u0000-\u001f\u007f]/u.test(query))
    throw new SearchError('请输入 1 至 100 个字符的搜索词', 400)
  const pending = db
    .prepare(
      'SELECT r.run_key AS id,x.query,j.channel_id,j.before_time' +
        jobs +
        " WHERE r.collector_instance_id=? AND j.deadline>0 AND r.status='running'",
    )
    .all(instanceId)
  const same = pending.find((j) => j.query === query && j.channel_id === channel && j.before_time === before)
  if (same) return String(same.id)
  if (pending.length >= 4) throw new SearchError('YouTube 请求队列已满，请稍后重试', 429)
  const stamp = new Date().toISOString(),
    id = randomUUID()
  const inserted = db
    .prepare(
      `INSERT INTO crawl_runs(collector_instance_id,run_key,collector_owner_id,collector_instance,
    trigger_type,started_at,status,extractor_version,filter_version,created_at)
    SELECT id,?,'youtube',name,?,?,'running','youtube-data-v3','youtube-v1',? FROM collector_instances
    WHERE id=? AND enabled=1 AND kind='youtube-api' AND deleted_at IS NULL`,
    )
    .run(id, query ? 'on_demand_search' : 'on_demand_youtube_channel', stamp, stamp, instanceId)
  if (!inserted.changes) throw new SearchError('请重新选择可用的采集器', 409)
  const run = Number(inserted.lastInsertRowid)
  db.prepare(
    `INSERT INTO crawl_run_sources(run_id,source_id,status,created_at)
    SELECT ?,id,'queued',? FROM crawl_sources WHERE source_key='system-context-posts'`,
  ).run(run, stamp)
  if (query)
    db.prepare("INSERT INTO x_search_runs(run_id,query,phase) VALUES(?,?,'capturing')").run(run, query)
  db.prepare('INSERT INTO youtube_reader_jobs(run_id,channel_id,before_time,deadline) VALUES(?,?,?,?)').run(
    run,
    channel,
    before,
    Date.now() + 120000,
  )
  return id
}
function paused(db: DatabaseSync, instanceId: number, channel: string) {
  return db
    .prepare(
      `SELECT 1 FROM youtube_subscriptions y JOIN crawl_sources s ON s.id=y.source_id
    WHERE s.collector_instance_id=? AND (y.channel_id=? OR (y.channel_id IS NULL AND y.identifier=?))
    AND s.deleted_at IS NULL AND s.enabled=0 AND (y.manual=1 OR y.from_account=1)`,
    )
    .get(instanceId, channel, channel)
}
export function historyStatus(db: DatabaseSync, id: string) {
  return db
    .prepare(
      'SELECT r.status,j.error,j.has_more AS hasMore,(SELECT observed_count FROM crawl_run_sources WHERE run_id=r.id) AS observedCount' +
        jobs +
        ' WHERE r.run_key=? AND j.channel_id IS NOT NULL',
    )
    .get(id)
}
export function claimReaderJob(db: DatabaseSync, instanceId: number) {
  const row = db
    .prepare(
      'SELECT j.run_id AS runId,j.channel_id AS channelId,j.before_time AS beforeTime,x.query' +
        jobs +
        " WHERE r.collector_instance_id=? AND r.status='running' AND j.deadline>? AND j.lease IS NULL ORDER BY r.id LIMIT 1",
    )
    .get(instanceId, Date.now())
  if (!row) return null
  if (row.channelId && paused(db, instanceId, String(row.channelId))) {
    finish(db, Number(row.runId), '频道已暂停')
    return null
  }
  const lease = randomUUID()
  db.prepare('UPDATE youtube_reader_jobs SET lease=?,deadline=? WHERE run_id=?').run(
    lease,
    Date.now() + 75000,
    row.runId,
  )
  db.prepare("UPDATE crawl_run_sources SET status='running',started_at=? WHERE run_id=?").run(
    new Date().toISOString(),
    row.runId,
  )
  return { ...row, lease, reader: true }
}

export function submitReaderJob<T extends { id: string; channelId: string; publishedAt: string }>(
  db: DatabaseSync,
  instanceId: number,
  input: Record<string, unknown>,
  parse: (v: unknown) => T | null,
  errors: Record<string, string>,
  store: (v: T, runId: number, kind: 'history' | 'search') => boolean,
) {
  const runId = Number(input.runId)
  if (!Number.isSafeInteger(runId) || typeof input.lease !== 'string') return null
  const row = db
    .prepare(
      'SELECT j.channel_id AS channel,j.before_time AS beforeTime,x.query' +
        jobs +
        " WHERE r.collector_instance_id=? AND j.run_id=? AND r.status='running' AND j.lease=? AND j.deadline>?",
    )
    .get(instanceId, runId, input.lease, Date.now())
  if (!row) return { stale: true }
  const channel = String(row.channel || '')
  const videos =
    Array.isArray(input.videos) && input.videos.length <= (channel ? 50 : 30) ? input.videos.map(parse) : null
  const fail = (reason: string) => {
    finish(db, runId, reason)
    return { failed: true }
  }
  if (channel && paused(db, instanceId, channel)) return fail('频道已暂停')
  if (input.error)
    return fail(
      Object.hasOwn(errors, String(input.error)) ? errors[String(input.error)] : 'YouTube 请求失败，请重试',
    )
  if (
    !videos ||
    videos.some(
      (v) =>
        !v ||
        Date.parse(v.publishedAt) > Date.now() ||
        (channel &&
          (v.channelId !== channel || Date.parse(v.publishedAt) >= Date.parse(String(row.beforeTime)))),
    )
  )
    return fail('YouTube 返回的视频数据无效')
  const seen = new Set<string>()
  let added = 0
  for (const v of videos) {
    if (!v || seen.has(v.id)) continue
    if (store(v, runId, channel ? 'history' : 'search')) added++
    if (row.query)
      db.prepare(
        `INSERT INTO x_search_members(run_id,post_id,position)
      SELECT ?,post_id,? FROM youtube_videos WHERE video_id=?`,
      ).run(runId, seen.size, v.id)
    seen.add(v.id)
  }
  if (channel && !seen.size && input.hasMore === true) return fail('本页没有可用视频，请重试')
  finish(db, runId, null, seen.size, added, input.hasMore === true)
  return { accepted: true, inserted: added }
}
