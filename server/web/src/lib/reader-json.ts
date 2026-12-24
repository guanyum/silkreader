// The caller's signal denotes navigation; only our own controller times out.
// Keeping them separate lets App clear its spinner and show a retryable error.
export async function readerJson<T>(url:string,signal?:AbortSignal,timeoutMs=20000):Promise<T>{
  const controller=new AbortController();
  const cancel=()=>controller.abort(signal?.reason);
  if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});
  let timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  try{
    const response=await fetch(url,{signal:controller.signal});
    if(!response.ok){
      const body=await response.json().catch(()=>null) as {code?:unknown;error?:unknown}|null;
      throw Object.assign(new Error(typeof body?.error==='string'?body.error:'帖子加载失败，请稍后重试。'),{status:response.status,code:typeof body?.code==='string'?body.code:undefined});
    }
    return await response.json() as T;
  }catch(error){
    if(timedOut)throw Object.assign(new Error('加载超时，请稍后重试。'),{name:'TimeoutError'});
    throw error;
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
}
