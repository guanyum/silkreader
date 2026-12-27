import type { Language } from '../shared/languages.js';
import { maxTranslationChars, nextTranslationText, saveTranslation, translationProgress, withoutTranslationNotice } from './post-translation.js';
import { db, immediate } from './db.js';
import { configuredPostCategories, postFallback } from './post-categories.js';
import { createPostAiModel, preparePostAiBatches, prepareTranslationContinuation, type PostAiAttempt, type PostAiInput } from './post-ai-model.js';
import { createBackgroundModelSlot } from './background-model-slot.js';

const columns = `p.id,p.x_post_id AS postId,p.first_seen_run_id AS runId,p.translation_parent_run_id AS parentRunId,
  p.post_translation AS postTranslation,
  CASE WHEN p.post_translation IS NOT NULL AND json_valid(p.feature) THEN json_extract(p.feature,'$.translationOffset') END AS translationOffset,
  CASE WHEN p.post_translation IS NOT NULL THEN COALESCE(CASE WHEN json_valid(p.feature) THEN json_extract(p.feature,'$.translationTarget') END,'zh') END AS translationTarget,
  CASE WHEN p.post_translation IS NOT NULL AND json_valid(p.feature) THEN json_extract(p.feature,'$.translationRequestedTarget') END AS requestedTarget,
  p.score_pending AS scorePending,p.translation_status AS translationStatus,
  p.translation_manual AS manual,p.author_handle AS author,p.source_language AS sourceLanguage,
  p.body_rich_json AS bodyRichJson,p.media_json AS mediaJson,p.quote_post_json AS quotePostJson,
  CASE WHEN p.reply_to_x_post_id IS NOT NULL AND json_valid(p.repost_post_json)
    AND json_extract(p.repost_post_json,'$.xPostId')=p.reply_to_x_post_id THEN NULL ELSE p.repost_post_json END AS repostPostJson`;

type Candidate = PostAiInput & { translationTarget: Language|null; requestedTarget: Language|null; translationOffset: number|null; id: number; runId: number; parentRunId: number | null; translationStatus: string | null; manual: number };
type Lane = 'manual' | 'background';
type Model = ReturnType<typeof createPostAiModel>;
type ModelBatch = ReturnType<typeof preparePostAiBatches>[number];

type Options = {
  model: Model;
  backgroundSlot: ReturnType<typeof createBackgroundModelSlot>;
  allowed: () => boolean;
  translationEnabled: () => boolean;
  translationTarget?: () => Language;
  translationCandidateSql: (alias: string) => string;
  recordCall: (runId: number | null, postId: number | null, attempt: PostAiAttempt & {batchNumber:number; recovered?:boolean}) => void;
  applyResult: (input: Record<string, unknown>) => unknown;
  changed: (ids: number[], runIds: number[]) => void;
};

function sameContent(before: Candidate, current: Candidate) {
  return before.bodyRichJson === current.bodyRichJson && before.mediaJson === current.mediaJson
    && before.repostPostJson === current.repostPostJson && before.sourceLanguage === current.sourceLanguage && before.author === current.author;
}

