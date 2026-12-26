import { isLanguage, type Language } from '../shared/languages.js';
import type {ModelTarget} from './responses-provider.ts';
import { ArticleStore, type ArticleTranslationKey, type StoredArticle } from './article-store.js';
import { ARTICLE_PROVIDER, articleBatches, isRepairableArticleResponse, ARTICLE_PROMPT_VERSION, ArticleTranslationFailure, translateBatch, translationFragments, validateTranslations, translationFailureCode, translationFailureDetails, translationFailureDiagnostic, type ArticleTranslationFailureCode } from './article-translation.js';
import { renderArticle, bindArticleImages, type ArticleSegment } from './article-document.js';
import { serverChatGPTModel } from './llm.js';
import { X_ARTICLE_PARSER_VERSION } from './x-article-preview.js';

export const ARTICLE_READER_MAX_CONCURRENT = 2;
export const ARTICLE_READER_BATCH_CONCURRENCY = 8;
// Process-wide FIFO pool shared by all reader service instances/articles.
// Keep a slot until validation finishes; queued workers recheck failure/lease.
let runningBatches = 0;
const batchWaiters: Array<() => void> = [];
function acquireBatchSlot(): Promise<() => void> {
  return new Promise(resolve => {
    const grant = () => {
      runningBatches++;
      resolve(() => {
        runningBatches--;
        batchWaiters.shift()?.();
      });
    };
    if (runningBatches < ARTICLE_READER_BATCH_CONCURRENCY) grant();
    else batchWaiters.push(grant);
  });
}
const errors = {
  INVALID_ID: [400, '文章 ID 无效'],
  INVALID_BODY: [400, '请提供当前原文版本'],
  BODY_TOO_LARGE: [413, '翻译请求内容过长'],
  NOT_FOUND: [404, '这篇原文尚未缓存，请重新打开文章'],
  UNSUPPORTED: [422, '这个原文版本暂不支持翻译，请重新打开文章'],
  LANGUAGE_MISMATCH: [409, '翻译语言已改变，请重新确认'],
  MODEL_MISMATCH: [409, '网页翻译模型已改变，请重新确认'],
  VERSION_MISMATCH: [409, '原文版本不一致，请重新打开文章'],
  CONFIRMATION_REQUIRED: [409, '开始长文翻译前，请先确认模型和翻译批次'],
  BUSY: [429, '翻译正在忙，请稍后再点击翻译'],
  UNAVAILABLE: [503, '文章翻译暂时不可用，请稍后重试'],
} as const;
export class ArticleReaderTranslationError extends Error {
  readonly status;
  readonly code;
  constructor(kind: keyof typeof errors) {
    super(errors[kind][1]); this.status = errors[kind][0]; this.code = `ARTICLE_TRANSLATION_${kind}`;
  }
}
export function articleReaderTranslationErrorResponse(error: unknown) {
  const safe = error instanceof ArticleReaderTranslationError ? error : new ArticleReaderTranslationError('UNAVAILABLE');
  return { status: safe.status, body: { error: safe.message, code: safe.code } };
}
/** Bound actual streamed bytes, including chunked requests and misleading length headers. */
export async function readArticleTranslationBody(request: Request): Promise<unknown> {
  if (!request.body) throw new ArticleReaderTranslationError('INVALID_BODY');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 1024) {
        void reader.cancel().catch(() => {});
        throw new ArticleReaderTranslationError('BODY_TOO_LARGE');
      }
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks, length).toString('utf8')); }
    catch { throw new ArticleReaderTranslationError('INVALID_BODY'); }
  } finally { reader.releaseLock(); }
}

export type ArticleTranslationEstimate = {
  model: string; service?: ModelTarget['provider']; requiresConfirmation: boolean; segmentCount: number; batchCount: number;
};
export function estimateArticleTranslation(segments: ArticleSegment[], model: string): ArticleTranslationEstimate {
  const segmentCount = segments.filter(segment => segment.id !== 'title').length;
  const batchCount = articleBatches(segments).filter(batch => translationFragments(batch).length > 0).length;
  return {model, requiresConfirmation:segmentCount>600, segmentCount, batchCount};
}

