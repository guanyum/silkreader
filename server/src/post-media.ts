import type { DatabaseSync } from 'node:sqlite';
import { mediaTypes as media } from '../shared/reader-content-filter.ts';
import { backfillTransaction, ensureBackfillProgress } from './startup-backfill.ts';

const version = 'post-platform-media-v2';
const batchSize = 1000;

// The three video values form one contiguous range.
export function videoPredicate(column: string) {
  return `${column} BETWEEN ${media.video} AND ${media.short}`;
}

// A long-video fallback is only a filter choice. Leave missing evidence unset
// so a later feed or playlist match can still identify a Short.
export function youtubeMediaType(format: unknown) {
  return format === 'short' ? media.short : media.long;
}

// Read the merged attachments once when writing or migrating an X post.
export function xMediaType(post: string) {
  return `CASE WHEN EXISTS (
    SELECT 1 FROM json_each(CASE WHEN json_valid(${post}.media_json) THEN ${post}.media_json ELSE '[]' END) item
    WHERE CASE WHEN item.type='object' THEN json_extract(item.value,'$.type') END='video'
  ) THEN ${media.video} ELSE ${media.ordinary} END`;
}

// Only historical rows need the ID convention. New collectors supply the platform.
const deriveMedia = `WITH classified AS MATERIALIZED (
    SELECT p.id,
      CASE WHEN p.x_post_id GLOB 'yt:*' THEN 'youtube'
           WHEN p.x_post_id GLOB 'xyz:*' THEN 'xyz' ELSE p.platform END AS platform,
      CASE WHEN p.x_post_id GLOB 'xyz:*' THEN ${media.audio}
        WHEN p.x_post_id GLOB 'yt:*' THEN
          CASE (CASE WHEN json_valid(p.body_rich_json) THEN json_extract(p.body_rich_json,'$.youtubeFormat') END)
            WHEN 'short' THEN ${media.short} ELSE ${media.long} END
        WHEN p.platform='x' THEN ${xMediaType('p')}
        ELSE p.media_type END AS kind
    FROM posts p WHERE p.id>? AND p.id<=?
  )
  UPDATE posts SET platform=c.platform,media_type=c.kind FROM classified c
  WHERE posts.id=c.id AND (posts.platform<>c.platform OR posts.media_type<>c.kind)`;

// The first development build may have finished or stopped between batches.
// Recompute from source data in both cases, with a separate progress marker.
export function installPostMedia(db: DatabaseSync) {
  ensureBackfillProgress(db);
  const state = db.prepare('SELECT last_id,upper_id,completed_at FROM data_backfill_progress WHERE version=?')
    .get(version) as {last_id:number; upper_id:number; completed_at:string|null}|undefined;
  if (state?.completed_at) return;
  const upper = Math.max(state?.upper_id ?? 0, Number(db.prepare('SELECT COALESCE(MAX(id),0) AS n FROM posts').get()!.n));
  if (!state) {
    backfillTransaction(db, () => {
      db.exec('DROP TRIGGER IF EXISTS posts_legacy_platform; DROP TRIGGER IF EXISTS posts_legacy_video;');
      const columns = new Set(db.prepare('PRAGMA table_info(posts)').all().map(row => row.name));
      if (!columns.has('platform')) db.exec("ALTER TABLE posts ADD COLUMN platform TEXT NOT NULL DEFAULT 'x'");
      if (!columns.has('media_type')) db.exec(`ALTER TABLE posts ADD COLUMN media_type INTEGER NOT NULL DEFAULT 0
        CHECK(media_type IN (${Object.values(media).join(',')}))`);
      db.prepare('INSERT INTO data_backfill_progress(version,upper_id,copy_legacy_translation) VALUES(?,?,0)').run(version,upper);
    });
  } else if (upper > state.upper_id) {
    db.prepare('UPDATE data_backfill_progress SET upper_id=? WHERE version=?').run(upper,version);
  }
  const batch = db.prepare('SELECT MAX(id) AS last FROM (SELECT id FROM posts WHERE id>? AND id<=? ORDER BY id LIMIT ?)');
  const update = db.prepare(deriveMedia);
  const progress = db.prepare('UPDATE data_backfill_progress SET last_id=? WHERE version=?');
  // An older binary may have edited attachments anywhere in the committed
  // prefix while this migration was interrupted. It did not track dirty IDs.
  // Reconcile that prefix too, without rewriting matching posts or regressing
  // the checkpoint. This runs before the server accepts collector writes.
  const checkpoint = state?.last_id ?? 0;
  let last = 0;
  while (last < upper) {
    const end = Number(batch.get(last,upper,batchSize)!.last ?? upper);
    backfillTransaction(db, () => {
      update.run(last,end);
      if (end > checkpoint) progress.run(end,version);
    });
    last = end;
  }
  // Each independent CREATE is atomic. A timeout rebuilding the covering
  // index must not discard both completed table scans.
  db.exec('CREATE INDEX IF NOT EXISTS idx_posts_platform ON posts(platform)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_posts_media_platform ON posts(media_type,platform)');
  backfillTransaction(db, () => {
    // Dropping the previous covering index loses its planner statistics.
    // Rebuild those statistics now so the first filtered count also uses them.
    db.exec(`DROP INDEX IF EXISTS idx_posts_timeline_filter;
      CREATE INDEX idx_posts_timeline_filter ON posts(id,context_only,is_read,media_type,category,quality_score,
        platform,has_ai_dialogue,has_web_article,source_ids_json,x_post_id);
      ANALYZE idx_posts_timeline_filter;`);
    db.prepare('UPDATE data_backfill_progress SET completed_at=? WHERE version=?').run(new Date().toISOString(),version);
  });
}
