import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { CheckCheck, CircleAlert, Layers3, LoaderCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { compactHasUnreadTopics, type TopicController } from '@/hooks/use-topic-compaction';

export function compactTopicCount(value:number) {
  return value<1000?String(value):new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:0}).format(value);
}

export function compactTimestamp(value?:string|null) {
  if(!value)return null;
  const date=new Date(/^\d{4}-\d{2}-\d{2} \d{2}:/.test(value)?`${value.replace(' ','T')}Z`:value);
  if(Number.isNaN(date.getTime()))return null;
  const pad=(n:number)=>String(n).padStart(2,'0');
  return {date:`${pad(date.getMonth()+1)}/${pad(date.getDate())}`,time:`${pad(date.getHours())}:${pad(date.getMinutes())}`,full:date.toLocaleString('zh-CN',{hour12:false})};
}

export function TopicReadButton({controller:c,fullWidth=false}:{controller:TopicController;fullWidth?:boolean}) {
  return <Button type="button" variant="outline" size="sm" data-topic-read-button className={`h-9 gap-1.5 rounded-full border-primary/35 bg-primary/5 px-3 text-sm font-semibold text-primary shadow-sm hover:bg-primary/10 hover:text-primary ${fullWidth?'h-11 w-full rounded-xl':''}`} disabled={c.busy||c.recommendationPending||c.recommendedOnly&&c.selectedTopic?.unreadCount===0} aria-busy={c.busy} onClick={()=>void c.readTopic()} aria-label={c.recommendedOnly?"本主题推荐帖子标为已读":"本主题全部标为已读"}>{c.busy?<LoaderCircle className="size-4 animate-spin" aria-hidden="true"/>:<CheckCheck className="size-4" aria-hidden="true"/>}{c.recommendedOnly?"推荐已读":"一键已读"}</Button>;
}

export function TopicReadFooter({controller,hasMore,loading,error,total}:{controller:TopicController;hasMore:boolean;loading:boolean;error:boolean;total:number}) {
  if(!controller.inTopic||hasMore||loading||error||total===0)return null;
  return <div className="border-t border-border px-6 pb-8 pt-5 max-sm:px-4" data-topic-list-footer><TopicReadButton controller={controller} fullWidth/></div>;
}

export function ListReadFooter({eligible,hasMore,loading,error,unreadCount,busy,onRead}:{eligible:boolean;hasMore:boolean;loading:boolean;error:boolean;unreadCount:number;busy:boolean;onRead:()=>void}) {
  if(!eligible||hasMore||loading||error||unreadCount===0)return null;
  return <div className="border-t border-border px-6 pb-8 pt-5 max-sm:px-4" data-list-read-footer><Button type="button" variant="outline" className="h-11 w-full gap-1.5 rounded-xl border-primary/35 bg-primary/5 px-3 text-sm font-semibold text-primary shadow-sm hover:bg-primary/10 hover:text-primary" disabled={busy} aria-busy={busy} onClick={onRead} aria-label="当前列表全部标为已读">{busy?<LoaderCircle className="size-4 animate-spin" aria-hidden="true"/>:<CheckCheck className="size-4" aria-hidden="true"/>}一键已读</Button></div>;
}

function EmptyTopicDirectory({onClose}:{onClose:()=>void}) {
  const [seconds,setSeconds]=useState(5);
  useEffect(()=>{
    const deadline=Date.now()+5000;
    const interval=window.setInterval(()=>setSeconds(Math.max(0,Math.ceil((deadline-Date.now())/1000))),250);
    const timeout=window.setTimeout(onClose,5000);
    return()=>{window.clearInterval(interval);window.clearTimeout(timeout);};
  },[onClose]);
  return <div className="px-4 py-16 text-center text-sm text-muted-foreground" role="status"><p>本次主题已全部读完</p><p className="mt-2 tabular-nums">{seconds} 秒后自动关闭</p></div>;
}