export type ArticleReaderTranslationState = {
  translationTarget: Language; previousTranslationTarget?: Language; previousTranslatedTitle?: string; previousTranslationHtml?: string;
  articleId: number; sourceHash: string; status: 'idle' | 'translating' | 'ready' | 'error';
  completedBatches: number; totalBatches: number; cacheHit: boolean; estimate: ArticleTranslationEstimate;
  translatedTitle?: string; translatedHtml?: string; error?: string; errorCode?: ArticleTranslationFailureCode;
};
type Options = {
  dbFile: string; model?: string | (() => string); provider?: string; promptVersion?: string; now?: () => number; leaseMs?: number;
  batchConcurrency?: number;
  target?:()=>ModelTarget;
  translationTarget?:()=>Language;
  translator?: (segments: ArticleSegment[], model?: string, repair?: boolean, target?:ModelTarget, language?:Language) => Promise<Record<string, string>>;
};
type Active = { language: Language; target?: ModelTarget; owner: string; completed: number; work: Promise<void> };
// A second bound covers stalled workers whose database lease has expired. There is no queue.
let localActive = 0;
export class ArticleReaderTranslationService {
  private readonly store: ArticleStore;
  private readonly now: () => number;
  private readonly leaseMs: number;
  private readonly selectedModel: () => string;
  private readonly active = new Map<string, Active>();
  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
    this.leaseMs = options.leaseMs ?? 120_000;
    this.selectedModel = typeof options.model === 'function' ? options.model : () => typeof options.model === 'string' ? options.model : serverChatGPTModel();
    this.store = new ArticleStore({ dbFile: options.dbFile, now: this.now });
  }
  private source(input: unknown): StoredArticle {
    if (typeof input !== 'string' || !/^[1-9]\d*$/.test(input) || !Number.isSafeInteger(Number(input))) {
      throw new ArticleReaderTranslationError('INVALID_ID');
    }
    const article = this.store.getSourceById(Number(input));
    if (!article) throw new ArticleReaderTranslationError('NOT_FOUND');
    if (!['article-preview-v1', 'article-preview-v2-images', X_ARTICLE_PARSER_VERSION].includes(article.parserVersion)) throw new ArticleReaderTranslationError('UNSUPPORTED');
    return article;
  }
  private key(article: StoredArticle, model: string, service?:ModelTarget['provider']): ArticleTranslationKey {
    const language=this.options.translationTarget?.() ?? 'zh';
    return { articleId: article.id, language: language==='zh'?'zh-CN':language, provider: service && service!=='chatgpt' ? service : this.options.provider ?? ARTICLE_PROVIDER,
      model, promptVersion: this.options.promptVersion ?? ARTICLE_PROMPT_VERSION };
  }
  snapshot(id: unknown, model = this.selectedModel(), service?:ModelTarget['provider']): ArticleReaderTranslationState {
    return this.state(this.source(id), model, service);
  }
  private state(article: StoredArticle, model: string, service=this.options.target?.().provider): ArticleReaderTranslationState {
    // Old tabs must still be able to finish polling a job after a provider change.
    const key=this.key(article,model,service);
    const totalBatches = articleBatches(article.document.segments).length;
    const translationTarget = isLanguage(key.language) ? key.language : 'zh';
    const base: ArticleReaderTranslationState = { translationTarget, articleId: article.id, sourceHash: article.sourceHash,
      status: 'idle', completedBatches: 0, totalBatches, cacheHit: false, estimate: {...estimateArticleTranslation(article.document.segments,model),...(service?{service}:{})} };
    const record = this.store.getTranslation(key);
    // Look up other languages only on cache miss. Render through the same
    // validation and escaping path as current translations, including after errors.
    const previous = (!record || record.status==='failed') ? this.store.previousTranslationKey(key) : undefined;
    const ready = previous ? this.store.getTranslation(previous) : record;
    if (ready?.status === 'ready') {
      try {
        const validated: Record<string, string> = {};
        for (const batch of articleBatches(article.document.segments)) {
          Object.assign(validated, validateTranslations(JSON.stringify({ translations: batch.map(({ id }) => ({ id, text: ready.translations[id] })) }), batch));
        }
        if (Object.keys(ready.translations).length !== article.document.segments.length) throw new ArticleTranslationFailure('invalid_response');
        const rendered = renderArticle(article.document, validated);
        const html = bindArticleImages(rendered.html, article.id);
        if (!previous) return { ...base, status: 'ready', completedBatches: totalBatches, cacheHit: true, translatedTitle: rendered.title, translatedHtml: html };
        base.previousTranslationTarget = isLanguage(previous.language) ? previous.language : 'zh';
        base.previousTranslatedTitle = rendered.title;
        base.previousTranslationHtml = html;
      } catch (error) {
        const failure = translationFailureDetails(translationFailureCode(error));
        this.store.invalidateTranslation(previous ?? key, ready.revision, failure.errorCode);
        if (!previous) return { ...base, status: 'error', ...failure };
      }
    }
    if (!record || record.status === 'ready') return base;
    if (record.status === 'failed') return { ...base, status: 'error', ...translationFailureDetails(record.errorCode) };
    if (record.leaseExpiresAt <= this.now()) return { ...base, status: 'error', ...translationFailureDetails('lease_lost') };
    const active = this.active.get(`${article.id}:${key.provider}:${model}`);
    return { ...base, status: 'translating', completedBatches: active?.owner === record.owner ? active.completed : 0 };
  }
  /** The only entry point allowed to claim work or invoke a model. */
  start(id: unknown, body: unknown): ArticleReaderTranslationState {
    const article = this.source(id);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['sourceHash', 'confirmLongArticle', 'model', 'service', 'retranslate', 'target'].includes(k))
      || typeof (body as { sourceHash?: unknown }).sourceHash !== 'string'
      || ('model' in body && (typeof body.model !== 'string' || !body.model || body.model.length > 100))
      || ('target' in body && !isLanguage(body.target))
      || ('retranslate' in body && typeof body.retranslate !== 'boolean')
      || ('confirmLongArticle' in body && typeof body.confirmLongArticle !== 'boolean')) throw new ArticleReaderTranslationError('INVALID_BODY');
    if ((body as { sourceHash: string }).sourceHash !== article.sourceHash) throw new ArticleReaderTranslationError('VERSION_MISMATCH');
    const model = (body as { model?: string }).model ?? this.selectedModel();
    const target=this.options.target?.();
    if ('service' in body && body.service!==target?.provider) throw new ArticleReaderTranslationError('MODEL_MISMATCH');
    const state = this.state(article, model, target?.provider);
    if (('target' in body && body.target !== state.translationTarget)
      || (state.previousTranslationTarget && (!('retranslate' in body && body.retranslate===true) || !('target' in body)))) {
      throw new ArticleReaderTranslationError('LANGUAGE_MISMATCH');
    }
    if (state.status === 'ready' || state.status === 'translating') return state;
    if (model !== this.selectedModel()) throw new ArticleReaderTranslationError('MODEL_MISMATCH');
    if (state.estimate.requiresConfirmation && (body as { confirmLongArticle?: boolean }).confirmLongArticle === true && !(body as { model?: string }).model) throw new ArticleReaderTranslationError('MODEL_MISMATCH');
    if (state.estimate.requiresConfirmation && (body as { confirmLongArticle?: boolean }).confirmLongArticle !== true) throw new ArticleReaderTranslationError('CONFIRMATION_REQUIRED');
    // Never replace an in-process task even if its lease has expired.
    const key = this.key(article, model, target?.provider);
    if (this.active.has(`${article.id}:${key.provider}:${model}`) || localActive >= ARTICLE_READER_MAX_CONCURRENT) throw new ArticleReaderTranslationError('BUSY');
    const claim = this.store.claimTranslationWithinLimit(key, { leaseMs: this.leaseMs, maxConcurrent: ARTICLE_READER_MAX_CONCURRENT });
    if (!claim) throw new ArticleReaderTranslationError('BUSY');
    if (!claim.claimed) return this.state(article, model);
    const active: Active = { language:state.translationTarget, target,owner: claim.owner, completed: 0, work: Promise.resolve() };
    this.active.set(`${article.id}:${key.provider}:${model}`, active); localActive++;
    active.work = Promise.resolve().then(() => this.run(article, key, active)).finally(() => {
      this.active.delete(`${article.id}:${key.provider}:${model}`); localActive--;
    });
    return this.state(article, model);
  }
  private async run(article: StoredArticle, key: ArticleTranslationKey, active: Active): Promise<void> {
    let lost = false;
    const heartbeat = setInterval(() => {
      try { if (!this.store.renewLease(key, active.owner, this.leaseMs)) lost = true; } catch { lost = true; }
    }, Math.max(5, Math.floor(this.leaseMs / 3)));
    heartbeat.unref();
    const batches = articleBatches(article.document.segments);
    let stage: 'batch' | 'commit' = 'batch';
    let failureBatchIndex = 0;
    try {
      const translations: Record<string, string> = {};
      let nextBatch = 0;
      let failed = false;
      let failure: unknown;
      const worker = async () => {
        while (!failed && nextBatch < batches.length) {
          const release = await acquireBatchSlot();
          let batchIndex = nextBatch;
          try {
            if (failed || nextBatch >= batches.length) return;
            // Ownership is checked after waiting for a slot, before each call.
            if (lost || (this.options.translationTarget?.() ?? 'zh')!==active.language || !this.store.renewLease(key, active.owner, this.leaseMs)) throw new ArticleTranslationFailure('lease_lost');
            batchIndex = nextBatch++;
            const batch = batches[batchIndex];
            for (let attempt = 0; attempt < 2; attempt++) {
              if (failed) return;
              if (lost || (this.options.translationTarget?.() ?? 'zh')!==active.language || !this.store.renewLease(key, active.owner, this.leaseMs)) throw new ArticleTranslationFailure('lease_lost');
              try {
                const result = await (this.options.translator ?? translateBatch)(batch, key.model, attempt === 1, active.target, active.language);
                const checked = validateTranslations(JSON.stringify({ translations: Object.entries(result).map(([id, text]) => ({ id, text })) }), batch);
                if (!failed) { Object.assign(translations, checked); active.completed++; }
                break;
              } catch (error) {
                if (attempt === 0 && !failed && isRepairableArticleResponse(error)) continue;
                throw error;
              }
            }
          } catch (error) {
            if (!failed) { failed = true; failure = error; failureBatchIndex = batchIndex; }
          } finally { release(); }
        }
      };
      // All workers catch their own failures. Drain in-flight model calls before
      // failing the job/releasing admission; never publish a partial result.
      await Promise.all(Array.from({ length: Math.min(this.options.batchConcurrency ?? ARTICLE_READER_BATCH_CONCURRENCY,batches.length) }, worker));
      if (failed) throw failure;
      stage = 'commit';
      if (lost || (this.options.translationTarget?.() ?? 'zh')!==active.language || !this.store.completeTranslation(key, active.owner, translations)) throw new ArticleTranslationFailure('lease_lost');
    } catch (error) {
      console.warn(JSON.stringify({event:'article_translation_failure',stage,articleId:article.id,batchIndex:Math.min(failureBatchIndex+1,batches.length),totalBatches:batches.length,...translationFailureDiagnostic(lost?new ArticleTranslationFailure('lease_lost'):error)}));
      try { this.store.failTranslation(key, active.owner, lost ? 'lease_lost' : translationFailureCode(error)); } catch { /* Fixed error state on the next read; never retry here. */ }
    } finally { clearInterval(heartbeat); }
  }
  async settled(): Promise<void> { await Promise.all([...this.active.values()].map(task => task.work)); }
  async close(): Promise<void> { await this.settled(); this.store.close(); }
}
