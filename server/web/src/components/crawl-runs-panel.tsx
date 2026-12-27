import { t, locale } from '../i18n.ts';
import { Button } from '@/components/ui/button';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Bot, CheckCircle2, ChevronDown, ChevronRight, Clock3, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { XPlatformIcon } from '@/components/x-platform-icon';
import { YouTubePlatformIcon } from '@/components/youtube-platform-icon';
import { XiaoyuzhouPlatformIcon } from '@/components/xiaoyuzhou-platform-icon';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type RunMetrics = {
  asOf: string;
  posts: { total: number; unread: number; highScore: number; middleScore: number; lowScore: number; unscored: number; new1h: number; new24h: number; aiPending: number; aiOldestAt: string | null; aiFailed: number; translated: number; translationPending: number; translationFailed: number; translationSkipped: number };
  aggregates: { total: number; withUnread: number };
  postFetches: { queued: number; fetching: number; failed: number; oldestPendingAt: string | null };
  authorFetches: { queued: number; active: number; failed: number; oldestPendingAt: string | null };
  runs: { running: number; failed24h: number; partial24h: number; success24h: number; latestSuccessAt: string | null };
  sources: { total: number; enabled: number };
  calls: { attempts24h: number; failed24h: number };
};

const autoRefreshStorageKey='silk-reader-runs-auto-refresh';
const metricsExpandedStorageKey='silk-reader-runs-core-metrics-expanded';
const runBatchSize = 15;

function metricAge(value: string | null) {
  if(!value)return '—';
  const seconds=Math.max(0,Math.floor((Date.now()-new Date(value).getTime())/1000));
  if(!Number.isFinite(seconds))return '—';
  if(seconds<60)return `${seconds} ${t('秒')}`;
  if(seconds<3600)return `${Math.floor(seconds/60)} ${t('分')}`;
  return `${Math.floor(seconds/3600)} ${t('小时')} ${Math.floor(seconds%3600/60)} ${t('分')}`;
}

function MetricCard({label,value,detail}:{label:string;value:number|string|undefined;detail?:string}) {
  return <div className="min-w-0 rounded-xl border border-border bg-card px-3 py-3"><div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 font-mono text-xl font-semibold tabular-nums">{value??'—'}</div>{detail&&<div className="mt-1 text-[11px] text-muted-foreground">{detail}</div>}</div>;
}

function MetricGroup({title,children}:{title:string;children:ReactNode}) {
  return <section><h2 className="mb-2 text-sm font-semibold">{title}</h2><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{children}</div></section>;
}

function oldestTimestamp(...values: Array<string | null>) {
  const valid=values.filter((value):value is string=>Boolean(value));
  return valid.length?valid.reduce((oldest,value)=>value<oldest?value:oldest):null;
}

type RunSummary = {
  run_id: number;
  trigger_type: string; collector_kind?:string; duplicate_count?:number; search_query?:string; search_job_id?:string;
  started_at: string;
  finished_at: string | null;
  status: string;
  duration_ms: number | null;
  retry_at?: number | null;
  page_error?: string | null;
  sources_planned: number;
  sources_succeeded: number;
  sources_failed: number;
  observed_count: number;
  unique_new_count: number;
  visible_count: number;
  filtered_count: number;
  review_count: number;
  ai_pending_count: number;
  ai_status?: 'queued' | 'running' | 'success' | 'partial' | 'failed' | null;
  codex_cli_calls: number;
  codex_cli_retries: number;
  warnings: number;
  errors: number;
};

type RunSource = {
  name: string;
  status: string;
  screensProcessed: number;
  screenLimit: number | null;
  observedCount: number;
  uniqueNewCount: number;
  duplicateCount: number;
  visibleCount: number;
  filteredCount: number;
  reviewCount: number;
  aiPendingCount: number;
  reachedWatermark: number | null;
};

type RunEvent = { occurredAt: string; severity: string; stage: string; errorCode: string; message: string; retryable: number; retryAttempt: number };
type ModelCall = { model: string; batchNumber: number; attemptNumber: number; postCount: number; inputCharacterCount: number; startedAt: string; finishedAt: string | null; durationMs: number | null; status: string; errorMessage: string | null };
type RunDetail = {
  summary: RunSummary & { instance_name: string | null; instance_deleted_at: string | null };
  sources: RunSource[];
  events: RunEvent[];
  calls: ModelCall[];
};

const statusText: Record<string, string> = { success: '成功', running: '运行中', queued: '等待中', partial: '部分成功', failed: '失败' };

