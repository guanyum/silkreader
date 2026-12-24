import type { DatabaseSync } from 'node:sqlite';

export const podcastSchema = `
  CREATE TABLE IF NOT EXISTS podcast_subscriptions(
    source_id INTEGER PRIMARY KEY REFERENCES crawl_sources(id), pid TEXT NOT NULL,
    manual INTEGER NOT NULL, account INTEGER NOT NULL, since TEXT NOT NULL, watermark TEXT,
    revision INTEGER NOT NULL DEFAULT 1, checked_at TEXT, error TEXT,
    refresh_id TEXT, refresh_status TEXT, refresh_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS podcast_history_jobs(
    source_id INTEGER PRIMARY KEY REFERENCES crawl_sources(id) ON DELETE CASCADE,
    job_id TEXT NOT NULL, revision INTEGER NOT NULL, before_id INTEGER NOT NULL, before_time TEXT NOT NULL,
    status TEXT NOT NULL, deadline INTEGER NOT NULL, observed_count INTEGER NOT NULL DEFAULT 0,
    has_more INTEGER NOT NULL DEFAULT 0, error TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_podcast_history_pending ON podcast_history_jobs(deadline) WHERE status='queued';
  CREATE TABLE IF NOT EXISTS podcast_episodes(
    post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
    source_id INTEGER NOT NULL REFERENCES podcast_subscriptions(source_id), eid TEXT NOT NULL UNIQUE,
    fixed_category INTEGER NOT NULL, title TEXT NOT NULL, published_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_podcast_recent ON podcast_episodes(source_id,published_at DESC,post_id DESC);
  CREATE INDEX IF NOT EXISTS idx_podcast_refresh_pending ON podcast_subscriptions(source_id) WHERE refresh_status='queued';
`;

// Episodes keep their original source_id. A rebuilt instance can subscribe to
// the same pid without claiming a retired instance's episode or watermark.
export function migratePodcastSubscriptions(db: DatabaseSync) {
  const old = String(db.prepare("SELECT sql FROM sqlite_master WHERE name='podcast_subscriptions'").get()?.sql);
  const replacement = old.replace(/pid TEXT NOT NULL UNIQUE/i, 'pid TEXT NOT NULL');
  if (old !== replacement) {
    db.exec('PRAGMA foreign_keys=OFF');
    try {
      db.exec('BEGIN IMMEDIATE');
      db.exec(replacement.replace('podcast_subscriptions', 'podcast_subscriptions_new'));
      db.exec(`INSERT INTO podcast_subscriptions_new SELECT * FROM podcast_subscriptions;
        DROP TABLE podcast_subscriptions;
        ALTER TABLE podcast_subscriptions_new RENAME TO podcast_subscriptions;
        CREATE INDEX idx_podcast_refresh_pending ON podcast_subscriptions(source_id) WHERE refresh_status='queued'`);
      if (db.prepare('PRAGMA foreign_key_check(podcast_episodes)').get()) throw Error('节目关联迁移失败');
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    } finally { db.exec('PRAGMA foreign_keys=ON'); }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_podcast_pid ON podcast_subscriptions(pid)');
}