export function createPostAiWorker(options: Options) {
  const target = options.translationTarget ?? (() => 'zh');
  const activePosts = new Set<number>();
  const active = new Map<Lane, Promise<void>>();
  const idleUntil = { manual: 0, background: 0 };
  const stop = new AbortController();
  let tick: NodeJS.Timeout | undefined;
  const pausedUntil = {manual:0,background:0};
  let manualUnavailable: string | undefined;
  let wakeQueued = false;
  let historicalAllowance = 200;

  function select(lane: Lane, translationEnabled: boolean) {
    const activeIds = [...activePosts];
    const available = activeIds.length ? `p.id NOT IN (${activeIds.map(() => '?').join(',')})` : '1';
    if (lane === 'manual') {
      const rows = db.prepare(`SELECT ${columns} FROM posts p INDEXED BY idx_posts_translation_queue
        WHERE p.translation_status='queued' AND p.translation_manual=1
          AND ${available} ORDER BY p.translation_requested_at,p.id LIMIT 1`).all(...activeIds) as unknown as Candidate[];
      return { rows, translationOnly: true };
    }
    const stamp = new Date().toISOString();
    const retryReady = `(p.post_ai_retry_at IS NULL OR p.post_ai_retry_at<=?) AND ${available}
      AND NOT (p.translation_manual=1 AND COALESCE(p.translation_status,'')='queued')`;
    const rows = db.prepare(`SELECT ${columns} FROM posts p INDEXED BY idx_posts_score_pending
      WHERE p.score_pending=1 AND ${retryReady}
        AND EXISTS(SELECT 1 FROM crawl_runs r WHERE r.id=p.first_seen_run_id AND r.status<>'running')
        AND NOT EXISTS(SELECT 1 FROM post_fetch_jobs j WHERE j.x_post_id=p.x_post_id
          AND j.status IN ('queued','fetching') AND j.requested_at>?)
      ORDER BY p.id LIMIT 10`).all(stamp,...activeIds,new Date(Date.now()-120_000).toISOString()) as unknown as Candidate[];
    if (rows.length || !translationEnabled) return {rows, translationOnly:false};
    // The queued and retry statuses are separate index seeks. SQLite can choose
    // a scan of the entire posts table for their OR combined with ORDER BY.
    const findQueued=db.prepare(`SELECT ${columns} FROM posts p INDEXED BY idx_posts_translation_queue
      WHERE p.translation_status=? AND p.post_translation IS NULL AND ${retryReady}
        AND (?='queued' OR (p.post_ai_retry_at IS NOT NULL AND p.score_pending=0))
      ORDER BY p.translation_requested_at,p.id LIMIT 10`);
    const pending=findQueued.all('queued',stamp,...activeIds,'queued');
    const queued=(pending.length?pending:findQueued.all('failed',stamp,...activeIds,'failed')) as unknown as Candidate[];
    if (queued.length) return {rows:queued, translationOnly:true};
    if (!historicalAllowance)return {rows:[],translationOnly:true};
    // Find candidate IDs using the covering index before touching stored bodies.
    const historical = db.prepare(`WITH candidates AS MATERIALIZED (
      SELECT p.id FROM posts p INDEXED BY idx_posts_pending_translation_candidates
      WHERE p.context_only=0 AND p.score_pending=0 AND p.post_translation IS NULL AND p.translation_status IS NULL
        AND ${options.translationCandidateSql('p')} ORDER BY p.id LIMIT ?
    )
    SELECT ${columns} FROM candidates c CROSS JOIN posts p ON p.id=c.id ORDER BY p.id`)
      .all(Math.min(10,historicalAllowance)) as unknown as Candidate[];
    if(!historical.length)historicalAllowance=0;
    return {rows:historical,translationOnly:true,historical:true};
  }

  function continuation(item: Candidate) {
    return translationProgress({xPostId:item.postId,bodyRichJson:item.bodyRichJson,
      postTranslation:item.postTranslation,translationOffset:item.translationOffset,translationTarget:item.translationTarget});
  }

  function failTranslationUpdate(item: Candidate, message: string) {
    db.prepare(`UPDATE posts SET translation_status='failed',translation_error=?,translation_manual=0,
      feature=CASE WHEN json_valid(feature) THEN json_remove(feature,'$.translationRequestedTarget') ELSE feature END,
      translation_operation_id=NULL,updated_at=? WHERE id=? AND post_translation=? AND translation_manual=1`)
      .run(message,new Date().toISOString(),item.id,item.postTranslation!);
  }

  function writeTranslationUpdate(item: Candidate, batch: ModelBatch, result?: Record<string, unknown>) {
    if (item.requestedTarget && (result?.translation_state==='same_language'||result?.translation_state==='chinese')) {
      db.prepare(`UPDATE posts SET translation_status='skipped',translation_skip_reason=?,translation_error=NULL,
        translation_manual=0,translation_operation_id=NULL,updated_at=?,feature=json_remove(feature,'$.translationRequestedTarget')
        WHERE id=?`).run(result.translation_state,new Date().toISOString(),item.id);
      return;
    }
    // Replacements restart from the first segment. Only a continuation can reuse
    // the existing text, and only while its target matches the selected language.
    const progress=item.requestedTarget
      ? {prefix:'',offset:0,chars:[...JSON.parse(item.bodyRichJson!).text]}
      : continuation(item);
    const text=typeof result?.post_translation==='string'?withoutTranslationNotice(result.post_translation.trim()):'';
    if (!progress || result?.translation_state!=='translated' || !text || [...text].length>maxTranslationChars) {
      failTranslationUpdate(item,'本段未得到有效译文，请重试');
      return;
    }
    const end=progress.offset+[...batch.items[0].text].length;
    const more=progress.chars.slice(end).join('').trim().length>0;
    saveTranslation(db,item.postId,progress.prefix ? progress.prefix+'\n'+text : text,String(result.detected_language),
      more?end:null,new Date().toISOString(),batch.translationTarget);
    db.prepare('UPDATE posts SET translation_manual=0,translation_operation_id=NULL WHERE id=?').run(item.id);
  }

  function writeResults(items: Candidate[], batch: ModelBatch, results: Array<Record<string, unknown>>, score?:PostAiAttempt) {
    const byPost = new Map(results.map(result => [result.post_id, result]));
    for (const item of items) {
      const current = db.prepare(`SELECT ${columns} FROM posts p WHERE p.id=?`).get(item.id) as Candidate | undefined;
      if (!current || !sameContent(item,current)) {
        restoreQueuedTranslation(item);
        continue;
      }
      if (batch.translationOnly && !item.postTranslation && target() !== batch.translationTarget) {
        restoreQueuedTranslation(item);
        continue;
      }
      if (batch.translationOnly && item.postTranslation) {
        if (current.manual && current.translationStatus==='translating' && current.postTranslation===item.postTranslation
          && current.translationOffset===item.translationOffset && current.requestedTarget===item.requestedTarget
          && current.translationTarget===item.translationTarget) {
          if (target() !== batch.translationTarget) failTranslationUpdate(item,'翻译语言已改变，请重新确认');
          else writeTranslationUpdate(item,batch,byPost.get(item.postId));
        }
        continue;
      }
      const sent=batch.items[batch.postIds.indexOf(item.postId)].text;
      options.applyResult({runId:item.runId, postId:batch.translationOnly?item.id:null,translatedCharacters:[...sent].length,
        translationOnly:batch.translationOnly, translationEnabled:batch.translationEnabled, translationTarget:batch.translationTarget,
        scoringModel:score?.model, scoringProvider:score?.scoringProvider,
        expectedPostIds:[item.postId], results:[byPost.get(item.postId)]});
      db.prepare(`UPDATE posts SET post_ai_retry_at=CASE WHEN ? AND score_pending=1 THEN post_ai_retry_at ELSE NULL END,
        translation_manual=CASE WHEN translation_status IN ('success','failed','skipped') THEN 0 ELSE translation_manual END,
        translation_operation_id=NULL WHERE id=?`).run(Number(batch.translationOnly),item.id);
    }
  }

  function restoreQueuedTranslation(item: Candidate) {
    if (item.postTranslation) {
      failTranslationUpdate(item,'原帖已更新，请刷新后重试');
      return;
    }
    db.prepare(`UPDATE posts SET translation_status='queued',translation_operation_id=NULL
      WHERE id=? AND post_translation IS NULL
      AND (translation_status='translating' OR (translation_status IS NULL AND translation_manual=1))`).run(item.id);
  }

  function writeFailure(lane: Lane, items: Candidate[], batch: ModelBatch, error: unknown) {
    const info = error as {code?: string;message?: string;retryAfterMs?: number};
    const shouldBackOff=['MODEL_AUTH','MODEL_QUOTA','MODEL_UNAVAILABLE','MODEL_RATE_LIMIT'].includes(info?.code ?? '');
    const delay=Math.min(900_000,Math.max(info?.retryAfterMs ?? 0,shouldBackOff?60_000:30_000));
    const message=(info?.message || '模型未完成处理').slice(0,1000);
    if (shouldBackOff) {
      pausedUntil[lane]=Date.now()+delay;
      if(lane==='manual')manualUnavailable=message;
    }
    const retryAt=new Date(Date.now()+delay).toISOString();
    for (const item of items) {
      const current = db.prepare(`SELECT ${columns} FROM posts p WHERE p.id=?`).get(item.id) as Candidate | undefined;
      if (!current || !sameContent(item,current)) {
        restoreQueuedTranslation(item);
        continue;
      }
      if (!batch.translationOnly) {
        db.prepare('UPDATE posts SET category=COALESCE(?,category),score_error=?,post_ai_retry_at=? WHERE id=? AND score_pending=1')
          .run(postFallback(item.postId,batch.categories),message,retryAt,item.id);
      } else {
        if (item.postTranslation) {
          failTranslationUpdate(item,message);
          continue;
        }
        const transient=shouldBackOff || ['MODEL_TIMEOUT','MODEL_NETWORK','MODEL_RATE_LIMIT'].includes(info?.code ?? '');
        const resume=lane==='background'&&transient?retryAt:null;
        db.prepare(`UPDATE posts SET translation_status='failed',translation_error=?,translation_manual=0,
          post_ai_retry_at=CASE WHEN score_pending=0 THEN ? ELSE post_ai_retry_at END,
          translation_operation_id=NULL WHERE id=? AND post_translation IS NULL`).run(message,resume,item.id);
      }
    }
  }

  async function processBatch(lane: Lane, items: Candidate[], batch: ModelBatch) {
    if (batch.translationOnly) {
      immediate(() => {
        for (const item of items) db.prepare(`UPDATE posts SET translation_status='translating',translation_error=NULL,
          translation_requested_at=COALESCE(translation_requested_at,?),translation_operation_id=?
          WHERE id=? AND post_translation IS ?`).run(new Date().toISOString(),crypto.randomUUID(),item.id,item.postTranslation??null);
      });
    }
    const attempts: PostAiAttempt[] = [];
    const run = () => options.model.runBatch(batch,{signal:stop.signal,onAttempt:attempt=>{attempts.push(attempt);}});
    let outcome: Awaited<ReturnType<Model['runBatch']>> | undefined;
    let failed: unknown;
    try {
      outcome = await run();
    } catch (error) {
      failed = error;
    }
    if (stop.signal.aborted || !options.allowed()) return;
    const categories= batch.translationOnly?batch.categories:configuredPostCategories();
    const staleCategories=categories.length!==batch.categories.length||categories.some((label,index)=>label!==batch.categories[index]);
    immediate(() => {
      const [first]=items;
      const runId=batch.translationOnly?first.parentRunId:first.runId;
      if(attempts.length){
        const postId=batch.translationOnly?first.id:null;
        const previous=db.prepare(runId===null
          ? 'SELECT MAX(batch_number) AS number FROM codex_cli_calls WHERE post_id=? AND run_id IS NULL'
          : 'SELECT MAX(batch_number) AS number FROM codex_cli_calls WHERE run_id=?').get(runId??postId);
        const batchNumber=Number(previous?.number??0)+1;
        // Attempts are appended serially within the same model group. A
        // different task in this batch must not clear an earlier failure.
        attempts.forEach((attempt,index)=>{
          const retry=attempts[index+1];
          const recovered=attempt.willRetry && retry?.attemptNumber===attempt.attemptNumber+1 &&
            retry.batchHash===attempt.batchHash && retry.model===attempt.model &&
            retry.status==='success' && retry.outputValid && retry.invalidTranslationCount===0;
          options.recordCall(runId,postId,{...attempt,batchNumber,recovered});
        });
      }
      if (staleCategories) return;
      if (outcome) writeResults(items,batch,outcome.results,attempts.find(a=>a.scoringProvider&&a.outputValid));
      else writeFailure(lane,items,batch,failed);
      options.changed(items.map(item=>item.id),items.flatMap(item=>item.parentRunId===null?[item.runId]:[item.runId,item.parentRunId]));
    });
  }

  function laneReady(lane: Lane) {
    return !stop.signal.aborted && options.allowed() && Date.now() >= idleUntil[lane] && Date.now() >= pausedUntil[lane]
      && options.model.status(lane==='manual'?'translation':'score').configured;
  }

  async function drain(lane: Lane) {
    if (!laneReady(lane)) return;
    const translationEnabled=lane==='manual'||options.translationEnabled();
    const {rows,translationOnly,historical}=select(lane,translationEnabled);
    const [first]=rows;
    const matching=first?rows.filter(row=>translationOnly?row.parentRunId===first.parentRunId:row.runId===first.runId):[];
    // Manual selection is one row at a time. Never pass the saved prefix
    // through the normal 'existing translation' path or enqueue the rest.
    const translationTarget=target();
    const updating=lane==='manual' && first?.postTranslation;
    const replacing=updating && first.requestedTarget;
    if (updating && (first.requestedTarget ?? first.translationTarget) !== translationTarget) {
      failTranslationUpdate(first,'翻译语言已改变，请重新确认');
      return;
    }
    const progress=updating && !replacing ? continuation(first) : undefined;
    if (updating && !replacing && !progress) {
      failTranslationUpdate(first,'原帖已更新，请刷新后重试');
      return;
    }
    const batch=progress ? prepareTranslationContinuation(first,nextTranslationText(progress),translationTarget)
      : preparePostAiBatches(replacing?[{...first,postTranslation:null}]:matching,{translationOnly,translationEnabled,translationTarget,categories:translationOnly?undefined:configuredPostCategories()})[0];
    if (!batch) {
      idleUntil[lane]=Date.now()+15_000;
      return;
    }
    const ids=new Set(batch.postIds);
    const items=matching.filter(row=>ids.has(row.postId));
    if(historical)historicalAllowance-=items.length;
    for (const item of items) activePosts.add(item.id);
    try {
      await processBatch(lane,items,batch);
    } catch (error) {
      if (!stop.signal.aborted && options.allowed() && batch.translationOnly) {
        try { immediate(()=>items.forEach(restoreQueuedTranslation)); } catch { /* startup recovers claims */ }
      }
      throw error;
    } finally {
      for (const item of items) activePosts.delete(item.id);
    }
  }

  function pump() {
    for (const lane of ['manual','background'] as const) {
      if (active.has(lane) || !laneReady(lane)) continue;
      const work=(lane==='background'?options.backgroundSlot(()=>drain(lane),stop.signal):drain(lane)).catch(error=>{
        if (stop.signal.aborted) return;
        console.error('Post AI task failed',error);
        idleUntil[lane]=Date.now()+10_000;
      }).finally(()=>{
        active.delete(lane);
        schedule();
      });
      active.set(lane,work);
    }
  }

  function schedule() {
    if (!tick || wakeQueued || stop.signal.aborted) return;
    wakeQueued = true;
    setImmediate(()=>{
      wakeQueued = false;
      try { pump(); } catch (error) {
        console.error('Post AI dispatcher failed',error);
        idleUntil.manual = idleUntil.background = Date.now()+10_000;
      }
    }).unref();
  }

  return {
    manualError:()=>Date.now()<pausedUntil.manual?manualUnavailable:undefined,
    start() {
      tick = setInterval(schedule,2000).unref();
      schedule();
    },
    wake(newCapture=false) {
      if(newCapture)historicalAllowance=200;
      idleUntil.manual = idleUntil.background = 0;
      schedule();
    },
    async stop() {
      if (tick) clearInterval(tick);
      stop.abort();
      await Promise.all(active.values());
    },
  };
}
