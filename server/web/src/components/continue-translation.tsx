import { useEffect, useRef } from 'react';
import { Languages, LoaderCircle } from 'lucide-react';
import type { Post } from '../App';
import { readerJson } from '../lib/reader-json';

type Status = {
  xPostId: string;
  translation?: string;
  translationCursor?: string;
  status?: string;
  error?: string;
};

export function ContinueTranslation({post, run}: {post:Post;run:(post:Post, start:boolean)=>void}) {
  const busy=post.translationStatus==='queued'||post.translationStatus==='translating';
  // A reload during a claim only resumes status reads, never the POST.
  useEffect(()=>{ if(busy)run(post,false); },[busy,post.id,post.translationCursor]);
  return <span data-post-swipe-ignore className="relative z-10 mt-1 inline-flex flex-wrap items-center gap-x-2 align-middle"
    onClick={event=>event.stopPropagation()}>
    <button type="button" disabled={busy} aria-busy={busy}
      className="inline-flex min-h-8 items-center gap-1 rounded-full bg-primary/10 px-3 text-sm font-medium text-primary hover:bg-primary/15 disabled:opacity-75"
      onClick={()=>run(post,true)}>
      {busy?<LoaderCircle className="size-4 animate-spin"/>:<Languages className="size-4"/>}
      {busy?'正在翻译…':'继续翻译'}
    </button>
    {!busy&&post.translationError&&<span role="alert" className="text-xs text-destructive">{post.translationError}</span>}
  </span>;
}

// Own the poll at reader level. Collapsing a post or opening its detail must
// not lose the response or start a second loop for another copy of the post.
export function usePostContinuation(update:(post:Post)=>void) {
  const active=useRef(new Map<string,AbortController>());
  useEffect(()=>()=>{
    active.current.forEach(controller=>controller.abort());
    active.current.clear();
  },[]);
  return async (post:Post,start:boolean)=>{
    const cursor=post.translationCursor;
    if(!cursor || active.current.has(cursor))return;
    const controller=new AbortController();
    const {signal}=controller;
    active.current.set(cursor,controller);
    const url='/api/posts/'+encodeURIComponent(post.id);
    const publish=(changes:Partial<Post>)=>{
      if(!signal.aborted)update({...post,thread:undefined,replyParent:undefined,...changes});
    };
    try {
      let data:Status|undefined;
      if(start){
        publish({translationStatus:'queued',translationManual:true,translationError:undefined});
        const response=await fetch(url+'/translate/continue?cursor='+encodeURIComponent(cursor),{
          method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(20_000)]),
        });
        data=await response.json() as Status;
        // Another tab already finished this exact batch. Adopt its result.
        if(!response.ok&&response.status!==409)throw new Error(data.error||'续译请求失败');
      }
      for(let i=0;i<300&&!signal.aborted;i++){
        if(data && data.status!=='queued' && data.status!=='translating'){
          if(data.xPostId!==post.xPostId || !data.translation)throw new Error('原帖已更新，请刷新列表');
          publish({translation:data.translation,translationCursor:data.translationCursor,translationStatus:data.status,
            translationManual:false,translationError:data.status==='failed'?'本段翻译失败，请重试':undefined});
          return;
        }
        await new Promise(resolve=>window.setTimeout(resolve,i===0?500:1000));
        data=await readerJson<Status>(url+'/translation',signal);
      }
      throw new Error('等待超时，请重试');
    } catch(error){
      publish({translationStatus:'failed',translationManual:false,translationError:
        error instanceof Error && error.name==='Error'?error.message:'未能获取译文，请重试'});
    } finally {
      if(active.current.get(cursor)===controller)active.current.delete(cursor);
    }
  };
}
