import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';

type Counts = Record<string, number>;
type Scope = { id: string; route: string; method: string; action?: string; phase: string; started: number; completed?: boolean; sqlCalls: number; sqlMs: number; writeMs: number; maxSqlMs: number; maxSql?: string; counts: Counts };
type Database = { prepare(sql: string): any; exec(sql: string): void };
const context = new AsyncLocalStorage<Scope>();
const started = performance.now();
const ttl = Math.min(1440, Math.max(1, Number(process.env.SILK_PERF_DIAGNOSTICS_TTL_MINUTES) || 360)) * 60_000;
const enabled = process.env.SILK_PERF_DIAGNOSTICS !== '0';
const boot = randomUUID();
let budgetWindow = 0, budgetUsed = 0, dropped = 0;
let lastBlock: Record<string, unknown> | undefined;
let lastFastSample = -Infinity;
const active = () => enabled && performance.now() - started < ttl;
const rounded = (n: number) => Math.round(n * 100) / 100;

// Only explicitly chosen numeric counters enter logs. Never serialize requests,
// SQL text, bind values, errors, paths, authors, posts or caller-supplied IDs.
const countNames = new Set(['ids', 'results', 'processed', 'queued', 'rows']);
function safeCounts(values: Counts) {
  return Object.fromEntries(Object.entries(values).filter(([k,v]) => countNames.has(k) && Number.isFinite(v)).map(([k,v]) => [k, Math.max(0, Math.min(1e9, Math.trunc(v)))]));
}
function emit(event: string, fields: Record<string, unknown>) {
  if (!active()) return;
  const window = Math.floor(performance.now() / 60_000);
  if (window !== budgetWindow) { budgetWindow = window; budgetUsed = 0; }
  if (budgetUsed >= 120) { dropped++; return; }
  budgetUsed++;
  try { console.log(JSON.stringify({ kind: 'silk_perf', time: new Date().toISOString(), boot, event, ...fields, ...(dropped ? { dropped } : {}) })); } catch { /* Diagnostics cannot change request/SQLite outcomes. */ }
  dropped = 0;
}
function scopeFields(scope = context.getStore()) {
  return scope ? { request: scope.id, route: scope.route, method: scope.method, action: scope.action, phase: scope.phase, afterResponse: scope.completed === true } : { phase: 'background' };
}
export function diagnosticRoute(path: string) {
  if (/^\/api\/(posts|aggregate-posts|timeline-entries)(?:\/|$)/.test(path)) {
    const root = '/api/' + path.split('/')[2];
    if (path === root) return root;
    if (root === '/api/timeline-entries' && path === root + '/stats') return root + '/stats';
    if (/\/(avatar|media|image)(?:\/|$)/.test(path)) return root + '/[item]/media';
    if (/\/read(?:-scope)?$/.test(path)) return root + '/[item]/read';
    if (/\/members$/.test(path)) return root + '/[item]/members';
    return root + '/[item]';
  }
  if (path.startsWith('/api/topic-compactions')) return path.endsWith('/read') ? '/api/topic-compactions/read' : path.endsWith('/posts') ? '/api/topic-compactions/posts' : '/api/topic-compactions';
  const fixed = new Set(['/api/version','/api/health','/api/settings','/api/sources','/api/v1/collector','/api/v1/collector/control','/api/runs','/api/runs/metrics','/api/runs/latest']);
  return fixed.has(path) ? path : '/api/other';
}
const actions = new Set(['start','ingest','finalizeSource','pending','classify','recordFeatures','failScoring','recordCall','abort','finish','startTranslation','finishTranslation','failTranslation','ingestContextPost','ingestAuthorPosts','finishAuthorFetch','failAuthorFetch','failContextPost']);
export function diagnosticAction(action: unknown, counts: Counts = {}) {
  const scope = context.getStore();
  if (scope) { scope.action = typeof action === 'string' && actions.has(action) ? action : 'other'; Object.assign(scope.counts, safeCounts(counts)); }
}
export function diagnosticCounts(counts: Counts) { const scope=context.getStore(); if(scope)Object.assign(scope.counts,safeCounts(counts)); }
export async function diagnosticRequest<T>(path: string, method: string, work: (id: string) => Promise<T>, status: () => number): Promise<T> {
  if (!active()) return work('');
  const scope: Scope = { id: randomUUID(), route: diagnosticRoute(path), method: ['GET','HEAD','POST','PATCH','DELETE','PUT','OPTIONS'].includes(method) ? method : 'other', phase: 'request', started: performance.now(), sqlCalls: 0, sqlMs: 0, writeMs: 0, maxSqlMs: 0, counts: {} };
  return context.run(scope, async () => {
    let failed = false;
    try { return await work(scope.id); }
    catch (error) { failed = true; throw error; }
    finally {
      const ms = performance.now() - scope.started;
      const sample = scope.route === '/api/v1/collector' && performance.now() - lastFastSample >= 30_000;
      if (ms >= 200 || sample) {
        if (sample) lastFastSample = performance.now();
        emit('request', { ...scopeFields(scope), ms: rounded(ms), status: status(), failed, sqlCalls: scope.sqlCalls, sqlMs: rounded(scope.sqlMs), writeMs: rounded(scope.writeMs), maxSqlMs: rounded(scope.maxSqlMs), maxSql: scope.maxSql, counts: scope.counts });
      }
      scope.completed = true;
    }
  });
}
// All observed stages are synchronous. Async work is measured by request scope.
export function diagnosticPhase<T>(phase: string, work: () => T, counts: Counts = {}): T {
  if (!active()) return work();
  const scope = context.getStore(), previous = scope?.phase;
  if (scope) scope.phase = phase;
  const at = performance.now();
  try { return work(); }
  finally { const ms=performance.now()-at; if(ms>=100)emit('phase',{...scopeFields(), phase, ms:rounded(ms),counts:safeCounts(counts)});if(scope)scope.phase=previous!; }
}
export function instrumentDatabase(database: Database) {
  if (!enabled) return;
  const observe = <T>(sql: string, operation: string, work: () => T): T => {
    if (!active()) return work();
    const at=performance.now(); let failed=false, failure: string | undefined;
    try{return work();}catch(error){failed=true;const code=error && typeof error==='object' && 'errcode' in error?Number(error.errcode):0;failure=code===5?'SQLITE_BUSY':code===6?'SQLITE_LOCKED':'other';throw error;}
    finally {
      const ms=performance.now()-at, scope=context.getStore();
      const write = operation==='run' || operation==='exec';
      if(scope && !scope.completed){scope.sqlCalls++;scope.sqlMs+=ms;if(write)scope.writeMs+=ms;}
      if(ms>=100 || (scope && ms>scope.maxSqlMs)) {
        const fingerprint=createHash('sha256').update(sql).digest('hex').slice(0,16);
        if(scope && ms>scope.maxSqlMs){scope.maxSqlMs=ms;scope.maxSql=fingerprint;}
        if(ms>=100){
          const fields={...scopeFields(),operation,sql:fingerprint,ms:rounded(ms),failed,failure};
          lastBlock={...fields,ended:Date.now()};emit('sql',fields);
        }
      }
    }
  };
  const prepare=database.prepare.bind(database),exec=database.exec.bind(database);
  database.prepare=(sql:string)=>{
    const statement=observe(sql,'prepare',()=>prepare(sql));
    for(const method of ['all','get','run']){
      const original=statement[method];
      statement[method]=function(this:unknown,...args:unknown[]){return observe(sql,method,()=>original.apply(this,args));};
    }
    return statement;
  };
  database.exec=(sql:string)=>observe(sql,'exec',()=>exec(sql));
}
export function startPerfDiagnostics() {
  if (!enabled) return () => {};
  emit('start', { ttlMinutes: ttl / 60_000, sqlThresholdMs: 100, requestThresholdMs: 200, maxLinesPerMinute: 120 });
  let previous=performance.now(), cpu=process.cpuUsage();
  const timer=setInterval(()=>{
    const now=performance.now(), lag=Math.max(0,now-previous-500), elapsed=now-previous;
    const used=process.cpuUsage(cpu);cpu=process.cpuUsage();previous=now;
    if(lag>=100)emit('event_loop',{lagMs:rounded(lag),windowMs:rounded(elapsed),cpuMs:rounded((used.user+used.system)/1000),rssMb:rounded(process.memoryUsage().rss/1048576),lastBlock:lastBlock && Date.now()-Number(lastBlock.ended)<10_000?lastBlock:undefined});
    if(!active())clearInterval(timer);
  },500);timer.unref();
  return ()=>clearInterval(timer);
}
