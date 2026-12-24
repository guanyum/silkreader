import { installPostMedia, xMediaType, youtubeMediaType } from './post-media.ts';
import { mediaTypes } from '../shared/reader-content-filter.ts';
import { backfillTransaction } from './startup-backfill.ts';
import type { DatabaseSync } from 'node:sqlite';
import { pruneTimelineChanges } from './timeline-changes.ts';
import { initArticleSchema } from './article-store.ts';

const links = (post: string) => `json_each(CASE WHEN json_valid(${post}.body_rich_json) THEN ${post}.body_rich_json ELSE '{}' END,'$.links') link`;
const linkUrl = "CASE WHEN link.type='object' THEN json_extract(link.value,'$.url') END";
const webMatch = (id: string, owner: string) => `EXISTS(SELECT 1 FROM reader_post_links l JOIN reader_saved_urls s ON s.url=l.url
  WHERE l.post_id=${id} AND (s.owner='' OR s.owner=${owner}))`;

export function installReaderContentState(db: DatabaseSync) {
  const firstInstall = !db.prepare("SELECT 1 FROM sqlite_master WHERE name='reader_saved_urls'").get();
  db.exec('SAVEPOINT reader_content_setup');
  try {
    if (firstInstall) {
      initArticleSchema(db);
      db.exec(`
        ALTER TABLE posts ADD COLUMN has_ai_dialogue INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE posts ADD COLUMN has_web_article INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE reader_post_links(post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,url TEXT NOT NULL,
          PRIMARY KEY(post_id,url)) WITHOUT ROWID;
        CREATE INDEX reader_post_links_url ON reader_post_links(url,post_id);
        CREATE TABLE reader_saved_urls(url TEXT NOT NULL,owner TEXT NOT NULL,article_id INTEGER NOT NULL REFERENCES web_articles(id),
          PRIMARY KEY(url,owner)) WITHOUT ROWID;
        INSERT INTO reader_saved_urls
          SELECT canonical_url,'',id FROM web_articles a WHERE parser_version='article-preview-v2-images'
          AND id=(SELECT b.id FROM web_articles b WHERE b.canonical_url=a.canonical_url AND b.parser_version=a.parser_version ORDER BY checked_at DESC,id DESC LIMIT 1);
        INSERT OR IGNORE INTO reader_post_links SELECT p.id,${linkUrl} FROM posts p,${links('p')} WHERE typeof(${linkUrl})='text';
        INSERT OR IGNORE INTO reader_saved_urls
          SELECT l.url,p.x_post_id,a.id FROM reader_post_links l JOIN posts p ON p.id=l.post_id JOIN web_articles a ON a.canonical_url=l.url
          WHERE a.parser_version='x-article-capture-v1' AND json_valid(p.body_rich_json)
          AND ((json_extract(p.body_rich_json,'$.articleTruncated')=0 AND length(trim(json_extract(p.body_rich_json,'$.articleText')))>0)
            OR EXISTS(SELECT 1 FROM crawl_runs r WHERE r.trigger_type='on_demand_article' AND r.status='success'
              AND r.run_key GLOB 'article-' || p.x_post_id || '-' || substr(a.canonical_url,length('https://x.com/i/article/')+1) || '-*'))
          ORDER BY a.checked_at DESC,a.id DESC;
        UPDATE posts SET has_ai_dialogue=1 WHERE id IN (
          SELECT c.post_id FROM ai_conversations c JOIN ai_messages m ON m.conversation_id=c.id
          WHERE m.role='assistant' AND m.status='completed' AND length(trim(m.content,char(9,10,13,32)))>0);
        UPDATE posts SET has_web_article=1 WHERE ${webMatch('posts.id','posts.x_post_id')};
      `);
    } else {
      // An existing installation already has the article and dialogue state.
      db.exec(`DROP TRIGGER IF EXISTS reader_content_insert;
        DROP TRIGGER IF EXISTS reader_content_media;
        DROP TRIGGER IF EXISTS reader_content_links;
        DROP TRIGGER IF EXISTS reader_article_insert;
        DROP TRIGGER IF EXISTS reader_article_rechecked;
        DROP TRIGGER IF EXISTS reader_content_saved;
        DROP TRIGGER IF EXISTS reader_content_revision;`);
    }
    db.exec('RELEASE reader_content_setup');
  } catch (error) {
    db.exec('ROLLBACK TO reader_content_setup; RELEASE reader_content_setup');
    throw error;
  }
  installPostMedia(db);
  backfillYouTubeMedia(db);
}

