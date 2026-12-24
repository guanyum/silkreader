import { TopicError } from './topic-model.js';

// Two extra attempts at most, still subject to the batch's three-call ceiling and
// the existing cumulative token/time budgets. Longer provider waits need manual
// retry rather than holding a topic worker for an unbounded period.
export const TOPIC_RETRY_MAX_WAIT_MS = 120_000;
export function topicRetryDelay(error:unknown,retryIndex:number,random:()=>number=Math.random):number|null {
  if(!(error instanceof TopicError)||!error.retryable||retryIndex<0||retryIndex>=2||!['MODEL_RATE_LIMIT','MODEL_NETWORK'].includes(error.code))return null;
  const exposed=error.retryAfterMs??error.diagnostics?.retryAfterMs;
  if(typeof exposed==='number'&&Number.isFinite(exposed)&&exposed>TOPIC_RETRY_MAX_WAIT_MS)return null;
  const base=error.code==='MODEL_RATE_LIMIT'?15_000:5_000;
  const sample=random(),jitter=Number.isFinite(sample)?Math.max(0,Math.min(1,sample)):0.5;
  const delay=Math.round(base*2**retryIndex*(0.75+jitter*0.5));
  return Math.min(TOPIC_RETRY_MAX_WAIT_MS,Math.max(delay,typeof exposed==='number'&&Number.isFinite(exposed)&&exposed>=0?exposed:0));
}
export function waitForTopicRetry(delayMs:number,signal:AbortSignal):Promise<void> {
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new TopicError('CANCELLED','合并已取消'));return;}
    const onAbort=()=>{clearTimeout(timer);signal.removeEventListener('abort',onAbort);reject(new TopicError('CANCELLED','合并已取消'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',onAbort);resolve();},delayMs);
    signal.addEventListener('abort',onAbort,{once:true});
  });
}
