import { randomUUID } from 'node:crypto';

export type SearchHit = {
  authorId?:string; capture?:Record<string,unknown>; xPostId: string; authorName: string; authorHandle: string; bodyText: string; publishedAt: string; quoteText: string;
};
export type Job = {
  id: string; query: string; lease: string; status: 'queued'|'running'|'succeeded'|'failed';
  deadline: number; error: string; results: SearchHit[];
};
export type SearchCollector = { leaseToken: string; keywordSearchV1?: boolean; ws: {send(data:string):void} };
export class SearchError extends Error {
  readonly status: 400|404|409|429|503;
  constructor(message:string, status: 400|404|409|429|503) { super(message); this.status=status; }
}

function clip(value:unknown, max:number) { return typeof value === 'string' ? value.slice(0,max) : ''; }
function parseHits(value:unknown) {
  if (!Array.isArray(value) || value.length>30) throw new SearchError('搜索结果格式无效',400);
  const hits = new Map<string,SearchHit>();
  for (const row of value) {
    if (!row || typeof row.xPostId!=='string' || !/^\d{1,30}$/.test(row.xPostId)) throw new SearchError('搜索结果帖子编号无效',400);
    if (hits.has(row.xPostId)) continue;
    const capture=row.capture && typeof row.capture==='object' && !Array.isArray(row.capture) && Buffer.byteLength(JSON.stringify(row.capture))<=48000 ? row.capture : undefined;
    hits.set(row.xPostId,{
      capture,
      ...(typeof row.authorId==='string' && /^[1-9]\d{0,24}$/.test(row.authorId) ? {authorId:row.authorId}:{}),
      xPostId:row.xPostId, authorName:clip(row.authorName,160), authorHandle:clip(row.authorHandle,64),
      bodyText:clip(row.bodyText,16384), publishedAt:clip(row.publishedAt,64), quoteText:clip(row.quoteText,1000),
    });
  }
  return [...hits.values()];
}

// Only dispatch and lease state are temporary. The reader persists each accepted run.
export class XSearchJobs {
  private jobs = new Map<string,Job>();
  private collector:()=>SearchCollector|undefined;
  private now:()=>number;
  private persist?: {created(job:Job):void; failed(job:Job,error:string):void; captured(job:Job,hits:SearchHit[]):void};
  constructor(collector:()=>SearchCollector|undefined, now=Date.now, persist?:XSearchJobs['persist']) { this.collector=collector;this.now=now;this.persist=persist; }
  private fail(job:Job, error:string) {
    this.persist?.failed(job,error);
    job.status='failed'; job.error=error; job.deadline=this.now()+15*60_000;
  }
  update() {
    const client=this.collector();
    const stamp=this.now();
    for (const job of this.jobs.values()) {
      if (job.status==='queued' || job.status==='running') {
        if (job.lease!==client?.leaseToken) this.fail(job,'Collector 已断开，请重新搜索');
        else if (job.deadline<=stamp) this.fail(job,'X 搜索超时，请重试');
      } else if (job.deadline<=stamp) this.jobs.delete(job.id);
    }
    if (!client?.keywordSearchV1 || [...this.jobs.values()].some(job=>job.status==='running')) return;
    const next=[...this.jobs.values()].find(job=>job.status==='queued');
    if (!next) return;
    next.status='running'; next.deadline=stamp+65_000;
    try { client.ws.send(JSON.stringify({type:'keyword.search',jobId:next.id,query:next.query})); }
    catch { this.fail(next,'无法联系 Collector，请重新搜索'); }
  }
  create(input:unknown) {
    const query=typeof input==='string'?input.trim():'';
    if (!query || query.length>100 || /[\u0000-\u001f\u007f]/u.test(query)) throw new SearchError('请输入 1 至 100 个字符的搜索词',400);
    this.update();
    const client=this.collector();
    if (!client) throw new SearchError('Collector 离线，请稍后重试',503);
    if (!client.keywordSearchV1) throw new SearchError('当前 Collector 尚未就绪或不支持 X 搜索，请检查版本',503);
    const pending=[...this.jobs.values()].filter(job=>job.status==='queued'||job.status==='running');
    const same=pending.find(job=>job.query===query);
    if(same)return same;
    if(pending.length>=4)throw new SearchError('搜索队列已满，请稍后重试',429);
    if(this.jobs.size>=24) {
      const oldest=[...this.jobs.values()].find(job=>job.status==='succeeded'||job.status==='failed');
      if(oldest)this.jobs.delete(oldest.id);
    }
    const job:Job={id:randomUUID(),query,lease:client.leaseToken,status:'queued',deadline:this.now()+4*65_000,error:'',results:[]};
    this.persist?.created(job);this.jobs.set(job.id,job);this.update();return job;
  }
  get(id:string) {
    this.update();
    const job=this.jobs.get(id);
    if (!job)throw new SearchError('搜索已过期，请重新搜索',404);
    return job;
  }
  finish(id:unknown, lease:string, input:Record<string,unknown>) {
    const job=this.get(String(id));
    if (job.lease!==lease) throw new SearchError('搜索任务连接已过期',409);
    if (job.status==='queued') throw new SearchError('搜索任务尚未下发',409);
    if (job.status!=='running') return;
    if(typeof input.error==='string' && input.error) this.fail(job,clip(input.error,180));
    else {const hits=parseHits(input.results);this.persist?.captured(job,hits);job.results=hits;job.status='succeeded';job.deadline=this.now()+15*60_000;}
    this.update();
  }
}
