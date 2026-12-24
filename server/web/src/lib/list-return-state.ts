import { matchesFavorite } from './favorite-state.ts';
import type { TimelineSnapshot, Post } from '../App';

export type ListPosition = { top:number; anchors:Array<{key:string;offset:number}> };
const nodes = (doc:Document) => [...doc.querySelectorAll<HTMLElement>('[data-reader-list-surface] [data-aggregate-key], [data-reader-list-surface] article[data-post-id]')];
const key = (node:HTMLElement) => node.dataset.aggregateKey ? `group:${node.dataset.aggregateKey}` : `post:${node.dataset.postId}`;
const toolbarBottom = (doc:Document) => Math.max(0,doc.querySelector<HTMLElement>('[data-timeline-toolbar]')?.getBoundingClientRect().bottom??0);
export function captureListPosition(doc:Document,win:Window):ListPosition {
  const edge=toolbarBottom(doc);
  const visible=nodes(doc).map(node=>({node,rect:node.getBoundingClientRect()})).filter(({rect})=>rect.bottom>edge);
  // A tall aggregate can begin far above the viewport. Prefer its visible member
  // over the wrapper so changes inside that group do not shift the return point.
  const candidates=visible.filter(({node,rect})=>!node.dataset.aggregateKey||rect.top>=edge||!visible.some(other=>other.node.dataset.postId&&node.contains(other.node)&&other.rect.top<win.innerHeight));
  return {top:win.scrollY,anchors:candidates.sort((a,b)=>a.rect.top-b.rect.top).slice(0,8).map(({node,rect})=>({key:key(node),offset:rect.top-edge}))};
}
// Keep tracking natural layout changes until the next user action or navigation.
// No timer guesses when cached images, masonry and fonts have finished laying out.
export function restoreListPosition(position:ListPosition,valid:()=>boolean,doc:Document,win:Window,onFinish:()=>void=()=>{}) {
  let stopped=false,frame:number|null=null;
  const stop=()=>{if(stopped)return;stopped=true;if(frame!==null)win.cancelAnimationFrame(frame);observer?.disconnect();for(const event of ['wheel','touchstart','pointerdown','keydown'])win.removeEventListener(event,interrupt,true);doc.removeEventListener('load',queue,true);win.removeEventListener('resize',queue);doc.fonts?.removeEventListener('loadingdone',queue);onFinish();};
  const align=()=>{frame=null;if(stopped)return;if(!valid()){stop();return;}const elements=nodes(doc);const anchor=position.anchors.map(saved=>({saved,node:elements.find(node=>key(node)===saved.key)})).find(item=>item.node);const top=anchor?Math.max(0,win.scrollY+anchor.node!.getBoundingClientRect().top-toolbarBottom(doc)-anchor.saved.offset):position.anchors.length?0:position.top;if(Math.abs(win.scrollY-top)>1)win.scrollTo({top,behavior:'auto'});};
  function queue(){if(!stopped&&frame===null)frame=win.requestAnimationFrame(align);}
  function interrupt(event:Event){if(event.isTrusted)stop();}
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(queue);
  const surface=doc.querySelector('[data-reader-list-surface]');if(surface)observer?.observe(surface);
  for(const event of ['wheel','touchstart','pointerdown','keydown'])win.addEventListener(event,interrupt,true);
  doc.addEventListener('load',queue,true);win.addEventListener('resize',queue);doc.fonts?.addEventListener('loadingdone',queue);void doc.fonts?.ready.then(queue,()=>{});
  frame=win.requestAnimationFrame(()=>{frame=null;queue();});
  return stop;
}

export function reconcileListSnapshot(snapshot:TimelineSnapshot|null,ids:readonly string[],fields:Partial<Pick<Post,'unread'|'favorite'|'favoriteTime'|'favoriteKind'>>):TimelineSnapshot|null {
  if(!snapshot||typeof snapshot.onlyUnread!=='boolean'||typeof snapshot.onlyFavorites!=='boolean')return null;
  const affected=new Set(ids),update=(post:Post):Post=>({...post,...(affected.has(post.id)?fields:{}),...(post.thread?{thread:post.thread.map(update)}:{})});
  const all=new Map([...snapshot.posts,...Object.values(snapshot.membersByKey).flatMap(state=>state.posts)].map(post=>[post.id,post]));
  const changed=[...all.values()].filter(post=>affected.has(post.id)&&fields.unread!==undefined&&post.unread!==fields.unread);
  const delta=changed.reduce((sum,post)=>sum+(post.unread?-1:1),0);
  const retained=new Set(snapshot.autoReadRetained);
  for(const post of changed){if(fields.unread===false)retained.add(post.id);else retained.delete(post.id);}
  const changes=new Map(changed.map(post=>[post.id,post.unread?-1:1]));
  let groupDelta=0;
  const aggregates=snapshot.aggregates.map(group=>{
    const members=snapshot.membersByKey[group.xPostId]?.posts??[];
    const matched=members.reduce((sum,member)=>sum+(member.treeReadable!==false?changes.get(member.id)??0:0),0);
    const context=members.reduce((sum,member)=>sum+(member.treeReadable===false&&(member.treeCountsAsMember??member.treeContextReadable)?changes.get(member.id)??0:0),0);
    const matchedUnreadCount=Math.max(0,group.matchedUnreadCount+matched);
    const rootUnread=affected.has(String(group.localPostId))&&fields.unread!==undefined?fields.unread:group.rootUnread;
    const wasUnread=group.entryUnread??(group.matchedUnreadCount>0),entryUnread=matchedUnreadCount>0||(group.rootMatches===true&&rootUnread);
    if(wasUnread&&!entryUnread){retained.add(`agg:${group.xPostId}`);groupDelta--;}
    if(!wasUnread&&entryUnread){retained.delete(`agg:${group.xPostId}`);groupDelta++;}
    return {...group,rootUnread,entryUnread,unreadCount:Math.max(0,group.unreadCount+matched+context),matchedUnreadCount,...(affected.has(String(group.localPostId))&&fields.favorite!==undefined?{favorite:fields.favorite,favoriteKind:fields.favoriteKind??group.favoriteKind}:{})};
  });
  const singleDelta=snapshot.posts.filter(post=>affected.has(post.id)&&fields.unread!==undefined&&post.unread!==fields.unread).reduce((sum,post)=>sum+(post.unread?-1:1),0);
  const outerDelta=singleDelta+groupDelta;
  const favoriteDelta=snapshot.onlyFavorites&&fields.favorite!==undefined?snapshot.posts.filter(post=>affected.has(post.id)).reduce((sum,post)=>sum+Number(matchesFavorite({...post,...fields},snapshot.favoriteFilter))-Number(matchesFavorite(post,snapshot.favoriteFilter)),0):0;
  const failures=new Set(snapshot.autoReadFailures);if(fields.unread!==undefined)ids.forEach(id=>failures.delete(id));
  return {...snapshot,autoReadFailures:failures,posts:snapshot.posts.map(update),membersByKey:Object.fromEntries(Object.entries(snapshot.membersByKey).map(([id,state])=>[id,{...state,posts:state.posts.map(update)}])),aggregates,autoReadRetained:retained,unreadTotal:Math.max(0,snapshot.unreadTotal+(snapshot.showingAggregates?outerDelta:delta)),postTotal:Math.max(0,snapshot.postTotal+favoriteDelta+(snapshot.onlyUnread?(snapshot.showingAggregates?outerDelta:delta):0))};
}
