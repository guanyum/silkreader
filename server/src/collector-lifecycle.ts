import { createHash } from 'node:crypto'
import { db } from './db.js'
import { collectionInterval, collectorKinds, type CollectorKind } from '../shared/collector-setup.js'

export const supportedKinds: readonly CollectorKind[] = collectorKinds
export const registered = '(id>3 OR registered=1)'
export const accountKey = (kind: string, id: number) =>
  (kind === 'xyz' ? 'podcast' : 'youtube') + '_account_status' + (id === 2 || id === 3 ? '' : ':' + id)

export function platformIds(kind: CollectorKind) {
  return db
    .prepare(
      `SELECT id FROM collector_instances WHERE kind=? AND ${registered} AND deleted_at IS NULL ORDER BY id`,
    )
    .all(kind)
    .map((r) => Number(r.id))
}
export function firstSetup() {
  return (
    !db.prepare(`SELECT 1 FROM collector_instances WHERE ${registered} LIMIT 1`).get() &&
    !db.prepare('SELECT 1 FROM posts LIMIT 1').get()
  )
}

export function collectorPolicy() {
  const row = db.prepare("SELECT value_json FROM app_settings WHERE key='collector_policy'").get()
  let value: { interval_minutes?: number; enabled?: boolean; translation_enabled?: boolean }
  try {
    value = JSON.parse(String(row?.value_json)) ?? {}
  } catch {
    value = {}
  }
  return {
    intervalMinutes: collectionInterval(value.interval_minutes) ?? 15,
    enabled: value.enabled !== false,
    translationEnabled: value.translation_enabled !== false,
    postAiOwner: 'server' as const,
  }
}

type Row = { id: number; kind: CollectorKind; enabled: number; interval_minutes: number }
export function jobs(id: number) {
  // Count a manual request only once when it also has an active crawl_run.
  const result = db
    .prepare(
      `SELECT
    (SELECT COUNT(*) FROM crawl_runs WHERE collector_instance_id=? AND status='running' AND run_key IS NOT 'system-context-posts') +
    (SELECT COUNT(*) FROM podcast_subscriptions y JOIN crawl_sources s ON y.source_id=s.id
      WHERE s.collector_instance_id=? AND y.refresh_status='queued') +
    (SELECT COUNT(*) FROM podcast_history_jobs j JOIN crawl_sources s ON s.id=j.source_id
      WHERE s.collector_instance_id=? AND j.deadline>?) +
    (SELECT COUNT(*) FROM collector_instances WHERE id=? AND round_until>?) +
    ${['post_fetch_jobs', 'author_fetch_jobs']
      .map(
        (t) => `(SELECT COUNT(*) FROM ${t} j WHERE j.collector_instance_id=?
       AND j.status IN ('queued','fetching') AND NOT EXISTS (SELECT 1 FROM crawl_runs r WHERE r.id=j.run_id
       AND r.collector_instance_id=j.collector_instance_id AND r.status='running' AND r.run_key IS NOT 'system-context-posts'))`,
      )
      .join(' + ')} AS n`,
    )
    .get(id, id, id, Date.now(), id, Date.now(), id, id)
  return Number(result?.n)
}
export function lifecycle(row: Row) {
  const id = row.id
  const totals = db
    .prepare(
      `SELECT count(*) AS subscriptions, coalesce(sum(s.enabled),0) AS active,
      count(*) FILTER(WHERE y.from_account=1) AS synced,
      json_group_array(json_array(s.id,s.enabled,s.category,y.manual,y.from_account,p.manual,p.account)
        ORDER BY s.id) AS subscriptionSettings
    FROM crawl_sources s
    LEFT JOIN youtube_subscriptions y ON y.source_id=s.id
    LEFT JOIN podcast_subscriptions p ON p.source_id=s.id
    WHERE s.collector_instance_id=? AND s.deleted_at IS NULL AND (
      s.kind IN ('author','list') OR (s.kind='following' AND s.enabled=1)
      OR (s.kind='youtube_channel' AND (y.manual=1 OR y.from_account=1))
      OR (s.kind='xiaoyuzhou_podcast' AND (p.manual=1 OR p.account=1)))`,
    )
    .get(id)!
  const extra =
    row.kind === 'youtube-api'
      ? Math.max(
          0,
          Number(
            db
              .prepare("SELECT json_extract(value_json,'$.count') AS n FROM app_settings WHERE key=?")
              .get(accountKey(row.kind, id))?.n || 0,
          ) - Number(totals.synced),
        )
      : 0
  const legacy = id === 1 ? collectorPolicy() : undefined
  const scheduled = !!row.enabled && legacy?.enabled !== false && Number(totals.active) + extra > 0
  const pending = jobs(id)
  return {
    intervalMinutes: legacy?.intervalMinutes ?? row.interval_minutes,
    subscriptions: Number(totals.subscriptions) + extra,
    // Detect replacements and edits at the same count without returning the list or tracking poll times.
    subscriptionRevision: createHash('sha256').update(String(totals.subscriptionSettings)).digest('hex'),
    scheduled,
    pending,
    canDelete: !scheduled && !pending,
  }
}

export function retire(row: Row, stamp: string) {
  const state = lifecycle(row)
  if (state.scheduled) throw Error('请先暂停采集，再删除实例')
  if (state.pending) throw Error('请等待进行中的任务结束')
  const id = row.id
  // Keep source ids for historical attribution and episode foreign keys.
  const where = ' WHERE source_id IN (SELECT id FROM crawl_sources WHERE collector_instance_id=?)'
  if (row.kind === 'youtube-api' || row.kind === 'xyz') {
    db.prepare('DELETE FROM app_settings WHERE key=?').run(accountKey(row.kind, id))
    db.prepare(
      (row.kind === 'xyz'
        ? 'UPDATE podcast_subscriptions SET manual=0,account=0,refresh_id=NULL'
        : "UPDATE youtube_subscriptions SET manual=0,from_account=0,pending_ids_json='[]'") + where,
    ).run(id)
  }
  db.prepare(
    'UPDATE crawl_sources SET enabled=0,deleted_at=? WHERE collector_instance_id=? AND deleted_at IS NULL',
  ).run(stamp, id)
  db.prepare('DELETE FROM collector_instance_leases WHERE collector_instance_id=?').run(id)
  db.prepare('DELETE FROM x_instance_backfill WHERE collector_instance_id=?').run(id)
  db.prepare(
    `UPDATE collector_instances SET registered=1,deleted_at=?,enabled=0,token_hash=NULL,server_url=NULL,
      round_key=NULL,round_until=NULL WHERE id=?`,
  ).run(stamp, id)
}
