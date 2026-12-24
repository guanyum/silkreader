import { Worker } from 'node:worker_threads';
import type { RunMetrics } from './run-metrics-worker.js';

type Options = { ttlMs?:number; timeoutMs?:number; now?:()=>number; workerUrl?:URL };

export function createRunMetricsService(dbFile:string,options:Options={}) {
  const now=options.now??Date.now,ttlMs=options.ttlMs??30000,timeoutMs=options.timeoutMs??120000;
  const workerUrl=options.workerUrl??new URL(import.meta.url.endsWith('.ts')?'./run-metrics-worker.ts':'./run-metrics-worker.mjs',import.meta.url);
  let cached:{value:RunMetrics;completedAt:number}|undefined;
  let pending:Promise<RunMetrics>|undefined,worker:Worker|undefined,stopped=false;

  async function compute():Promise<RunMetrics>{
    const current=new Worker(workerUrl,{workerData:{dbFile},execArgv:workerUrl.pathname.endsWith('.ts')?['--experimental-strip-types']:[]});
    worker=current;
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      const value=await new Promise<RunMetrics>((resolve,reject)=>{
        const fail=()=>reject(new Error('Metrics unavailable'));
        current.once('message',(message:{ok:boolean;value:RunMetrics})=>{if(message.ok)resolve(message.value);else fail();});
        current.once('error',fail);
        current.once('exit',fail);
        timer=setTimeout(fail,timeoutMs);
      });
      if(stopped)throw new Error('Metrics stopped');
      cached={value,completedAt:now()};
      return value;
    }finally{
      clearTimeout(timer);
      // Wait for the previous read connection to close before allowing another computation.
      await current.terminate();
      if(worker===current)worker=undefined;
    }
  }

  function get():Promise<RunMetrics>{
    if(stopped)return Promise.reject(new Error('Metrics stopped'));
    if(cached&&now()-cached.completedAt<ttlMs)return Promise.resolve(cached.value);
    if(!pending)pending=compute().finally(()=>{pending=undefined;});
    return pending;
  }
  async function stop(){
    stopped=true;cached=undefined;
    const completion=pending;
    await worker?.terminate();
    await completion?.catch(()=>{});
  }
  return {get,stop};
}
