import { responseProviders } from './responses-provider.ts';
import type { Service } from '../shared/ai-models.ts';
import { SearchCitations, type Annotation } from './search-citations.ts';
import type { AiCitation } from '../shared/ai-citations.ts';
import { chatGPTCredential } from './chatgpt-auth.mjs';

export const chatGPTAuthFile = (env: NodeJS.ProcessEnv = process.env) => env.SILK_CHATGPT_AUTH_FILE?.trim() ?? '';

export class ChatGPTResponseError extends Error {
  readonly code: string;
  readonly retryAfterMs?: number;
  constructor(code: string, message: string, retryAfterMs?: number) {
    super(message);
    this.code=code;
    this.retryAfterMs=retryAfterMs;
  }
}

export type ChatGPTCompaction = { type: 'compaction'; encrypted_content: string; id?: string };
export type ChatGPTUsage = { input_tokens?: number; output_tokens?: number; input_tokens_details?: {cached_tokens?: number}; output_tokens_details?: {reasoning_tokens?: number} };
type ResponseItem = { status?: string; error?: unknown; type?: string; id?: string; encrypted_content?: string; content?: {type?: string; text?: string; annotations?: Annotation[]}[] };
type UpstreamError = { code?: string; param?: string; type?: string; message?: unknown };
type ResponsesEvent = { type?: string; delta?: string; output_index?: number; content_index?: number; item?: ResponseItem; annotation?: Annotation; error?: UpstreamError; code?: string; param?: string;
  response?: { output?: ResponseItem[]; status?: string; error?: UpstreamError; usage?: ChatGPTUsage } };
export type ChatGPTEvent = { delta: string } | { done: true; citations: AiCitation[]; compaction?: ChatGPTCompaction; usage?: ChatGPTUsage };

