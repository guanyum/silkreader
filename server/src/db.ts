import { installCollectorSchema } from './collector-schema.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { prepareRecommendationMigration } from './recommendation-migration.js';
import { installReaderContentState } from './reader-content-state.js';
import { initTopicSchema } from './topic-compaction.js';
import { instrumentDatabase } from './perf-diagnostics.js';
import { readerSearchIndexSql } from './search-timeline.js';
import { pendingTranslationIndexSql } from './collector-pending.js';
import {prepareReadOnlyReaderTrees} from './reader-tree-index.js';
import { initializeEmptyTimeline, timelineReady } from './timeline-index.js';
import { finishStartupBackfill } from './startup-backfill.js';
import { migratePodcastSubscriptions, podcastSchema } from './podcast-schema.js';
import { podcastMinimumScore } from '../shared/xiaoyuzhou.js';
import { youtubeSchema } from './youtube-sources.js';

export type Sqlite = DatabaseSync;

const defaultPath = path.resolve(import.meta.dirname, '../data/silk-reader.sqlite');
const databasePath = path.resolve(process.env.SILK_READER_DB_PATH || defaultPath);
mkdirSync(path.dirname(databasePath), { recursive: true });

export const maintenanceFile = `${databasePath}.timeline-maintenance`;
export const maintenanceMode = existsSync(maintenanceFile);
export const maintenanceActive = () => maintenanceMode || existsSync(maintenanceFile);
export const db = new DatabaseSync(databasePath,{readOnly:maintenanceMode});
instrumentDatabase(db);
db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
if(!maintenanceMode)db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');

function columns(table: string) {
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name));
}

