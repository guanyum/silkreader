import type { DatabaseSync } from 'node:sqlite'

// Fixed migration IDs are only for the three pre-instance collectors. New
// installations obtain an immutable id and an independent machine credential.
export function installCollectorSchema(db: DatabaseSync) {
  const has = (table: string, field: string) =>
    db
      .prepare('PRAGMA table_info(' + table + ')')
      .all()
      .some((row) => row.name === field)
  const add = (table: string, field: string, definition: string) => {
    if (!has(table, field)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${field} ${definition}`)
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS collector_instances(
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK(kind IN ('x-api','youtube-api','xyz')),
      name TEXT NOT NULL, token_hash TEXT UNIQUE, enabled INTEGER NOT NULL DEFAULT 1,
      account_id TEXT, handle TEXT, auth_status TEXT NOT NULL DEFAULT 'unbound',
      capabilities TEXT NOT NULL DEFAULT '[]', last_seen INTEGER, last_error TEXT,
      interval_minutes INTEGER NOT NULL DEFAULT 15, deleted_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    DROP INDEX IF EXISTS single_platform_instance;
    -- Reserve legacy ids without creating any collector or credentials.
    INSERT INTO sqlite_sequence(name,seq)
      SELECT 'collector_instances',3 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name='collector_instances');
  `)
  // A legacy id alone does not mean the user has installed a collector.
  add('collector_instances', 'registered', 'INTEGER NOT NULL DEFAULT 0')
  add('collector_instances', 'server_url', 'TEXT')
  add('collector_instances', 'placement', 'TEXT')
  add('collector_instances', 'round_key', 'TEXT')
  add('collector_instances', 'round_until', 'INTEGER')
  // A new lease starts with the service. Leave the previous single-slot table
  // untouched so rolling back the executable does not change its contract.
  db.exec(`
    CREATE TABLE IF NOT EXISTS collector_instance_leases(
      collector_instance_id INTEGER PRIMARY KEY REFERENCES collector_instances(id),
      owner_process_id TEXT NOT NULL,lease_token TEXT NOT NULL UNIQUE,
      acquired_at INTEGER NOT NULL,last_heartbeat_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,collector_ip TEXT
    );
  `)
  for (const table of ['crawl_sources', 'crawl_runs', 'post_fetch_jobs', 'author_fetch_jobs']) {
    add(table, 'collector_instance_id', 'INTEGER REFERENCES collector_instances(id)')
  }
  add('crawl_sources', 'enabled_at', 'TEXT')
  add('crawl_sources', 'source_version', 'INTEGER NOT NULL DEFAULT 1')
  add('collector_instances', 'x_cooldown_status', 'INTEGER CHECK(x_cooldown_status IN (402,429))')
  add('collector_instances', 'x_cooldown_until', 'INTEGER')
  add('collector_instances', 'x_reauth_required', 'INTEGER NOT NULL DEFAULT 0')
  add('crawl_progress', 'checked_at', 'TEXT')
  add('crawl_progress', 'next_attempt_at', 'INTEGER')
  add('crawl_run_sources', 'candidate_time', 'TEXT')
  add('crawl_run_sources', 'raw_count', 'INTEGER NOT NULL DEFAULT 0')
  add('author_fetch_jobs', 'before_id', 'TEXT')
  add('x_search_runs', 'partial', 'INTEGER NOT NULL DEFAULT 0')
  add('crawl_progress', 'resume_post_id', 'TEXT')
  add('crawl_progress', 'resume_published_at', 'TEXT')
  add('crawl_run_sources', 'page_cursor', 'TEXT')
  add('crawl_run_sources', 'source_version', 'INTEGER')
  add('posts', 'x_author_id', 'TEXT')
  // The old search queue is also the rollback reader's two-column interface.
  db.exec(`
    CREATE TABLE IF NOT EXISTS x_instance_backfill(
      x_post_id TEXT NOT NULL, own_capture INTEGER NOT NULL,
      collector_instance_id INTEGER NOT NULL REFERENCES collector_instances(id),
      run_id INTEGER NOT NULL REFERENCES crawl_runs(id),PRIMARY KEY(collector_instance_id,run_id,x_post_id,own_capture));
    CREATE INDEX IF NOT EXISTS idx_x_backfill_target ON x_instance_backfill(collector_instance_id,x_post_id,own_capture);
    INSERT OR IGNORE INTO x_instance_backfill SELECT x_post_id,own_capture,1,(SELECT id FROM crawl_runs WHERE run_key='system-context-posts') FROM x_search_backfill;
    DELETE FROM x_search_backfill;
    CREATE INDEX IF NOT EXISTS idx_instance_post_jobs ON post_fetch_jobs(collector_instance_id,status);
    CREATE INDEX IF NOT EXISTS idx_instance_author_jobs ON author_fetch_jobs(collector_instance_id,status);
    CREATE INDEX IF NOT EXISTS idx_api_running_source ON crawl_run_sources(source_id,source_version) WHERE status='running';
    CREATE INDEX IF NOT EXISTS idx_source_instance ON crawl_sources(collector_instance_id,kind,enabled);
    CREATE INDEX IF NOT EXISTS idx_run_instance ON crawl_runs(collector_instance_id,id DESC);
    CREATE INDEX IF NOT EXISTS idx_x_author_id ON posts(x_author_id,published_at) WHERE x_author_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS x_source_gaps(
      id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES crawl_sources(id),
      run_id INTEGER NOT NULL REFERENCES crawl_runs(id), from_time TEXT, to_time TEXT, created_at TEXT NOT NULL,
      UNIQUE(source_id,run_id)
    );
    CREATE TABLE IF NOT EXISTS x_api_run_state(
      run_id INTEGER PRIMARY KEY REFERENCES crawl_runs(id) ON DELETE CASCADE,
      progress_at INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0,
      retry_at INTEGER, reason TEXT
    );
    CREATE TABLE IF NOT EXISTS x_api_post_retry(
      collector_instance_id INTEGER NOT NULL REFERENCES collector_instances(id) ON DELETE CASCADE,
      x_post_id TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0, unavailable INTEGER NOT NULL DEFAULT 0,
      retry_at TEXT, stopped TEXT CHECK(stopped IN ('deleted','exhausted')),
      PRIMARY KEY(collector_instance_id,x_post_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS x_api_pending(
      source_id INTEGER NOT NULL REFERENCES crawl_sources(id) ON DELETE CASCADE,
      source_version INTEGER NOT NULL, event_id TEXT NOT NULL, reason TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER,
      PRIMARY KEY(source_id,source_version,event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_api_pending_retry ON x_api_pending(source_id,source_version,retry_at);
    CREATE TRIGGER IF NOT EXISTS clear_stale_api_pending AFTER UPDATE OF source_version,deleted_at ON crawl_sources
      WHEN NEW.source_version<>OLD.source_version OR NEW.deleted_at IS NOT NULL
      BEGIN DELETE FROM x_api_pending WHERE source_id=OLD.id; END;
    CREATE TABLE IF NOT EXISTS x_api_pages(
      run_id INTEGER NOT NULL REFERENCES crawl_runs(id),page INTEGER NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(run_id,page)
    );
  `)
}
