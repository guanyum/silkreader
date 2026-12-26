import { t } from '../i18n.ts';
import { useEffect, useRef } from 'react';
import { Languages, LoaderCircle } from 'lucide-react';
import type { Language } from '../../../shared/languages';
import type { Post } from '../App';
import { readerJson } from '../lib/reader-json';

type Status = {
  xPostId: string;
  translation?: string;
  translationTarget?: Language;
  reason?: string;
  skipReason?: string;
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
      {busy?t('正在翻译…'):t('继续翻译')}
    </button>
    {!busy&&post.translationError&&<span role="alert" className="text-xs text-destructive">{post.translationError}</span>}
  </span>;
}

// Own the poll at reader level. Collapsing a post or opening its detail must
// not lose the response or start a second loop for another copy of the post.
export function usePostContinuation(update:(post:Post)=>void, reportError:(message:string)=>void) {
  const active=useRef(new Map<string,AbortController>());
  useEffect(()=>()=>{
    active.current.forEach(controller=>controller.abort());
    active.current.clear();
  },[]);
  return async (post:Post,start:boolean,retranslate?:Language)=>{
    // Continuation and replacement are mutually exclusive writes to one post.
    const cursor=post.translationCursor;
    if(!post.id || (!cursor && !retranslate) || active.current.has(post.id))return;
    const controller=new AbortController();
    const {signal}=controller;
    active.current.set(post.id,controller);
    const url='/api/posts/'+encodeURIComponent(post.id);
    const publish=(changes:Partial<Post>)=>{
      if(!signal.aborted)update({...post,thread:undefined,replyParent:undefined,...changes});
    };
    try {
      let data:Status|undefined;
      if(start){
        publish({translationStatus:'queued',translationManual:true,translationError:undefined});
        const operation = retranslate ? '/translate?retranslate=1&target='+encodeURIComponent(retranslate)
          : '/translate/continue?cursor='+encodeURIComponent(cursor!);
        const response=await fetch(url+operation,{
          method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(20_000)]),
        });
        data=await response.json() as Status;
        // Another tab already finished this exact batch. Adopt its result.
        if(!response.ok&&(response.status!==409 || retranslate || !data.xPostId))throw new Error(t(data.error || '翻译请求失败'));
      }
      for(let i=0;i<300&&!signal.aborted;i++){
        if(data && data.status!=='queued' && data.status!=='translating'){
          if(retranslate && data.status==='failed')throw new Error(t(data.error || '翻译失败，请重试。'));
          if(data.xPostId!==post.xPostId)throw new Error(t('原帖已更新，请刷新列表'));
          const reason = data.skipReason || data.reason;
          if(data.status==='skipped' && (reason==='chinese' || reason==='same_language')){
            // The original is already in the selected language. Hide only this
            // copy of the old text; the server keeps it for the old language.
            publish({translation:undefined,translationTarget:undefined,translationCursor:undefined,translationStatus:'skipped',
              translationSkipReason:reason,translationManual:false,translationError:undefined});
            return;
          }
          if(!data.translation || (retranslate && (!['success','ready'].includes(data.status || '') || (data.translationTarget || 'zh')!==retranslate))){
            throw new Error(t(data.error || '翻译失败，请重试。'));
          }
          publish({translation:data.translation,translationTarget:data.translationTarget || 'zh',translationCursor:data.translationCursor,translationStatus:data.status,
            translationManual:false,translationError:data.status==='failed'?t('本段翻译失败，请重试'):undefined});
          return;
        }
        await new Promise(resolve=>window.setTimeout(resolve,i===0?500:1000));
        data=await readerJson<Status>(url+'/translation',signal);
      }
      throw new Error(t('等待超时，请重试'));
    } catch(error){
      const message = error instanceof Error && error.name==='Error'?error.message:t('未能获取译文，请重试');
      publish({translationStatus:'failed',translationManual:false,translationError:message});
      if (retranslate && !signal.aborted) reportError(message);
    } finally {
      if(active.current.get(post.id)===controller)active.current.delete(post.id);
    }
  };
}
