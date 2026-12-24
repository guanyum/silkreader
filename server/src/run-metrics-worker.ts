import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';

import {prepareReadOnlyReaderTrees,refreshReaderTrees} from './reader-tree-index.ts';

type CountRow = Record<string, number | string | null>;

export function collectRunMetrics(db: DatabaseSync, at = new Date()) {
  const asOf=at.toISOString(), sinceHour=new Date(at.getTime()-3600000).toISOString(), sinceDay=new Date(at.getTime()-86400000).toISOString();
  const counts=(sql:string,params:Record<string,string>={}):CountRow=>db.prepare(sql).get(params) as CountRow;
  // Comparing indexed existence flags to 1 avoids fetching the original error/translation text.
  const posts = counts(`SELECT count(*) AS total,
    count(*) FILTER (WHERE is_read=0) AS unread,
    count(*) FILTER (WHERE quality_score>=6) AS highScore,
    count(*) FILTER (WHERE quality_score>=3 AND quality_score<6) AS middleScore,
    count(*) FILTER (WHERE quality_score<3) AS lowScore,
    count(*) FILTER (WHERE quality_score IS NULL) AS unscored,
    count(*) FILTER (WHERE collected_at>=$sinceHour) AS new1h,
    count(*) FILTER (WHERE collected_at>=$sinceDay) AS new24h,
    count(*) FILTER (WHERE score_pending=1) AS aiPending,
    min(collected_at) FILTER (WHERE score_pending=1) AS aiOldestAt,
    count(*) FILTER (WHERE score_pending=1 AND (score_error IS NOT NULL)=1) AS aiFailed,
    count(*) FILTER (WHERE (post_translation IS NOT NULL)=1) AS translated,
    count(*) FILTER (WHERE translation_status IN ('queued','translating','waiting_collector')) AS translationPending,
    count(*) FILTER (WHERE translation_status='failed') AS translationFailed,
    count(*) FILTER (WHERE translation_status='skipped') AS translationSkipped
    FROM posts INDEXED BY idx_posts_run_metrics WHERE context_only=0`,{sinceHour,sinceDay});
  refreshReaderTrees(db);
  const aggregates = counts(`SELECT count(*) AS total,
    count(*) FILTER (WHERE (e.self_eligible=1 AND r.is_read=0) OR EXISTS(SELECT 1 FROM reader_entries c JOIN posts m ON m.id=c.root_post_id WHERE c.parent_x_post_id=e.x_post_id AND c.self_eligible=1 AND m.is_read=0)) AS withUnread
    FROM reader_entries e LEFT JOIN posts r ON r.id=e.root_post_id WHERE e.kind='group' AND (e.self_eligible=1 OR e.member_count>0)`);
  const postFetches = counts(`SELECT count(*) FILTER (WHERE status='queued') AS queued,
    count(*) FILTER (WHERE status='fetching') AS fetching,
    count(*) FILTER (WHERE status='failed') AS failed,
    min(requested_at) FILTER (WHERE status IN ('queued','fetching')) AS oldestPendingAt FROM post_fetch_jobs`);
  const authorFetches = counts(`SELECT count(*) FILTER (WHERE status='queued') AS queued,
    count(*) FILTER (WHERE status IN ('fetching','classifying')) AS active,
    count(*) FILTER (WHERE status='failed') AS failed,
    min(requested_at) FILTER (WHERE status IN ('queued','fetching','classifying')) AS oldestPendingAt FROM author_fetch_jobs`);
  const runs = counts(`SELECT count(*) FILTER (WHERE status='running') AS running,
    max(finished_at) FILTER (WHERE status='success' AND trigger_type='scheduled') AS latestSuccessAt,
    count(*) FILTER (WHERE status='failed' AND started_at>=$sinceDay) AS failed24h,
    count(*) FILTER (WHERE status='partial' AND started_at>=$sinceDay) AS partial24h,
    count(*) FILTER (WHERE status='success' AND started_at>=$sinceDay) AS success24h
    FROM crawl_runs WHERE run_key<>'system-context-posts'`,{sinceDay});
  const sources = counts(`SELECT count(*) AS total,
    count(*) FILTER (WHERE enabled=1) AS enabled FROM crawl_sources WHERE deleted_at IS NULL AND kind<>'context'`);
  const calls = counts(`SELECT count(*) FILTER (WHERE started_at>=$sinceDay) AS attempts24h,
    count(*) FILTER (WHERE status<>'success' AND started_at>=$sinceDay) AS failed24h
    FROM codex_cli_calls INDEXED BY idx_codex_cli_calls_time_status WHERE started_at>=$sinceDay`,{sinceDay});
  return { asOf, posts, aggregates, postFetches, authorFetches, runs, sources, calls };
}

export type RunMetrics = ReturnType<typeof collectRunMetrics>;

// This entry point has no import of db.ts: opening a read connection must never run migrations.
if(parentPort){
  let db:DatabaseSync|undefined;
  try{
    db=new DatabaseSync(workerData.dbFile,{readOnly:true});
    db.exec('PRAGMA busy_timeout=1000; BEGIN');
    prepareReadOnlyReaderTrees(db);
    db.exec('PRAGMA query_only=ON');
    const result=collectRunMetrics(db);
    db.exec('COMMIT');
    parentPort.postMessage({ok:true,value:result});
  }catch{
    parentPort.postMessage({ok:false});
  }finally{db?.close();}
}