export function TopicCompactionPanel({controller:c,unreadCount,filterSide='left',topicProgress}:{controller:TopicController;unreadCount:number;filterSide?:'left'|'right';topicProgress?:ReactNode}) {
  const job=c.job;
  const label=job?`${job.filter.category||'全部'} · ${job.filter.dateRange==='all'?'全部时间':job.filter.dateRange} · ${job.filter.qualityMin}–${job.filter.qualityMax} 分`:'';
  const error=c.error&&<p role="alert" className="px-4 py-3 text-sm text-destructive">{c.error}</p>;
if(c.inTopic)return <><header data-topic-toolbar className="flex min-h-14 items-center gap-2 border-b border-border px-3"><span className="min-w-0 flex-1 truncate text-sm font-semibold" title={c.selectedTopic?.title}>{c.selectedTopic?.title}</span><TopicReadButton controller={c}/></header>{topicProgress}{error}{unreadCount===0&&<p className="p-4 text-center text-sm text-muted-foreground">{c.recommendedOnly?'本主题暂无推荐未读帖子':'本主题已读完 · 返回后自动隐藏'}</p>}</>;
  if(!c.blocked)return null;
  if(c.mode==='directory')return <section aria-label="主题列表" className="min-h-80 bg-muted/30">
    {error}
    {!!c.directory?.unassignedUnreadCount&&<p className="border-b px-4 py-3 text-sm text-muted-foreground" title="这些帖子未包含在本次整理中，可能是新帖或后来重新符合筛选的帖子">新增 {c.directory.unassignedUnreadCount} 条未归类</p>}
    {!c.directory?.topics.length&&(c.busy?<p className="px-4 py-16 text-center text-sm text-muted-foreground" role="status">正在保存已读状态…</p>:c.recommendedOnly?<p className="px-4 py-16 text-center text-sm text-muted-foreground" role="status">{c.directory?.unassessedUnreadCount?'当前范围暂无推荐，部分帖子尚未评估':'当前范围暂无推荐帖子'}</p>:<EmptyTopicDirectory onClose={c.normal}/>)}
    <div className="topic-stack-grid">
      {c.directory?.topics.map(t=>{const timestamp=compactTimestamp(t.latestPostAt);return <button key={t.id} type="button" onClick={()=>c.choose(t)} className="topic-stack" aria-label={`${t.title}，${t.unreadCount} 条未读，${t.recommendedCount??0} 条推荐`} title={t.title}>
        <span className="topic-stack-paper">
          <span className="topic-stack-meta">
            {timestamp&&<time className="topic-stack-time" dateTime={t.latestPostAt||undefined} title={`关联帖最后更新于 ${timestamp.full}`} aria-label={`关联帖最后更新于 ${timestamp.full}`}><span>{timestamp.date}</span><span>{timestamp.time}</span></time>}
            <span className="topic-stack-counts" title={`${t.unreadCount} 条未读，${t.recommendedCount??0} 条推荐`}><span className="topic-stack-count"><span className="tabular-nums">{compactTopicCount(t.unreadCount)}</span><span className="text-[10px] font-normal">未读</span></span><span className="topic-stack-count topic-stack-recommendation-count"><span className="text-[10px] font-normal">推荐</span><span className="tabular-nums">{compactTopicCount(t.recommendedCount??0)}</span></span></span>
          </span>
          <span className="topic-stack-title">{t.title}</span>
        </span>
      </button>})}
    </div>
  </section>;
  if(c.mode==='failure'||c.mode==='error')return <section className="compact-failure-shell" aria-label={c.mode==='failure'?'主题合并失败':'暂时无法确认合并状态'}>
    <div className="compact-failure-card">
      <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-2xl bg-destructive/10 text-destructive"><CircleAlert className="size-6" aria-hidden="true"/></div>
      <h2 className="text-center text-xl font-semibold">{c.mode==='failure'?'主题合并失败':'暂时无法确认合并状态'}</h2>
      {job&&<p className="mt-2 text-center text-sm leading-6 text-muted-foreground">{label} · {job.postCount} 条</p>}
      <div role="alert" className="compact-failure-reason">
        <p className="mb-2 text-xs font-medium text-muted-foreground">{c.mode==='failure'?'失败原因':'错误原因'}</p>
        <p className="text-sm leading-6">{c.mode==='failure'?(job?.error||'这次失败未记录具体原因，请重试后查看新的诊断信息。'):(c.error||'无法连接服务，请检查网络后重新确认。')}</p>
        {c.mode==='failure'&&job?.errorCode&&<p className="mt-3 text-xs text-muted-foreground">错误码：<code>{job.errorCode}</code></p>}
      </div>
      {c.mode==='failure'&&<><p className="mt-4 text-center text-xs leading-5 text-muted-foreground">{job?.canRetry?'本次帖文快照已保留，可重试或返回普通列表。':'本次任务无法直接重试，请返回普通列表重新合并。'}</p>{error}</>}
      <div className="mt-6 grid gap-3">
        {c.mode==='failure'?<>
          {job?.canRetry&&<Button className="h-12 w-full rounded-xl px-6 text-base" disabled={c.busy} onClick={()=>void c.action('retry')}>重试原任务</Button>}
          <Button className="h-12 w-full rounded-xl px-6 text-base" variant="outline" disabled={c.busy} onClick={()=>void c.action('acknowledge-failure')}>返回普通列表</Button>
        </>:<>
          <Button className="h-12 w-full rounded-xl px-6 text-base" disabled={c.busy} onClick={c.reload}>重新确认</Button>
          {c.canLeaveError&&<Button className="h-12 w-full rounded-xl px-6 text-base" variant="outline" onClick={c.normal}>返回普通列表</Button>}
        </>}
      </div>
    </div>
  </section>;
  const phases:Record<string,string>={queued:'排队等待主题任务',snapshotting:'正在读取帖文',analyzing:'正在分析',merging:'正在合并主题',validating:'正在校验结果',saving:'正在保存数据',cancel_requested:'正在停止任务'};
  return <section className={`px-5 py-12 ${filterSide==='left'?'max-md:pl-12':'max-md:pr-12'}`} aria-live="polite" aria-label="主题合并进度"><LoaderCircle className="mb-5 size-6 animate-spin text-muted-foreground"/><h2 className="font-semibold">{c.mode==='checking'?'正在恢复阅读状态':c.mode==='preparing'?'正在固定未读快照':job?.retryAt&&job.status!=='cancel_requested'?'模型调用暂时失败，等待重试':phases[job?.status||'']||'正在准备'}</h2>{job&&<><p className="mt-3 text-sm text-muted-foreground">{label} · 已固定 {job.postCount} 条</p><p className="mt-2 text-sm text-muted-foreground">已完成 {job.batchDone} / {job.batchTotal||'待确定'} 批 · 已用 {Math.floor(job.elapsedSeconds/60)} 分 {job.elapsedSeconds%60} 秒</p><p className="mt-2 text-xs text-muted-foreground">{job.retryAt&&job.status!=='cancel_requested'?`预计 ${new Date(job.retryAt).toLocaleTimeString('zh-CN',{hour12:false})} 后重试；`:job.status==='queued'?'主题任务按顺序处理，尚未调用模型；':''}关闭页面后仍会继续；再次进入可恢复进度。</p></>}{(c.mode==='preparing'||c.mode==='progress')&&<p className="mt-2 text-xs text-muted-foreground">切换分类可查看普通列表；调整时间或质量仍显示本任务进度。</p>}{error}{c.mode==='progress'&&<Button className="mt-6" variant="outline" disabled={c.busy||job?.status==='cancel_requested'} onClick={()=>void c.action('cancel')}>取消合并</Button>}</section>;
}
export function TopicCompactionOffer({controller:c,accent}:{controller:TopicController;accent:string}) {
  if(!c.offer)return null;
  const result=compactHasUnreadTopics(c.offer.result)?c.offer.result:null;
  const resume=!!result&&!c.offer.activeJob;
  const accentStyle={'--compact-accent':accent} as CSSProperties;
  if(resume){const unreadCount=result.topics.reduce((sum,t)=>sum+t.unreadCount,0);return <div data-compact-offer-backdrop className="fixed inset-0 z-50 grid place-items-center bg-black/25 px-3 backdrop-blur-[2px]" onClick={(event)=>{if(event.target===event.currentTarget)c.dismissOffer();}}><div role="dialog" aria-label={`有未读主题合并结果，${result.topics.length} 个主题，${unreadCount} 条未读`} aria-describedby="compact-resume-description" className="compact-offer compact-offer-single relative w-[calc(90%_-_2.7rem)] max-w-[21.6rem] rounded-3xl border p-5" style={accentStyle}>
    <button type="button" aria-label="关闭合并提示" onClick={c.dismissOffer} className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><X className="size-5"/></button>
    <div className="flex items-start gap-3 pr-7">
      <div className="compact-offer-icon flex size-11 shrink-0 items-center justify-center rounded-2xl"><Layers3 className="size-6" aria-hidden="true"/></div>
      <div className="min-w-0">
        <h2 className="compact-offer-accent text-lg font-semibold leading-7">有未读主题合并结果</h2>
        <p id="compact-resume-description" className="mt-1 text-sm leading-6 text-muted-foreground">{result.topics.length} 个主题 · {unreadCount} 条未读，是否进入继续阅读？</p>
      </div>
    </div>
    <div className="mt-5 grid grid-cols-2 gap-2">
      <Button className="compact-offer-primary h-12 min-w-0 rounded-xl px-3 text-sm" disabled={c.busy} onClick={()=>c.viewJob(result.job)}>进入主题</Button>
      <Button variant="outline" className="h-12 min-w-0 rounded-xl px-3 text-sm" disabled={c.busy} onClick={()=>void c.create()}>重新分析</Button>
    </div>
  </div></div>;
  }
  return <div data-compact-offer-backdrop className="fixed inset-0 z-50 grid place-items-center bg-black/25 px-3 backdrop-blur-[2px]" onClick={(event)=>{if(event.target===event.currentTarget)c.dismissOffer();}}><div role="dialog" aria-label="按主题合并未读帖子" aria-describedby="compact-offer-description" className="compact-offer relative w-[calc(90%_-_2.7rem)] max-w-[21.6rem] rounded-3xl border p-5" style={accentStyle}>
    <button type="button" aria-label="关闭合并提示" onClick={c.dismissOffer} className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><X className="size-5"/></button>
    <div className="flex items-start gap-3 pr-7">
      <div className="compact-offer-icon flex size-11 shrink-0 items-center justify-center rounded-2xl"><Layers3 className="size-6" aria-hidden="true"/></div>
      <div className="min-w-0">
        <h2 className="text-lg font-semibold leading-7">{c.offer.activeJob?'主题合并正在进行':<><span className="compact-offer-accent tabular-nums">{c.offer.unreadCount}</span> 条未读帖子</>}</h2>
        <p id="compact-offer-description" className="mt-1 text-sm leading-6 text-muted-foreground">{c.offer.activeJob?'查看整理进度，完成后按主题阅读。':'把相近的帖子放在一起，挑感兴趣的读。'}</p>
      </div>
    </div>
    <div className="mt-5 grid gap-3">
      <Button className="compact-offer-primary h-12 w-full rounded-xl px-6 text-base" disabled={c.busy} onClick={()=>c.offer?.activeJob?c.viewJob(c.offer.activeJob):void c.create()}>{c.offer.activeJob?'查看进度':'按主题合并'}</Button>
    </div>
  </div></div>;
}