const runTime = () => new Intl.DateTimeFormat(locale(), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function formatTime(value: string | null) {
  if (!value) return '—';
  return runTime().format(new Date(value));
}

function formatDuration(value: number | null) {
  if (value === null) return t('进行中');
  if (value < 60_000) return `${(value / 1000).toFixed(1)} ${t('秒')}`;
  return `${Math.floor(value / 60_000)} ${t('分')} ${Math.round((value % 60_000) / 1000)} ${t('秒')}`;
}

function StatusBadge({ status, label }: { status: string; label?: string }) {
  const className = status === 'success' ? 'border-success/25 bg-success/10 text-success' : status === 'running' ? 'border-primary/25 bg-primary/10 text-primary' : status === 'queued' ? 'text-muted-foreground' : 'border-destructive/25 bg-destructive/10 text-destructive';
  return <Badge variant="outline" className={className}>{label ?? (t(statusText[status]) ?? status)}</Badge>;
}

const aiStatusText = { queued: '等待处理', running: '处理中', success: '处理完成', partial: '部分完成', failed: '处理失败' };

function waiting(run: RunSummary) {
  return run.status === 'running' && !!run.retry_at && run.retry_at > Date.now();
}

function durationLabel(run: RunSummary) {
  return waiting(run) ? formatTime(new Date(run.retry_at!).toISOString()) + ' ' + t('重试') : formatDuration(run.duration_ms);
}

function RunStatuses({ run }: { run: RunSummary }) {
  if (waiting(run)) return <StatusBadge status="queued" label={t('等待重试')} />;
  if (!run.ai_status) return <StatusBadge status={run.status} />;
  const aiLabel = `AI ${t(aiStatusText[run.ai_status])}`;
  const pending = (run.ai_status === 'queued' || run.ai_status === 'running') && run.ai_pending_count > 0
    ? ` · ${run.ai_pending_count} ${t('条')}`
    : '';
  return <span className="inline-flex flex-wrap items-center gap-1">
    <StatusBadge status={run.status} label={`${t('采集')}${run.status === 'success' ? t('完成') : t(statusText[run.status]) ?? run.status}`} />
    <StatusBadge status={run.ai_status} label={aiLabel + pending} />
  </span>;
}

const runKindLabels: Record<string, string> = {
  scheduled: '定时抓取',
  scheduled_podcast: '定时抓取',
  on_demand_podcast: '节目补抓',
  scheduled_youtube: '定时抓取',
  on_demand_youtube_channel: '频道补抓',
  on_demand_search: '搜索',
  on_demand_article: '文章刷新',
  on_demand_author: '作者刷新',
  on_demand_context: '主动抓取',
};

function RunKindBadge({ trigger,kind }: { trigger: string;kind?:string }) {
  const youtube = kind==='youtube-api' || trigger === 'scheduled_youtube' || trigger === 'on_demand_youtube_channel';
  const podcast=trigger==='scheduled_podcast'||trigger==='on_demand_podcast';
  const active = trigger !== 'scheduled' && trigger !== 'scheduled_youtube' && trigger!=='scheduled_podcast';
  const platform = podcast?t('小宇宙'):youtube ? 'YouTube' : 'X';
  const label = t(runKindLabels[trigger] ?? runKindLabels.scheduled);
  return <Badge
    variant="outline"
    title={`${platform} ${label}`}
    className={`px-1.5 ${active ? 'border-primary/25 bg-primary/10 text-primary' : 'text-muted-foreground'}`}
  >
    {podcast?<XiaoyuzhouPlatformIcon className="size-3"/>:youtube ? <YouTubePlatformIcon /> : <XPlatformIcon />}
    <span><span className="sr-only">{platform} </span>{label}</span>
  </Badge>;
}

function SearchRunLookup({open}:{open:(id:number)=>void}) {
  const [draft,setDraft]=useState(''),[query,setQuery]=useState(''),[rows,setRows]=useState<{runId:number;query:string;startedAt:string;status:string}[]|null>(null);
  const [next,setNext]=useState<number|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function search(before?:number){
    if(busy)return;setBusy(true);setError('');
    try{const q=before?query:draft.trim(),params=new URLSearchParams({q});if(before)params.set('before',String(before));
      const response=await fetch('/api/runs/search-history?'+params);if(!response.ok)throw new Error();
      const data=await response.json();setQuery(q);setRows(old=>before?[...(old??[]),...data.rows]:data.rows);setNext(data.next);
    }catch{setError(t('搜索记录读取失败，请重试'));}finally{setBusy(false);}
  }
  return <details className="rounded-xl border border-border p-3"><summary className="cursor-pointer font-medium">{t('查找历史搜索')}</summary>
    <form className="mt-2 flex gap-2" onSubmit={e=>{e.preventDefault();void search();}}><input className="min-w-0 flex-1 rounded-lg border px-3" aria-label={t('历史搜索词')} placeholder={t('按搜索词查找，留空查看全部')} maxLength={100} value={draft} onChange={e=>setDraft(e.target.value)}/><Button type="submit" disabled={busy}>{t('查询')}</Button></form>
    {error&&<p role="alert">{error}</p>}{rows?.length===0&&<p>{t('没有匹配的搜索记录')}</p>}
    {rows?.map(row=><button key={row.runId} className="block w-full border-b py-2 text-left" onClick={()=>open(row.runId)}>{formatTime(row.startedAt)} · {row.query} <StatusBadge status={row.status}/></button>)}
    {next&&<Button disabled={busy} variant="outline" onClick={()=>void search(next)}>{t('更早的记录')}</Button>}
  </details>;
}

type RunBatch = {runs: RunSummary[]; next: number | null};
type RunHistory = RunBatch & {hasUpdates?: boolean};

function refreshRuns(previous: RunHistory | null, latest: RunBatch, keepPosition: boolean): RunHistory {
  if (!previous?.runs.length || !latest.runs.length) return latest;
  if (keepPosition && latest.runs[0].run_id > previous.runs[0].run_id) {
    // A background poll must not push older records out from under the reader.
    const updates = new Map(latest.runs.map(run=>[run.run_id,run]));
    return {...previous, hasUpdates:true, runs:previous.runs.map(run=>updates.get(run.run_id) ?? run)};
  }
  // Only keep a previously loaded tail when it joins the fresh batch without a gap.
  const lastId = latest.runs.at(-1)?.run_id;
  const overlap = previous.runs.findIndex(run=>run.run_id === lastId);
  if (latest.next === null || overlap < 0 || overlap === previous.runs.length-1) return latest;
  return {runs:[...latest.runs, ...previous.runs.slice(overlap+1)], next:previous.next};
}

function isRecovered(event: RunEvent) {
  return event.errorCode === 'SOURCE_RESPONSE_RETRY_RECOVERED' || event.errorCode === 'LUNA_CALL_RECOVERED';
}

export function CrawlRunsPanel({onOpenSearch}:{onOpenSearch:(id:string,query:string)=>void}) {
  const [history, setHistory] = useState<RunHistory | null>(null);
  const runs = history?.runs ?? [];
  const [busy, setBusy] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const loadMoreMarker = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<RunMetrics | null>(null);
  const [metricsError, setMetricsError] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(() => { try{return window.localStorage.getItem(autoRefreshStorageKey)==='true';}catch{return false;} });
  const [metricsExpanded, setMetricsExpanded] = useState(() => { try{return window.localStorage.getItem(metricsExpandedStorageKey)==='true';}catch{return false;} });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState(false);
  const detailRequest = useRef(0);
  const loading = !history && !error;
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const pullSurface = useRef<HTMLDivElement>(null);
  const pullIcon = useRef<SVGSVGElement>(null);
  const pullLabel = useRef<HTMLSpanElement>(null);
  const pullDistance = useRef(0);
  const refreshing = useRef(false);
  const resetTimer = useRef<number | null>(null);

  const runsRequest = useRef<Promise<void> | null>(null);
  const metricsRequest = useRef<Promise<void> | null>(null);
  const loadRuns = useCallback((mode: 'refresh' | 'poll' | number = 'refresh') => {
    if (runsRequest.current) return runsRequest.current;
    const before = typeof mode === 'number' ? mode : null;
    setBusy(true);
    if (before !== null) setMoreFailed(false);
    runsRequest.current = (async()=>{
      try {
        const response = await fetch(`/api/runs?limit=${runBatchSize}${before === null ? '' : '&before='+before}`);
        if (!response.ok) throw new Error();
        const data = await response.json() as RunBatch;
        if (!Array.isArray(data.runs) || data.runs.length > runBatchSize ||
            (data.next !== null && (!Number.isSafeInteger(data.next) || data.next !== data.runs.at(-1)?.run_id)) ||
            data.runs.some((run,i)=>!Number.isSafeInteger(run.run_id) || run.run_id < 1 ||
              run.run_id >= (i ? data.runs[i-1].run_id : before ?? Number.MAX_SAFE_INTEGER))) throw new Error();
        if (before !== null) {
          setHistory(prev=>prev?.next === before ? {...prev, runs:[...prev.runs,...data.runs], next:data.next} : prev);
        } else {
          const keepPosition = mode === 'poll' && window.scrollY > 0;
          setHistory(prev=>refreshRuns(prev,data,keepPosition));
          if (mode === 'refresh') setMoreFailed(false);
          setError('');
        }
      } catch {
        if (before !== null) setMoreFailed(true);
        else setError(t('暂时无法读取抓取记录'));
      } finally {
        setBusy(false);
      }
    })().finally(()=>{runsRequest.current=null;});
    return runsRequest.current;
  }, []);

  const next = history?.next;
  useEffect(()=>{
    const marker = loadMoreMarker.current;
    if (!marker || !next || busy || moreFailed || detailOpen) return;
    let active = true;
    const observer = new IntersectionObserver(entries=>{
      if (active && entries.some(entry=>entry.isIntersecting)) void loadRuns(next);
    }, {rootMargin:'0px 0px 320px'});
    observer.observe(marker);
    return ()=>{ active=false; observer.disconnect(); };
  },[next,busy,moreFailed,detailOpen,loadRuns]);

  const loadMetrics = useCallback(() => {
    if(metricsRequest.current)return metricsRequest.current;
    metricsRequest.current=(async()=>{
      try {
        const response=await fetch('/api/runs/metrics');
        if(!response.ok)throw new Error();
        setMetrics(await response.json() as RunMetrics);
        setMetricsError('');
      } catch { setMetricsError(t('暂时无法读取核心数字。')); }
    })().finally(()=>{metricsRequest.current=null;});
    return metricsRequest.current;
  }, []);

  const loadDetail = useCallback(async (runId: number) => {
    const request = ++detailRequest.current;
    try {
      const response = await fetch(`/api/runs/${runId}`);
      if (!response.ok) throw new Error();
      const result = await response.json() as RunDetail;
      if (request !== detailRequest.current) return;
      setDetail(result);
      setDetailError(false);
    } catch {
      if (request === detailRequest.current) setDetailError(true);
    }
  }, []);

  useEffect(() => {
    void loadRuns();void loadMetrics();
  }, [loadRuns,loadMetrics]);

  useEffect(() => {
    if (selectedId === null || !detailOpen) return;
    void loadDetail(selectedId);
  }, [detailOpen,loadDetail, selectedId]);

  useEffect(() => {
    try{window.localStorage.setItem(autoRefreshStorageKey,String(autoRefresh));}catch{}
    if(!autoRefresh)return;
    const timer=window.setInterval(()=>{
      if(document.visibilityState==='hidden')return;
      void loadRuns('poll');void loadMetrics();
      if(detailOpen&&selectedId!==null)void loadDetail(selectedId);
    },10_000);
    return()=>window.clearInterval(timer);
  },[autoRefresh,detailOpen,loadRuns,loadMetrics,loadDetail,selectedId]);

  useEffect(() => {
    try{window.localStorage.setItem(metricsExpandedStorageKey,String(metricsExpanded));}catch{}
  },[metricsExpanded]);

  async function refresh() {
    await Promise.all([loadRuns(),loadMetrics(),...(detailOpen&&selectedId!==null?[loadDetail(selectedId)]:[])]);
  }

  useEffect(() => {
    const threshold=64;let startX=0;let startY=0;let tracking=false;let frame:number|null=null;let pending=0;
    const previousHtmlOverscroll=document.documentElement.style.overscrollBehaviorY;
    const previousBodyOverscroll=document.body.style.overscrollBehaviorY;
    document.documentElement.style.overscrollBehaviorY='none';document.body.style.overscrollBehaviorY='none';
    const paint=(distance:number)=>{frame=null;const surface=pullSurface.current;if(!surface)return;surface.style.transform=`translate3d(0, ${distance}px, 0)`;surface.style.willChange='transform';if(pullIcon.current)pullIcon.current.style.transform=`rotate(${Math.min(180,distance*2.8)}deg)`;if(pullLabel.current)pullLabel.current.textContent=distance>=threshold?t('松开刷新'):t('下拉刷新');};
    const queuePaint=(distance:number)=>{pending=distance;if(frame===null)frame=window.requestAnimationFrame(()=>paint(pending));};
    const reset=()=>{pullDistance.current=0;if(frame!==null){window.cancelAnimationFrame(frame);frame=null;}const surface=pullSurface.current;if(surface){surface.style.transition='transform 180ms cubic-bezier(.2,.8,.2,1)';surface.style.transform='translate3d(0, 0, 0)';}if(pullLabel.current)pullLabel.current.textContent=t('下拉刷新');if(resetTimer.current!==null)window.clearTimeout(resetTimer.current);resetTimer.current=window.setTimeout(()=>{const current=pullSurface.current;if(current&&!refreshing.current){current.style.transition='';current.style.transform='';current.style.willChange='';}resetTimer.current=null;},200);};
    const onTouchStart=(event:TouchEvent)=>{if(detailOpen||refreshing.current||loading||window.scrollY>0||event.touches.length!==1)return;const touch=event.touches[0];if(resetTimer.current!==null){window.clearTimeout(resetTimer.current);resetTimer.current=null;}if(pullSurface.current)pullSurface.current.style.transition='none';startX=touch.clientX;startY=touch.clientY;tracking=true;};
    const onTouchMove=(event:TouchEvent)=>{if(!tracking||event.touches.length!==1)return;const touch=event.touches[0];const deltaX=touch.clientX-startX;const deltaY=touch.clientY-startY;if(deltaY<=0||Math.abs(deltaY)<=Math.abs(deltaX)*1.2||window.scrollY>0){if(deltaY<0){tracking=false;reset();}return;}event.preventDefault();const distance=Math.min(88,deltaY*.72);pullDistance.current=distance;queuePaint(distance);};
    const onTouchEnd=()=>{if(!tracking)return;tracking=false;if(pullDistance.current<threshold){reset();return;}if(frame!==null){window.cancelAnimationFrame(frame);frame=null;}refreshing.current=true;pullDistance.current=48;setPullRefreshing(true);if(pullSurface.current){pullSurface.current.style.transition='transform 180ms cubic-bezier(.2,.8,.2,1)';pullSurface.current.style.transform='translate3d(0, 48px, 0)';}if(pullIcon.current)pullIcon.current.style.transform='';void refresh().finally(()=>{refreshing.current=false;setPullRefreshing(false);reset();});};
    const onTouchCancel=()=>{tracking=false;reset();};
    document.addEventListener('touchstart',onTouchStart,{capture:true,passive:true});document.addEventListener('touchmove',onTouchMove,{capture:true,passive:false});document.addEventListener('touchend',onTouchEnd,{capture:true,passive:true});document.addEventListener('touchcancel',onTouchCancel,{capture:true,passive:true});
    return()=>{if(frame!==null)window.cancelAnimationFrame(frame);if(resetTimer.current!==null)window.clearTimeout(resetTimer.current);document.removeEventListener('touchstart',onTouchStart,true);document.removeEventListener('touchmove',onTouchMove,true);document.removeEventListener('touchend',onTouchEnd,true);document.removeEventListener('touchcancel',onTouchCancel,true);document.documentElement.style.overscrollBehaviorY=previousHtmlOverscroll;document.body.style.overscrollBehaviorY=previousBodyOverscroll;};
  },[detailOpen,loading,loadDetail,loadRuns,selectedId]);

  function selectRun(runId: number) {
    detailRequest.current++;
    setSelectedId(runId); setDetail(null); setDetailError(false); setDetailOpen(true);
  }

  const fetchPending=metrics?metrics.postFetches.queued+metrics.postFetches.fetching+metrics.authorFetches.queued+metrics.authorFetches.active:undefined;
  const fetchFailed=metrics?metrics.postFetches.failed+metrics.authorFetches.failed:undefined;
  const fetchOldest=metrics?oldestTimestamp(metrics.postFetches.oldestPendingAt,metrics.authorFetches.oldestPendingAt):null;

  const unresolved = detail?.events.filter(event => !isRecovered(event)) ?? [];
  const recovered = detail?.events.filter(isRecovered) ?? [];
  const modelFailure = unresolved.some(event => event.stage === 'luna') ||
    (detail?.calls.filter(call => call.status !== 'success').length ?? 0) >
      recovered.filter(event => event.errorCode === 'LUNA_CALL_RECOVERED').length;

  return (
    <div ref={pullSurface} className="relative min-h-screen overscroll-y-none bg-card">
      <div className="pointer-events-none absolute inset-x-0 top-0 grid h-12 -translate-y-full place-items-center text-sm text-muted-foreground" aria-live="polite"><div className="flex items-center gap-2"><RefreshCw ref={pullIcon} className={`size-4 ${pullRefreshing?'animate-spin':''}`}/><span ref={pullLabel}>{pullRefreshing?t('正在刷新…'):t('下拉刷新')}</span></div></div>
      <header className="sticky top-0 z-20 border-b border-border bg-card/90 px-7 py-6 backdrop-blur-xl max-sm:px-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{t('抓取记录')}</h1>
            <div className="mt-1 min-h-4 text-xs text-muted-foreground sm:min-h-5 sm:text-sm">
              {history?.hasUpdates ? (
              <button className="font-medium text-primary" disabled={busy} onClick={()=>{
                window.scrollTo(0,0);
                void refresh();
              }}>{t('有新记录，回到顶部')}</button>
              ) : metrics && <>{t('更新于')} <time dateTime={metrics.asOf}>{formatTime(metrics.asOf)}</time></>}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" className="grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t('立即刷新抓取记录')} title={t('立即刷新')} onClick={()=>void refresh()}><RefreshCw className="size-4" /></button>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Switch size="sm" checked={autoRefresh} onCheckedChange={setAutoRefresh} aria-label={t('每 10 秒自动刷新')} /><span>{t('自动刷新')}</span></label>
          </div>
        </div>
        {error && <div role="alert" className="mt-2 flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-1 text-sm text-destructive">
          {error}
          <Button variant="ghost" disabled={busy} onClick={()=>void loadRuns()}>{t('重试')}</Button>
        </div>}
      </header>

      <div className="space-y-5 p-6 max-sm:p-4">
        <section className="overflow-hidden rounded-2xl border border-border" aria-label={t('采集指标')}>
          <div className="p-3">
            <div className="mb-3 flex items-center justify-between gap-3 px-1"><h2 className="text-sm font-semibold">{t('核心指标')}</h2><button type="button" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" aria-expanded={metricsExpanded} aria-controls="crawl-all-metrics" onClick={()=>setMetricsExpanded((value)=>!value)}>{metricsExpanded?t('收起完整指标'):t('展开完整指标')}<ChevronDown className={`size-4 transition-transform ${metricsExpanded?'rotate-180':''}`}/></button></div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-live="polite">
              <MetricCard label={t('帖子总数')} value={metrics?.posts.total?.toLocaleString(locale())} detail={t('不含上下文帖')}/>
              <MetricCard label={t('最近成功采集')} value={metricAge(metrics?.runs.latestSuccessAt??null)} detail={metrics?.runs.latestSuccessAt?formatTime(metrics.runs.latestSuccessAt):t('暂无记录')}/>
              <MetricCard label={t('新增 · 1 小时')} value={metrics?.posts.new1h} detail={metrics?`${t('24 小时')} ${metrics.posts.new24h}`:undefined}/>
              <MetricCard label={t('AI 待评分')} value={metrics?.posts.aiPending} detail={metrics?`${t('最老')} ${metricAge(metrics.posts.aiOldestAt)} ${t('· 失败')} ${metrics.posts.aiFailed}`:undefined}/>
              <MetricCard label={t('聚合组')} value={metrics?.aggregates.total} detail={metrics?`${t('含未读')} ${metrics.aggregates.withUnread}`:undefined}/>
              <MetricCard label={t('补抓待处理')} value={fetchPending} detail={metrics?`${t('最老')} ${metricAge(fetchOldest)} ${t('· 失败')} ${fetchFailed}`:undefined}/>
            </div>
          </div>
          {metricsError&&<div className="border-t border-destructive/20 bg-destructive/5 px-4 py-2 text-sm text-destructive">{metricsError}</div>}
          <div id="crawl-all-metrics" className={metricsExpanded?'space-y-4 border-t border-border p-3':'hidden'}>
            <MetricGroup title={t('采集运行')}><MetricCard label={t('正在运行')} value={metrics?.runs.running}/><MetricCard label={t('成功 · 24 小时')} value={metrics?.runs.success24h}/><MetricCard label={t('部分成功 · 24 小时')} value={metrics?.runs.partial24h}/><MetricCard label={t('失败 · 24 小时')} value={metrics?.runs.failed24h}/><MetricCard label={t('启用来源')} value={metrics?`${metrics.sources.enabled}/${metrics.sources.total}`:undefined}/><MetricCard label={t('模型调用 · 24 小时')} value={metrics?.calls.attempts24h}/><MetricCard label={t('模型失败 · 24 小时')} value={metrics?.calls.failed24h}/></MetricGroup>
            <MetricGroup title={t('帖子与评分')}><MetricCard label={t('未读帖子')} value={metrics?.posts.unread}/><MetricCard label={t('高分 · ≥6')} value={metrics?.posts.highScore}/><MetricCard label={t('中分 · 3–<6')} value={metrics?.posts.middleScore}/><MetricCard label={t('低分 · <3')} value={metrics?.posts.lowScore}/><MetricCard label={t('未评分')} value={metrics?.posts.unscored}/><MetricCard label={t('AI 待评分')} value={metrics?.posts.aiPending}/><MetricCard label={t('AI 评分失败')} value={metrics?.posts.aiFailed}/></MetricGroup>
            <MetricGroup title={t('聚合')}><MetricCard label={t('聚合组')} value={metrics?.aggregates.total}/><MetricCard label={t('有未读的组')} value={metrics?.aggregates.withUnread}/></MetricGroup>
            <MetricGroup title={t('翻译与补抓')}><MetricCard label={t('已有译文')} value={metrics?.posts.translated}/><MetricCard label={t('翻译任务待处理')} value={metrics?.posts.translationPending}/><MetricCard label={t('翻译失败')} value={metrics?.posts.translationFailed}/><MetricCard label={t('翻译跳过')} value={metrics?.posts.translationSkipped}/><MetricCard label={t('原帖补抓排队')} value={metrics?.postFetches.queued}/><MetricCard label={t('原帖补抓中')} value={metrics?.postFetches.fetching}/><MetricCard label={t('原帖补抓失败')} value={metrics?.postFetches.failed}/><MetricCard label={t('作者补抓排队')} value={metrics?.authorFetches.queued}/><MetricCard label={t('作者补抓中')} value={metrics?.authorFetches.active}/><MetricCard label={t('作者补抓失败')} value={metrics?.authorFetches.failed}/></MetricGroup>
          </div>
        </section>
        <SearchRunLookup open={selectRun}/>
        <section className="hidden overflow-hidden rounded-2xl border border-border sm:block">
          <Table>
            <TableHeader><TableRow className="bg-muted/45"><TableHead>{t('开始时间')}</TableHead><TableHead>{t('状态')}</TableHead><TableHead className="text-right">{t('新增')}</TableHead><TableHead className="text-right">{t('低分')}</TableHead><TableHead className="text-right">{t('耗时')}</TableHead><TableHead className="w-8" /></TableRow></TableHeader>
            <TableBody>
              {runs.map((run) => <TableRow key={run.run_id} className="cursor-pointer" onClick={() => selectRun(run.run_id)} tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectRun(run.run_id); } }} aria-label={`${t('查看')} ${formatTime(run.started_at)} ${t('的抓取详情')}`}>
                <TableCell><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{formatTime(run.started_at)}</span><RunKindBadge trigger={run.trigger_type} kind={run.collector_kind} />{run.search_query&&<span className="break-all">{run.search_query}</span>}</div><div className="mt-1 text-xs text-muted-foreground">{t('观察')} {run.observed_count}{run.search_job_id?' ' + t('· 已有') + ' '+run.duplicate_count:''} {t('· 来源')} {run.sources_succeeded}/{run.sources_planned}</div></TableCell>
                <TableCell><RunStatuses run={run} />{(run.warnings > 0 || run.errors > 0) && <div className="mt-1 text-xs text-destructive">{run.warnings} {t('警告 ·')} {run.errors} {t('错误')}</div>}</TableCell>
                <TableCell className="text-right font-mono">{run.unique_new_count}</TableCell>
                <TableCell className="text-right font-mono">{run.filtered_count}</TableCell>
                <TableCell className="text-right">{durationLabel(run)}</TableCell>
                <TableCell><ChevronRight className="size-4 text-muted-foreground" /></TableCell>
              </TableRow>)}
              {history && runs.length === 0 && <TableRow><TableCell colSpan={6} className="h-32 text-center text-muted-foreground">{t('暂无抓取记录')}</TableCell></TableRow>}
              {loading && <TableRow><TableCell colSpan={6} className="h-32 text-center text-muted-foreground">{t('正在读取…')}</TableCell></TableRow>}
            </TableBody>
          </Table>
        </section>

        <section className="space-y-1.5 sm:hidden" aria-label={t('抓取记录列表')}>
          {runs.map((run) => <button key={run.run_id} className="flex w-full items-center gap-1.5 rounded-2xl border border-border bg-card p-2 text-left transition active:bg-muted" onClick={() => selectRun(run.run_id)}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{formatTime(run.started_at)}</span><RunKindBadge trigger={run.trigger_type} kind={run.collector_kind} />{run.search_query&&<span className="break-all">{run.search_query}</span>}<RunStatuses run={run} /></div>
              <div className="mt-1 flex flex-wrap gap-x-2.5 text-sm text-muted-foreground [&>span]:whitespace-nowrap">
                <span>{t('观察')} {run.observed_count}</span>
                <span>{t('新增')} {run.unique_new_count}</span>
                <span>{t('低分')} {run.filtered_count}</span>
                <span>{t('来源')} {run.sources_succeeded}/{run.sources_planned}</span>
                <span>{durationLabel(run)}</span>
              </div>
            </div><ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          </button>)}
          {history && runs.length === 0 && <div className="rounded-2xl border border-border py-16 text-center text-sm text-muted-foreground">{t('暂无抓取记录')}</div>}
          {loading && <div className="rounded-2xl border border-border py-16 text-center text-sm text-muted-foreground">{t('正在读取…')}</div>}
        </section>
        {runs.length > 0 && (
          <div ref={loadMoreMarker} data-runs-footer role="status" className="flex items-center justify-center gap-2 py-3 text-sm text-muted-foreground">
            {next ? moreFailed ? <>
              {t('加载更早的记录失败')}
              <Button variant="outline" size="sm" disabled={busy} onClick={()=>void loadRuns(next)}>{t('重试')}</Button>
            </> : t('正在加载更早的记录…') : `${t('已加载全部')} ${runs.length} ${t('条')}`}
          </div>
        )}

        <Sheet open={detailOpen} onOpenChange={setDetailOpen}>
          <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-[620px]" side="right">
            <SheetHeader className="border-b border-border px-6 py-5">
              <SheetTitle>{detail?.summary.trigger_type==='scheduled_podcast'||detail?.summary.trigger_type==='on_demand_podcast'?t('小宇宙采集详情'):detail?.summary.trigger_type === 'scheduled_youtube' ? t('YouTube 采集详情') : detail?.summary.trigger_type === 'on_demand_youtube_channel' ? t('YouTube 频道补抓详情') : detail?.summary.trigger_type === 'on_demand_search' ? (detail.summary.collector_kind==='youtube-api'?t('YouTube 搜索详情'):t('X 搜索详情')) : detail?.summary.trigger_type === 'on_demand_article' ? t('文章刷新详情') : detail?.summary.trigger_type === 'on_demand_author' ? t('作者刷新详情') : detail?.summary.trigger_type === 'on_demand_context' ? t('主动抓取详情') : t('定时采集详情')}</SheetTitle>
              <SheetDescription>
                {detail ? `${formatTime(detail.summary.started_at)} · ${durationLabel(detail.summary)}` : t('正在读取本轮数据…')}
                {detail?.summary.instance_name && (
                  <span className="mt-1 block [overflow-wrap:anywhere]">
                    {t('采集实例')}　{detail.summary.instance_name}{detail.summary.instance_deleted_at && t('（已删除）')}
                  </span>
                )}
              </SheetDescription>
            </SheetHeader>
            {detailError && selectedId !== null && <div className="px-6 py-4 text-center text-sm" role="alert">
              {t('暂时无法读取本轮详情')} <Button variant="outline" size="sm" onClick={()=>void loadDetail(selectedId)}>{t('重试')}</Button>
            </div>}
            {!detail && !detailError && <div className="px-6 py-12 text-center text-sm text-muted-foreground">{t('正在读取…')}</div>}
        {detail && detail.summary.run_id === selectedId && <section className="space-y-4 p-6">
          {detail.summary.search_job_id&&<div><strong className="break-all">{detail.summary.collector_kind==='youtube-api'?'YouTube':'X'} {t('搜索 ·')} {detail.summary.search_query}</strong><div>{t('命中')} {detail.summary.observed_count} {t('· 新增')} {detail.summary.unique_new_count} {t('· 已有')} {detail.summary.duplicate_count}</div><Button className="ml-2" variant="outline" onClick={()=>onOpenSearch(detail.summary.search_job_id!,detail.summary.search_query??'')}>{t('查看本次帖子')}</Button></div>}
          <div className="flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2"><h2 className="font-semibold">{t('本轮详情')}</h2><RunKindBadge trigger={detail.summary.trigger_type} kind={detail.summary.collector_kind} /></div><p className="mt-1 text-sm text-muted-foreground">{formatTime(detail.summary.started_at)} · {durationLabel(detail.summary)}</p></div><RunStatuses run={detail.summary} /></div>
          {detail.summary.page_error && <p className="break-words text-sm text-muted-foreground">{detail.summary.page_error}</p>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[[detail.summary.observed_count, t('观察')], [detail.summary.unique_new_count, t('新增')], [detail.summary.visible_count, t('6 分及以上')], [detail.summary.filtered_count, t('低分')]].map(([value, label]) => <div key={label} className="rounded-xl bg-muted px-3 py-3"><div className="font-mono text-lg font-semibold">{value}</div><div className="text-xs text-muted-foreground">{label}</div></div>)}
          </div>

          <div><h3 className="mb-2 text-sm font-medium">{t('来源')}</h3><div className="space-y-2">{detail.sources.map((source) => <div key={source.name} className="grid grid-cols-[1fr_auto] gap-3 rounded-xl border border-border px-4 py-3 text-sm"><div><div className="font-medium">{source.name}</div><div className="mt-1 text-xs text-muted-foreground">{source.screensProcessed} {t('屏 · 观察')} {source.observedCount} {t('· 重复')} {source.duplicateCount}</div></div><div className="text-right">{waiting(detail.summary) ? <StatusBadge status="queued" label={t('等待重试')} /> : <StatusBadge status={source.status} />}<div className="mt-1 text-xs text-muted-foreground">{t('新增')} {source.uniqueNewCount}</div></div></div>)}</div></div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border p-4"><div className="flex items-center gap-2 text-sm font-medium"><Bot className="size-4 text-primary" />{t('模型调用')}</div><div className="mt-3 text-2xl font-semibold">{detail.calls.length} {t('次')}</div><p className="mt-1 text-xs text-muted-foreground">{detail.calls.length ? `${detail.calls.reduce((sum, call) => sum + call.postCount, 0)} ${t('条文本 ·')} ${detail.summary.codex_cli_retries} ${t('次重试')}` : detail.summary.ai_status === 'queued' || detail.summary.ai_status === 'running' ? t('等待本轮模型调用') : t('尚无调用记录')}</p>
              {detail.calls.length > 0 && <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                {[...new Set(detail.calls.map(call => call.model))].join(' · ')}
              </p>}
              {modelFailure && <p className="mt-2 text-xs text-destructive">{t('存在调用失败，请查看异常。')}</p>}</div>
            <div className="rounded-xl border border-border p-4"><div className="flex items-center gap-2 text-sm font-medium">{unresolved.length ? <AlertTriangle className="size-4 text-destructive" /> : <CheckCircle2 className="size-4 text-success" />}{t('异常')}</div><div className="mt-3 text-2xl font-semibold">{unresolved.length}</div><p className="mt-1 text-xs text-muted-foreground">{detail.summary.warnings} {t('个警告 ·')} {detail.summary.errors} {t('个错误')}</p></div>
          </div>

          {recovered.length > 0 && <div>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-success">
              <CheckCircle2 className="size-4" />{t('已恢复')} · {recovered.length}
            </h3>
            <div className="space-y-2">{recovered.map((event,index) =>
              <div key={`${event.occurredAt}-${index}`} className="rounded-xl border border-border px-4 py-3">
                <div className="text-xs text-muted-foreground">{formatTime(event.occurredAt)} · {event.stage}</div>
                <p className="mt-2 text-sm">{event.message}</p>
              </div>
            )}</div>
          </div>}
          {unresolved.length > 0 && <div><h3 className="mb-2 flex items-center gap-2 text-sm font-medium"><Clock3 className="size-4" />{t('异常明细')}</h3><div className="space-y-2">{unresolved.map((event, index) => <div key={`${event.occurredAt}-${index}`} className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3"><div className="flex flex-wrap items-center gap-2 text-xs"><Badge variant="destructive">{event.severity}</Badge><span className="text-muted-foreground">{formatTime(event.occurredAt)} · {event.stage}</span></div><p className="mt-2 text-sm">{event.message}</p></div>)}</div></div>}
        </section>}
          </SheetContent>
        </Sheet>
      </div>
    </div>
  );
}
