import type { DatabaseSync } from 'node:sqlite';

// Match SQLite lower(), including its ASCII-only case folding. Keep fields
// separate so a phrase can never span a field boundary.
export function searchFields(row: string) {
  const body = `CASE WHEN json_valid(${row}.body_rich_json) THEN COALESCE(json_extract(${row}.body_rich_json,'$.text'),'') ELSE '' END`;
  return [`COALESCE(${row}.author_name,'')`, `COALESCE(${row}.author_handle,'')`, body,
    `COALESCE(${row}.post_translation,'')`].map(value => `lower(${value})`);
}

// A single trigram lets FTS intersect favorites before emitting rowids.
// Never include this column in user text matching.
function indexValues(row: string) {
  return [...searchFields(row), `CASE WHEN ${row}.is_favorite=1 THEN 'fav' END`].join(',');
}
const columns = 'rowid, name, handle, body, translation, bookmark';
const insert = `INSERT INTO reader_fts(${columns}) VALUES (new.id,${indexValues('new')})`;
const remove = 'DELETE FROM reader_fts WHERE rowid=old.id';

function hasTable(db: DatabaseSync, name: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
}

// No time-consuming rebuild in the startup/health-check path. New writes
// are indexed in their own transaction from the instant the schema exists.
export function installSearchIndex(db: DatabaseSync) {
  if (hasTable(db, 'reader_fts')) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE VIRTUAL TABLE reader_fts USING fts5(name, handle, body, translation, bookmark,
        tokenize='trigram case_sensitive 1', content='', contentless_delete=1);
      CREATE TABLE reader_fts_pending (through_id INTEGER NOT NULL);
      INSERT INTO reader_fts_pending SELECT max(id) FROM posts HAVING max(id) IS NOT NULL;
      CREATE TRIGGER reader_fts_insert AFTER INSERT ON posts BEGIN ${insert}; END;
      CREATE TRIGGER reader_fts_delete AFTER DELETE ON posts BEGIN ${remove}; END;
      CREATE TRIGGER reader_fts_update AFTER UPDATE OF id,author_name,author_handle,body_rich_json,post_translation,is_favorite ON posts
      WHEN old.id IS NOT new.id OR old.is_favorite IS NOT new.is_favorite OR old.author_name IS NOT new.author_name OR old.author_handle IS NOT new.author_handle
        OR old.body_rich_json IS NOT new.body_rich_json OR old.post_translation IS NOT new.post_translation
      BEGIN ${remove}; ${insert}; END;
      COMMIT;
    `);
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function searchIndexPending(db: DatabaseSync) {
  return !!db.prepare('SELECT 1 FROM reader_fts_pending LIMIT 1').get();
}

export function searchIndexReady(db: DatabaseSync) {
  // Read-only maintenance databases may predate this index.
  return hasTable(db, 'reader_fts') && !searchIndexPending(db);
}

// Scan backwards in bounded transactions. A concurrent edit of an old
// post may have already populated its rowid. Read the latest version inside
// the same write transaction as the checkpoint, even after a process restart.
export function indexSearchBatch(db: DatabaseSync, batchSize = 128) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const next = db.prepare('SELECT through_id AS high FROM reader_fts_pending').get() as {high:number}|undefined;
    if (next) {
      const { low, n } = db.prepare(`SELECT min(id) AS low,count(*) AS n FROM
        (SELECT id FROM posts WHERE id<=? ORDER BY id DESC LIMIT ?)`).get(next.high,batchSize) as {low:number|null;n:number};
      if (low !== null) {
        db.prepare(`INSERT OR REPLACE INTO reader_fts(${columns})
          SELECT p.id,${indexValues('p')} FROM posts p WHERE p.id BETWEEN ? AND ?`).run(low,next.high);
      }
      if (low === null || n < batchSize) db.exec('DELETE FROM reader_fts_pending');
      else db.prepare('UPDATE reader_fts_pending SET through_id=?').run(low-1);
    }
    const pending = searchIndexPending(db);
    db.exec('COMMIT');
    return pending;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
