import type { DatabaseSync } from 'node:sqlite';

// Keep candidate metadata together: the historical scan must not read post bodies.
export const pendingTranslationIndexSql = `CREATE INDEX IF NOT EXISTS idx_posts_pending_translation_candidates
  ON posts(context_only,id,source_language,translation_status,score_pending,first_seen_run_id,post_translation)
  WHERE post_translation IS NULL`;

export function pendingBacklog(db:DatabaseSync,runId:number|null,translationEnabled:boolean,limit:number,columns:string,languageSql:string):Array<Record<string,unknown>> {
  const exclude=runId?' AND first_seen_run_id<>?':'';
  const bindings=runId?[runId]:[];
  const ids=(db.prepare(`SELECT id FROM posts INDEXED BY idx_posts_score_pending WHERE score_pending=1${exclude} ORDER BY id LIMIT ?`).all(...bindings,limit) as Array<{id:number}>).map(row=>row.id);
  const remaining=limit-ids.length;
  if(translationEnabled&&remaining>0){
    const translations=db.prepare(`SELECT id FROM posts INDEXED BY idx_posts_pending_translation_candidates WHERE context_only=0 AND post_translation IS NULL AND (score_pending IS NULL OR score_pending<>1)${exclude} AND COALESCE(translation_status,'') NOT IN ('skipped','queued','translating') AND ${languageSql} ORDER BY id LIMIT ?`).all(...bindings,remaining) as Array<{id:number}>;
    ids.push(...translations.map(row=>row.id));
  }
  if(!ids.length)return [];
  return db.prepare(`SELECT ${columns} FROM posts WHERE id IN (${ids.map(()=>'?').join(',')}) ORDER BY CASE WHEN score_pending=1 THEN 0 ELSE 1 END,id`).all(...ids) as Array<Record<string,unknown>>;
}