function addColumn(table: string, name: string, definition: string) {
  if (!columns(table).has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
}

function createFreshSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);
    -- Decide before creating posts. The marker survives partial setup and restarts.
    -- Databases that already had posts (including empty ones) keep their existing workflow.
    INSERT OR IGNORE INTO app_settings(key,value_json,updated_at)
      SELECT 'onboarding','{"version":1}',strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='posts');
    CREATE TABLE IF NOT EXISTS crawl_sources(
      id INTEGER PRIMARY KEY AUTOINCREMENT, source_key TEXT, kind TEXT, name TEXT NOT NULL,
      source_url TEXT NOT NULL, x_list_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 1000, category TEXT NOT NULL, include_reposts INTEGER NOT NULL DEFAULT 0,
      include_quotes INTEGER NOT NULL DEFAULT 1, deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS crawl_runs(
      id INTEGER PRIMARY KEY AUTOINCREMENT, run_key TEXT, collector_owner_id TEXT, collector_instance TEXT, settings_revision INTEGER,
      trigger_type TEXT NOT NULL, scheduled_at TEXT, started_at TEXT NOT NULL, finished_at TEXT,
      status TEXT NOT NULL, extractor_version TEXT NOT NULL, filter_version TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS crawl_run_sources(
      id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL REFERENCES crawl_runs(id),
      source_id INTEGER NOT NULL REFERENCES crawl_sources(id), started_at TEXT, finished_at TEXT,
      status TEXT NOT NULL, screens_processed INTEGER NOT NULL DEFAULT 0, screen_limit INTEGER,
      observed_count INTEGER NOT NULL DEFAULT 0, unique_new_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0, visible_count INTEGER NOT NULL DEFAULT 0,
      rule_filtered_count INTEGER NOT NULL DEFAULT 0, luna_filtered_count INTEGER NOT NULL DEFAULT 0,
      review_count INTEGER NOT NULL DEFAULT 0, ai_pending_count INTEGER NOT NULL DEFAULT 0,
      reached_committed_watermark INTEGER, newest_post_id TEXT, oldest_post_id_seen TEXT,
      last_accepted_screen INTEGER NOT NULL DEFAULT 0, last_screen_result_json TEXT, created_at TEXT NOT NULL,
      UNIQUE(run_id, source_id)
    );
    CREATE TABLE IF NOT EXISTS crawl_progress(
      source_id INTEGER PRIMARY KEY REFERENCES crawl_sources(id),
      last_run_source_id INTEGER REFERENCES crawl_run_sources(id), committed_post_id TEXT,
      committed_published_at TEXT, collector_ip TEXT, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS posts(
      id INTEGER PRIMARY KEY AUTOINCREMENT, x_post_id TEXT NOT NULL UNIQUE,
      first_seen_run_id INTEGER NOT NULL REFERENCES crawl_runs(id), first_source_id INTEGER NOT NULL REFERENCES crawl_sources(id),
      source_ids_json TEXT NOT NULL, author_name TEXT, author_handle TEXT, author_avatar_url TEXT, source_language TEXT, post_translation TEXT,
      translation_status TEXT, translation_error TEXT, translation_requested_at TEXT, translation_run_id INTEGER REFERENCES crawl_runs(id),
      translation_operation_id TEXT, translation_parent_run_id INTEGER REFERENCES crawl_runs(id), body_rich_json TEXT NOT NULL,
      raw_capture_json TEXT NOT NULL, media_json TEXT NOT NULL DEFAULT '[]', quote_post_json TEXT, repost_post_json TEXT, reply_to_x_post_id TEXT, quoted_x_post_id TEXT,
      source_url TEXT, published_at TEXT, collected_at TEXT NOT NULL, category TEXT NOT NULL,
      status TEXT NOT NULL, quality_score INTEGER CHECK(quality_score BETWEEN 0 AND 10), feature TEXT, filter_stage TEXT, filter_type TEXT, filter_reason TEXT, matched_rules_json TEXT,
      luna_result_json TEXT, filter_retry_count INTEGER NOT NULL DEFAULT 0, extractor_version TEXT NOT NULL,
      filter_version TEXT NOT NULL, media_download_status TEXT NOT NULL DEFAULT 'pending', is_read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT, is_favorite INTEGER NOT NULL DEFAULT 0, favorited_at TEXT, favorite_kind TEXT NOT NULL DEFAULT 'regular', processed_at TEXT,
      context_only INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_conversations(
      id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL UNIQUE REFERENCES posts(id) ON DELETE CASCADE,
      chatgpt_compaction_json TEXT, model TEXT NOT NULL, context_snapshot_json TEXT NOT NULL, context_hash TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id INTEGER NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','assistant')), content TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('streaming','completed','interrupted','failed')), error_message TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(conversation_id,sequence)
    );
    CREATE TABLE IF NOT EXISTS post_fetch_jobs(
      x_post_id TEXT PRIMARY KEY, status TEXT NOT NULL, requested_at TEXT NOT NULL,
      updated_at TEXT NOT NULL, last_error TEXT, run_id INTEGER REFERENCES crawl_runs(id),
      force_overwrite INTEGER NOT NULL DEFAULT 0, manual_requested_at TEXT
    );
    CREATE TABLE IF NOT EXISTS repost_sightings(
      x_post_id TEXT PRIMARY KEY, original_x_post_id TEXT NOT NULL, published_at TEXT, first_seen_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS x_search_runs(
      run_id INTEGER PRIMARY KEY REFERENCES crawl_runs(id) ON DELETE CASCADE,
      query TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('capturing','processing','done','failed')), error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_x_search_phase ON x_search_runs(phase,run_id);
    CREATE TABLE IF NOT EXISTS x_search_members(
      run_id INTEGER NOT NULL REFERENCES x_search_runs(run_id) ON DELETE CASCADE,
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      position INTEGER NOT NULL, PRIMARY KEY(run_id,post_id), UNIQUE(run_id,position)
    );
    CREATE TABLE IF NOT EXISTS x_search_backfill(x_post_id TEXT PRIMARY KEY, own_capture INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS author_fetch_jobs(
      author_handle TEXT PRIMARY KEY COLLATE NOCASE, status TEXT NOT NULL, requested_at TEXT NOT NULL,
      updated_at TEXT NOT NULL, last_error TEXT, observed_count INTEGER NOT NULL DEFAULT 0,
      run_id INTEGER REFERENCES crawl_runs(id)
    );
    CREATE TABLE IF NOT EXISTS blocked_authors(
      author_handle TEXT PRIMARY KEY COLLATE NOCASE, author_name TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS post_thread_items(
      root_post_id INTEGER NOT NULL REFERENCES posts(id), post_id INTEGER NOT NULL REFERENCES posts(id),
      parent_x_post_id TEXT NOT NULL, position INTEGER NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY(root_post_id,post_id), UNIQUE(root_post_id,position)
    );
    CREATE TABLE IF NOT EXISTS crawl_events(
      id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL REFERENCES crawl_runs(id),
      run_source_id INTEGER REFERENCES crawl_run_sources(id), post_id INTEGER REFERENCES posts(id),
      occurred_at TEXT NOT NULL, severity TEXT NOT NULL, stage TEXT NOT NULL, error_code TEXT NOT NULL,
      message TEXT NOT NULL, technical_detail TEXT, retryable INTEGER NOT NULL DEFAULT 0,
      retry_attempt INTEGER NOT NULL DEFAULT 0, resolved_at TEXT
    );
    -- Preserve the historical audit table and its nullable exit_code for upgrades and rollback.
    -- Direct ChatGPT requests never write a process exit code.
    CREATE TABLE IF NOT EXISTS codex_cli_calls(
      id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER REFERENCES crawl_runs(id), post_id INTEGER REFERENCES posts(id),
      batch_number INTEGER NOT NULL, attempt_number INTEGER NOT NULL, batch_hash TEXT NOT NULL,
      model TEXT NOT NULL, post_count INTEGER NOT NULL, input_character_count INTEGER NOT NULL,
      started_at TEXT NOT NULL, finished_at TEXT, duration_ms INTEGER, status TEXT NOT NULL,
      exit_code INTEGER, output_valid INTEGER NOT NULL DEFAULT 0, error_message TEXT, created_at TEXT NOT NULL
    );
  `);
}

function migrateLegacySchema() {
  db.exec(youtubeSchema);
  db.exec(podcastSchema);
  addColumn('podcast_subscriptions', 'avatar_url', 'TEXT');
  migratePodcastSubscriptions(db);
  addColumn('podcast_episodes', 'notes_due_at', "TEXT DEFAULT ''");
  db.exec(`CREATE INDEX IF NOT EXISTS idx_podcast_notes_due ON podcast_episodes(notes_due_at,post_id DESC)
    WHERE notes_due_at IS NOT NULL`);
  addColumn('youtube_subscriptions', 'manual', 'INTEGER NOT NULL DEFAULT 1');
  addColumn('youtube_subscriptions', 'from_account', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('youtube_subscriptions', 'avatar_url', 'TEXT');
  addColumn('youtube_subscriptions', 'avatar_checked_at', 'TEXT');
  addColumn('youtube_videos','channel_id','TEXT');
  db.exec(`CREATE INDEX IF NOT EXISTS idx_yt_direct_channel ON youtube_videos(channel_id,post_id) WHERE channel_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS youtube_reader_jobs(
      run_id INTEGER PRIMARY KEY REFERENCES crawl_runs(id) ON DELETE CASCADE,
      channel_id TEXT, before_time TEXT, lease TEXT, deadline INTEGER NOT NULL, error TEXT, has_more INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_yt_reader_pending ON youtube_reader_jobs(deadline) WHERE deadline>0;`);
  addColumn('youtube_videos', 'title_localization_checked', 'INTEGER NOT NULL DEFAULT 0');
  db.exec(`DROP INDEX IF EXISTS idx_youtube_video_title_pending;
    CREATE INDEX IF NOT EXISTS idx_youtube_video_title_pending_v2 ON youtube_videos(checked_at,video_id)
    WHERE title_localization_checked<2`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_youtube_source_posts ON posts(first_source_id,published_at DESC,id DESC) WHERE x_post_id GLOB 'yt:*'");
  addColumn('ai_conversations', 'chatgpt_compaction_json', 'TEXT');
  addColumn('crawl_sources', 'source_key', 'TEXT');
  addColumn('crawl_sources', 'kind', 'TEXT');
  addColumn('crawl_runs', 'run_key', 'TEXT');
  addColumn('crawl_runs', 'collector_owner_id', 'TEXT');
  addColumn('crawl_runs', 'collector_instance', 'TEXT');
  addColumn('crawl_runs', 'settings_revision', 'INTEGER');
  addColumn('crawl_runs', 'post_ai_status', 'TEXT');
  addColumn('crawl_runs', 'post_ai_pending_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('posts', 'favorite_kind', "TEXT NOT NULL DEFAULT 'regular'");
  addColumn('posts', 'author_avatar_url', 'TEXT');
  addColumn('posts', 'source_language', 'TEXT');
  addColumn('posts', 'post_translation', 'TEXT');
  addColumn('posts', 'score_pending', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('posts', 'score_error', 'TEXT');
  addColumn('posts', 'post_ai_retry_at', 'TEXT');
  addColumn('posts', 'score_reason', 'TEXT');
  addColumn('posts', 'score_policy_version', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('posts', 'quality_score', 'INTEGER CHECK(quality_score BETWEEN 0 AND 10)');
  addColumn('posts', 'feature', 'TEXT');
  addColumn('posts', 'translation_status', 'TEXT');
  addColumn('posts', 'translation_language', 'TEXT');
  addColumn('posts', 'translation_skip_reason', 'TEXT');
  addColumn('posts', 'translation_error', 'TEXT');
  addColumn('posts', 'translation_requested_at', 'TEXT');
  addColumn('posts', 'translation_run_id', 'INTEGER REFERENCES crawl_runs(id)');
  addColumn('posts', 'translation_operation_id', 'TEXT');
  addColumn('posts', 'translation_parent_run_id', 'INTEGER REFERENCES crawl_runs(id)');
  if(!columns('posts').has('translation_manual')){
    // The previous release used an absent parent run to identify reader requests.
    immediate(()=>{
      addColumn('posts','translation_manual','INTEGER NOT NULL DEFAULT 0');
      db.prepare(`UPDATE posts SET translation_manual=1
        WHERE translation_status IN ('queued','translating') AND translation_parent_run_id IS NULL`).run();
    });
  }
  addColumn('posts', 'context_only', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('posts', 'reply_to_x_post_id', 'TEXT');
  addColumn('posts', 'quoted_x_post_id', 'TEXT');
  addColumn('posts', 'repost_post_json', 'TEXT');
  addColumn('post_fetch_jobs', 'run_id', 'INTEGER');
  addColumn('post_fetch_jobs', 'force_overwrite', 'INTEGER NOT NULL DEFAULT 0');
  if(!columns('post_fetch_jobs').has('manual_requested_at')){
    immediate(()=>{
      addColumn('post_fetch_jobs','manual_requested_at','TEXT');
      db.exec(`UPDATE post_fetch_jobs SET manual_requested_at=requested_at
        WHERE status IN ('queued','fetching') AND run_id IN (
          SELECT id FROM crawl_runs WHERE trigger_type='on_demand_context' AND run_key LIKE 'context-%'
        )`);
    });
  }
  addColumn('author_fetch_jobs', 'run_id', 'INTEGER REFERENCES crawl_runs(id)');


  const callColumns = db.prepare('PRAGMA table_info(codex_cli_calls)').all() as Array<{name:string;notnull:number}>;
  if (!callColumns.some((column) => column.name === 'post_id') || callColumns.find((column) => column.name === 'run_id')?.notnull === 1) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`
      BEGIN IMMEDIATE;
      DROP VIEW IF EXISTS crawl_run_summary;
      DROP TABLE IF EXISTS codex_cli_calls_new;
      CREATE TABLE codex_cli_calls_new(
        id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER REFERENCES crawl_runs(id), post_id INTEGER REFERENCES posts(id),
        batch_number INTEGER NOT NULL, attempt_number INTEGER NOT NULL, batch_hash TEXT NOT NULL,
        model TEXT NOT NULL, post_count INTEGER NOT NULL, input_character_count INTEGER NOT NULL,
        started_at TEXT NOT NULL, finished_at TEXT, duration_ms INTEGER, status TEXT NOT NULL,
        exit_code INTEGER, output_valid INTEGER NOT NULL DEFAULT 0, error_message TEXT, created_at TEXT NOT NULL
      );
      INSERT INTO codex_cli_calls_new(id,run_id,batch_number,attempt_number,batch_hash,model,post_count,input_character_count,started_at,finished_at,duration_ms,status,exit_code,output_valid,error_message,created_at)
        SELECT id,run_id,batch_number,attempt_number,batch_hash,model,post_count,input_character_count,started_at,finished_at,duration_ms,status,exit_code,output_valid,error_message,created_at FROM codex_cli_calls;
      DROP TABLE codex_cli_calls;
      ALTER TABLE codex_cli_calls_new RENAME TO codex_cli_calls;
      COMMIT;
    `);
    db.exec('PRAGMA foreign_keys = ON');
  }

  db.exec(`
    UPDATE crawl_sources SET source_key = lower(hex(randomblob(16))) WHERE source_key IS NULL;
    UPDATE crawl_sources SET kind = 'list' WHERE kind IS NULL;
    UPDATE crawl_runs SET run_key = 'legacy-' || id WHERE run_key IS NULL;
    UPDATE crawl_runs SET collector_owner_id = 'legacy' WHERE collector_owner_id IS NULL;
    UPDATE crawl_runs SET settings_revision = 0 WHERE settings_revision IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_crawl_sources_source_key ON crawl_sources(source_key);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_crawl_runs_run_key ON crawl_runs(run_key);
  `);

  if (columns('crawl_run_sources').has('scroll_count')) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`
      BEGIN IMMEDIATE;
      DROP VIEW IF EXISTS crawl_run_summary;
      CREATE TABLE crawl_run_sources_new(
        id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL REFERENCES crawl_runs(id),
        source_id INTEGER NOT NULL REFERENCES crawl_sources(id), started_at TEXT, finished_at TEXT,
        status TEXT NOT NULL, screens_processed INTEGER NOT NULL DEFAULT 0, screen_limit INTEGER,
        observed_count INTEGER NOT NULL DEFAULT 0, unique_new_count INTEGER NOT NULL DEFAULT 0,
        duplicate_count INTEGER NOT NULL DEFAULT 0, visible_count INTEGER NOT NULL DEFAULT 0,
        rule_filtered_count INTEGER NOT NULL DEFAULT 0, luna_filtered_count INTEGER NOT NULL DEFAULT 0,
        review_count INTEGER NOT NULL DEFAULT 0, ai_pending_count INTEGER NOT NULL DEFAULT 0,
        reached_committed_watermark INTEGER, newest_post_id TEXT, oldest_post_id_seen TEXT,
        last_accepted_screen INTEGER NOT NULL DEFAULT 0, last_screen_result_json TEXT, created_at TEXT NOT NULL,
        UNIQUE(run_id, source_id)
      );
      INSERT INTO crawl_run_sources_new(
        id,run_id,source_id,started_at,finished_at,status,screens_processed,observed_count,unique_new_count,
        duplicate_count,visible_count,rule_filtered_count,luna_filtered_count,review_count,ai_pending_count,
        reached_committed_watermark,newest_post_id,oldest_post_id_seen,created_at
      ) SELECT r.id,r.run_id,r.source_id,r.started_at,r.finished_at,r.status,r.scroll_count,r.observed_count,r.unique_new_count,
        r.duplicate_count,r.visible_count,r.rule_filtered_count,r.luna_filtered_count,r.review_count,r.ai_pending_count,
        r.reached_committed_watermark,
        r.newest_post_id,r.oldest_post_id_seen,r.created_at
        FROM crawl_run_sources r JOIN crawl_sources s ON s.id=r.source_id;
      DROP TABLE crawl_run_sources;
      ALTER TABLE crawl_run_sources_new RENAME TO crawl_run_sources;
      CREATE INDEX idx_crawl_run_sources_status ON crawl_run_sources(run_id,status);

      CREATE TABLE crawl_progress_new(
        source_id INTEGER PRIMARY KEY REFERENCES crawl_sources(id),
        last_run_source_id INTEGER REFERENCES crawl_run_sources(id), committed_post_id TEXT,
        committed_published_at TEXT, collector_ip TEXT, updated_at TEXT NOT NULL
      );
      INSERT INTO crawl_progress_new(source_id,last_run_source_id,committed_post_id,committed_published_at,updated_at)
        SELECT p.source_id,(SELECT MAX(rs.id) FROM crawl_run_sources rs WHERE rs.source_id=p.source_id),
          p.committed_newest_post_id,
          p.committed_newest_published_at,p.updated_at
        FROM crawl_progress p JOIN crawl_sources s ON s.id=p.source_id;
      DROP TABLE crawl_progress;
      ALTER TABLE crawl_progress_new RENAME TO crawl_progress;
      COMMIT;
    `);
    db.exec('PRAGMA foreign_keys = ON');
  }
}

function createIndexesAndView() {
  db.exec(pendingTranslationIndexSql);
  db.exec(readerSearchIndexSql);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_crawl_sources_active ON crawl_sources(enabled,deleted_at,priority);
    CREATE INDEX IF NOT EXISTS idx_crawl_run_sources_latest ON crawl_run_sources(source_id,id DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_timeline ON posts(status,published_at);
    CREATE INDEX IF NOT EXISTS idx_posts_unread_timeline ON posts(is_read,status,published_at);
    CREATE INDEX IF NOT EXISTS idx_posts_favorite_timeline ON posts(is_favorite,published_at);
    CREATE INDEX IF NOT EXISTS idx_posts_favorited_timeline ON posts(is_favorite,favorited_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_category_timeline ON posts(category,status,published_at);
    CREATE INDEX IF NOT EXISTS idx_posts_timeline_sort ON posts(status,context_only,COALESCE(published_at,collected_at) DESC,id DESC,category);
    CREATE INDEX IF NOT EXISTS idx_posts_reader_timeline ON posts(context_only,COALESCE(published_at,collected_at) DESC,id DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_reader_unread ON posts(context_only,is_read,COALESCE(published_at,collected_at) DESC,id DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_reader_category_unread ON posts(context_only,is_read,category,COALESCE(published_at,collected_at) DESC,id DESC,quality_score);
    CREATE INDEX IF NOT EXISTS idx_posts_reader_category_time ON posts(context_only,category,COALESCE(published_at,collected_at) DESC,id DESC,quality_score,is_read);
    CREATE INDEX IF NOT EXISTS idx_posts_run_metrics ON posts(context_only,is_read,quality_score,collected_at,score_pending,(score_error IS NOT NULL),(post_translation IS NOT NULL),translation_status);
    CREATE INDEX IF NOT EXISTS idx_posts_reader_quality ON posts(context_only,COALESCE(quality_score,-1) DESC,COALESCE(published_at,collected_at) DESC,id DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_score_pending ON posts(score_pending,id);
    CREATE INDEX IF NOT EXISTS idx_posts_score_timeline ON posts(context_only,quality_score DESC,COALESCE(published_at,collected_at) DESC,id DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_score_members ON posts(quoted_x_post_id,context_only,quality_score,is_read);
    CREATE INDEX IF NOT EXISTS idx_posts_score_replies ON posts(reply_to_x_post_id,context_only,quality_score,is_read);
    CREATE INDEX IF NOT EXISTS idx_posts_quality_timeline ON posts(status,context_only,quality_score DESC,COALESCE(published_at,collected_at) DESC,id DESC);
    CREATE INDEX IF NOT EXISTS idx_posts_first_seen_run_status ON posts(first_seen_run_id,status);
    CREATE INDEX IF NOT EXISTS idx_posts_translation_queue ON posts(translation_status,translation_requested_at,id);
    CREATE INDEX IF NOT EXISTS idx_posts_reply_parent ON posts(reply_to_x_post_id);
    CREATE INDEX IF NOT EXISTS idx_posts_author_handle_nocase ON posts(author_handle COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_posts_quoted ON posts(quoted_x_post_id);
    CREATE INDEX IF NOT EXISTS idx_posts_quoted_visible ON posts(quoted_x_post_id, is_read, quality_score)
      WHERE quoted_x_post_id IS NOT NULL AND context_only=0 AND status='visible';
    CREATE INDEX IF NOT EXISTS idx_posts_reply_visible ON posts(reply_to_x_post_id, is_read, quality_score)
      WHERE reply_to_x_post_id IS NOT NULL AND context_only=0 AND status='visible';
    CREATE INDEX IF NOT EXISTS idx_posts_untranslated_english ON posts(id) WHERE source_language='en' AND post_translation IS NULL;
    CREATE INDEX IF NOT EXISTS idx_posts_untranslated ON posts(context_only,id) WHERE post_translation IS NULL;
    CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation_sequence ON ai_messages(conversation_id,sequence);
    CREATE INDEX IF NOT EXISTS idx_post_fetch_jobs_status ON post_fetch_jobs(status,updated_at);
    CREATE INDEX IF NOT EXISTS idx_post_fetch_jobs_run ON post_fetch_jobs(run_id);
    CREATE INDEX IF NOT EXISTS idx_author_fetch_jobs_status ON author_fetch_jobs(status,updated_at);
    CREATE INDEX IF NOT EXISTS idx_blocked_authors_created ON blocked_authors(created_at,author_handle);
    CREATE INDEX IF NOT EXISTS idx_post_thread_items_post ON post_thread_items(post_id);
    CREATE INDEX IF NOT EXISTS idx_crawl_events_run_severity ON crawl_events(run_id,severity);
    CREATE INDEX IF NOT EXISTS idx_codex_cli_calls_run_status ON codex_cli_calls(run_id,status);
    CREATE INDEX IF NOT EXISTS idx_codex_cli_calls_post_status ON codex_cli_calls(post_id,status);
    CREATE INDEX IF NOT EXISTS idx_codex_cli_calls_time_status ON codex_cli_calls(started_at,status);
    CREATE TABLE IF NOT EXISTS media_cache_items(
      hash TEXT PRIMARY KEY, day TEXT NOT NULL, bytes INTEGER NOT NULL,
      content_type TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_media_cache_items_day ON media_cache_items(day,created_at);
    CREATE TABLE IF NOT EXISTS collector_lock(
      slot INTEGER PRIMARY KEY CHECK(slot=1), owner_process_id TEXT NOT NULL, lease_token TEXT NOT NULL,
      acquired_at INTEGER NOT NULL, last_heartbeat_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, collector_ip TEXT
    );
    CREATE TABLE IF NOT EXISTS author_fetch_members(
      run_id INTEGER NOT NULL REFERENCES crawl_runs(id) ON DELETE CASCADE,
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      PRIMARY KEY(run_id,post_id)
    );
    CREATE INDEX IF NOT EXISTS idx_author_fetch_member_post ON author_fetch_members(post_id,run_id);
    CREATE INDEX IF NOT EXISTS idx_x_search_member_post ON x_search_members(post_id,run_id);
    DROP VIEW IF EXISTS crawl_run_summary;
    CREATE VIEW IF NOT EXISTS crawl_run_summary AS
      SELECT r.id AS run_id,r.collector_instance,r.started_at,r.finished_at,r.status,
        CAST((julianday(r.finished_at)-julianday(r.started_at))*86400000 AS INTEGER) AS duration_ms,
        (SELECT COUNT(*) FROM crawl_run_sources s WHERE s.run_id=r.id) AS sources_planned,
        (SELECT COUNT(*) FROM crawl_run_sources s WHERE s.run_id=r.id AND s.status='success') AS sources_succeeded,
        (SELECT COUNT(*) FROM crawl_run_sources s WHERE s.run_id=r.id AND s.status='failed') AS sources_failed,
        (SELECT COALESCE(SUM(observed_count),0) FROM crawl_run_sources s WHERE s.run_id=r.id) AS observed_count,
        CASE WHEN r.trigger_type='scheduled_youtube' THEN (SELECT COALESCE(SUM(unique_new_count),0) FROM crawl_run_sources WHERE run_id=r.id) ELSE (SELECT COUNT(*) FROM posts p WHERE p.first_seen_run_id=r.id) END AS unique_new_count,
        CASE WHEN r.trigger_type='scheduled_youtube' THEN (SELECT COALESCE(SUM(visible_count),0) FROM crawl_run_sources WHERE run_id=r.id) ELSE (SELECT COUNT(*) FROM posts p WHERE p.first_seen_run_id=r.id AND p.quality_score>=6) END AS visible_count,
        (SELECT COUNT(*) FROM posts p WHERE p.first_seen_run_id=r.id AND p.quality_score<6) AS filtered_count,
        (SELECT COUNT(*) FROM posts p WHERE p.first_seen_run_id=r.id AND p.score_error IS NOT NULL) AS review_count,
        r.post_ai_status AS ai_status,
        CASE WHEN r.post_ai_status IS NOT NULL THEN r.post_ai_pending_count
          ELSE (SELECT COUNT(*) FROM posts p WHERE p.first_seen_run_id=r.id AND p.score_pending=1) END AS ai_pending_count,
        (SELECT COUNT(*) FROM codex_cli_calls c WHERE c.run_id=r.id) AS codex_cli_calls,
        (SELECT COUNT(*) FROM codex_cli_calls c WHERE c.run_id=r.id AND c.attempt_number>1) AS codex_cli_retries,
        (SELECT COUNT(*) FROM crawl_events e WHERE e.run_id=r.id AND e.severity='warning') AS warnings,
        (SELECT COUNT(*) FROM crawl_events e WHERE e.run_id=r.id AND e.severity IN ('error','fatal')) AS errors
      FROM crawl_runs r;
  `);
  const now = new Date().toISOString();
  db.prepare(`INSERT OR IGNORE INTO app_settings(key,value_json,updated_at) VALUES('settings_revision','1',?)`).run(now);
  db.prepare(`INSERT OR IGNORE INTO app_settings(key,value_json,updated_at) VALUES('collector_policy','{"interval_minutes":15,"enabled":true,"translation_enabled":true}',?)`).run(now);
  db.prepare(`INSERT OR IGNORE INTO app_settings(key,value_json,updated_at) VALUES('media_cache_policy','{"max_mb":2048}',?)`).run(now);
  db.prepare(`INSERT OR IGNORE INTO app_settings(key,value_json,updated_at) VALUES('reader_preferences','{"post_density":"medium","auto_read_enabled":false}',?)`).run(now);
  immediate(() => {
    if (db.prepare(`INSERT OR IGNORE INTO app_settings(key,value_json,updated_at) VALUES('youtube_default_score_v1','1',?)`).run(now).changes) {
      db.exec('UPDATE posts SET quality_score=6 WHERE id IN (SELECT post_id FROM youtube_videos) AND quality_score IS NULL');
    }
    if (db.prepare(`INSERT OR IGNORE INTO app_settings(key,value_json,updated_at) VALUES('podcast_minimum_score_v1','1',?)`).run(now).changes) {
      db.prepare(`UPDATE posts SET quality_score=? WHERE id IN (SELECT post_id FROM podcast_episodes)
        AND (quality_score IS NULL OR quality_score<?)`).run(podcastMinimumScore,podcastMinimumScore);
    }
  });
  immediate(()=>installCollectorSchema(db));
  const contextSource = db.prepare(`SELECT id FROM crawl_sources WHERE source_key='system-context-posts'`).get() as { id: number } | undefined;
  if (!contextSource) {
    db.prepare(`INSERT INTO crawl_sources(source_key,kind,name,source_url,x_list_id,enabled,priority,category,include_reposts,include_quotes,created_at,updated_at) VALUES('system-context-posts','context','按需原推','https://x.com/i/web/status','context',0,1000000,'其他',0,1,?,?)`).run(now, now);
  }
  db.prepare(`INSERT OR IGNORE INTO crawl_runs(run_key,collector_owner_id,collector_instance,settings_revision,trigger_type,scheduled_at,started_at,finished_at,status,extractor_version,filter_version,created_at) VALUES('system-context-posts','system',NULL,0,'on_demand_context',NULL,?,?, 'success','collector-v3-json','context-direct',?)`).run(now, now, now);
  db.exec('PRAGMA optimize');
}

if(maintenanceMode){
  if(!timelineReady(db))throw new Error('Maintenance candidate is not migrated');
  prepareReadOnlyReaderTrees(db);
}else{
const freshDatabase=!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='posts'").get();
// Existing modern schemas have already passed the old translation migration.
// A NULL there may be an intentional invalidation: do not resurrect stale translations.
const copyLegacyTranslation=!freshDatabase&&!columns('posts').has('post_translation');
if(!freshDatabase&&!timelineReady(db)&&db.prepare('SELECT 1 FROM posts LIMIT 1').get())throw new Error('Timeline migration required: run the offline migration with all writers stopped');
prepareRecommendationMigration(db);
createFreshSchema();
migrateLegacySchema();
createIndexesAndView();
// Create the recommendation lineage target before nullable post fields are used.
initTopicSchema(db,{freshDatabase});
initializeEmptyTimeline(db);
installReaderContentState(db);
finishStartupBackfill(db,copyLegacyTranslation);

}

export function immediate<T>(operation: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export const dbFile = databasePath;
