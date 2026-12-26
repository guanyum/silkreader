import { readYoutubeAccount } from './youtube-account-status.js';
import { claimReaderJob,submitReaderJob } from './youtube-reader.js';
import { youtubeMediaType } from './post-media.js';
import { mediaTypes } from '../shared/reader-content-filter.ts';
import { recordContentChanges, syncPostContent } from './reader-content-state.js';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  parseYouTubePreview,
  type YouTubePreview,
  maxManualYouTubeChannels,
  youtubeChannelId,
  youtubeManualSourceId,
  youtubeUploadsId,
  youtubeVideoId,
  youtubePostPrefix,
  parseYouTubeChannel,
} from '../shared/youtube.js';

const day = 86_400_000;
const failureMessages: Record<string, string> = {
  CHANNEL_NOT_FOUND: '频道不存在',
  DUPLICATE_CHANNEL: '已添加同一个 YouTube 频道',
  YOUTUBE_QUOTA: 'YouTube API 配额已用尽',
  YOUTUBE_AUTH: 'YouTube API Key 不可用',
  YOUTUBE_UNAVAILABLE: '暂时无法读取 YouTube API',
  CHANNEL_PAUSED: '频道已暂停或移除',
  YOUTUBE_HISTORY_LIMIT: '抓取超过单轮分页上限，已保留原进度',
};

type Source = {
  manual: number;
  account: number;
  id: number;
  name: string;
  enabled: number;
  category: string;
  identifier: string;
  channelId: string | null;
  uploadsId: string | null;
  channelCheckedAt: string | null;
  avatarUrl: string | null;
  avatarCheckedAt: string | null;
  pendingIds: string;
  enabledAt: string;
  revision: number;
  lastCheckAt: string | null;
};
type Video = { id: string; channelId: string; channelName: string; title: string; localizedTitle?: string | null; titleVersion: number; publishedAt: string; youtubeFormat?: 'short' | 'video'; squarePlayer?: boolean; preview?: YouTubePreview };
type YoutubeOptions = {
  db: DatabaseSync;
  immediate<T>(operation: () => T): T;
  categories(): string[];
  instanceId?: number;
  provisioned?: boolean;
  token?: string;
  xCollectorToken: string;
  now?(): Date;
};

export const youtubeSchema = `
  CREATE TABLE IF NOT EXISTS youtube_videos(
    post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL UNIQUE, checked_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_youtube_video_refresh ON youtube_videos(checked_at,video_id);
  CREATE TABLE IF NOT EXISTS youtube_channel_refresh_jobs(
    source_id INTEGER PRIMARY KEY REFERENCES crawl_sources(id),
    run_id INTEGER NOT NULL REFERENCES crawl_runs(id),
    revision INTEGER NOT NULL,
    lease TEXT,
    lease_until TEXT,
    error TEXT
  );
`;

const sourceColumns = `y.manual,y.from_account AS account,s.id,coalesce(y.name,s.name) AS name,s.enabled,coalesce(y.category,'') AS category,y.identifier,y.channel_id AS channelId,y.uploads_id AS uploadsId,
  y.channel_checked_at AS channelCheckedAt,y.pending_ids_json AS pendingIds,y.enabled_at AS enabledAt,y.revision,y.last_check_at AS lastCheckAt,
  y.avatar_url AS avatarUrl,y.avatar_checked_at AS avatarCheckedAt`;

const text = (value: unknown, maximum: number) => (typeof value === 'string' ? value.trim().slice(0, maximum) : '');
const date = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
const plainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));
const hash = (value: string) => createHash('sha256').update(value).digest();

export function youtubeAvatarImageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value) ||
      /[\s\u0000-\u001f\u007f\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.pathname === '/') return null;
    if (url.hostname === 'yt3.ggpht.com' || url.hostname === 'yt3.googleusercontent.com' ||
        (url.hostname === 'lh3.googleusercontent.com' && /^\/a-?\//.test(url.pathname))) return value;
  } catch {}
  return null;
}

function currentAvatar(url: unknown, checkedAt: unknown, now: number): string | null {
  if (typeof checkedAt !== 'string') return null;
  const refreshedAt = Date.parse(checkedAt);
  return Number.isFinite(refreshedAt) && refreshedAt > now - 29.5 * day ? youtubeAvatarImageUrl(url) : null;
}

export function youtubeSourceAvatarPath(sourceId: number, url: unknown, checkedAt: unknown, now: number) {
  const avatar = currentAvatar(url, checkedAt, now);
  return avatar ? `/api/youtube-sources/${sourceId}/avatar?v=${hash(avatar).toString('hex').slice(0, 16)}` : null;
}

function validVideo(input: unknown): Video | null {
  if (
    !plainObject(input) ||
    typeof input.id !== 'string' ||
    !youtubeVideoId.test(input.id) ||
    typeof input.channelId !== 'string' ||
    !youtubeChannelId.test(input.channelId)
  )
    return null;
  const title = text(input.title, 500),
    channelName = text(input.channelName, 200),
    publishedAt = date(input.publishedAt);
  const localized = text(input.localizedTitle, 500);
  // videos.list returns the original title in snippet.localized when Chinese is unavailable.
  const localizedTitle = input.localizedTitle === undefined ? undefined : localized && localized !== title ? localized : null;
  const titleVersion = localizedTitle === undefined ? 0 : input.localizedTitleVersion === 2 ? 2 : 1;
  return title && channelName && publishedAt
    ? { id: input.id, channelId: input.channelId, channelName, title, localizedTitle, titleVersion, publishedAt,
        youtubeFormat: input.youtubeFormat === 'short' || input.youtubeFormat === 'video' ? input.youtubeFormat : undefined,
        squarePlayer: typeof input.squarePlayer === 'boolean' ? input.squarePlayer : undefined,
        preview: parseYouTubePreview(input.preview) }
    : null;
}

function ids(input: unknown, max: number): string[] | null {
  return Array.isArray(input) &&
    input.length <= max &&
    input.every((id) => typeof id === 'string' && youtubeVideoId.test(id))
    ? [...new Set(input as string[])]
    : null;
}