// Some providers return only "Model Not Exist", others combine missing IDs and
// denied access in a single error. Never copy upstream details into a diagnostic.
function modelProblem(error?: UpstreamError, status?: number) {
  if (!error) return;
  const code = error.code ?? error.type;
  const message = typeof error.message === 'string' ? error.message.slice(0, 512) : '';
  const missing = code === 'model_not_found' || code === 'model_not_exist'
    || /\bmodel\b.{0,128}\b(?:not found|(?:does )?not exist|doesn't exist)\b|\bunknown model\b|模型.{0,128}不存在/i.test(message);
  const mentionsModel = missing || error.param === 'model' || /\bmodel\b|模型/i.test(message);
  const denied = code === 'model_access_denied' || code === 'model_permission_denied'
    || (mentionsModel && (status === 403 || code === 'permission_denied'
      || /\b(?:no access|(?:do not|don't|does not) have (?:access|permission)|access denied|permission denied)\b|无权|没有权限/i.test(message)));
  if (missing && !denied) return '未找到该模型，请核对模型 ID';
  if (denied && !missing) return '当前账号无权使用该模型，请检查账号权限';
  if (missing || error.param === 'model' || code === 'invalid_model' || code === 'unsupported_model')
    return '模型可能不存在或未获授权，请核对模型 ID 和账号权限';
}

function upstreamError(error?: UpstreamError, status?: number, retryHeader?: string | null) {
  if (error?.code === 'subscription_sharing_usage_limit_exceeded' || status === 402
    || error?.code === 'insufficient_quota' || error?.type === 'insufficient_quota') {
    return new ChatGPTResponseError('MODEL_QUOTA', 'ChatGPT 订阅用量已到上限，请在 ChatGPT 的用量页查看');
  }
  const problem = modelProblem(error, status);
  if (status === 401 || (status === 403 && !problem) || error?.code === 'subscription_sharing_invalid_user') {
    return new ChatGPTResponseError('MODEL_AUTH', 'ChatGPT 授权不可用，请检查订阅权限或重新绑定');
  }
  if (status === 429 || ['rate_limit_exceeded','rate_limit_error'].includes(error?.code ?? '')) {
    const seconds = Number(retryHeader);
    return new ChatGPTResponseError('MODEL_RATE_LIMIT', 'ChatGPT 调用暂时限流，请稍后重试', seconds > 0 ? seconds * 1000 : undefined);
  }
  if ((error?.code === 'subscription_sharing_unsupported_capability' && /^(context_management|input)(?:\.|\[|$)/.test(error.param ?? ''))
    || (status === 400 && error?.param === 'context_management')) {
    return new ChatGPTResponseError('COMPACTION_UNSUPPORTED', '当前 ChatGPT 会话不支持这种上下文压缩');
  }
  if ((status !== undefined && status >= 500) || error?.code === 'subscription_sharing_usage_unavailable') {
    return new ChatGPTResponseError('MODEL_NETWORK', 'ChatGPT 模型服务暂时不可用，请稍后重试');
  }
  if (problem) return new ChatGPTResponseError('MODEL_UNAVAILABLE', problem);
  return new ChatGPTResponseError('MODEL_FAILED', 'ChatGPT 未完成模型请求');
}

async function* readEvents(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader(), decoder = new TextDecoder();
  let buffer = '';
  const parse = (frame: string): ResponsesEvent | null => {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') return null;
    try {
      const value = JSON.parse(data);
      if (!value || typeof value !== 'object' || typeof value.type !== 'string') throw new Error();
      return value;
    } catch { throw new ChatGPTResponseError('INVALID_OUTPUT', 'ChatGPT 返回无效的流事件'); }
  };
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, {stream:true});
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        if (frame.length > 4 * 1024 * 1024) throw new ChatGPTResponseError('INVALID_OUTPUT', 'ChatGPT 单个流事件超限');
        const event = parse(frame);
        if (event) yield event;
      }
      if (buffer.length > 4 * 1024 * 1024) throw new ChatGPTResponseError('INVALID_OUTPUT', 'ChatGPT 单个流事件超限');
    }
    buffer += decoder.decode();
    const final = parse(buffer);
    if (final) yield final;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function isChatGPTCompaction(value: unknown): value is ChatGPTCompaction {
  if (!value || typeof value !== 'object') return false;
  const item = value as ResponseItem;
  return item.type === 'compaction' && typeof item.encrypted_content === 'string' && item.encrypted_content.length > 0 && item.encrypted_content.length <= 1_000_000;
}

export async function* streamResponses(input: {
  file: string; model: string; requestBody: Record<string, unknown>; signal?: AbortSignal; timeoutMs?: number;
  request?: typeof fetch; accessToken?: string; provider?: Service;
}): AsyncGenerator<ChatGPTEvent> {
  const timeout = AbortSignal.timeout(input.timeoutMs ?? 120_000);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  const request = input.request ?? fetch;
  const provider = input.provider ?? 'chatgpt';
  const adapter = responseProviders[provider];
  const search = Array.isArray(input.requestBody.tools) && input.requestBody.tools.some(tool =>
    adapter.searchTools(input.model).some(allowed=>allowed.type===tool?.type));
  let searchSucceeded = false;
  const citations = search ? new SearchCitations() : undefined;
  const items = new Map<string, {item: ResponseItem; outputIndex: number}>();
  let compaction: ChatGPTCompaction | undefined;
  let emitted = false;
  let outputLength=0;
  const observeItem = (item?: ResponseItem, outputIndex = 0) => {
    if (!item?.type) return;
    if (!['message', 'reasoning', 'compaction'].includes(item.type) && !(search && item.type === 'web_search_call')) {
      throw new ChatGPTResponseError('MODEL_FAILED', 'ChatGPT 返回了当前操作未授权的工具事件');
    }
    if (search && item.type==='web_search_call' && item.status==='completed' && !item.error) searchSucceeded=true;
    if (adapter.compaction && isChatGPTCompaction(item)) {
      compaction = {type:'compaction', encrypted_content:item.encrypted_content, ...(item.id ? {id:item.id} : {})};
    }
    if (item.type === 'message') {
      item.content?.forEach((part, i) => {
        for (const annotation of part.annotations ?? []) citations?.add(outputIndex, i, annotation);
      });
      if (item.content?.length) items.set(item.id ?? 'message-' + outputIndex, {item, outputIndex});
    }
  };
  try {
    signal.throwIfAborted();
    if(provider!=='chatgpt' && !input.accessToken) throw new ChatGPTResponseError('MODEL_AUTH','请先连接所选模型服务');
    const accessToken = input.accessToken ?? (await chatGPTCredential(input.file)).accessToken;
    signal.throwIfAborted();
    const response = await request(adapter.url, {
      method:'POST', redirect:'error', signal, headers:{
        authorization:'Bearer ' + accessToken, 'content-type':'application/json', accept:'text/event-stream',
      }, body:JSON.stringify({...input.requestBody, model:input.model, ...('store' in adapter ? {store:adapter.store} : {}), stream:true}),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw upstreamError(body?.error ?? body, response.status, response.headers.get('retry-after'));
    }
    if (!response.body) throw new ChatGPTResponseError('INVALID_OUTPUT', 'ChatGPT 未返回流式响应');
    // The subscription gateway can send valid SSE without Content-Type.
    for await (const event of readEvents(response.body)) {
      if (event.type === 'response.output_text.delta' && typeof event.delta === 'string' && event.delta) {
        emitted = true;
        outputLength+=event.delta.length;
        if(outputLength>1024*1024)throw new ChatGPTResponseError('INVALID_OUTPUT','ChatGPT 输出超过大小限制');
        citations?.append(event.output_index, event.content_index, event.delta);
        yield {delta:event.delta};
      } else if (event.type === 'response.output_item.added' || event.type === 'response.output_item.done') {
        observeItem(event.item, event.output_index);
      } else if (event.type === 'response.output_text.annotation.added' && search) {
        citations?.add(event.output_index, event.content_index, event.annotation);
      } else if (event.type === 'response.failed' || event.type === 'response.incomplete' || event.type === 'error') {
        throw upstreamError(event.response?.error ?? event.error ?? event);
      } else if (event.type === 'response.completed') {
        if (event.response?.status && event.response.status !== 'completed') throw upstreamError(event.response.error);
        event.response?.output?.forEach(observeItem);
        if (!emitted) {
          let text = '';
          for (const {item, outputIndex} of items.values()) {
            item.content?.forEach((part, i) => {
              if (part.type !== 'output_text' || !part.text) return;
              citations?.append(outputIndex, i, part.text);
              text += part.text;
            });
          }
          if (text) yield {delta:text};
        }
        yield {done:true, citations:citations && (provider!=='deepseek' || searchSucceeded) ? citations.finish() : [], compaction, usage:event.response?.usage};
        return;
      }
    }
    throw new ChatGPTResponseError('INVALID_OUTPUT', 'ChatGPT 连接中断，未收到完整回复');
  } catch (error) {
    if (input.signal?.aborted) throw new ChatGPTResponseError('CANCELLED', '请求已中断');
    if (timeout.aborted) throw new ChatGPTResponseError('MODEL_TIMEOUT', adapter.label+' 模型调用超时，可重试');
    if (error instanceof ChatGPTResponseError) {
      if (error.code === 'MODEL_UNAVAILABLE') throw new ChatGPTResponseError(error.code, adapter.label+' '+error.message);
      if (provider === 'chatgpt') throw error;
      const messages:Record<string,string>={
        MODEL_AUTH:'API Key 无效或没有权限', MODEL_QUOTA:'账户余额不足',
        MODEL_FAILED:'未完成请求，请核对模型 ID 和思考强度', MODEL_RATE_LIMIT:'调用暂时限流，请稍后重试',
        INVALID_OUTPUT:'返回结果不完整或格式无效', MODEL_NETWORK:'模型服务暂时不可用',
      };
      throw new ChatGPTResponseError(error.code,adapter.label+' '+(messages[error.code]??'请求失败'),error.retryAfterMs);
    }
    const code = (error as {code?: unknown})?.code;
    if (code === 'MODEL_AUTH') throw new ChatGPTResponseError('MODEL_AUTH', 'ChatGPT 授权不可用，请重新绑定');
    throw new ChatGPTResponseError('MODEL_NETWORK', adapter.label+' 网络连接失败，请稍后重试');
  }
}

export async function responsesJson(options: Parameters<typeof streamResponses>[0], schema: object) {
  let text = '';
  for await (const event of streamResponses({...options, requestBody:{...options.requestBody,
    text:{format:{type:'json_schema', name:'silk_result', strict:true, schema}},
  }})) {
    if ('delta' in event) {
      text += event.delta;
      if (text.length > 1024 * 1024) throw new ChatGPTResponseError('INVALID_OUTPUT', '模型输出超过大小限制');
    } else {
      try { return {result:JSON.parse(text) as unknown, usage:event.usage}; }
      catch { throw new ChatGPTResponseError('INVALID_OUTPUT', '模型未返回有效的结构化结果'); }
    }
  }
  throw new ChatGPTResponseError('INVALID_OUTPUT', '模型未返回完整结果');
}

export { streamResponses as streamChatGPT, responsesJson as chatGPTJson };
