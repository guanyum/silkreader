import { useCallback, useEffect, useRef, useState } from 'react';
import { requestReaderAction } from '../lib/reader-actions';

export type CompactJob={id:string;status:string;filter:{category:string;dateRange:string;qualityMin:number;qualityMax:number;sourceIds:number[];search:string};postCount:number;batchDone:number;batchTotal:number;createdAt:string;completedAt?:string|null;elapsedSeconds:number;retryAt?:number|null;failureVersion:number;canRetry:boolean;error:string|null;errorCode:string|null};
export type CompactTopic={id:number;title:string;unreadCount:number;allUnreadCount:number;recommendedCount:number;unassessedUnreadCount:number;latestPostAt:string|null};
type ViewMode='all'|'recommended';
type Directory={job:CompactJob;topics:CompactTopic[];allTopics?:CompactTopic[];viewToken:string;viewMode:ViewMode;allUnreadCount:number;recommendedUnreadCount:number;unassessedUnreadCount:number;unassignedUnreadCount:number};
type Context={activeJob:CompactJob|null;unacknowledgedFailure:CompactJob|null;result:Directory|null;unreadCount:number;requestedJob:CompactJob|null};
type Mode='checking'|'normal'|'preparing'|'progress'|'failure'|'directory'|'topic'|'error';
const active=(job:CompactJob)=>!['succeeded','failed','cancelled'].includes(job.status);
export const compactShouldOffer=(count:number,threshold=30)=>count>threshold;
export const compactHasUnreadTopics=(result:Directory|null)=>!!result?.topics.some(topic=>topic.unreadCount>0);
export const compactMatchesCategory=(job:Pick<CompactJob,'filter'>,query:string)=>(new URLSearchParams(query).get('category')||'')===job.filter.category;
const endpoint='/api/topic-compactions';
async function request<T>(url:string,method='GET',body?:unknown):Promise<T>{
  const controller=new AbortController(),timer=window.setTimeout(()=>controller.abort(),20000);
  try{const response=await fetch(url,{method,signal:controller.signal,...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})});const data=await response.json();if(!response.ok)throw Object.assign(new Error(data.error||'操作失败，请重试'),{status:response.status,code:data.code});return data;}finally{window.clearTimeout(timer);}
}
function route(jobId?:string,topicId?:number,replace=false,recommendedOnly=false){
  const url=new URL(window.location.href);
  url.searchParams.delete('compact');
  url.searchParams.delete('topic');
  url.searchParams.delete('viewMode');
  if(jobId)url.searchParams.set('compact',jobId);
  if(topicId)url.searchParams.set('topic',String(topicId));
  if(jobId&&recommendedOnly)url.searchParams.set('viewMode','recommended');
  // A reset on an unrelated page (e.g. opening an author from Settings) must
  // not discard that page's history state when there is no topic URL to clear.
  if (replace && url.href === window.location.href) return;
  window.history[replace?'replaceState':'pushState']({},'',url);
}
const routeIdentity=()=>{const q=new URLSearchParams(window.location.search);return `${q.get('compact')||''}:${q.get('topic')||''}:${q.get('compact')&&q.get('viewMode')==='recommended'?'recommended':'all'}`;};
const viewKey=(id:string,recommendedOnly:boolean)=>`${id}:${recommendedOnly?'recommended':'all'}`;
const directoryUrl=(id:string,recommendedOnly:boolean,viewToken?:string)=>`${endpoint}/${encodeURIComponent(id)}/topics?${new URLSearchParams({viewMode:recommendedOnly?'recommended':'all',...(viewToken?{viewToken}:{})})}`;
type ViewSnapshot={viewToken:string;createdAt:number};
const snapshot=(viewToken:string):ViewSnapshot=>{const at=Number(viewToken.split('.')[0]);return {viewToken,createdAt:Number.isSafeInteger(at)&&at>0?Math.min(at,Date.now()):Date.now()};};
const maxSnapshotAge=23*60*60*1000;
export function useTopicCompaction(enabled:boolean,filterQuery:string,offerEnabled:boolean,offerThreshold:number,actionRetryCount=3,readActions?:{beginRead:()=>((()=>void)|null);onConfirmed:()=>void;beforeNavigate?:()=>void}){
  const [mode,setMode]=useState<Mode>(enabled?'checking':'normal'),[job,setJob]=useState<CompactJob|null>(null),[directory,setDirectory]=useState<Directory|null>(null),[selectedTopic,setSelectedTopic]=useState<CompactTopic|null>(null);
  const [offer,setOffer]=useState<Context|null>(null),[lastResult,setLastResult]=useState<Directory|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[epoch,setEpoch]=useState(0);
  const [readFailure,setReadFailure]=useState('');
  const [recommendedOnly,updateRecommendedOnly]=useState(false);
  const revision=useRef(0),previous=useRef<string|null>(null),wasEnabled=useRef(false),pendingCreate=useRef<{key:string;filters:Record<string,unknown>}|null>(null),synchronousBusy=useRef(false);
  const creationRejected=useRef(false);
  const offerRevision=useRef(0);
  const offerEnabledRef=useRef(offerEnabled);offerEnabledRef.current=offerEnabled;
  const offerThresholdRef=useRef(offerThreshold);offerThresholdRef.current=offerThreshold;
  const dismissOffer=useCallback(()=>{offerRevision.current++;setOffer(null);},[]);
  useEffect(()=>{if(!offerEnabled)dismissOffer();},[offerEnabled,dismissOffer]);
  useEffect(()=>{
    if(!enabled)return;
    // Match the unread refresh notice, including scrolling during a pending context request.
    const onScroll=()=>{if(window.scrollY>2)dismissOffer();};
    window.addEventListener('scroll',onScroll,{passive:true});
    return()=>window.removeEventListener('scroll',onScroll);
  },[enabled,dismissOffer]);
  const modeRef=useRef(mode);modeRef.current=mode;
  const jobRef=useRef(job);jobRef.current=job;
  const directoryRef=useRef(directory);directoryRef.current=directory;
  const selectedTopicRef=useRef(selectedTopic);selectedTopicRef.current=selectedTopic;
  const recommendedRef=useRef(recommendedOnly);recommendedRef.current=recommendedOnly;
  const beforeNavigateRef=useRef(readActions?.beforeNavigate);beforeNavigateRef.current=readActions?.beforeNavigate;
  const viewSnapshots=useRef(new Map<string,ViewSnapshot>(directory?[[viewKey(directory.job.id,recommendedOnly),snapshot(directory.viewToken)]]:[]));
  const topicMetadata=useRef(new Map<string,CompactTopic>());
  const lastRoute=useRef(routeIdentity());
  const scrollPositions=useRef(new Map<string,number>());
  const visibleRoute=useRef<string|null>(null);
  const pendingScroll=useRef<{identity:string;viewToken:string;top:number}|null>(null);
  const enabledRef=useRef(enabled);enabledRef.current=enabled;
  const queryRef=useRef(filterQuery);queryRef.current=filterQuery;
  // Only directories restore raw pixels. Topic positions belong to App's cached
  // content/anchor snapshot, never to a newly fetched first page.
  const recordDirectoryScroll=useCallback((transition=false)=>{if(visibleRoute.current&&modeRef.current==='directory'&&(transition||window.location.pathname==='/'&&visibleRoute.current===routeIdentity()))scrollPositions.current.set(visibleRoute.current,window.scrollY||0);},[]);
  const saveScroll=useCallback(()=>{beforeNavigateRef.current?.();recordDirectoryScroll(true);},[recordDirectoryScroll]);
  const currentSnapshot=useCallback((id:string,recommended:boolean)=>{const key=viewKey(id,recommended),cached=viewSnapshots.current.get(key);if(cached&&Date.now()-cached.createdAt<maxSnapshotAge)return cached;viewSnapshots.current.delete(key);return undefined;},[]);
  const rememberDirectory=useCallback((data:Directory,recommended:boolean)=>{const key=viewKey(data.job.id,recommended);if(viewSnapshots.current.get(key)?.viewToken!==data.viewToken)viewSnapshots.current.set(key,snapshot(data.viewToken));for(const topic of data.allTopics??data.topics)topicMetadata.current.set(`${key}:${topic.id}`,topic);},[]);
  const loadDirectory=useCallback(async(id:string,recommended:boolean,version:number,fresh=false)=>{
    const key=viewKey(id,recommended);if(fresh)viewSnapshots.current.delete(key);
    const cached=currentSnapshot(id,recommended);
    try{return await request<Directory>(directoryUrl(id,recommended,cached?.viewToken));}
    catch(error){
      if(!cached||(error as Error&{code?:string}).code!=='VIEW_EXPIRED'||version!==revision.current)throw error;
      if(viewSnapshots.current.get(key)===cached)viewSnapshots.current.delete(key);
      // Server expiry may precede the conservative client deadline after clock
      // drift. Retry this read once with a fresh cutoff, never with another scope.
      return await request<Directory>(directoryUrl(id,recommended));
    }
  },[currentSnapshot]);
  const navigate=useCallback((id?:string,topicId?:number,replace=false,recommended=false)=>{route(id,topicId,replace,recommended);lastRoute.current=routeIdentity();},[]);
  const normal=useCallback(()=>{saveScroll();viewSnapshots.current.clear();topicMetadata.current.clear();revision.current++;modeRef.current='normal';jobRef.current=null;directoryRef.current=null;selectedTopicRef.current=null;recommendedRef.current=false;visibleRoute.current=null;pendingScroll.current=null;updateRecommendedOnly(false);setMode('normal');setJob(null);setDirectory(null);setSelectedTopic(null);setOffer(null);setError('');pendingCreate.current=null;navigate(undefined,undefined,true);},[navigate,saveScroll]);
  const openJob=useCallback(async(next:CompactJob,topicId?:number,changeRoute=true,recommended=false)=>{
    const version=++revision.current;jobRef.current=next;recommendedRef.current=recommended;directoryRef.current=null;pendingScroll.current=null;updateRecommendedOnly(recommended);setJob(next);setDirectory(null);setOffer(null);setError('');setReadFailure('');
    if(selectedTopicRef.current?.id!==topicId){selectedTopicRef.current=null;setSelectedTopic(null);}
    if(changeRoute)navigate(next.id,topicId,false,recommended);
    if(active(next)){modeRef.current='progress';setMode('progress');return;}
    if(next.status==='failed'){modeRef.current='failure';setMode('failure');return;}
    if(next.status==='cancelled'){normal();return;}
    modeRef.current='checking';setMode('checking');
    try{
      const previousSnapshot=currentSnapshot(next.id,recommended);
      const data=await loadDirectory(next.id,recommended,version);if(version!==revision.current)return;rememberDirectory(data,recommended);
      // Recommended directories hide empty cards, but their topic stays selected
      // when switching or opening a deep link with no recommended matches.
      const previousTopic=previousSnapshot?.viewToken===data.viewToken?topicMetadata.current.get(`${viewKey(next.id,recommended)}:${topicId}`):undefined;
      const chosen=data.topics.find(t=>t.id===topicId)??data.allTopics?.find(t=>t.id===topicId)??(previousTopic?{...previousTopic,unreadCount:0,allUnreadCount:0,recommendedCount:0,unassessedUnreadCount:0,latestPostAt:null}:undefined);
      directoryRef.current=data;selectedTopicRef.current=chosen??null;setJob(data.job);jobRef.current=data.job;setDirectory(data);setLastResult(data);setSelectedTopic(chosen??null);modeRef.current=chosen?'topic':'directory';setMode(modeRef.current);
      if(topicId&&!chosen)navigate(next.id,undefined,true,recommended);
      const identity=routeIdentity();visibleRoute.current=identity;pendingScroll.current={identity,viewToken:data.viewToken,top:chosen?0:scrollPositions.current.get(identity)??0};
    }
    catch(e){if(version===revision.current){setError((e as Error).message);setMode('error');}}
  },[normal,navigate,loadDirectory,rememberDirectory,currentSnapshot]);
  const takeScrollRestore=useCallback(()=>{
    const pending=pendingScroll.current;
    if(!pending||modeRef.current!=='topic'||pending.identity!==routeIdentity()||pending.viewToken!==directoryRef.current?.viewToken)return null;
    pendingScroll.current=null;return 0;
  },[]);
  useEffect(()=>{
    if(!enabled)return;
    const onScroll=()=>recordDirectoryScroll();window.addEventListener('scroll',onScroll,{passive:true});
    return()=>window.removeEventListener('scroll',onScroll);
  },[enabled,recordDirectoryScroll]);
  useEffect(()=>{
    const pending=pendingScroll.current;
    if(!enabled||mode!=='directory'||!pending||!window.requestAnimationFrame)return;
    let cancelled=false;
    const restore=()=>{if(cancelled||pendingScroll.current!==pending||modeRef.current!=='directory'||pending.identity!==routeIdentity())return;pendingScroll.current=null;window.scrollTo({top:pending.top,behavior:'auto'});};
    window.requestAnimationFrame(()=>window.requestAnimationFrame(restore));
    return()=>{cancelled=true;};
  },[enabled,mode,directory?.viewToken]);
  const enter=useCallback(async(checkActivity:boolean,passive=false)=>{
    saveScroll();const version=++revision.current;++offerRevision.current;lastRoute.current=routeIdentity();pendingScroll.current=null;if(!passive){modeRef.current='checking';setMode('checking');}setError('');setOffer(null);
    try{
      const url=new URL(window.location.href),id=url.searchParams.get('compact');
      const recommended=!!id&&url.searchParams.get('viewMode')==='recommended';recommendedRef.current=recommended;updateRecommendedOnly(recommended);
      if(id){const data=await request<{job:CompactJob}>(`${endpoint}/${encodeURIComponent(id)}`);if(version!==revision.current)return;if(!active(data.job)||compactMatchesCategory(data.job,queryRef.current)){await openJob(data.job,Number(url.searchParams.get('topic'))||undefined,false,url.searchParams.get('viewMode')==='recommended');return;}navigate(undefined,undefined,true);}
      const data=await request<Omit<Context,'unreadCount'>>(`${endpoint}/context?${queryRef.current}&detail=activity`);if(version!==revision.current)return;setLastResult(data.result);
      if(checkActivity&&data.activeJob&&compactMatchesCategory(data.activeJob,queryRef.current)){await openJob(data.activeJob,undefined,true);return;}
      if(checkActivity&&data.unacknowledgedFailure&&compactMatchesCategory(data.unacknowledgedFailure,queryRef.current)){await openJob(data.unacknowledgedFailure,undefined,true);return;}
      // The ordinary list must finish loading before either kind of offer is shown.
      viewSnapshots.current.clear();topicMetadata.current.clear();recommendedRef.current=false;updateRecommendedOnly(false);setJob(null);setSelectedTopic(null);setDirectory(null);setMode('normal');visibleRoute.current=null;
    }catch(e){if(version===revision.current){if(passive)setMode('normal');else{setError((e as Error).message);setMode('error');}}}
  },[openJob,navigate,saveScroll]);
  useEffect(()=>{
    if(!enabled){if(wasEnabled.current)saveScroll();wasEnabled.current=false;revision.current++;return;}
    const initial=!wasEnabled.current;wasEnabled.current=true;
    const changed=previous.current!==null&&previous.current!==filterQuery;
    previous.current=filterQuery;
    if(changed&&['progress','preparing'].includes(modeRef.current)){
      const runningCategory=jobRef.current?.filter.category??String(pendingCreate.current?.filters.category??'');
      if((new URLSearchParams(filterQuery).get('category')||'')===runningCategory)return;
    }
    if(changed){saveScroll();viewSnapshots.current.clear();topicMetadata.current.clear();navigate(undefined,undefined,true);revision.current++;recommendedRef.current=false;updateRecommendedOnly(false);setJob(null);setDirectory(null);setSelectedTopic(null);setMode('normal');}
    if(!initial&&!changed&&(pendingCreate.current||['progress','preparing'].includes(modeRef.current)))return;
    // Returning from an author/settings view must not blank an already-loaded
    // ordinary list while its background context check is pending. App may
    // already be restoring its reading snapshot in this same effect flush.
    const resumeNormal=initial&&!changed&&modeRef.current==='normal'&&!new URLSearchParams(window.location.search).has('compact');
    void enter(true,changed||resumeNormal);
    return()=>{revision.current++;};
  },[enabled,filterQuery,epoch,enter,navigate,saveScroll]);
  useEffect(()=>{const pop=()=>{const identity=routeIdentity();if(identity===lastRoute.current)return;lastRoute.current=identity;if(enabledRef.current)void enter(false);};window.addEventListener('popstate',pop);return()=>window.removeEventListener('popstate',pop);},[enter]);
  useEffect(()=>{
    if(!enabled||mode!=='progress'||!job)return;
    let disposed=false,inFlight=false;const id=job.id;
    const poll=async()=>{if(disposed||inFlight||document.hidden)return;inFlight=true;try{const data=await request<{job:CompactJob}>(`${endpoint}/${id}`);if(disposed)return;setJob(data.job);setError('');if(!active(data.job))await openJob(data.job,undefined,false);}catch(e){if(!disposed)setError((e as Error).message);}finally{inFlight=false;}};
    const timer=window.setInterval(()=>void poll(),2500);const visible=()=>void poll();document.addEventListener('visibilitychange',visible);void poll();
    return()=>{disposed=true;window.clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
  },[enabled,mode,job?.id,openJob]);
  const afterListLoad=useCallback(async()=>{
    if(!enabledRef.current||!offerEnabledRef.current||modeRef.current!=='normal')return;
    const query=queryRef.current,version=revision.current,offerVersion=++offerRevision.current;
    try{const data=await request<Context>(`${endpoint}/context?${query}`);if(query!==queryRef.current||version!==revision.current||modeRef.current!=='normal'||!enabledRef.current||!offerEnabledRef.current)return;setLastResult(data.result);if(offerVersion===offerRevision.current&&window.scrollY<=2)setOffer(data.activeJob||compactHasUnreadTopics(data.result)||compactShouldOffer(data.unreadCount,offerThresholdRef.current)?data:null);}catch{/* A failed compact prompt check never interrupts ordinary reading. */}
  },[]);
  const create=useCallback(async()=>{
    if(synchronousBusy.current)return;
    const startedCategory=new URLSearchParams(queryRef.current).get('category')||'';
    const filters=jobRef.current&&['directory','topic'].includes(modeRef.current)?{...jobRef.current.filter}:Object.fromEntries(new URLSearchParams(queryRef.current));
    saveScroll();viewSnapshots.current.clear();topicMetadata.current.clear();synchronousBusy.current=true;creationRejected.current=false;recommendedRef.current=false;updateRecommendedOnly(false);setBusy(true);modeRef.current='preparing';setMode('preparing');setError('');setOffer(null);revision.current++;
    const pending=pendingCreate.current??{key:crypto.randomUUID(),filters};pendingCreate.current=pending;
    try{
      let next:CompactJob|null=null;
      try{next=(await request<{job:CompactJob}>(endpoint,'POST',{filters:pending.filters,idempotencyKey:pending.key})).job;}
      catch(first){
        const data=await request<Context>(`${endpoint}/context?${new URLSearchParams({...pending.filters,idempotencyKey:pending.key} as Record<string,string>)}`);
        next=data.requestedJob??data.activeJob;
        if(!next){
          const status=(first as Error&{status?:number}).status;
          if(status&&status>=400&&status<500){pendingCreate.current=null;creationRejected.current=true;}
          throw first;
        }
      }
      pendingCreate.current=null;if(startedCategory===(new URLSearchParams(queryRef.current).get('category')||'')&&compactMatchesCategory(next,queryRef.current))await openJob(next);
    }catch(e){if(startedCategory===(new URLSearchParams(queryRef.current).get('category')||'')){setError((e as Error).message);setMode('error');}}finally{pendingCreate.current=null;synchronousBusy.current=false;setBusy(false);}
  },[openJob,saveScroll]);
  const action=async(name:'cancel'|'retry'|'acknowledge-failure')=>{
    if(!job||synchronousBusy.current)return;synchronousBusy.current=true;setBusy(true);setError('');
    try{const data=await request<{job:CompactJob}>(`${endpoint}/${job.id}/${name}`,'POST',{failureVersion:job.failureVersion});if(name==='acknowledge-failure')normal();else await openJob(data.job,undefined,false);}catch(e){setError((e as Error).message);}finally{synchronousBusy.current=false;setBusy(false);}
  };
  const setRecommendedOnly=useCallback((next:boolean)=>{
    const currentJob=jobRef.current;
    if(!currentJob||currentJob.status!=='succeeded'||next===recommendedRef.current)return;
    saveScroll();
    const topicId=Number(new URLSearchParams(window.location.search).get('topic'))||undefined;
    void openJob(currentJob,topicId,true,next);
  },[openJob,saveScroll]);
  const back=async()=>{const currentJob=jobRef.current;if(!currentJob)return;saveScroll();navigate(currentJob.id,undefined,true,recommendedRef.current);await openJob(currentJob,undefined,false,recommendedRef.current);};
  const readTopic=async()=>{
    if(!job||!directory||!selectedTopic||synchronousBusy.current||modeRef.current!=='topic'||directoryRef.current?.viewToken!==directory.viewToken)return;
    const release=readActions?.beginRead();if(readActions&&!release)return;
    synchronousBusy.current=true;setBusy(true);setError('');setReadFailure('');
    const currentJob=job,currentTopic=selectedTopic,currentDirectory=directory;
    const version=++revision.current,currentRoute=routeIdentity(),currentQuery=queryRef.current;
    const stillCurrent=()=>enabledRef.current&&version===revision.current&&currentQuery===queryRef.current&&currentRoute===routeIdentity()&&jobRef.current?.id===currentJob.id&&modeRef.current==='topic';
    try{
      // Keep the exact signed view snapshot for every request-local retry.
      const response=await requestReaderAction(`${endpoint}/${currentJob.id}/topics/${currentTopic.id}/read`,{viewToken:currentDirectory.viewToken,actionKey:crypto.randomUUID()},actionRetryCount);
      const updated=await response.json() as Directory&{affected:number};
      const current=stillCurrent();if(current)saveScroll();readActions?.onConfirmed();
      if(!current)return;
      rememberDirectory(updated,recommendedRef.current);setJob(updated.job);jobRef.current=updated.job;setDirectory(updated);directoryRef.current=updated;setLastResult(updated);setSelectedTopic(null);selectedTopicRef.current=null;modeRef.current='directory';setMode('directory');navigate(currentJob.id,undefined,true,recommendedRef.current);
      const identity=routeIdentity();visibleRoute.current=identity;pendingScroll.current={identity,viewToken:updated.viewToken,top:scrollPositions.current.get(identity)??0};
    }catch{
      if(stillCurrent())setReadFailure('已读提交未确认，请重试');
    }finally{release?.();synchronousBusy.current=false;setBusy(false);}
  };
  const refreshDirectory=useCallback(async()=>{
    const currentJob=jobRef.current;
    if(!enabledRef.current||modeRef.current!=='directory'||!currentJob||synchronousBusy.current)return;
    saveScroll();const version=++revision.current;setError('');
    try{
      const data=await loadDirectory(currentJob.id,recommendedRef.current,version,true);
      if(version!==revision.current||modeRef.current!=='directory')return;
      rememberDirectory(data,recommendedRef.current);setJob(data.job);jobRef.current=data.job;setDirectory(data);directoryRef.current=data;setLastResult(data);
    }catch(e){if(version===revision.current&&modeRef.current==='directory')setError((e as Error).message);}
  },[loadDirectory,rememberDirectory,saveScroll]);
  const refreshTopic=useCallback(()=>{if(!job||!selectedTopic)return;saveScroll();viewSnapshots.current.delete(viewKey(job.id,recommendedRef.current));void openJob(job,selectedTopic.id,false,recommendedRef.current);},[job,selectedTopic,openJob,saveScroll]);
  const inTopic=enabled&&mode==='topic'&&!!selectedTopic;
  return {mode,job,directory,selectedTopic,offer,lastResult,error,busy,readFailure,dismissReadFailure:()=>setReadFailure(''),inTopic,recommendedOnly,setRecommendedOnly,recommendationPending:mode==='checking'&&!!job,takeScrollRestore,topicViewKey:inTopic?`${job!.id}:${selectedTopic!.id}:${recommendedOnly?'recommended':'all'}`:null,canLeaveError:(creationRejected.current||!!job&&!active(job))&&!pendingCreate.current,
    blocked:enabled&&mode!=='normal'&&!inTopic,
    listPath:inTopic?`${endpoint}/${job!.id}/topics/${selectedTopic!.id}/entries`:null,
    listQuery:inTopic?new URLSearchParams({limit:'50',viewToken:directory!.viewToken}).toString():null,
    normal,create,afterListLoad,action,back,readTopic,refreshDirectory,
    refreshTopic,
    dismissOffer,
    viewJob:(next:CompactJob)=>{saveScroll();void openJob(next);},
    choose:(topic:CompactTopic)=>{if(!jobRef.current||!directoryRef.current)return;saveScroll();if(!currentSnapshot(jobRef.current.id,recommendedRef.current)){void openJob(jobRef.current,topic.id,true,recommendedRef.current);return;}revision.current++;selectedTopicRef.current=topic;setSelectedTopic(topic);modeRef.current='topic';setMode('topic');navigate(jobRef.current.id,topic.id,false,recommendedRef.current);const identity=routeIdentity();visibleRoute.current=identity;pendingScroll.current={identity,viewToken:directoryRef.current.viewToken,top:0};},
    reload:()=>pendingCreate.current?void create():void enter(true),
    reset:()=>{if(pendingCreate.current||['progress','preparing'].includes(modeRef.current))return;normal();setMode('checking');setEpoch(v=>v+1);},
  };
}
export type TopicController=ReturnType<typeof useTopicCompaction>;