export function createYouTubeSources(options: YoutubeOptions) {
  const { db, immediate } = options;
  const instanceId = options.instanceId ?? 2;
  if (!Number.isSafeInteger(instanceId) || instanceId <= 0) throw Error('采集器编号无效');
  const sourceFrom = `FROM youtube_sources y JOIN crawl_sources s ON s.id=y.source_id AND s.collector_instance_id=${instanceId}`;
  const subscribed = 's.deleted_at IS NULL AND (s.manual=1 OR s.from_account=1)';
  const accountKey = 'youtube_account_status' + (instanceId === 2 ? '' : ':' + instanceId);
  const now = options.now ?? (() => new Date());
  const router = new Hono();
  const legacyConfigured = Boolean(
    options.token && /^[A-Za-z0-9._~-]{32,}$/.test(options.token) && options.token !== options.xCollectorToken,
  );
  const credential = legacyConfigured ? hash(`Bearer ${options.token}`) : null;
  const configured = options.provisioned ?? legacyConfigured;
  const sourceById = (id: number) =>
    db.prepare(`SELECT ${sourceColumns} ${sourceFrom} WHERE s.id=? AND s.deleted_at IS NULL`).get(id) as
      | Source
      | undefined;

  function avatarPath(source: Pick<Source, 'id' | 'avatarUrl' | 'avatarCheckedAt'>) {
    return youtubeSourceAvatarPath(source.id, source.avatarUrl, source.avatarCheckedAt, now().getTime());
  }

  function updateAvatar(sourceId: number, value: unknown, checkedAt: string) {
    // Old collectors omit this field. Explicit null means Google returned no image.
    const url = youtubeAvatarImageUrl(value);
    if (value !== null && !url) return;
    db.prepare(`UPDATE subscriptions SET avatar_url=?,avatar_checked_at=?
      WHERE id=(SELECT subscription_id FROM crawl_sources WHERE id=?) AND (avatar_checked_at IS NULL OR avatar_checked_at<?)`)
      .run(url, checkedAt, sourceId, checkedAt);
  }

  // Older videos may only carry first_source_id. Direct search/history
  // captures instead have the channel id in youtube_videos.
  const pendingSql = `y.category IS NULL AND (
    EXISTS(SELECT 1 FROM crawl_sources q JOIN posts p ON p.first_source_id=q.id
      WHERE q.subscription_id=s.subscription_id AND p.x_post_id GLOB 'yt:*' AND p.category='待分类')
    OR EXISTS(SELECT 1 FROM youtube_videos v JOIN posts p ON p.id=v.post_id
      WHERE v.channel_id=y.channel_id AND p.category='待分类'))`;
  const pendingCount = () =>
    db.prepare(`SELECT count(*) AS count ${sourceFrom} WHERE ${subscribed} AND ${pendingSql}`)
      .get()!.count as number;

  function setCategory(id: number, category: string, stamp: string) {
    const sub=db.prepare(`UPDATE subscriptions SET category=?,updated_at=?
      WHERE id=(SELECT subscription_id FROM crawl_sources WHERE id=?) RETURNING id,external_id`)
      .get(category.trim()||null,stamp,id)!;
    if (!category.trim()) return;
    db.prepare(`UPDATE posts SET category=?,updated_at=? WHERE x_post_id GLOB 'yt:*' AND category='待分类'
      AND first_source_id IN (SELECT id FROM crawl_sources WHERE subscription_id=?)`).run(category,stamp,sub.id);
    if(sub.external_id) db.prepare(`UPDATE posts SET category=?,updated_at=? WHERE category='待分类'
      AND id IN (SELECT post_id FROM youtube_videos WHERE channel_id=?)`).run(category,stamp,sub.external_id);
  }

  router.get('/pending', (c) => c.json({ count: pendingCount() }));
  // Resolve missing account names locally until the channel metadata arrives.
  // Don't use a handle or a similar name to associate videos with a channel.
  const displayName = `coalesce(nullif(nullif(trim(y.name),''),y.channel_id),
    nullif(nullif(trim(s.name),''),y.channel_id),
    (SELECT trim(p.author_name) FROM youtube_videos v JOIN posts p ON p.id=v.post_id
      WHERE v.channel_id=y.channel_id AND trim(p.author_name)<>'' AND trim(p.author_name)<>y.channel_id
      ORDER BY v.post_id DESC LIMIT 1),s.name)`;
  // Match the pending/category paths, deduplicating before taking the newest three.
  const recentTitles = `(SELECT json_group_array(title) FROM (
    SELECT json_extract(p.body_rich_json,'$.text') AS title
    FROM posts p WHERE p.id IN (
      SELECT v.post_id FROM youtube_videos v WHERE v.channel_id=y.channel_id
      UNION
      SELECT h.id FROM crawl_sources q JOIN posts h ON h.first_source_id=q.id
        WHERE q.subscription_id=s.subscription_id AND h.x_post_id GLOB 'yt:*'
    ) ORDER BY p.published_at DESC,p.id DESC LIMIT 3))`;
  router.get('/:id/titles', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id) || id <= 0) return c.json({ error: '频道 ID 无效' }, 400);
    const row = db.prepare(`SELECT ${recentTitles} AS titles ${sourceFrom}
      WHERE s.id=? AND s.deleted_at IS NULL`).get(id);
    if (!row) return c.json({ error: '频道不存在' }, 404);
    return c.json({ titles: JSON.parse(String(row.titles)) });
  });
  router.get('/search', (c) => {
    const term = c.req.query('q')?.trim().toLowerCase();
    if (!term) return c.json({ ids: [] });
    // Keep the same literal, Unicode-aware substring match as the category page.
    const rows = db.prepare(`SELECT s.id,${displayName} AS name,s.source_url AS url,${recentTitles} AS titles
      ${sourceFrom} WHERE ${subscribed}`).all();
    const ids = rows.filter(row => [row.name, row.url, ...JSON.parse(String(row.titles))]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(term)))
      .map(row => row.id);
    return c.json({ ids });
  });
  router.get('/', (c) => {
    const includeTitles = c.req.query('summary') !== '1';
    const sources = db
      .prepare(
        `SELECT s.id,${displayName} AS name,coalesce(y.category,'') AS category,s.source_url AS url,s.enabled,y.manual,y.from_account AS account,
      y.channel_id IS NOT NULL AS resolved,y.last_check_at AS lastCheckAt,y.last_error AS lastError,
      COALESCE(y.channel_id,CASE WHEN y.identifier GLOB 'UC*' THEN y.identifier END) AS channelId,
      y.avatar_url AS avatarUrl,y.avatar_checked_at AS avatarCheckedAt,
      (${pendingSql}) AS pending${includeTitles ? `, ${recentTitles} AS titles` : ''}
      ${sourceFrom} WHERE ${subscribed} ORDER BY pending DESC,s.id DESC`,
      )
      .all() as (Pick<Source, 'id' | 'avatarUrl' | 'avatarCheckedAt'> & {
        manual: number; account: number; pending: number; enabled: number; resolved: number; titles?: string;
      })[];
    const account = readYoutubeAccount(db, accountKey);
    return c.json({
      configured,
      account,
      sources: sources.map(({ avatarCheckedAt, avatarUrl, titles, ...source }) => ({
        ...source,
        avatarUrl: avatarPath({ id: source.id, avatarCheckedAt, avatarUrl }),
        manual: !!source.manual,
        account: !!source.account,
        pending: !!source.pending,
        enabled: !!source.enabled,
        resolved: !!source.resolved,
        ...(titles === undefined ? {} : { titles: JSON.parse(titles) }),
      })),
    });
  });

  function createSource(identifier: string, url: string, category: string, stamp: string, manual: boolean) {
    const key = randomUUID(), channelId=youtubeChannelId.test(identifier)?identifier:null;
    const existing=channelId
      ? db.prepare("SELECT id FROM subscriptions WHERE platform='youtube' AND external_id=?").get(channelId)
      : db.prepare("SELECT id FROM subscriptions WHERE platform='youtube' AND identifier=? COLLATE NOCASE AND external_id IS NULL").get(identifier);
    const subscriptionId=existing?.id??db.prepare(`INSERT INTO subscriptions(platform,external_id,identifier,created_at,updated_at)
      VALUES('youtube',?,?,?,?)`).run(channelId,identifier,stamp,stamp).lastInsertRowid;
    const id = Number(db.prepare(`INSERT INTO crawl_sources(collector_instance_id,source_key,kind,name,source_url,x_list_id,
      enabled,subscription_id,enabled_at,manual,from_account,created_at,updated_at)
      VALUES(?,?,'youtube_channel',?,?,?,1,?,?,?,?,?,?)`)
      .run(instanceId,key,identifier,url,`youtube:${key}`,subscriptionId,stamp,+manual,+!manual,stamp,stamp).lastInsertRowid);
    db.prepare('INSERT INTO crawl_progress(source_id,updated_at) VALUES(?,?)').run(id,stamp);
    if(manual) setCategory(id,category,stamp);
    return id;
  }

  function changeEnabled(id: number, enabled: boolean, stamp: string) {
    if (!enabled) cancelChannelRefresh(id, stamp);
    db.prepare(`UPDATE crawl_sources SET enabled=?,updated_at=?,source_version=source_version+1,
      enabled_at=CASE WHEN ? THEN ? ELSE enabled_at END WHERE id=?`).run(+enabled,stamp,+enabled,stamp,id);
    db.prepare("UPDATE crawl_progress SET last_error=NULL,pending_ids_json='[]',checked_at=NULL WHERE source_id=?").run(id);
  }

  router.post('/', async (c) => {
    if (!configured) return c.json({ error: 'YouTube Collector 尚未配置' }, 503);
    const input: unknown = await c.req.json().catch(() => null);
    const parsed = plainObject(input) ? parseYouTubeChannel(input.channel) : null;
    const category = plainObject(input) ? input.category : undefined;
    if (!parsed) return c.json({ error: '请输入 YouTube 频道链接或 @handle。' }, 400);
    const author = plainObject(input) && input.fromAuthor === true ? input : undefined;
    return immediate(() => {
      const existing = db
        .prepare(
          `SELECT ${sourceColumns} ${sourceFrom} WHERE s.deleted_at IS NULL
        AND (y.identifier=? OR y.channel_id=?)`,
        )
        .get(parsed.identifier, parsed.identifier) as Source | undefined;
      const pausedId = existing && !existing.enabled && (existing.manual || existing.account) ? existing.id : undefined;
      if (author && author.resumeSourceId !== pausedId)
        return c.json({ error: '频道采集状态已变化，请刷新后重试' }, 409);
      const stamp = now().toISOString();
      // Reactivation consumes no additional slot and preserves the saved category.
      if (existing?.manual) {
        if (!author || !pausedId) return c.json({ error: '这个频道已经添加。' }, 409);
        changeEnabled(existing.id, true, stamp);
        return c.json({ id: existing.id, manual: true, account: !!existing.account, enabled: true });
      }
      if (typeof category !== 'string' || !options.categories().includes(category))
        return c.json({ error: '请选择有效的默认分类。' }, 400);
      const count = db.prepare(`SELECT count(*) n ${sourceFrom} WHERE s.deleted_at IS NULL AND y.manual=1`).get()!.n;
      if (Number(count) >= maxManualYouTubeChannels) return c.json({ error: '手动订阅最多 100 个频道。' }, 409);
      const id = existing?.id ?? createSource(parsed.identifier, parsed.url, category, stamp, true);
      if (existing) {
        db.prepare('UPDATE crawl_sources SET manual=1 WHERE id=?').run(id);
        setCategory(id, category, stamp);
        if (author && !existing.enabled) changeEnabled(id, true, stamp);
      }
      return c.json(
        {
          id,
          name: existing?.name ?? parsed.identifier,
          category,
          url: parsed.url,
          enabled: !!author || !existing || !!existing.enabled,
          manual: true,
          account: !!existing?.account,
          resolved: !!existing?.channelId,
          channelId: existing?.channelId ?? (youtubeChannelId.test(parsed.identifier) ? parsed.identifier : null),
          avatarUrl: existing ? avatarPath(existing) : null,
          lastCheckAt: existing?.lastCheckAt ?? null,
          lastError: null,
        },
        201,
      );
    });
  });
  router.patch('/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const input: unknown = await c.req.json().catch(() => null);
    if (!Number.isSafeInteger(id) || !plainObject(input)) return c.json({ error: '频道无效' }, 400);
    if ('category' in input) {
      const category = input.category===null ? "" : typeof input.category==="string" ? input.category.trim() : input.category;
      if ('enabled' in input || typeof category !== 'string' || category && !options.categories().includes(category))
        return c.json({ error: '请选择有效的默认分类。' }, 400);
      return immediate(() => {
        const source=sourceById(id);
        if (!source || !(source.manual||source.account)) return c.json({ error: '频道不存在' }, 404);
        setCategory(id, category, now().toISOString());
        return c.json({ id, category });
      });
    }
    if (typeof input.enabled !== 'boolean') return c.json({ error: '频道状态无效' }, 400);
    const enabled = input.enabled;
    return immediate(() => {
      const source = sourceById(id);
      if (!source) return c.json({ error: '频道不存在' }, 404);
      if (Boolean(source.enabled) !== enabled) changeEnabled(id, enabled, now().toISOString());
      return c.json({ id, enabled });
    });
  });
  router.delete('/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id)) return c.json({ error: '频道 ID 无效' }, 400);
    return immediate(() => {
      const source = sourceById(id);
      if (!source?.manual) return c.json({ error: '手动订阅不存在' }, 404);
      if (source.account) {
        db.prepare('UPDATE crawl_sources SET manual=0 WHERE id=?').run(id);
        return c.json({ id, deleted: false });
      }
      const stamp = now().toISOString();
      cancelChannelRefresh(id, stamp);
      db.prepare(`UPDATE crawl_sources SET enabled=0,manual=0,source_version=source_version+1,deleted_at=?,updated_at=?,x_list_id='removed-youtube:'||id WHERE id=?`).run(stamp, stamp, id);
      db.prepare(`UPDATE crawl_progress SET pending_ids_json='[]' WHERE source_id=?`).run(
        id,
      );
      return c.json({ id, deleted: true });
    });
  });

  function purgeVideo(id: string) {
    const cached = db.prepare('SELECT post_id FROM youtube_videos WHERE video_id=?').get(id) as
      | { post_id: number }
      | undefined;
    if (!cached) return;
    db.prepare('DELETE FROM posts WHERE id=?').run(cached.post_id);
    db.prepare('DELETE FROM post_reference_snapshots WHERE x_post_id=?').run(youtubePostPrefix + id);
  }

  function expire() {
    const cutoff = new Date(now().getTime() - 29.5 * day).toISOString();
    const stale = db.prepare('SELECT video_id AS id FROM youtube_videos WHERE checked_at<=?').all(cutoff) as {
      id: string;
    }[];
    const staleChannels=db.prepare("SELECT 1 FROM subscriptions WHERE platform='youtube' AND (channel_checked_at<=? OR (avatar_url IS NOT NULL AND avatar_checked_at<=?)) LIMIT 1").get(cutoff,cutoff);
    if (!stale.length && !staleChannels) return;
    immediate(() => {
      for (const { id } of stale) purgeVideo(id);
      db.prepare("UPDATE subscriptions SET avatar_url=NULL WHERE platform='youtube' AND avatar_url IS NOT NULL AND avatar_checked_at<=?").run(cutoff);
      db.prepare(`UPDATE crawl_progress SET pending_ids_json='[]' WHERE source_id IN
        (SELECT source_id FROM youtube_sources WHERE channel_checked_at<=?)`).run(cutoff);
      db.prepare(`UPDATE crawl_sources SET name=(SELECT external_id FROM subscriptions WHERE id=subscription_id)
        WHERE subscription_id IN (SELECT id FROM subscriptions WHERE platform='youtube' AND external_id IS NOT NULL AND channel_checked_at<=?)`).run(cutoff);
      // Expiration invalidates metadata but never releases a stable identity.
      db.prepare(`UPDATE subscriptions SET identifier=external_id,name=NULL,uploads_id=NULL,channel_checked_at=NULL
        WHERE platform='youtube' AND external_id IS NOT NULL AND channel_checked_at<=?`).run(cutoff);
    });
  }

  function account(input: Record<string, unknown>) {
    const ids = input.channelIds;
    if (
      !Array.isArray(ids) ||
      ids.length > 50000 ||
      ids.some((id) => typeof id !== 'string' || !youtubeChannelId.test(id))
    )
      return null;
    const active = new Set(ids);
    return immediate(() => {
      const stamp = now().toISOString();
      if (input.failed !== true) {
        const missing=new Set(active)
        const change=db.prepare('UPDATE crawl_sources SET from_account=? WHERE id=?')
        for(const row of db.prepare(`SELECT s.id,y.channel_id,s.manual,s.from_account ${sourceFrom}
          WHERE s.deleted_at IS NULL AND y.channel_id IS NOT NULL`).all()) {
          const next=Number(missing.delete(String(row.channel_id)))
          if(row.from_account!==next) {
            change.run(next,row.id)
            if(!next&&!row.manual) {
              cancelChannelRefresh(Number(row.id),stamp)
              db.prepare('UPDATE crawl_sources SET source_version=source_version+1 WHERE id=?').run(row.id)
            }
          }
        }
        // Keep the complete successful account snapshot even without videos.
        for(const id of missing) {
          const since=plainObject(input.channelSince)?date(input.channelSince[id]):null
          createSource(id,'https://www.youtube.com/channel/'+id,'',since&&since<=stamp?since:stamp,false)
        }
      }
      const status = {
        count: input.failed === true ? readYoutubeAccount(db, accountKey)?.count ?? 0 : active.size,
        failed: input.failed === true,
        reauth: input.failed === true && input.reauth === true,
        connected: input.failed !== true && input.connected === true,
        checkedAt: stamp,
      };
      db.prepare(
        `INSERT INTO app_settings(key,value_json,updated_at) VALUES(?,?,?)
        ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`,
      ).run(accountKey,JSON.stringify(status), stamp);
      return { ok: true };
    });
  }

  // A pending handle can be referenced by multiple instances. A verified
  // resolution migrates them together, preserving each instance's settings,
  // progress, jobs and historical source ids.
  function bindChannel(sourceId:number,channelId:string,title:string,uploadsId:string,stamp:string) {
    const previous=db.prepare(`SELECT u.id,u.external_id,u.category FROM crawl_sources s
      JOIN subscriptions u ON u.id=s.subscription_id WHERE s.id=?`).get(sourceId)!;
    if(previous.external_id && previous.external_id!==channelId) throw Error('频道身份不匹配');
    const target=db.prepare("SELECT id,category FROM subscriptions WHERE platform='youtube' AND external_id=?").get(channelId);
    let resolved=sourceId;
    if(target && target.id!==previous.id) {
      const rows=db.prepare(`SELECT s.id,s.manual,s.deleted_at,s.collector_instance_id FROM crawl_sources s WHERE subscription_id=?`)
        .all(previous.id);
      for(const source of rows) {
        const current=db.prepare(`SELECT id,enabled,source_version revision FROM crawl_sources
          WHERE subscription_id=? AND collector_instance_id=? AND deleted_at IS NULL
          ORDER BY (manual OR from_account) DESC,id DESC LIMIT 1`).get(target.id,source.collector_instance_id);
        if(current&&source.manual&&!source.deleted_at) {
          db.prepare('UPDATE crawl_sources SET manual=1 WHERE id=?').run(current.id);
          db.prepare(`UPDATE crawl_sources SET enabled=0,manual=0,from_account=0,deleted_at=?,updated_at=?,
            source_version=source_version+1,x_list_id='merged-youtube:'||id WHERE id=?`).run(stamp,stamp,source.id);
          moveChannelRefresh(Number(source.id),current as Pick<Source,'id'|'enabled'|'revision'>,stamp);
          if(source.id===sourceId)resolved=Number(current.id);
        }
        db.prepare('UPDATE crawl_sources SET subscription_id=? WHERE id=?').run(target.id,source.id);
      }
      db.prepare('DELETE FROM subscriptions WHERE id=?').run(previous.id);
    }
    const objectId=target?.id??previous.id;
    db.prepare(`UPDATE subscriptions SET external_id=?,name=?,uploads_id=?,channel_checked_at=?,updated_at=? WHERE id=?`)
      .run(channelId,title,uploadsId,stamp,stamp,objectId);
    db.prepare('UPDATE crawl_sources SET name=?,updated_at=? WHERE id=?').run(title,stamp,resolved);
    if(!previous.external_id && (target?.category||previous.category))
      setCategory(resolved,String(target?.category||previous.category),stamp);
    return resolved;
  }

  // Only a successful membership snapshot may create an account source.
  function prepare(input: Record<string, unknown>) {
    const { channelId, uploadsId } = input;
    const title = text(input.title, 200),
      enabledAt = date(input.enabledAt);
    if (
      typeof channelId !== 'string' ||
      !youtubeChannelId.test(channelId) ||
      typeof uploadsId !== 'string' ||
      !youtubeUploadsId.test(uploadsId) ||
      !title ||
      !enabledAt
    )
      return null;
    return immediate(() => {
      const manual = input.sourceId === undefined ? undefined : sourceById(Number(input.sourceId));
      if (
        input.sourceId !== undefined &&
        (!manual?.manual ||
          manual.revision !== input.revision ||
          (manual.channelId && manual.channelId !== channelId))
      )
        return { stale: true };
      const existing = db
        .prepare(
          `SELECT ${sourceColumns} ${sourceFrom} WHERE s.deleted_at IS NULL
        AND (y.channel_id=? OR y.identifier=?) ORDER BY y.channel_id IS NOT NULL DESC,s.id LIMIT 1`,
        )
        .get(channelId, channelId) as Source | undefined;
      const stamp = now().toISOString();
      if ((!manual && !existing?.account) || (manual && !manual.enabled)) return { stale: true };
      if (input.refreshRunId !== undefined) {
        // A delayed handle lookup must not bind a paused, removed or re-leased source.
        if (!manual?.enabled || manual.identifier !== input.handle ||
          !Number.isSafeInteger(input.refreshRunId) || typeof input.lease !== 'string' ||
          !db.prepare(`SELECT 1 FROM youtube_channel_refresh_jobs
            WHERE source_id=? AND run_id=? AND revision=? AND lease=? AND lease_until>?`)
            .get(manual.id, Number(input.refreshRunId), manual.revision, input.lease, stamp)) return { stale: true };
      }
      const id=bindChannel(manual?.id??existing!.id,channelId,title,uploadsId,stamp);
      updateAvatar(id, input.avatarUrl, stamp);
      const source = sourceById(id)!;
      if (input.refreshRunId !== undefined && channelRefreshStatus(id).runId !== input.refreshRunId)
        return { stale: true };
      return { ...source, pendingIds: JSON.parse(source.pendingIds) };
    });
  }

  // Use the same first-source ownership check for metadata and format-only repairs.
  const ownsVideo = `(cs.collector_instance_id=${instanceId} OR (cs.source_key='system-context-posts'
    AND p.first_seen_run_id IN (SELECT id FROM crawl_runs WHERE collector_instance_id=${instanceId})))`;
  // A missing key predates the check. A JSON null was checked but remains external-only.
  const needsAudienceCheck = `json_type(p.body_rich_json,'$.youtubePreview.madeForKids') IS NULL`;
  function plan(input: Record<string, unknown>) {
    const includeInactive = input.version === 2, localizedTitles = input.localizedTitles === 2;
    const cutoff = new Date(now().getTime() - 25 * day).toISOString();
    const sources = db
      .prepare(
        `SELECT ${sourceColumns} ${sourceFrom} WHERE ${subscribed} ${includeInactive ? '' : 'AND s.enabled=1 AND y.manual=1'} ORDER BY s.id`,
      )
      .all() as Source[];
    const owned = `EXISTS (SELECT 1 FROM posts p JOIN crawl_sources cs ON cs.id=p.first_source_id
      WHERE p.id=youtube_videos.post_id AND ${ownsVideo})`;
    const refresh = db
      .prepare(`SELECT video_id AS id FROM youtube_videos WHERE checked_at<=? AND ${owned} ORDER BY checked_at LIMIT 1000`)
      .all(cutoff);
    if (localizedTitles && refresh.length < 1000) {
      const pendingTitles = db.prepare(`SELECT video_id AS id FROM youtube_videos
        WHERE title_localization_checked<2 AND checked_at>? AND ${owned} ORDER BY checked_at LIMIT ?`);
      refresh.push(...pendingTitles.all(cutoff, 1000 - refresh.length));
    }
    if (input.madeForKids === true && refresh.length < 1000) {
      // Leave priority to expiring metadata and pending titles. Fill at most four extra batches.
      const pending = db.prepare(`SELECT video_id AS id FROM youtube_videos
        WHERE checked_at>? AND (?=0 OR title_localization_checked>=2)
          AND EXISTS (SELECT 1 FROM posts p JOIN crawl_sources cs ON cs.id=p.first_source_id
            WHERE p.id=youtube_videos.post_id AND ${ownsVideo} AND ${needsAudienceCheck})
        ORDER BY checked_at DESC LIMIT ?`);
      refresh.push(...pending.all(cutoff, Number(localizedTitles), Math.min(200, 1000 - refresh.length)));
    }
    return {
      sources: sources.map((source) => ({ ...source, pendingIds: JSON.parse(source.pendingIds) })),
      refresh: refresh.map((row) => row.id),
      ...(input.channelAvatars === true ? { channelAvatars: true } : {}),
      ...(input.formatRepair === true && input.roundLease ? { formatRepair: true } : {}),
    };
  }

  // Unconfirmed uploads are in the long-video bucket. Duration only limits
  // supplemental API lookups, never the list classification or Atom updates.
  const missingFormat = (scan = false) => `FROM posts p ${scan ? 'INDEXED BY idx_posts_media_platform' : ''}
    JOIN youtube_videos v ON v.post_id=p.id
    JOIN crawl_sources cs ON cs.id=p.first_source_id
    LEFT JOIN youtube_sources y ON y.source_id=cs.id
    WHERE p.media_type=${mediaTypes.long} AND p.platform='youtube' AND ${ownsVideo}
      AND cs.deleted_at IS NULL AND (cs.enabled=1 OR cs.source_key='system-context-posts')
      AND p.x_post_id='yt:'||v.video_id AND coalesce(v.channel_id,y.channel_id) IS NOT NULL
      AND CASE WHEN json_valid(p.body_rich_json) THEN json_type(p.body_rich_json)='object'
        AND json_extract(p.body_rich_json,'$.youtubeFormat') IS NULL
        AND CASE WHEN json_type(p.body_rich_json,'$.youtubePreview.durationSeconds')='integer'
          THEN json_extract(p.body_rich_json,'$.youtubePreview.durationSeconds') NOT BETWEEN 181 AND ${Number.MAX_SAFE_INTEGER}
          ELSE 1 END ELSE 0 END`;

  function formatCandidates(before: unknown) {
    if (typeof before !== 'number' || !Number.isSafeInteger(before) || before <= 0) return null;
    const page = db.prepare(`SELECT p.id AS postId,v.video_id AS id,coalesce(v.channel_id,y.channel_id) AS channelId
      ${missingFormat(true)} AND p.id<? ORDER BY p.id DESC LIMIT ?`);
    // A history cursor must not delay new uploads until the whole backlog has been visited.
    return {
      recent: before === Number.MAX_SAFE_INTEGER ? [] : page.all(Number.MAX_SAFE_INTEGER, 2),
      candidates: page.all(before, 50),
    };
  }

  // Keep the API metadata page independent of the much slower two-list probes.
  // A full page awaiting confirmation must not stall hydration of the next 50.
  function formatQueues(skip: unknown) {
    const excluded = ids(skip, 4096);
    if (!excluded) return null;
    const cutoff = new Date(now().getTime() - 5 * day).toISOString();
    const page = db.prepare(`WITH pending AS (
        SELECT p.id AS postId,v.video_id AS id,coalesce(v.channel_id,y.channel_id) AS channelId,
          CASE WHEN p.is_read=0 AND p.context_only=0 AND p.published_at>=? THEN 0
            WHEN p.is_favorite=1 THEN 1 ELSE 2 END AS priority,
          json_extract(p.body_rich_json,'$.youtubePreview.durationSeconds') AS durationSeconds,
          json_extract(p.body_rich_json,'$.youtubePreview.embedWidth') AS embedWidth,
          json_extract(p.body_rich_json,'$.youtubePreview.embedHeight') AS embedHeight
        ${missingFormat(true)}
          AND v.video_id NOT IN (SELECT value FROM json_each(?))
      ), eligible AS (
        SELECT *,CASE WHEN durationSeconds>0 AND embedWidth>0 AND embedHeight>0 THEN 0 ELSE 1 END AS missing
        FROM pending
      ), ranked AS (
        SELECT *,row_number() OVER (PARTITION BY missing ORDER BY priority,postId DESC) AS pos
        FROM eligible WHERE missing=1 OR embedHeight>=embedWidth
      ) SELECT postId,id,channelId,priority,durationSeconds,embedWidth,embedHeight,missing
        FROM ranked WHERE pos<=50 ORDER BY priority,postId DESC`);
    return { version: 2, candidates: page.all(cutoff, JSON.stringify(excluded)) };
  }

  function reportFormats(input: unknown, batch: boolean) {
    if (!Array.isArray(input) || input.length > (batch ? 100 : 4)) return null;
    const seen = new Set<number>();
    for (const row of input) {
      if (!plainObject(row) || !Number.isSafeInteger(row.postId) || Number(row.postId) <= 0 ||
          typeof row.id !== 'string' || !youtubeVideoId.test(row.id) ||
          typeof row.channelId !== 'string' || !youtubeChannelId.test(row.channelId) ||
          (row.youtubeFormat !== undefined && row.youtubeFormat !== 'short' && row.youtubeFormat !== 'video') ||
          seen.has(Number(row.postId))) return null;
      if (row.preview !== undefined) {
        const validated = parseYouTubePreview(row.preview);
        if (!batch || !plainObject(row.preview) || !validated ||
            Object.keys(row.preview).some(k => !['embedWidth','embedHeight','durationSeconds'].includes(k)) ||
            Object.keys(row.preview).length !== Object.keys(validated).length) return null;
      } else if (!row.youtubeFormat) return null;
      seen.add(Number(row.postId));
    }
    // Recheck identity, scope and format inside the write transaction. A playlist
    // match is not a metadata refresh and must never extend checked_at.
    return immediate(() => {
      const lookup = db.prepare(`SELECT p.body_rich_json AS body,p.x_post_id ${missingFormat()}
        AND p.id=? AND v.video_id=? AND coalesce(v.channel_id,y.channel_id)=?`);
      const update = db.prepare('UPDATE posts SET body_rich_json=?,media_type=?,updated_at=? WHERE id=?');
      const changed = [];
      const stamp = now().toISOString();
      for (const {postId, id, channelId, youtubeFormat, preview} of input) {
        const row = lookup.get(postId, id, channelId);
        if (!row) continue;
        const body = JSON.parse(String(row.body));
        const previous = parseYouTubePreview(body.youtubePreview);
        // A concurrent normal refresh takes precedence over a stale repair page.
        if (preview && previous && (Object.keys(preview) as (keyof YouTubePreview)[])
          .some(k => previous[k] !== undefined && previous[k] !== preview[k])) continue;
        if (preview) {
          body.youtubePreview = { ...body.youtubePreview, ...preview };
          if (preview.embedWidth) body.squarePlayer = preview.embedWidth === preview.embedHeight;
        }
        if (youtubeFormat) body.youtubeFormat = youtubeFormat;
        const json = JSON.stringify(body);
        if (json === row.body) continue;
        update.run(json, youtubeMediaType(youtubeFormat), stamp, postId);
        changed.push({ x_post_id: String(row.x_post_id) });
      }
      recordContentChanges(db, changed);
      return { updated: changed.length };
    });
  }

  function reportChannelAvatars(input: Record<string, unknown>) {
    const checkedAt = date(input.checkedAt);
    const stamp = now().toISOString();
    if (!checkedAt || checkedAt > stamp || Date.parse(checkedAt) < Date.parse(stamp) - day ||
        !Array.isArray(input.avatars) || input.avatars.length > 50) return null;
    const avatars = input.avatars;
    return immediate(() => {
      for (const avatar of avatars) {
        if (!plainObject(avatar) || !Number.isSafeInteger(avatar.sourceId) || typeof avatar.channelId !== 'string' ||
            !youtubeChannelId.test(avatar.channelId)) continue;
        const source = sourceById(Number(avatar.sourceId));
        if (!source || source.revision !== avatar.revision || (source.channelId ?? source.identifier) !== avatar.channelId) continue;
        const title = text(avatar.title, 200);
        if (title && title !== avatar.channelId && (!source.avatarCheckedAt || source.avatarCheckedAt <= checkedAt)) {
          db.prepare(`UPDATE subscriptions SET name=?,updated_at=? WHERE platform='youtube' AND external_id=?
            AND (name IS NULL OR trim(name)='' OR name=external_id)`).run(title, stamp, avatar.channelId);
        }
        updateAvatar(source.id, avatar.avatarUrl, checkedAt);
      }
      return { accepted: true };
    });
  }

  function applyMetadata(video: Video, stamp: string, postId: number) {
    const post = db.prepare('SELECT body_rich_json AS body,post_translation AS translation,media_type FROM posts WHERE id=?')
      .get(postId) as { body: string; translation: string | null; media_type: number };
    const previous = JSON.parse(post.body);
    const format = video.youtubeFormat ?? previous.youtubeFormat;
    // Never carry an old playback permission across a full metadata response.
    const preview = video.preview || previous.youtubePreview
      ? { ...previous.youtubePreview, ...video.preview, madeForKids: video.preview?.madeForKids }
      : undefined;
    const mediaType = youtubeMediaType(format);
    const body = JSON.stringify({ ...previous, text: video.title, youtubeFormat: format, squarePlayer: video.squarePlayer ?? previous.squarePlayer, youtubePreview: preview });
    const titleChanged = video.title !== previous.text;
    const translation = video.localizedTitle === undefined && !titleChanged ? post.translation : video.localizedTitle ?? null;
    const updated = db.prepare(
      `UPDATE posts SET body_rich_json=?,media_type=?,author_name=?,post_translation=?,translation_status=?,updated_at=?
        WHERE id=? AND (body_rich_json<>? OR author_name IS NOT ? OR post_translation IS NOT ? OR media_type<>?)`,
    ).run(
      body, mediaType,
      video.channelName, translation, translation ? 'success' : 'skipped', stamp,
      postId, body, video.channelName, translation, mediaType,
    );
    if (updated.changes) {
      if (previous.youtubeFormat !== format || post.media_type !== mediaType)
        recordContentChanges(db, [{ x_post_id: youtubePostPrefix + video.id }]);
      syncPostContent(db, postId);
    }
    db.prepare(`UPDATE youtube_videos SET checked_at=?,title_localization_checked=CASE
      WHEN ?>0 OR ? THEN ? ELSE title_localization_checked END WHERE post_id=?`)
      .run(stamp, video.titleVersion, Number(titleChanged), video.titleVersion, postId);
  }

  // A history page may come from a channel the reader has never subscribed to.
  // Keep its original owner until a real channel source picks up the same video.
  function includeInTimeline(postId: number, source?: Pick<Source, 'id' | 'category'>) {
    if (!source) {
      db.prepare('UPDATE posts SET context_only=0 WHERE id=? AND context_only=1').run(postId);
      return;
    }
    const context = "(SELECT id FROM crawl_sources WHERE source_key='system-context-posts')";
    db.prepare(
      `UPDATE posts SET context_only=0,
        first_source_id=CASE WHEN first_source_id=${context} THEN ? ELSE first_source_id END,
        category=CASE WHEN category='待分类' AND (context_only=1 OR first_source_id=${context}) THEN ? ELSE category END,
        source_ids_json=CASE WHEN EXISTS(SELECT 1 FROM json_each(source_ids_json) WHERE value=?) THEN source_ids_json
          ELSE json_insert(source_ids_json,'$[#]',?) END WHERE id=?`,
    ).run(source.id, source.category || '待分类', source.id, source.id, postId);
  }

  function storeChannelVideo(video: Video, source: Source, runId: number, stamp: string): boolean {
    const prior = db.prepare('SELECT post_id,channel_id FROM youtube_videos WHERE video_id=?').get(video.id) as
      | { post_id: number; channel_id: string | null }
      | undefined;
    if (prior) {
      if (prior.channel_id && prior.channel_id !== video.channelId) return false;
      applyMetadata(video, stamp, prior.post_id);
      includeInTimeline(prior.post_id, source);
      return false;
    }
    return insertVideo(video, source, runId, stamp, 'timeline');
  }

  function insertVideo(video: Video, source: Pick<Source, 'id' | 'category'>, runId: number, stamp: string,
    visibility: 'timeline' | 'search'): boolean {
    const row = db
      .prepare(
        `INSERT INTO posts(platform,media_type,x_post_id,first_seen_run_id,first_source_id,source_ids_json,author_name,body_rich_json,raw_capture_json,
      source_url,published_at,collected_at,category,quality_score,status,extractor_version,filter_version,media_download_status,post_translation,translation_status,context_only,created_at,updated_at)
      VALUES('youtube',?,?,?,?,?,?,?,'{}',?,?,?,?,6,'accepted','youtube-data-v3','youtube-v1','none',?,?,?,?,?)`,
      )
      .run(
        youtubeMediaType(video.youtubeFormat),
        youtubePostPrefix + video.id,
        runId,
        source.id,
        JSON.stringify([source.id]),
        video.channelName,
        JSON.stringify({ text: video.title, youtubeFormat: video.youtubeFormat, squarePlayer: video.squarePlayer, youtubePreview: video.preview }),
        `https://www.youtube.com/watch?v=${video.id}`,
        video.publishedAt,
        stamp,
        source.category || '待分类',
        video.localizedTitle ?? null,
        video.localizedTitle ? 'success' : 'skipped',
        Number(visibility === 'search'),
        stamp,
        stamp,
      );
    syncPostContent(db, row.lastInsertRowid);
    db.prepare('INSERT INTO youtube_videos(post_id,video_id,checked_at,title_localization_checked,channel_id) VALUES(?,?,?,?,?)').run(
      row.lastInsertRowid,
      video.id,
      stamp,
      video.titleVersion,
      video.channelId,
    );
    return true;
  }

  function channelSource(channelId: string, includeRemoved = false) {
    return db
      .prepare(
        `SELECT ${sourceColumns},s.deleted_at AS deletedAt ${sourceFrom}
      WHERE (y.channel_id=? OR (y.channel_id IS NULL AND y.identifier=?))
      AND (? OR (${subscribed})) ORDER BY (${subscribed}) DESC,s.id DESC LIMIT 1`,
      )
      .get(channelId, channelId, Number(includeRemoved)) as (Source & { deletedAt: string | null }) | undefined;
  }

  function manualChannel(id: number) {
    const source = sourceById(id);
    if (source) return source.manual ? source : undefined;
    const merged = db.prepare(`SELECT y.channel_id AS channelId ${sourceFrom}
      WHERE s.id=? AND s.deleted_at IS NOT NULL AND y.manual=0 AND (s.x_list_id LIKE 'merged-youtube:%' OR (y.identifier GLOB '@*' AND s.x_list_id NOT LIKE 'removed-youtube:%'))`).get(id);
    if (typeof merged?.channelId !== 'string') return;
    const target = channelSource(merged.channelId);
    return target?.manual ? target : undefined;
  }

  function channelByRef(ref: string, includeRemoved = false) {
    const id = youtubeManualSourceId(ref);
    if (id) return manualChannel(id);
    return youtubeChannelId.test(ref) ? channelSource(ref, includeRemoved) : undefined;
  }

  function resolvedChannel(source: Source) {
    return source.channelId ?? (youtubeChannelId.test(source.identifier) ? source.identifier : null);
  }

  function channelRefreshStatus(id: number) {
    const job = db
      .prepare(
        `SELECT r.id AS runId,CASE s.status WHEN 'running' THEN 'fetching' ELSE s.status END AS status,j.error,
      s.observed_count AS observedCount,s.unique_new_count AS insertedCount
      FROM youtube_channel_refresh_jobs j JOIN crawl_runs r ON r.id=j.run_id
      JOIN crawl_run_sources s ON s.run_id=r.id AND s.source_id=j.source_id WHERE j.source_id=?`,
      )
      .get(id);
    return job ?? { status: 'idle' };
  }

  router.get('/channel/:channelId', (c) => {
    const channelId = c.req.param('channelId');
    const source = channelByRef(channelId, true);
    if (!source) return c.json({ error: '频道不存在' }, 404);
    const removed = !source.manual && !source.account || 'deletedAt' in source && !!source.deletedAt;
    return c.json({
      id: source.id,
      collectorInstanceId: instanceId,
      ...(youtubeManualSourceId(channelId) ? { channelId: resolvedChannel(source), handle: source.identifier } : {}),
      name: source.name,
      category: source.category,
      blocked: !source.enabled || removed,
      manageable: !removed,
      avatarUrl: removed ? null : avatarPath(source),
      refresh: channelRefreshStatus(source.id),
    });
  });

  router.get('/channel/:channelId/refresh', (c) => {
    const channelId = c.req.param('channelId');
    const source = channelByRef(channelId);
    if (!source) return c.json({ error: '频道不存在' }, 404);
    return c.json({ ...channelRefreshStatus(source.id),
      ...(youtubeManualSourceId(channelId) ? { channelId: resolvedChannel(source) } : {}) });
  });

  router.post('/channel/:channelId/refresh', (c) => {
    if (!configured) return c.json({ error: 'YouTube Collector 尚未配置' }, 503);
    const channelId = c.req.param('channelId');
    return immediate(() => {
      const source = channelByRef(channelId);
      if (!source) return c.json({ error: '频道不存在' }, 404);
      if (!source.enabled) return c.json({ error: '频道已暂停，请启用后再试' }, 409);
      const previous = channelRefreshStatus(source.id);
      if (previous.status === 'queued' || previous.status === 'fetching') return c.json(previous);
      const { count } = db
        .prepare(
          `SELECT count(*) AS count FROM youtube_channel_refresh_jobs j
        JOIN crawl_runs r ON r.id=j.run_id WHERE r.collector_instance_id=${instanceId} AND r.status='running'`,
        )
        .get()!;
      if (Number(count) >= 20) return c.json({ error: '频道补抓队列已满，请稍后重试' }, 429);
      const stamp = now().toISOString();
      const runId = db
        .prepare(
          `INSERT INTO crawl_runs(collector_instance_id,run_key,collector_owner_id,collector_instance,trigger_type,
        started_at,status,extractor_version,filter_version,created_at)
        VALUES(${instanceId},?,'youtube',(SELECT name FROM collector_instances WHERE id=${instanceId}),'on_demand_youtube_channel',?,'running','youtube-data-v3','youtube-v1',?)`,
        )
        .run('youtube-channel:' + randomUUID(), stamp, stamp).lastInsertRowid;
      db.prepare(`INSERT INTO crawl_run_sources(run_id,source_id,status,created_at) VALUES(?,?,'queued',?)`).run(
        runId,
        source.id,
        stamp,
      );
      db.prepare(
        `INSERT INTO youtube_channel_refresh_jobs(source_id,run_id,revision) VALUES(?,?,?)
        ON CONFLICT(source_id) DO UPDATE SET run_id=excluded.run_id,revision=excluded.revision,
        lease=NULL,lease_until=NULL,error=NULL`,
      ).run(source.id, runId, source.revision);
      return c.json(channelRefreshStatus(source.id), 202);
    });
  });

  function finishChannelRefresh(
    id: number,
    runId: number,
    stamp: string,
    observed: number,
    inserted: number,
    error?: string,
  ) {
    const status = error ? 'failed' : 'success';
    db.prepare(
      `UPDATE crawl_run_sources SET status=?,finished_at=?,observed_count=?,unique_new_count=?,
      duplicate_count=?,visible_count=? WHERE run_id=? AND source_id=?`,
    ).run(status, stamp, observed, inserted, observed - inserted, observed, runId, id);
    db.prepare('UPDATE crawl_runs SET status=?,finished_at=? WHERE id=?').run(status, stamp, runId);
    db.prepare('UPDATE youtube_channel_refresh_jobs SET error=?,lease_until=NULL WHERE source_id=? AND run_id=?').run(
      error ? failureMessages[error] : null,
      id,
      runId,
    );
    if (error)
      db.prepare(
        `INSERT INTO crawl_events(run_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt)
      VALUES(?,?,'error','youtube',?,?,?,0)`,
      ).run(runId, stamp, error, failureMessages[error], Number(error !== 'CHANNEL_PAUSED'));
  }

  function cancelChannelRefresh(id: number, stamp: string) {
    const state = channelRefreshStatus(id);
    if ((state.status === 'queued' || state.status === 'fetching') && typeof state.runId === 'number')
      finishChannelRefresh(id, state.runId, stamp, 0, 0, 'CHANNEL_PAUSED');
  }

  function moveChannelRefresh(from: number, target: Pick<Source,'id'|'enabled'|'revision'>, stamp: string) {
    const prior = channelRefreshStatus(from);
    if (typeof prior.runId !== 'number' || !['queued', 'fetching'].includes(String(prior.status))) return;
    if (!target.enabled) return cancelChannelRefresh(from, stamp);
    if (['queued', 'fetching'].includes(String(channelRefreshStatus(target.id).status))) {
      finishChannelRefresh(from, prior.runId, stamp, 0, 0, 'DUPLICATE_CHANNEL');
      return;
    }
    // As for a repeat refresh, keep the crawl history but only one current job.
    db.prepare('DELETE FROM youtube_channel_refresh_jobs WHERE source_id=?').run(target.id);
    db.prepare('UPDATE youtube_channel_refresh_jobs SET source_id=?,revision=? WHERE source_id=?')
      .run(target.id, target.revision, from);
    db.prepare('UPDATE crawl_run_sources SET source_id=? WHERE run_id=? AND source_id=?')
      .run(target.id, prior.runId, from);
  }

  function claimChannelRefresh(handles: boolean) {
    const time = now(),
      stamp = time.toISOString();
    return immediate(() => {
      const job = db
        .prepare(
          `SELECT j.source_id AS sourceId,j.run_id AS runId,j.revision
        FROM youtube_channel_refresh_jobs j JOIN crawl_runs r ON r.id=j.run_id
        JOIN youtube_sources y ON y.source_id=j.source_id
        WHERE r.collector_instance_id=${instanceId} AND r.status='running' AND (j.lease_until IS NULL OR j.lease_until<=?)
        AND (? OR y.channel_id IS NOT NULL OR y.identifier NOT GLOB '@*')
        ORDER BY r.id LIMIT 1`,
        )
        .get(stamp, Number(handles)) as { sourceId: number; runId: number; revision: number } | undefined;
      if (!job) return { job: null };
      const source = sourceById(job.sourceId);
      const channelId = source && resolvedChannel(source);
      const handle = !channelId && source?.manual && source.identifier.startsWith('@') ? source.identifier : null;
      if (!source?.enabled || source.revision !== job.revision || (!channelId && !handle)) {
        finishChannelRefresh(job.sourceId, job.runId, stamp, 0, 0, 'CHANNEL_PAUSED');
        return { job: null };
      }
      const lease = randomUUID();
      db.prepare('UPDATE youtube_channel_refresh_jobs SET lease=?,lease_until=? WHERE run_id=?').run(
        lease,
        new Date(time.getTime() + 120000).toISOString(),
        job.runId,
      );
      db.prepare("UPDATE crawl_run_sources SET status='running',started_at=? WHERE run_id=?").run(stamp, job.runId);
      return { job: { ...job, lease, ...(handle ? { handle, enabledAt: source.enabledAt } : { channelId }) } };
    });
  }

  function submitChannelRefresh(input: Record<string, unknown>) {
    const runId = input.runId,
      lease = input.lease;
    if (typeof runId !== 'number' || !Number.isSafeInteger(runId) || typeof lease !== 'string') return null;
    const error =
      typeof input.error === 'string' && Object.hasOwn(failureMessages, input.error) ? input.error : undefined;
    const videos = Array.isArray(input.videos) && input.videos.length <= 50 ? input.videos.map(validVideo) : null;
    if (!error && (!videos || videos.some((video) => !video))) return null;
    return immediate(() => {
      const job = db
        .prepare(
          `SELECT j.source_id AS id,j.revision,j.lease_until AS deadline,r.status
        FROM youtube_channel_refresh_jobs j JOIN crawl_runs r ON r.id=j.run_id WHERE r.collector_instance_id=${instanceId} AND j.run_id=? AND j.lease=?`,
        )
        .get(runId, lease) as { id: number; revision: number; deadline: string | null; status: string } | undefined;
      if (!job) return { stale: true };
      if (job.status !== 'running') return { duplicate: true };
      const stamp = now().toISOString();
      if (!job.deadline || job.deadline <= stamp) return { stale: true };
      const source = sourceById(job.id);
      if (!source?.enabled || source.revision !== job.revision) {
        finishChannelRefresh(job.id, runId, stamp, 0, 0, 'CHANNEL_PAUSED');
        return { stale: true };
      }
      const channelId = source.channelId ?? source.identifier;
      if (!error && !youtubeChannelId.test(channelId)) return null;
      if (videos?.some((video) => video?.channelId !== channelId || video.publishedAt > stamp)) return null;
      const unique = new Map(error ? [] : (videos as Video[]).map((video) => [video.id, video]));
      let inserted = 0;
      if (!error) for (const video of unique.values()) if (storeChannelVideo(video, source, runId, stamp)) inserted++;
      if (!error) updateAvatar(source.id, input.avatarUrl, stamp);
      finishChannelRefresh(source.id, runId, stamp, error ? 0 : unique.size, inserted, error);
      return { accepted: true };
    });
  }

  // Reader duplicates and audience backfills must not renew the metadata retention clock.
  function patchPlaybackFlags(postId: number, stored: string, preview: YouTubePreview | undefined,
    stamp: string, onlyMissing: boolean) {
    const body = JSON.parse(stored);
    const previous = body.youtubePreview;
    if (onlyMissing && previous?.madeForKids !== undefined) return;
    const madeForKids = preview?.madeForKids ?? null;
    const embeddable = preview?.embeddable ?? previous?.embeddable;
    if (previous?.madeForKids === madeForKids && previous?.embeddable === embeddable) return;
    body.youtubePreview = { ...previous, madeForKids, embeddable };
    db.prepare('UPDATE posts SET body_rich_json=?,updated_at=? WHERE id=?').run(JSON.stringify(body), stamp, postId);
  }

  function refresh(input: Record<string, unknown>) {
    const requested = ids(input.ids, 50);
    const videos = Array.isArray(input.videos) && input.videos.length <= 50 ? input.videos.map(validVideo) : null;
    if (!requested || !videos || videos.some((video) => !video || !requested.includes(video.id))) return null;
    const found = new Map((videos as Video[]).map((video) => [video.id, video]));
    const stamp = now().toISOString(),
      cutoff = new Date(Date.parse(stamp) - 25 * day).toISOString();
    return immediate(() => {
      const lookup = db.prepare(`SELECT v.post_id,coalesce(v.channel_id,y.channel_id) AS channel_id,
          (v.checked_at<=? OR (? AND v.title_localization_checked<2)) AS due,
          p.body_rich_json AS body
        FROM youtube_videos v JOIN posts p ON p.id=v.post_id
        LEFT JOIN youtube_sources y ON y.source_id=p.first_source_id
        JOIN crawl_sources cs ON cs.id=p.first_source_id
        WHERE v.video_id=? AND ${ownsVideo}`);
      for (const id of requested) {
        const cached = lookup.get(cutoff, Number(input.localizedTitles === 2), id) as
          { post_id: number; channel_id: string | null; due: number; body: string } | undefined;
        if (!cached) continue;
        const video = found.get(id);
        if (!cached.due) {
          if (input.madeForKids !== true) continue;
          const preview = video && (!cached.channel_id || video.channelId === cached.channel_id) ? video.preview : undefined;
          patchPlaybackFlags(cached.post_id, cached.body, preview, stamp, true);
          continue;
        }
        if (!video || (cached.channel_id && video.channelId !== cached.channel_id)) purgeVideo(id);
        else applyMetadata(video, stamp, cached.post_id);
      }
      return { ok: true };
    });
  }

  function report(input: Record<string, unknown>) {
    const id = Number(input.sourceId),
      revision = input.revision;
    const run = typeof input.roundId === 'string' && /^[a-f\d-]{36}$/.test(input.roundId) ? input.roundId : null;
    const startedAt = date(input.startedAt);
    const result = plainObject(input.result) ? input.result : null;
    if (!Number.isSafeInteger(id) || typeof revision !== 'number' || !run || !startedAt || !result) return null;
    const errorCode =
      typeof result.error === 'string' && Object.hasOwn(failureMessages, result.error) ? result.error : null;
    const channel = plainObject(result.channel) ? result.channel : null;
    const validChannel =
      channel &&
      typeof channel.id === 'string' &&
      youtubeChannelId.test(channel.id) &&
      typeof channel.uploadsId === 'string' &&
      youtubeUploadsId.test(channel.uploadsId) &&
      text(channel.title, 200)
        ? { id: channel.id, uploadsId: channel.uploadsId, title: text(channel.title, 200) }
        : null;
    const pending = ids(result.pendingIds, 1000);
    const videos =
      Array.isArray(result.videos) && result.videos.length <= 2500 ? result.videos.map(validVideo) : null;
    if (
      !errorCode &&
      (!validChannel || !pending || !videos || videos.some((video) => !video || video.channelId !== validChannel.id))
    )
      return null;
    const stamp = now().toISOString();
    if (startedAt > stamp || Date.parse(startedAt) < Date.parse(stamp) - day) return null;
    return immediate(() => {
      const source = sourceById(id);
      if (!source?.enabled || !(source.account||source.manual) || revision !== source.revision) return { stale: true };
      if (source.lastCheckAt && startedAt < source.lastCheckAt) return { stale: true };
      if (validChannel && source.channelId && source.channelId !== validChannel.id) return { stale: true };
      const duplicate =
        validChannel &&
        db
          .prepare(`SELECT 1 ${sourceFrom} WHERE s.deleted_at IS NULL AND s.id<>? AND y.channel_id=?`)
          .get(id, validChannel.id);
      const error = duplicate ? 'DUPLICATE_CHANNEL' : errorCode;
      const runKey = instanceId === 2 ? `youtube:${run}` : `youtube:${instanceId}:${run}`;
      db.prepare(
        `INSERT OR IGNORE INTO crawl_runs(collector_instance_id,run_key,collector_owner_id,collector_instance,trigger_type,started_at,finished_at,status,extractor_version,filter_version,created_at)
        VALUES(${instanceId},?,'youtube',(SELECT name FROM collector_instances WHERE id=${instanceId}),'scheduled_youtube',?,?,'success','youtube-data-v3','youtube-v1',?)`,
      ).run(runKey, startedAt, stamp, stamp);
      const { id: runId } = db.prepare('SELECT id FROM crawl_runs WHERE run_key=?').get(runKey) as { id: number };
      if (db.prepare('SELECT 1 FROM crawl_run_sources WHERE run_id=? AND source_id=?').get(runId, id))
        return { duplicate: true };
      let observed = 0,
        inserted = 0;
      if (!error && validChannel && pending && videos) {
        const unique = new Map((videos as Video[]).map((video) => [video.id, video]));
        for (const video of unique.values()) {
          if (video.publishedAt <= source.enabledAt || video.publishedAt > stamp) continue;
          observed++;
          if (storeChannelVideo(video, source, runId, stamp)) inserted++;
        }
        bindChannel(id,validChannel.id,validChannel.title,validChannel.uploadsId,
          channel?.fresh===true||!source.channelCheckedAt?stamp:source.channelCheckedAt);
        updateAvatar(id,channel?.avatarUrl,startedAt);
        db.prepare('UPDATE crawl_progress SET pending_ids_json=?,checked_at=?,last_error=NULL WHERE source_id=?')
          .run(JSON.stringify(pending),startedAt,id);
      } else if (error) {
        if (duplicate) db.prepare('UPDATE crawl_sources SET enabled=0,updated_at=? WHERE id=?').run(stamp, id);
        db.prepare('UPDATE crawl_progress SET last_error=? WHERE source_id=?').run(failureMessages[error], id);
      }
      const runSource = db
        .prepare(
          `INSERT INTO crawl_run_sources(run_id,source_id,started_at,finished_at,status,observed_count,unique_new_count,duplicate_count,visible_count,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          runId,
          id,
          startedAt,
          stamp,
          error ? 'failed' : 'success',
          observed,
          inserted,
          observed - inserted,
          observed,
          stamp,
        );
      if (error)
        db.prepare(
          `INSERT INTO crawl_events(run_id,run_source_id,occurred_at,severity,stage,error_code,message,retryable,retry_attempt)
        VALUES(?,?,?,'error','youtube',?,?,?,0)`,
        ).run(
          runId,
          runSource.lastInsertRowid,
          stamp,
          error,
          failureMessages[error],
          error === 'DUPLICATE_CHANNEL' || error === 'CHANNEL_NOT_FOUND' ? 0 : 1,
        );
      db.prepare(
        `UPDATE crawl_runs SET finished_at=?,status=CASE
        WHEN NOT EXISTS(SELECT 1 FROM crawl_run_sources WHERE run_id=? AND status='failed') THEN 'success'
        WHEN EXISTS(SELECT 1 FROM crawl_run_sources WHERE run_id=? AND status='success') THEN 'partial' ELSE 'failed' END WHERE id=?`,
      ).run(stamp, runId, runId, runId);
      return { accepted: true };
    });
  }

  return {
    router,
    manualChannel,
    pausedSubscriptions() {
      const rows = db.prepare(`SELECT s.id,${displayName} AS name,s.source_url AS url,
        COALESCE(y.channel_id,CASE WHEN y.identifier GLOB 'UC*' THEN y.identifier END) AS channelId,
        y.avatar_url AS avatarUrl,y.avatar_checked_at AS avatarCheckedAt ${sourceFrom}
        WHERE s.deleted_at IS NULL AND s.enabled=0 AND (y.manual=1 OR y.from_account=1)
          AND y.last_error IS NOT ? ORDER BY s.name,s.id`).all(failureMessages.DUPLICATE_CHANNEL) as
        (Pick<Source, 'id' | 'name' | 'channelId' | 'avatarUrl' | 'avatarCheckedAt'> & {url:string})[];
      return rows.map(row => ({
        platform:'youtube', id:row.id, name:row.name, url:row.url, channelId:row.channelId, avatarUrl:avatarPath(row),
      }));
    },
    expire,
    avatarSourceUrl(sourceId: number) {
      const source = sourceById(sourceId);
      return currentAvatar(source?.avatarUrl, source?.avatarCheckedAt, now().getTime());
    },
    authorized(value?: string) {
      return Boolean(credential && value && timingSafeEqual(credential, hash(value)));
    },
    machine(input: unknown) {
      if (!plainObject(input)) return null;
      if (input.action === 'plan') return plan(input);
      if (input.action === 'formatCandidates') return input.version === 2 ? formatQueues(input.skip) : formatCandidates(input.before);
      if (input.action === 'reportFormats') return reportFormats(input.formats, input.version === 2);
      if (input.action === 'channelAvatars') return reportChannelAvatars(input);
      if (input.action === 'account') return account(input);
      if (input.action === 'prepare') return prepare(input);
      if (input.action === 'refresh') return refresh(input);
      if (input.action === 'report') return report(input);
      if (input.action === 'claimChannelRefresh') {
        if (input.readerV1===true) {
          const job=immediate(()=>claimReaderJob(db,instanceId))
          if (job)return {job}
        }
        return claimChannelRefresh(input.handles === true)
      }
      if (input.action==='submitReaderJob')return immediate(()=>submitReaderJob(db,instanceId,input,validVideo,failureMessages,(video,runId,kind)=>{
        const prior = db.prepare(`SELECT v.post_id, p.body_rich_json AS body, p.context_only, cs.source_key,
            (${ownsVideo} AND COALESCE(v.channel_id,y.channel_id,y.identifier)=?) AS sameSource
          FROM youtube_videos v JOIN posts p ON p.id=v.post_id JOIN crawl_sources cs ON cs.id=p.first_source_id
          LEFT JOIN youtube_sources y ON y.source_id=p.first_source_id
          WHERE v.video_id=?`).get(video.channelId, video.id);
        if (prior) {
          // Keep the original post, but honor a changed playback restriction from its collector.
          if (prior.sameSource && video.preview?.madeForKids !== undefined)
            patchPlaybackFlags(Number(prior.post_id), String(prior.body), video.preview, now().toISOString(), false);
          if (kind === 'history' && prior.sameSource && (prior.context_only || prior.source_key === 'system-context-posts'))
            includeInTimeline(Number(prior.post_id), channelSource(video.channelId));
          return false;
        }
        const source = channelSource(video.channelId) ?? {
          id: Number(db.prepare("SELECT id FROM crawl_sources WHERE source_key='system-context-posts'").get()!.id),
          category: String(db.prepare("SELECT category FROM subscriptions WHERE platform='youtube' AND external_id=?").get(video.channelId)?.category??''),
        };
        return insertVideo(video, source, runId, now().toISOString(), kind === 'history' ? 'timeline' : 'search');
      }))
      if (input.action === 'submitChannelRefresh') return submitChannelRefresh(input);
      return null;
    },
  };
}
