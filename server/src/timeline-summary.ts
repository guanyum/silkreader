import { Worker } from 'node:worker_threads';
import type { queryTimelineSummary, TimelineListQuery } from './timeline-query.js';

type Summary=ReturnType<typeof queryTimelineSummary>;
type Options={workerUrl?:URL;timeoutMs?:number};
// One bounded read worker at a time. Equal requests coalesce; no persistent
// business-value cache, and no write connection is handed to the worker.
export function createTimelineSummaryService(dbFile:string,options:Options={}) {
  const workerUrl=options.workerUrl??new URL(import.meta.url.endsWith('.ts')?'./timeline-summary-worker.ts':'./timeline-summary-worker.mjs',import.meta.url);
  const pending=new Map<string,Promise<Summary>>();
  let tail:Promise<unknown>=Promise.resolve(),worker:Worker|undefined,stopped=false;
  function get(query:TimelineListQuery):Promise<Summary> {
    if(stopped)return Promise.reject(new Error('Timeline statistics stopped'));
    const normalized={...query,sourceIds:[...new Set(query.sourceIds??[])].sort((a,b)=>a-b),cursor:undefined,limit:1,includeSummary:true};
    const key=JSON.stringify(normalized);
    const existing=pending.get(key);if(existing)return existing;
    if(pending.size>=8)return Promise.reject(new Error('Timeline statistics busy'));
    const result=tail.catch(()=>{}).then(async()=>{
      if(stopped)throw new Error('Timeline statistics stopped');
      const current=new Worker(workerUrl,{workerData:{dbFile,query:normalized},execArgv:workerUrl.pathname.endsWith('.ts')?['--experimental-strip-types']:[]});
      worker=current;let timer:ReturnType<typeof setTimeout>|undefined;
      try {
        return await new Promise<Summary>((resolve,reject)=>{
          const fail=()=>reject(new Error('Timeline statistics unavailable'));
          current.once('message',message=>message.ok?resolve(message.value):fail());
          current.once('error',fail);current.once('exit',fail);
          timer=setTimeout(fail,options.timeoutMs??30000);
        });
      } finally {clearTimeout(timer);await current.terminate();if(worker===current)worker=undefined;}
    }).finally(()=>{pending.delete(key);});
    pending.set(key,result);tail=result;return result;
  }
  async function stop(){stopped=true;await worker?.terminate();await tail.catch(()=>{});}
  return {get,stop};
}
