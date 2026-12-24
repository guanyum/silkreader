import type { DatabaseSync } from 'node:sqlite';

// Version belongs to this data transformation, not to the application release.
export const startupBackfillVersion = 'post-metadata-v1';
const batchSize = 200;

export function backfillTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const result = work(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string') return {};
  try { const parsed: unknown = JSON.parse(value); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}; }
  catch { return {}; }
}

function postId(value: unknown, self: string) {
  const id = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  return /^\d{1,30}$/.test(id) && id !== self ? id : null;
}

export function ensureBackfillProgress(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS data_backfill_progress(
        version TEXT PRIMARY KEY, last_id INTEGER NOT NULL DEFAULT 0,
        upper_id INTEGER NOT NULL, copy_legacy_translation INTEGER NOT NULL, completed_at TEXT
      );`);
}

export function initializeStartupBackfill(db: DatabaseSync, copyLegacyTranslation = true) {
  backfillTransaction(db, () => {
    ensureBackfillProgress(db);
    // Old installs may already have completed post-metadata-v1. Retire its
    // repair hooks before dropping their queue, without scanning posts again.
    db.exec(`
      DROP TRIGGER IF EXISTS posts_repost_queue_insert;
      DROP TRIGGER IF EXISTS posts_repost_queue_update;
      DROP TABLE IF EXISTS repost_repair_queue;
    `);
    db.prepare(`INSERT OR IGNORE INTO data_backfill_progress(version,upper_id,copy_legacy_translation)
      SELECT ?,COALESCE(MAX(id),0),? FROM posts`).run(startupBackfillVersion, copyLegacyTranslation ? 1 : 0);
    if ((db.prepare('PRAGMA table_info(posts)').all() as {name: string}[]).some(column => column.name === 'translation_zh')) {
      // Keep old releases from resurrecting a translation deliberately invalidated by new content.
      db.exec(`CREATE TRIGGER IF NOT EXISTS posts_clear_legacy_translation AFTER UPDATE OF post_translation ON posts
        WHEN NEW.post_translation IS NULL AND NEW.translation_zh IS NOT NULL
        BEGIN UPDATE posts SET translation_zh=NULL WHERE id=NEW.id; END;`);
    }
  });
}

/** One bounded primary-key range. Writes, discovered work and progress commit together. */
export function backfillMetadataBatch(db: DatabaseSync, limit = batchSize) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('Invalid backfill batch size');
  return backfillTransaction(db, () => {
    const state = db.prepare('SELECT last_id,upper_id,copy_legacy_translation,completed_at FROM data_backfill_progress WHERE version=?').get(startupBackfillVersion) as {last_id: number; upper_id: number; copy_legacy_translation: number; completed_at: string | null};
    if (state.completed_at) return {done: true, checked: 0, lastId: state.last_id};
    const legacyTranslation = (db.prepare('PRAGMA table_info(posts)').all() as {name: string}[]).some(column => column.name === 'translation_zh');
    const rows = db.prepare(`SELECT id,x_post_id,reply_to_x_post_id,quoted_x_post_id,raw_capture_json,quote_post_json,
      post_translation,${legacyTranslation ? 'translation_zh' : 'NULL'} AS legacy_translation FROM posts
      WHERE id>? AND id<=? ORDER BY id LIMIT ?`).all(state.last_id, state.upper_id, limit) as Array<Record<string, unknown> & {id: number; x_post_id: string}>;
    const reply = db.prepare('UPDATE posts SET reply_to_x_post_id=? WHERE id=? AND reply_to_x_post_id IS NULL');
    const quote = db.prepare('UPDATE posts SET quoted_x_post_id=? WHERE id=? AND quoted_x_post_id IS NULL');
    const translation = db.prepare('UPDATE posts SET post_translation=? WHERE id=? AND post_translation IS NULL');
    for (const row of rows) {
      const raw = object(row.raw_capture_json);
      if (row.reply_to_x_post_id === null) {
        const id = postId(raw.replyToXPostId === undefined ? raw.parentXPostId : raw.replyToXPostId, row.x_post_id);
        if (id) reply.run(id, row.id);
      }
      if (row.quoted_x_post_id === null) {
        const id = postId(object(row.quote_post_json).xPostId, row.x_post_id);
        if (id) quote.run(id, row.id);
      }
      if (row.post_translation === null && row.legacy_translation !== null) {
        if (state.copy_legacy_translation === 1) translation.run(String(row.legacy_translation), row.id);
        else db.prepare('UPDATE posts SET translation_zh=NULL WHERE id=?').run(row.id);
      }
    }
    const lastId = rows.at(-1)?.id ?? state.upper_id;
    const done = rows.length < limit || lastId === state.upper_id;
    db.prepare('UPDATE data_backfill_progress SET last_id=?,completed_at=? WHERE version=?')
      .run(lastId, done ? new Date().toISOString() : null, startupBackfillVersion);
    return {done, checked: rows.length, lastId};
  });
}

export function finishStartupBackfill(db: DatabaseSync, copyLegacyTranslation = true) {
  initializeStartupBackfill(db, copyLegacyTranslation);
  let checked = 0;
  for (;;) {
    const batch = backfillMetadataBatch(db); checked += batch.checked;
    if (batch.done) break;
    if (checked % 10_000 === 0) console.log(JSON.stringify({stage: 'post-metadata-backfill', checked, lastId: batch.lastId}));
  }
  if (checked) console.log(JSON.stringify({stage: 'post-metadata-backfill', checked, completed: true}));
}
