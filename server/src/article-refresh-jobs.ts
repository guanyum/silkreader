import { articleRefreshDiagnostic } from './article-refresh-diagnostics.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ArticlePreview } from './article-preview.js';

const taskPattern = /^article-([1-9]\d{0,24})-([1-9]\d{0,24})-([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/;
export function articleRefreshTask(value: unknown) {
  const match = typeof value === 'string' ? value.match(taskPattern) : null;
  return match ? { taskId: value as string, postXId: match[1], articleId: match[2], url: `https://x.com/i/article/${match[2]}` } : null;
}
export class ArticleRefreshError extends Error {
  constructor(message: string, readonly status: 400|404|409|422|429|503 = 400) { super(message); }
}
export function isXArticleLink(input: unknown) {
  if (typeof input !== 'string') return false;
  try {
    const url=new URL(input);
    return /(^|\.)(x\.com|twitter\.com)$/.test(url.hostname) && /^\/i\/article\//.test(url.pathname);
  } catch { return false; }
}
function articleIdentity(input: unknown) {
  if (typeof input !== 'string' || input.length > 4096) throw new ArticleRefreshError('文章链接无效');
  let url: URL; try { url = new URL(input); } catch { throw new ArticleRefreshError('文章链接无效'); }
  const match = url.pathname.match(/^\/i\/article\/([1-9]\d{0,24})\/?$/);
  if (url.protocol !== 'https:' || !['x.com','www.x.com','twitter.com','www.twitter.com'].includes(url.hostname)
    || url.username || url.password || url.port || url.search || url.hash || !match) throw new ArticleRefreshError('文章链接无效');
  return { articleId: match[1], url: `https://x.com/i/article/${match[1]}` };
}

// The first subscription source wins over any earlier context snapshot.
// Search/author captures have a dedicated run. Automatic background captures
// may use the shared context run, so record the authenticated instance at insert.
export function articleOrigin(db: DatabaseSync, postXId: string) {
  const row = db.prepare(`SELECT COALESCE(s.collector_instance_id,r.collector_instance_id,
      CASE WHEN json_valid(p.body_rich_json) THEN json_extract(p.body_rich_json,'$.contextCollectorInstanceId') END) AS iid
    FROM posts p
    LEFT JOIN crawl_sources s ON s.id=p.first_source_id
    LEFT JOIN crawl_runs r ON r.id=p.first_seen_run_id
    WHERE p.x_post_id=?`).get(postXId);
  return typeof row?.iid === 'number' && Number.isSafeInteger(row.iid) && row.iid > 0 ? row.iid : undefined;
}

type Task = NonNullable<ReturnType<typeof articleRefreshTask>>;
export function createArticleRefreshJobs(options: {
  db: DatabaseSync;
  capability: (instanceId:number) => 'ready'|'offline'|'unsupported'|'unauthorized'|'disabled';
  dispatch: (task: Task,instanceId:number) => void;
  capture: (task: Task, observation: unknown) => ArticlePreview;
  preview: (task: Task) => ArticlePreview;
}) {
  const db = options.db;
  function runFor(taskId: unknown) {
    const task = articleRefreshTask(taskId);
    if (!task) throw new ArticleRefreshError('文章任务无效');
    const run = db.prepare("SELECT id,status,collector_instance_id AS instanceId,collector_owner_id AS ownerId FROM crawl_runs WHERE run_key=? AND trigger_type='on_demand_article'").get(task.taskId) as { id:number;status:string;instanceId:number;ownerId:string }|undefined;
    if (!run) throw new ArticleRefreshError('文章任务不存在',404);
    return { task, run };
  }
  function status(taskId: unknown) {
    const { task, run } = runFor(taskId);
    if (run.status === 'success') return { status:'ready', taskId:task.taskId, preview:options.preview(task) };
    if (run.status === 'failed') {
      const event = db.prepare('SELECT message FROM crawl_events WHERE run_id=? ORDER BY id DESC LIMIT 1').get(run.id) as {message:string}|undefined;
      return {status:'failed',taskId:task.taskId,error:event?.message || '文章重新采集失败，现有内容已保留'};
    }
    const job = db.prepare('SELECT status FROM post_fetch_jobs WHERE x_post_id=? AND run_id=?').get(task.postXId,run.id) as {status:string}|undefined;
    if (!job || !['queued','fetching'].includes(job.status)) return {status:'failed',taskId:task.taskId,error:'文章任务已失效，请重试'};
    if (!checkOrigin(task,run)) return {status:'failed',taskId:task.taskId,error:'原帖采集归属已变更，请重新发起重抓'};
    const capability = options.capability(run.instanceId);
    if (capability === 'unauthorized' || capability === 'disabled') return {status:'failed',taskId:task.taskId,error:'原采集器已停用或未授权，请恢复后重试'};
    if (capability === 'unsupported') return {status:'failed',taskId:task.taskId,error:'当前 Collector 不支持文章重抓，请升级后重试'};
    return {status:capability==='offline'?'waiting_collector':job.status,taskId:task.taskId};
  }
  function pending(taskId: unknown, postXId: unknown, articleId: unknown, ownerId?:unknown) {
    const value=runFor(taskId);
    const job=db.prepare('SELECT status FROM post_fetch_jobs WHERE x_post_id=? AND run_id=?').get(value.task.postXId,value.run.id) as {status:string}|undefined;
    if((ownerId!==undefined&&value.run.ownerId!==ownerId)||value.task.postXId!==postXId||value.task.articleId!==articleId||value.run.status!=='running'||!job||!['queued','fetching'].includes(job.status)) throw new ArticleRefreshError('文章任务身份不匹配或已经结束',409);
    return value;
  }
  function checkOrigin(task: Task, run: ReturnType<typeof runFor>['run']) {
    if (articleOrigin(db,task.postXId) === run.instanceId) return true;
    finish(task.taskId,task.postXId,task.articleId,'原帖采集归属已变更，请重新发起重抓');
    return false;
  }
  function finish(taskId: unknown, postXId: unknown, articleId: unknown, error?: string, diagnostic?: unknown, api=false) {
    const {run,task}=pending(taskId,postXId,articleId);const stamp=new Date().toISOString();
    db.exec('SAVEPOINT article_refresh_finish');
    try {
    db.prepare('UPDATE crawl_runs SET status=?,finished_at=? WHERE id=?').run(error?'failed':'success',stamp,run.id);
    db.prepare('UPDATE crawl_run_sources SET status=?,finished_at=? WHERE run_id=?').run(error?'failed':'success',stamp,run.id);
    db.prepare('UPDATE post_fetch_jobs SET status=?,updated_at=?,last_error=? WHERE x_post_id=? AND run_id=?').run(error?'failed':'success',stamp,error||null,task.postXId,run.id);
    if(error) {
      const detail={timestamp:stamp,runId:run.id,taskId:task.taskId,postXId:task.postXId,articleId:task.articleId,diagnostic:articleRefreshDiagnostic(diagnostic)};
      const stage=api?'collector':detail.diagnostic.stage==='capture_validate'?'extract':['capture_upload','failure_upload'].includes(detail.diagnostic.stage)?'ingest':'browser';
      db.prepare("INSERT INTO crawl_events(run_id,occurred_at,severity,stage,error_code,message,technical_detail,retryable,retry_attempt) VALUES(?,?,'warning',?,'ARTICLE_REFRESH_FAILED',?,?,1,0)").run(run.id,stamp,stage,error,JSON.stringify(detail));
    }
      db.exec('RELEASE article_refresh_finish');
      if(error){try{console.error('silk_article_refresh',JSON.stringify({timestamp:stamp,runId:run.id,taskId:task.taskId,diagnostic:articleRefreshDiagnostic(diagnostic)}));}catch{}}
    } catch(error){db.exec('ROLLBACK TO article_refresh_finish; RELEASE article_refresh_finish');throw error;}
  }
  return {
    status,
    canDispatch(task: Task, instanceId:number) {
      const {run} = runFor(task.taskId);
      return run.status==='running' && run.instanceId===instanceId && checkOrigin(task,run);
    },
    request(input:unknown, postXId:unknown, requestedInstance?:unknown) {
      const identity=articleIdentity(input);
      if(typeof postXId!=='string'||!/^[1-9]\d{0,24}$/.test(postXId)) throw new ArticleRefreshError('原帖标识无效');
      const post=db.prepare('SELECT source_url,body_rich_json FROM posts WHERE x_post_id=?').get(postXId) as {source_url:string;body_rich_json:string}|undefined;
      let linked=false;
      try { const source=new URL(post!.source_url); const links=JSON.parse(post!.body_rich_json).links;
        const ids=new Set((Array.isArray(links)?links:[]).flatMap((link:{url?:unknown})=>{try{return [articleIdentity(link.url).articleId]}catch{return []}}));
        linked=source.protocol==='https:'&&!source.username&&!source.password&&['x.com','www.x.com','twitter.com','www.twitter.com'].includes(source.hostname)&&source.pathname.endsWith(`/status/${postXId}`)&&ids.size===1&&ids.has(identity.articleId);
      }catch{}
      if(!linked)throw new ArticleRefreshError('原帖与文章链接不匹配',422);
      const instanceId = articleOrigin(db,postXId);
      if (!instanceId) throw new ArticleRefreshError('无法确认原帖的采集实例，不能代抓文章',409);
      if (requestedInstance != null && requestedInstance !== instanceId)
        throw new ArticleRefreshError('文章只能由原帖的采集实例重抓',409);
      const capability = options.capability(instanceId);
      if (capability==='offline') throw new ArticleRefreshError('原采集器离线，请上线后重试',503);
      if (capability==='disabled') throw new ArticleRefreshError('原采集器已停用，请启用后重试',503);
      if (capability==='unauthorized') throw new ArticleRefreshError('原采集器的 X 账号未授权，请重新授权后重试',503);
      if (capability==='unsupported') throw new ArticleRefreshError('原采集器不支持文章重抓，请升级后重试',503);
      const existing=db.prepare('SELECT j.status,r.run_key FROM post_fetch_jobs j LEFT JOIN crawl_runs r ON r.id=j.run_id WHERE j.x_post_id=?').get(postXId) as {status:string;run_key:string|null}|undefined;
      if(existing&&['queued','fetching'].includes(existing.status)){
        const task=articleRefreshTask(existing.run_key);
        if(!task || task.articleId!==identity.articleId)throw new ArticleRefreshError('该原帖已有抓取任务，请完成后再试',409);
        if(checkOrigin(task,runFor(task.taskId).run)) return status(task.taskId);
      }
      if(Number((db.prepare("SELECT count(*) n FROM post_fetch_jobs WHERE status IN ('queued','fetching') AND COALESCE(collector_instance_id,1)=?").get(instanceId) as {n:number}).n)>=100)throw new ArticleRefreshError('采集队列已满，请稍后重试',429);
      const source=db.prepare("SELECT id FROM crawl_sources WHERE source_key='system-context-posts'").get() as {id:number};
      const taskId=`article-${postXId}-${identity.articleId}-${randomUUID()}`,stamp=new Date().toISOString();
      db.exec('SAVEPOINT article_refresh_request');
      try {
        const run=db.prepare("INSERT INTO crawl_runs(run_key,collector_owner_id,settings_revision,trigger_type,started_at,status,extractor_version,filter_version,created_at) VALUES(?,'article-refresh',0,'on_demand_article',?,'running','collector-v3-json','article-source-only',?)").run(taskId,stamp,stamp);
        db.prepare("INSERT INTO crawl_run_sources(run_id,source_id,status,screen_limit,created_at) VALUES(?,?,'queued',7,?)").run(run.lastInsertRowid,source.id,stamp);
        db.prepare("INSERT INTO post_fetch_jobs(x_post_id,status,requested_at,updated_at,run_id,force_overwrite) VALUES(?,'queued',?,?,?,0) ON CONFLICT(x_post_id) DO UPDATE SET status='queued',requested_at=excluded.requested_at,updated_at=excluded.updated_at,run_id=excluded.run_id,force_overwrite=0,last_error=NULL").run(postXId,stamp,stamp,run.lastInsertRowid);
        db.prepare('UPDATE crawl_runs SET collector_instance_id=? WHERE id=?').run(instanceId,run.lastInsertRowid)
        db.prepare('UPDATE post_fetch_jobs SET collector_instance_id=? WHERE run_id=?').run(instanceId,run.lastInsertRowid)
        db.exec('RELEASE article_refresh_request');
      }catch(error){db.exec('ROLLBACK TO article_refresh_request; RELEASE article_refresh_request');throw error;}
      if(options.capability(instanceId)==='ready')options.dispatch(articleRefreshTask(taskId)!,instanceId);
      return status(taskId);
    },
    ack(input:Record<string,unknown>) {
      const {run,task}=pending(input.taskId,input.postXId,input.articleId,input.ownerId);const stamp=new Date().toISOString();
      db.prepare("UPDATE post_fetch_jobs SET status='fetching',updated_at=? WHERE x_post_id=? AND run_id=?").run(stamp,task.postXId,run.id);
      db.prepare("UPDATE crawl_run_sources SET status='running',started_at=COALESCE(started_at,?) WHERE run_id=?").run(stamp,run.id);
      return {accepted:true};
    },
    capture(input:Record<string,unknown>) {
      const {task,run}=pending(input.taskId,input.postXId,input.articleId,input.ownerId);
      if (!checkOrigin(task,run)) throw new ArticleRefreshError('原帖采集归属已变更',409);
      try { const preview=options.capture(task,input.observation);finish(task.taskId,task.postXId,task.articleId);return {status:'ready',taskId:task.taskId,preview}; }
      catch (error) { finish(task.taskId,task.postXId,task.articleId,'未收到可验证的文章全文，现有内容已保留',{stage:'capture_validate',reason:'capture_rejected',errorType:error instanceof Error?error.name:'unknown'});return status(task.taskId); }
    },
    fail(input:Record<string,unknown>, api=false) {
      pending(input.taskId,input.postXId,input.articleId,input.ownerId);
      const code=articleRefreshDiagnostic(input.diagnostic).httpStatus;
      const reason=api && code ? new Map([
        [401,'原采集器的 X 账号授权已失效'],[403,'X API 无权读取此文章'],[404,'X API 未找到原帖'],
        [422,'X API 未返回可验证的文章全文'],[429,'X API 请求受限，请稍后重试'],
      ]).get(code) : undefined;
      finish(input.taskId,input.postXId,input.articleId,(reason || '文章采集失败')+'，现有内容已保留',input.diagnostic,api);
      return {status:'failed'};
    },
  };
}
