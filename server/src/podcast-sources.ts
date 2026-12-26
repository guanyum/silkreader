import { mediaTypes } from '../shared/reader-content-filter.ts';
import { syncPostContent } from './reader-content-state.js';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { sourceFallback } from './post-categories.js';
import { Hono } from 'hono';
import { maxPodcastNotesHtml, parsePodcast, podcastImageUrl, podcastIdPattern, podcastMinimumScore, podcastPrefix, type PodcastEpisode } from '../shared/xiaoyuzhou.js';
import { parsePodcastNotes } from './podcast-notes.js';

type Options = {
  db: DatabaseSync;
  immediate<T>(operation: () => T): T;
  instanceId?: number;
  provisioned?: boolean;
  historyAvailable?(): boolean;
  token?: string;
  otherTokens: (string | undefined)[];
  categories(): string[];
  modelConfigured(): boolean;
  now?: () => Date;
};
type Show = {
  id: number;
  pid: string;
  name: string;
  avatarUrl: string | null;
  manual: number;
  account: number;
  enabled: number;
  category: string;
  since: string;
  watermark: string | null;
  revision: number;
  refreshId: string | null;
  refreshStatus: string | null;
  refreshCount: number;
  lastError: string | null;
  lastCheckAt: string | null;
  url: string;
};
const columns = `s.id,y.pid,COALESCE(y.name,s.name) AS name,y.avatar_url AS avatarUrl,s.source_url AS url,COALESCE(y.category,'') AS category,s.enabled,y.manual,y.account,y.since,y.watermark,y.revision,
  y.checked_at AS lastCheckAt,y.error AS lastError,y.refresh_id AS refreshId,y.refresh_status AS refreshStatus,y.refresh_count AS refreshCount`;

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && podcastIdPattern.test(v);
const iso = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v));
const https = (v: unknown) => {
  try {
    const u = new URL(String(v));
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
};
const errorMessages: Record<string, string> = {
  unavailable: '小宇宙暂时无法读取',
  limit: '更新未读完，已保留上次进度',
  reauth: '账号需要重新扫码',
  auth: '需要账号连接才能继续翻页',
};
function episode(value: unknown, pid: string): value is PodcastEpisode {
  return (
    object(value) &&
    id(value.eid) &&
    value.pid === pid &&
    typeof value.title === 'string' &&
    !!value.title.trim() &&
    value.title.length <= 1000 &&
    typeof value.podcastName === 'string' &&
    value.podcastName.length <= 300 &&
    typeof value.description === 'string' &&
    value.description.length <= 24000 &&
    (value.notesHtml === undefined || (typeof value.notesHtml === 'string' && value.notesHtml.length <= maxPodcastNotesHtml)) &&
    iso(value.publishedAt) &&
    Number.isFinite(value.duration) &&
    Number(value.duration) >= 0 &&
    (value.coverUrl === null || https(value.coverUrl)) &&
    (value.playback === 'unavailable'
      ? value.audioUrl === null
      : (value.playback === 'free' || value.playback === 'trial') && https(value.audioUrl))
  );
}
export function createPodcastSources(options: Options) {
  const { db, immediate } = options;
  const instanceId = options.instanceId ?? 3;
  if (!Number.isSafeInteger(instanceId) || instanceId <= 0) throw Error('采集器编号无效');
  const from = `FROM podcast_sources y JOIN crawl_sources s ON s.id=y.source_id AND s.collector_instance_id=${instanceId}`;
  const accountKey = 'podcast_account_status' + (instanceId === 3 ? '' : ':' + instanceId);
  const now = () => (options.now?.() ?? new Date()).toISOString();
  const router = new Hono();
  const legacyConfigured =
    !!options.token && /^[\w.~-]{32,}$/.test(options.token) && !options.otherTokens.includes(options.token);
  const hash = (s: string) => createHash('sha256').update(s).digest();
  const secret = legacyConfigured ? hash('Bearer ' + options.token) : null;
  const configured = options.provisioned ?? legacyConfigured;
  const find = (key: string | number) =>
    db.prepare(`SELECT ${columns} ${from} WHERE ${typeof key === 'number' ? 's.id' : 'y.pid'}=?`).get(key) as
      | Show
      | undefined;
  const active = (s: Show) => !!(s.manual || s.account);
  const shows = () =>
    db.prepare(`SELECT ${columns} ${from} WHERE s.deleted_at IS NULL AND (y.manual=1 OR y.account=1) ORDER BY s.name,s.id`).all() as Show[];
  function avatarPath(s: Pick<Show, 'id' | 'avatarUrl'>) {
    const url = podcastImageUrl(s.avatarUrl);
    return url ? `/api/podcast-sources/${s.id}/avatar?v=${hash(url).toString('hex').slice(0, 16)}` : null;
  }
  function wire(s: Show) {
    const titles = db
      .prepare(
        'SELECT title FROM podcast_episodes WHERE source_id=? ORDER BY published_at DESC,post_id DESC LIMIT 3',
      )
      .all(s.id)
      .map((x) => x.title);
    return {
      id: s.id,
      pid: s.pid,
      name: s.name,
      avatarUrl: avatarPath(s),
      category: s.category,
      url: s.url,
      manual: !!s.manual,
      account: !!s.account,
      enabled: !!s.enabled,
      lastError: s.lastError,
      lastCheckAt: s.lastCheckAt,
      titles,
    };
  }
  function status(s: Show) {
    return {
      status: s.refreshStatus ?? 'idle',
      insertedCount: s.refreshCount,
      error: s.refreshStatus === 'failed' ? s.lastError : null,
    };
  }
  function updateAvatar(sourceId: number, avatarUrl: string | null) {
    if (!avatarUrl) return;
    const changed = db.prepare('UPDATE subscriptions SET avatar_url=? WHERE id=(SELECT subscription_id FROM crawl_sources WHERE id=?) AND avatar_url IS NOT ?')
      .run(avatarUrl, sourceId, avatarUrl);
    if (changed.changes) db.prepare(`UPDATE posts SET author_avatar_url=? WHERE id IN
      (SELECT post_id FROM podcast_episodes WHERE source_id=?) AND author_avatar_url IS NOT ?`)
      .run(avatarUrl, sourceId, avatarUrl);
  }
  function subscribe(pid: string, name: string, kind: 'manual' | 'account', category = '', keepCategory = false) {
    const s = find(pid), stamp = now();
    const sub=db.prepare(`INSERT INTO subscriptions(platform,external_id,name,category,created_at,updated_at)
      VALUES('xyz',?,?,?,?,?) ON CONFLICT(platform,external_id) DO UPDATE SET
        name=coalesce(excluded.name,name),category=CASE WHEN ? THEN excluded.category ELSE category END,
        updated_at=excluded.updated_at RETURNING id`)
      .get(pid,name||null,category.trim()||null,stamp,stamp,Number(kind==='manual' && !keepCategory))!;
    if (s) {
      if (!active(s)) {
        db.prepare('UPDATE crawl_sources SET enabled_at=?,source_version=source_version+1 WHERE id=?').run(stamp,s.id);
        db.prepare('UPDATE crawl_progress SET committed_published_at=NULL,last_error=NULL WHERE source_id=?').run(s.id);
      }
      if (!s[kind]) db.prepare(`UPDATE crawl_sources SET ${kind==='manual'?'manual':'from_account'}=1 WHERE id=?`).run(s.id);
      if (name && name !== s.name) db.prepare('UPDATE crawl_sources SET name=? WHERE id=?').run(name, s.id);
      return s.id;
    }
    const key = instanceId === 3 ? 'xyz:' + pid : 'xyz:' + instanceId + ':' + pid;
    const res = db.prepare(`INSERT INTO crawl_sources(collector_instance_id,source_key,kind,name,source_url,x_list_id,enabled,
        subscription_id,manual,from_account,enabled_at,created_at,updated_at)
      VALUES(? ,?,'xiaoyuzhou_podcast',?,?,?,1,?,?,?,?,?,?)`)
      .run(instanceId,key, name || pid, 'https://www.xiaoyuzhoufm.com/podcast/' + pid, key, sub.id,
        Number(kind==='manual'),Number(kind==='account'),stamp,stamp,stamp);
    const sourceId = Number(res.lastInsertRowid);
    db.prepare('INSERT INTO crawl_progress(source_id,updated_at) VALUES(?,?)').run(sourceId,stamp);
    return sourceId;
  }
  function invalidate(sourceId: number) {
    db.prepare("UPDATE podcast_history_jobs SET status='failed',deadline=0,error='节目已暂停或移除' WHERE source_id=? AND deadline>0").run(sourceId);
    db.prepare('UPDATE crawl_sources SET source_version=source_version+1 WHERE id=?').run(sourceId);
    db.prepare(
      `UPDATE crawl_progress SET refresh_status=CASE WHEN refresh_status='queued' THEN 'failed' ELSE refresh_status END,
      refresh_id=NULL WHERE source_id=?`,
    ).run(sourceId);
  }
  function accountState() {
    const row = db.prepare('SELECT value_json FROM app_settings WHERE key=?').get(accountKey);
    return row ? JSON.parse(String(row.value_json)) : { connected: false, count: 0 };
  }
  function setAccount(value: object) {
    db.prepare(
      "INSERT INTO app_settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at",
    ).run(accountKey,JSON.stringify(value), now());
  }
  type Login = {
    id: string;
    expires: number;
    status: 'waiting' | 'ready' | 'success' | 'failed';
    image: string | null;
  };
  let login: Login | null = null;
  function currentLogin() {
    if (login && login.expires <= Date.now()) login = null;
    return login;
  }
  router.get('/', (c) => c.json({ configured, account: accountState(), sources: shows().map(wire) }));
  router.post('/login', (c) => {
    if (!configured) return c.json({ error: '小宇宙 Collector 未配置' }, 503);
    if (!currentLogin() || login?.status === 'failed' || login?.status === 'success')
      login = { id: randomUUID(), status: 'waiting', expires: Date.now() + 120000, image: null };
    c.header('Cache-Control', 'no-store');
    return c.json({ id: login!.id });
  });
  router.get('/login/:id', (c) => {
    c.header('Cache-Control', 'no-store');
    const t = currentLogin();
    return t?.id === c.req.param('id')
      ? c.json({ status: t.status, image: t.image })
      : c.json({ status: 'expired' }, 410);
  });
  function changeEnabled(id: number, enabled: number) {
    invalidate(id);
    db.prepare('UPDATE crawl_sources SET enabled=?,updated_at=? WHERE id=?').run(enabled, now(), id);
    if (enabled) {
      db.prepare('UPDATE crawl_sources SET enabled_at=? WHERE id=?').run(now(), id);
      db.prepare('UPDATE crawl_progress SET committed_published_at=NULL,last_error=NULL WHERE source_id=?').run(id);
    }
  }
  router.post('/', async (c) => {
    const data: unknown = await c.req.json().catch(() => null);
    const pid = object(data) ? parsePodcast(data.channel) : null;
    const cat = object(data) ? (typeof data.category==='string' ? data.category.trim() : data.category ?? '') : '';
    if (!configured) return c.json({ error: '小宇宙 Collector 未配置' }, 503);
    if (!pid || typeof cat !== 'string' || (cat && !options.categories().includes(cat)))
      return c.json({ error: '节目链接或分类无效' }, 400);
    const author = object(data) && data.fromAuthor === true ? data : undefined;
    return immediate(() => {
      const existing = find(pid);
      const pausedId = existing && active(existing) && !existing.enabled ? existing.id : undefined;
      if (author && author.resumeSourceId !== pausedId)
        return c.json({ error: '节目采集状态已变化，请刷新后重试' }, 409);
      if (existing?.manual && (!author || !pausedId)) return c.json({ error: '已经手动添加该节目' }, 409);
      const id = existing?.manual ? existing.id : subscribe(pid, '', 'manual', cat, !!author);
      if (author && existing && !existing.enabled) changeEnabled(id, 1);
      return c.json(wire(find(id)!), existing?.manual ? 200 : 201);
    });
  });
  router.patch('/:id', async (c) => {
    const data: unknown = await c.req.json().catch(() => null);
    const s = find(Number(c.req.param('id')));
    if (!s || !active(s)) return c.json({ error: '节目不存在' }, 404);
    if (!object(data)) return c.json({ error: '设置无效' }, 400);
    const category=typeof data.category==='string' ? data.category.trim() : data.category;
    if (
      (typeof category === 'string'||category===null) &&
      !('enabled' in data) &&
      (!category || options.categories().includes(category))
    ) {
      db.prepare('UPDATE subscriptions SET category=?,updated_at=? WHERE id=(SELECT subscription_id FROM crawl_sources WHERE id=?)').run(category||null, now(), s.id);
    } else if (typeof data.enabled === 'boolean' && !('category' in data)) {
      const enabled = Number(data.enabled);
      if (s.enabled !== enabled) immediate(() => changeEnabled(s.id, enabled));
    } else return c.json({ error: '设置无效' }, 400);
    return c.json({ ok: true });
  });
  router.delete('/:id', (c) => {
    const s = find(Number(c.req.param('id')));
    if (!s?.manual) return c.json({ error: '手动订阅不存在' }, 404);
    immediate(() => {
      db.prepare('UPDATE crawl_sources SET manual=0 WHERE id=?').run(s.id);
      if (!s.account) invalidate(s.id);
    });
    return c.json({ ok: true });
  });
  // History is reader-initiated and must never advance the scheduled watermark
  // or replace the completion state of a recent-episodes refresh.
  const historyJob = (sourceId: number) => db.prepare(
    `SELECT job_id AS id, before_id AS beforeId, before_time AS beforeTime, status, deadline,
      observed_count AS observedCount, has_more AS hasMore, error FROM podcast_history_jobs WHERE source_id=?`,
  ).get(sourceId) as {
    id: string; beforeId: number; beforeTime: string; status: string; deadline: number;
    observedCount: number; hasMore: number; error: string | null;
  } | undefined;
  router.post('/channel/:pid/history', async (c) => {
    const data: unknown = await c.req.json().catch(() => null);
    const s = find(c.req.param('pid'));
    if (!s?.enabled || !active(s) || !configured || !options.historyAvailable?.() || !accountState().connected)
      return c.json({ error: '当前节目暂不支持补抓，请检查采集器和小宇宙账号' }, 409);
    if (!object(data) || typeof data.beforeId !== 'number' || !Number.isSafeInteger(data.beforeId))
      return c.json({ error: '缺少节目列表末条' }, 400);
    const before = db.prepare(`SELECT e.published_at FROM podcast_episodes e JOIN podcast_sources y
      ON y.source_id=e.source_id WHERE e.post_id=? AND y.pid=?`).get(data.beforeId, s.pid)?.published_at;
    if (!iso(before)) return c.json({ error: '末条单集不属于该节目' }, 400);
    if (s.refreshStatus === 'queued') return c.json({ error: '节目正在刷新，请稍后再试' }, 409);
    const job = historyJob(s.id);
    if (job && job.deadline > Date.now())
      return job.beforeId === data.beforeId ? c.json({ id: job.id }) : c.json({ error: '正在补抓更早内容' }, 409);
    const jobId = randomUUID();
    db.prepare(`INSERT OR REPLACE INTO podcast_history_jobs(source_id,job_id,revision,before_id,before_time,status,deadline)
      VALUES(?,?,?,?,?,'queued',?)`).run(s.id, jobId, s.revision, data.beforeId, before, Date.now() + 120000);
    return c.json({ id: jobId });
  });
  router.get('/channel/:pid/history', (c) => {
    c.header('Cache-Control', 'no-store');
    const s = find(c.req.param('pid'));
    const job = s && historyJob(s.id);
    if (!job || job.id !== c.req.query('jobId')) return c.json({ error: '补抓任务已变化，请重试' }, 404);
    if (job.deadline && job.deadline <= Date.now()) return c.json({ status: 'failed', error: '补抓超时，请重试' });
    return c.json({ status: job.status, observedCount: job.observedCount, hasMore: job.hasMore, error: job.error });
  });
  router.get('/channel/:pid', (c) => {
    const s = find(c.req.param('pid'));
    return s
      ? c.json({ id: s.id, collectorInstanceId: instanceId, name: s.name, category: s.category, blocked: !s.enabled, manageable: active(s), refresh: status(s) })
      : c.notFound();
  });
  router.get('/channel/:pid/refresh', (c) => {
    const s = find(c.req.param('pid'));
    return s ? c.json(status(s)) : c.notFound();
  });
  router.post('/channel/:pid/refresh', (c) => {
    const s = find(c.req.param('pid'));
    if (!s || !active(s) || !s.enabled || !configured) return c.json({ error: '节目已暂停或采集未启用' }, 409);
    if ((historyJob(s.id)?.deadline ?? 0) > Date.now()) return c.json({ error: '正在补抓更早内容' }, 409);
    if (s.refreshStatus !== 'queued')
      db.prepare(
        "UPDATE crawl_progress SET refresh_id=?,refresh_status='queued',refresh_count=0 WHERE source_id=?",
      ).run(randomUUID(), s.id);
    return c.json(status(find(s.id)!));
  });
  function store(s: Show, ep: PodcastEpisode, runId: number, mode: 'scheduled' | 'refresh' | 'history', stamp: string, initialCategory: string) {
    const key = podcastPrefix + ep.eid;
    const notes = parsePodcastNotes(ep.notesHtml);
    const body = JSON.stringify({
      text: [ep.title, ep.description].filter(Boolean).join('\n\n'),
      podcast: {
        pid: s.pid,
        title: ep.title,
        audioUrl: ep.audioUrl,
        playback: ep.playback,
        duration: ep.duration,
        coverUrl: ep.coverUrl,
        notes: notes ?? undefined,
      },
    });
    const lang = null; // Let the existing model identify the language of mixed-language show notes.
    const row = db
      .prepare(
        `INSERT INTO posts(platform,media_type,x_post_id,first_seen_run_id,first_source_id,source_ids_json,author_name,author_handle,author_avatar_url,body_rich_json,raw_capture_json,
      source_url,published_at,collected_at,category,quality_score,score_pending,score_policy_version,status,extractor_version,filter_version,media_download_status,source_language,context_only,created_at,updated_at)
      VALUES('xyz',${mediaTypes.audio},?,?,?,?,?,?,?,?,'{}',?,?,?,?,?,1,1,'accepted','xiaoyuzhou-v1','podcast-v1','none',?,0,?,?)
      ON CONFLICT(x_post_id) DO NOTHING`,
      )
      .run(
        key,
        runId,
        s.id,
        JSON.stringify([s.id]),
        ep.podcastName || s.name,
        podcastPrefix + s.pid,
        s.avatarUrl,
        body,
        'https://www.xiaoyuzhoufm.com/episode/' + ep.eid,
        ep.publishedAt,
        stamp,
        initialCategory,
        podcastMinimumScore,
        lang,
        stamp,
        stamp,
      );
    if (row.changes) {
      syncPostContent(db, row.lastInsertRowid);
      db.prepare(
        'INSERT INTO podcast_episodes(post_id,source_id,eid,fixed_category,title,published_at) VALUES(?,?,?,0,?,?)',
      ).run(row.lastInsertRowid, s.id, ep.eid, ep.title, ep.publishedAt);
    } else if (mode === 'history') {
      // A stale page may contain an episode imported by an older, show-only build.
      // Keep the existing metadata and reading state even if the page is replayed.
      db.prepare('UPDATE posts SET context_only=0 WHERE x_post_id=? AND first_source_id=? AND context_only=1')
        .run(key, s.id);
    } else {
      const updated = db.prepare(
        `UPDATE posts SET body_rich_json=json_set(body_rich_json,'$.podcast',
        json_patch(COALESCE(json_extract(body_rich_json,'$.podcast'),'{}'),json_remove(json_extract(?,'$.podcast'),'$.notes'))),
        context_only=0 WHERE x_post_id=? AND first_source_id=? RETURNING id`,
      ).get(body, key, s.id) as { id: number } | undefined;
      if (updated) {
        syncPostContent(db, updated.id);
        if (mode === 'refresh') db.prepare("UPDATE podcast_episodes SET notes_due_at='' WHERE post_id=?").run(updated.id);
      }
    }
    return Number(row.changes);
  }
  function machine(raw: unknown): object | null {
    if (!object(raw)) return null;
    if (raw.action === 'notesPlan') {
      return { episodes: db.prepare(`SELECT e.eid,y.pid FROM podcast_episodes e
        JOIN podcast_sources y ON y.source_id=e.source_id JOIN crawl_sources s ON s.id=y.source_id
        WHERE s.collector_instance_id=${instanceId} AND e.notes_due_at<=? AND s.enabled=1 AND (y.manual=1 OR y.account=1)
        ORDER BY e.notes_due_at,e.post_id DESC LIMIT 12`).all(now()) };
    }
    if (raw.action === 'episodeNotes') {
      const {eid,pid,notesHtml,retry}=raw;
      if (!id(eid) || !id(pid) || (retry !== true && (typeof notesHtml !== 'string' || notesHtml.length > maxPodcastNotesHtml))) return null;
      return immediate(() => {
        const show = find(pid);
        if (!show?.enabled || !active(show)) return { stale: true };
        const episode = db.prepare('SELECT post_id FROM podcast_episodes WHERE eid=? AND source_id=? AND notes_due_at<=?')
          .get(eid,show.id,now());
        if (!episode) return { stale: true };
        const due = retry === true ? new Date(Date.parse(now())+30*60_000).toISOString() : null;
        db.prepare('UPDATE podcast_episodes SET notes_due_at=? WHERE post_id=?').run(due,episode.post_id);
        const notes = typeof notesHtml === 'string' && retry !== true ? parsePodcastNotes(notesHtml) : null;
        if (notes) db.prepare(`UPDATE posts SET body_rich_json=json_set(body_rich_json,'$.podcast.notes',json(?))
          WHERE id=?`).run(JSON.stringify(notes),episode.post_id);
        return { ok: true };
      });
    }
    if (raw.action === 'plan') {
      const refresh = raw.manualOnly === true ? " AND y.refresh_status='queued'" : '';
      return {
        sources: db
          .prepare(
            `SELECT ${columns} ${from} WHERE s.enabled=1 AND (y.manual=1 OR y.account=1)${refresh} ORDER BY s.id`,
          )
          .all(),
      };
    }
    if (raw.action === 'loginPlan') {
      const t = currentLogin();
      if (t?.status === 'ready' || t?.status === 'waiting') return { id: t.id };
      if (raw.historyV1 === true && accountState().connected) {
        const history = db.prepare(`SELECT h.job_id AS id, h.revision, h.before_time AS beforeTime, h.deadline, y.pid
          FROM podcast_history_jobs h JOIN podcast_sources y ON y.source_id=h.source_id
          JOIN crawl_sources s ON s.id=h.source_id
          WHERE h.status='queued' AND h.deadline>? AND h.revision=y.revision AND s.collector_instance_id=?
            AND s.enabled=1 AND s.deleted_at IS NULL AND (y.manual=1 OR y.account=1)
          ORDER BY h.deadline LIMIT 1`).get(Date.now(), instanceId);
        if (history) {
          db.prepare("UPDATE podcast_history_jobs SET status='fetching' WHERE job_id=?").run(history.id);
          return { id: null, history };
        }
      }
      return { id: null };
    }
    if (raw.action === 'loginUpdate') {
      const t = currentLogin();
      if (!t || t.id !== raw.id) return { stale: true };
      if (
        raw.status === 'ready' &&
        typeof raw.image === 'string' &&
        /^data:image\/png;base64,[a-zA-Z0-9+/=]{20,500000}$/.test(raw.image)
      ) {
        t.image = raw.image;
        t.status = 'ready';
      } else if (raw.status === 'success' || raw.status === 'failed') {
        t.image = null;
        t.status = raw.status;
        if (raw.status === 'success')
          setAccount({ ...accountState(), connected: true, failed: false, status: 'syncing' });
      } else return null;
      return { ok: true };
    }
    if (raw.action === 'account') {
      if (raw.status === 'unavailable' || raw.status === 'reauth' || raw.status === 'disconnected') {
        setAccount({
          ...accountState(),
          connected: raw.status === 'unavailable' && accountState().connected,
          failed: raw.status !== 'disconnected',
          status: raw.status,
        });
        return { ok: true };
      }
      if (raw.status !== 'success' || !Array.isArray(raw.shows) || raw.shows.length > 20000) return null;
      const entries = new Map<string, { name: string; avatarUrl: string | null }>();
      for (const r of raw.shows) {
        if (!object(r) || !id(r.pid) || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 300)
          return null;
        entries.set(r.pid, { name: r.name, avatarUrl: podcastImageUrl(r.avatarUrl) });
      }
      return immediate(() => {
        for (const [pid, { name, avatarUrl }] of entries) updateAvatar(subscribe(pid, name, 'account'), avatarUrl);
        for (const s of shows())
          if (s.account && !entries.has(s.pid)) {
            db.prepare('UPDATE crawl_sources SET from_account=0 WHERE id=?').run(s.id);
            if (!s.manual) invalidate(s.id);
          }
        setAccount({ connected: true, failed: false, count: entries.size, status: 'success' });
        return { ok: true };
      });
    }
    const history = raw.action === 'episodeHistory';
    if ((!history && raw.action !== 'episodes') || !id(raw.pid)) return null;
    const s = find(raw.pid);
    if (!s || !s.enabled || !active(s) || s.revision !== raw.revision) return { stale: true };
    const job = history ? historyJob(s.id) : undefined;
    if (history && (!job || job.id !== raw.historyId || job.status !== 'fetching' || job.deadline <= Date.now()))
      return { stale: true };
    const manual = history || raw.refreshId != null;
    if (!history && manual && (raw.refreshId !== s.refreshId || s.refreshStatus !== 'queued')) return { stale: true };
    if (!manual && raw.previous !== s.watermark) return { stale: true };
    if (typeof raw.error === 'string') {
      if (!Object.hasOwn(errorMessages, raw.error)) return null;
      if (history) {
        if (raw.error === 'reauth') setAccount({ ...accountState(), connected: false, failed: true, status: 'reauth' });
        db.prepare("UPDATE podcast_history_jobs SET status='failed',deadline=0,error=? WHERE source_id=?")
          .run(errorMessages[raw.error], s.id);
        return { ok: true };
      }
      db.prepare(
        "UPDATE crawl_progress SET checked_at=?,last_error=?,refresh_status=CASE WHEN ? THEN 'failed' ELSE refresh_status END WHERE source_id=?",
      ).run(now(), errorMessages[raw.error], Number(manual), s.id);
      return { ok: true };
    }
    if (
      !Array.isArray(raw.items) ||
      raw.items.length > 100 ||
      !raw.items.every((x) => episode(x, s.pid)) ||
      (raw.watermark != null && !iso(raw.watermark)) ||
      (raw.name != null && (typeof raw.name !== 'string' || raw.name.length > 300))
    )
      return null;
    const items = raw.items as PodcastEpisode[],
      stamp = now(),
      name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (job && (items.length > 20 || typeof raw.hasMore !== 'boolean' ||
      items.some(e => Date.parse(e.publishedAt) >= Date.parse(job.beforeTime)))) return null;
    const partial = raw.partial === true;
    const watermark = typeof raw.watermark === 'string' ? new Date(raw.watermark).toISOString() : s.watermark;
    if (
      !manual &&
      watermark &&
      (Date.parse(watermark) > Date.parse(stamp) || (s.watermark && watermark < s.watermark))
    )
      return null;
    return immediate(() => {
      let n = 0;
      const avatarUrl = history ? null : podcastImageUrl(raw.avatarUrl);
      updateAvatar(s.id, avatarUrl);
      const show = { ...s, avatarUrl: avatarUrl ?? s.avatarUrl };
      const eligible = manual
        ? items
        : items.filter((e) => Date.parse(e.publishedAt) >= Date.parse(s.since));
      if (eligible.length) {
        const r = db
          .prepare(
            `INSERT INTO crawl_runs(collector_instance_id,run_key,trigger_type,started_at,finished_at,status,extractor_version,filter_version,created_at)
          VALUES(${instanceId},?,?,?,?,'success','xiaoyuzhou-v1','podcast-v1',?)`,
          )
          .run(randomUUID(), manual ? 'on_demand_podcast' : 'scheduled_podcast', stamp, stamp, stamp);
        const initialCategory = options.modelConfigured() ? '待分类' : sourceFallback(s.category, options.categories());
        const mode = history ? 'history' : manual ? 'refresh' : 'scheduled';
        for (const ep of eligible) n += store(show, ep, Number(r.lastInsertRowid), mode, stamp, initialCategory);
        db.prepare(
          `INSERT INTO crawl_run_sources(run_id,source_id,started_at,finished_at,status,observed_count,unique_new_count,duplicate_count,created_at)
          VALUES(?,?,?,?,'success',?,?,?,?)`,
        ).run(r.lastInsertRowid, s.id, stamp, stamp, eligible.length, n, eligible.length - n, stamp);
      }
      if (history) {
        db.prepare(`UPDATE podcast_history_jobs SET status='success',deadline=0,observed_count=?,has_more=?
          WHERE source_id=?`).run(eligible.length, Number(raw.hasMore), s.id);
        return { ok: true, inserted: n };
      }
      if (name && name !== s.name) {
        db.prepare('UPDATE subscriptions SET name=?,updated_at=? WHERE id=(SELECT subscription_id FROM crawl_sources WHERE id=?)').run(name, stamp, s.id);
        db.prepare('UPDATE crawl_sources SET name=?,updated_at=? WHERE id=?').run(name, stamp, s.id);
      }
      db.prepare(
        `UPDATE crawl_progress SET checked_at=?,last_error=NULL,committed_published_at=CASE WHEN ? THEN committed_published_at ELSE ? END,
        refresh_status=CASE WHEN ? THEN 'success' ELSE refresh_status END,refresh_count=CASE WHEN ? THEN refresh_count+? ELSE refresh_count END WHERE source_id=?`,
      ).run(stamp, Number(manual || partial), watermark, Number(manual && !partial), Number(manual), n, s.id);
      return { ok: true, inserted: n };
    });
  }
  return {
    router,
    pausedSubscriptions() {
      const rows = db.prepare(`SELECT s.id,coalesce(y.name,s.name) AS name,s.source_url AS url,y.pid,y.avatar_url AS avatarUrl ${from}
        WHERE s.deleted_at IS NULL AND s.enabled=0 AND (y.manual=1 OR y.account=1)
        ORDER BY s.name,s.id`).all() as Pick<Show, 'id' | 'name' | 'url' | 'pid' | 'avatarUrl'>[];
      return rows.map(row => ({...row, platform:'podcast', avatarUrl:avatarPath(row)}));
    },
    machine,
    avatarSourceUrl(sourceId: number) {
      const show = find(sourceId);
      return show && active(show) ? podcastImageUrl(show.avatarUrl) : null;
    },
    authorized: (value: string | undefined) => !!secret && !!value && timingSafeEqual(hash(value), secret),
  };
}
