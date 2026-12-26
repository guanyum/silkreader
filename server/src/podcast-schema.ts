export const podcastSchema = `
  CREATE TABLE IF NOT EXISTS podcast_history_jobs(
    source_id INTEGER PRIMARY KEY REFERENCES crawl_sources(id) ON DELETE CASCADE,
    job_id TEXT NOT NULL, revision INTEGER NOT NULL, before_id INTEGER NOT NULL, before_time TEXT NOT NULL,
    status TEXT NOT NULL, deadline INTEGER NOT NULL, observed_count INTEGER NOT NULL DEFAULT 0,
    has_more INTEGER NOT NULL DEFAULT 0, error TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_podcast_history_pending ON podcast_history_jobs(deadline) WHERE status='queued';
  CREATE TABLE IF NOT EXISTS podcast_episodes(
    post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
    source_id INTEGER NOT NULL REFERENCES crawl_sources(id), eid TEXT NOT NULL UNIQUE,
    fixed_category INTEGER NOT NULL, title TEXT NOT NULL, published_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_podcast_recent ON podcast_episodes(source_id,published_at DESC,post_id DESC);
`;