// An empty index range is the completion check. This also repairs any rows
// written by an older binary during a rollback, without revisiting fixed rows.
function backfillYouTubeMedia(db: DatabaseSync) {
  const candidates = db.prepare(`SELECT id,x_post_id,
      CASE WHEN json_valid(body_rich_json) THEN json_extract(body_rich_json,'$.youtubeFormat') END AS format
    FROM posts INDEXED BY idx_posts_media_platform
    WHERE media_type=? AND platform='youtube' ORDER BY id LIMIT 500`);
  const update = db.prepare('UPDATE posts SET media_type=? WHERE id=?');
  while (true) {
    const batch = candidates.all(mediaTypes.video) as { id: number; x_post_id: string; format: unknown }[];
    if (!batch.length) return;
    backfillTransaction(db, () => {
      for (const row of batch) update.run(youtubeMediaType(row.format), row.id);
      recordContentChanges(db, batch);
    });
  }
}

// Each caller owns the transaction that saved the source data.
export function recordContentChanges(db: DatabaseSync, changed: Array<{ x_post_id: string }>) {
  if (!changed.length) return;
  db.exec(`INSERT INTO timeline_changes(revision,kind,before_json,after_json)
      SELECT content_revision+1,'opaque','[]','[]' FROM timeline_index_state WHERE slot=1;
    UPDATE timeline_index_state SET content_revision=content_revision+1 WHERE slot=1;
    ${pruneTimelineChanges}`);
  const touchCard = db.prepare(`UPDATE reader_entries SET member_revision=member_revision+1 WHERE x_post_id IN
    (?,(SELECT parent_x_post_id FROM reader_entries WHERE x_post_id=?))`);
  for (const { x_post_id } of changed) touchCard.run(x_post_id, x_post_id);
}

export function syncPostContent(db: DatabaseSync, postId: number | bigint) {
  // Read the stored post so partial observations use the merged media and links.
  const currentLinks = `SELECT ${linkUrl} AS url FROM posts p,${links('p')} WHERE p.id=? AND typeof(${linkUrl})='text'`;
  db.prepare(`DELETE FROM reader_post_links WHERE post_id=? AND url NOT IN (${currentLinks})`).run(postId, postId);
  db.prepare(`INSERT OR IGNORE INTO reader_post_links(post_id,url) SELECT ?,url FROM
    (${currentLinks})`).run(postId, postId);
  const changed = db.prepare(`WITH desired AS MATERIALIZED (
      SELECT p.id,CASE WHEN p.platform='x' THEN ${xMediaType('p')} ELSE p.media_type END AS kind,
        ${webMatch('p.id','p.x_post_id')} AS article FROM posts p WHERE p.id=?
    ) UPDATE posts SET media_type=desired.kind,has_web_article=desired.article FROM desired
    WHERE posts.id=desired.id AND (posts.media_type<>desired.kind OR has_web_article<>desired.article)
    RETURNING x_post_id`).all(postId) as Array<{ x_post_id: string }>;
  recordContentChanges(db, changed);
}

export function recordCompletedDialogue(db: DatabaseSync, conversationId: number) {
  const changed = db.prepare(`UPDATE posts SET has_ai_dialogue=1 WHERE has_ai_dialogue=0
    AND id=(SELECT post_id FROM ai_conversations WHERE id=?) RETURNING x_post_id`).all(conversationId) as Array<{ x_post_id: string }>;
  recordContentChanges(db, changed);
}

export function rememberReadableArticle(db: DatabaseSync, url: unknown, preview: { articleId?: number; url: string; sourcePostXId?: string }) {
  if (!preview.articleId || typeof url !== 'string') return;
  const owner = preview.sourcePostXId ?? '';
  const save = db.prepare(`INSERT INTO reader_saved_urls(url,owner,article_id) VALUES(?,?,?)
    ON CONFLICT(url,owner) DO UPDATE SET article_id=excluded.article_id WHERE article_id<>excluded.article_id`);
  for (const link of new Set([url, preview.url])) {
    if (!save.run(link, owner, preview.articleId).changes) continue;
    const changed = db.prepare(`UPDATE posts SET has_web_article=1 WHERE has_web_article=0
      AND (?='' OR x_post_id=?) AND id IN (SELECT post_id FROM reader_post_links WHERE url=?)
      RETURNING x_post_id`).all(owner, owner, link) as Array<{ x_post_id: string }>;
    recordContentChanges(db, changed);
  }
}
