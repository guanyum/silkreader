export type ReferencePostBundle = { post?: Record<string, unknown>; threadPosts?: Array<Record<string, unknown>> };
export type ReferencePostProgress = { status: 'loading' | 'queued' | 'fetching' | 'waiting_collector'; error?: string };
type CaptureProgress = ReferencePostProgress & { status: 'queued' | 'fetching' | 'waiting_collector' };

export class ReferencePostPollingPaused extends Error {
  readonly progress: CaptureProgress;

  constructor(progress: CaptureProgress) {
    super('原推任务仍在处理，可继续查看进度');
    this.progress = progress;
  }
}

type Listener = (progress: ReferencePostProgress) => void;
type Pending = { promise: Promise<ReferencePostBundle>; progress: ReferencePostProgress; listeners: Set<Listener> };

// Share pending work by X ID, not by the list/aggregate containing the reference.
// The caller owns navigation: an old subscriber must not update a newer detail.
export function createReferencePostLoader({
  request = (url: string, init?: RequestInit) => fetch(url, init),
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
  timeoutMs = 12000,
  select = undefined as undefined | (()=>Promise<number|undefined>),
} = {}) {
  const reads = new Map<string, Pending>();
  const resolutions = new Map<string, Pending>();

  async function requestBundle(url: string, init?: RequestInit) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error('原推请求超时，请稍后重试')); }, timeoutMs);
    });
    try {
      return await Promise.race([deadline, (async () => {
        const response = await request(url, { ...init, signal: controller.signal });
        // Keep the timeout active through the body, not only response headers.
        const data = response.status === 404 ? {} : await response.json() as ReferencePostBundle & { status?: string; error?: string };
        return { response, data };
      })()]);
    } finally { clearTimeout(timer); }
  }

  function subscribe(pending: Pending, listener?: Listener) {
    if (listener) { pending.listeners.add(listener); listener(pending.progress); }
    return pending.promise;
  }

  function start(map: Map<string, Pending>, xPostId: string, progress: ReferencePostProgress,
    run: (report: Listener) => Promise<ReferencePostBundle>, listener?: Listener) {
    const existing = map.get(xPostId);
    if (existing) return subscribe(existing, listener);
    const pending: Pending = { promise: Promise.resolve({}), progress, listeners: new Set() };
    const report: Listener = next => {
      pending.progress = next;
      for (const notify of pending.listeners) notify(next);
    };
    pending.promise = Promise.resolve().then(() => run(report)).finally(() => {
      if (map.get(xPostId) === pending) map.delete(xPostId);
      pending.listeners.clear();
    });
    map.set(xPostId, pending);
    return subscribe(pending, listener);
  }

  function track(xPostId: string, listener: Listener | undefined, submit: boolean, intent?: 'repost') {
    return start(resolutions, xPostId, { status: 'loading' }, async report => {
      const endpoint = `/api/posts/x/${encodeURIComponent(xPostId)}/resolve`;
      // Never force an overwrite; keep the existing collector/translation flow.
      const chosen = submit && select ? await select() : undefined;
      if (select && submit && !chosen) throw new Error('已取消补抓');
      const params = new URLSearchParams();
      if (chosen) params.set('collectorInstanceId', String(chosen));
      if (intent) params.set('intent', intent);
      let result = await requestBundle(params.size ? endpoint+'?'+params : endpoint, submit ? { method: 'POST' } : undefined);
      for (let attempt = 0; ; attempt += 1) {
        const { response, data } = result;
        if (!response.ok) throw new Error(data.error || '原推补抓请求失败');
        if (data.status === 'ready' && data.post) return data;
        if (data.status !== 'queued' && data.status !== 'fetching' && data.status !== 'waiting_collector') {
          throw new Error(data.error || '原推补抓失败');
        }
        const progress: CaptureProgress = { status: data.status, error: typeof data.error === 'string' ? data.error : undefined };
        report(progress);
        if (attempt === 89) throw new ReferencePostPollingPaused(progress);
        await wait(progress.status === 'waiting_collector' ? 2000 : 1000);
        try { result = await requestBundle(endpoint); }
        catch { throw new ReferencePostPollingPaused(progress); }
        if (result.response.status >= 500) throw new ReferencePostPollingPaused(progress);
      }
    }, listener);
  }

  const resolve = (xPostId: string, listener?: Listener, intent?: 'repost') => track(xPostId, listener, true, intent);
  const resume = (xPostId: string, listener?: Listener) => track(xPostId, listener, false);

  function load(xPostId: string, listener?: Listener) {
    const resolving = resolutions.get(xPostId);
    if (resolving) return subscribe(resolving, listener);
    return start(reads, xPostId, { status: 'loading' }, async report => {
      const { response, data } = await requestBundle(`/api/posts/x/${encodeURIComponent(xPostId)}`);
      if (response.status === 404) return resolve(xPostId, report);
      if (!response.ok) throw new Error('读取原推失败，请稍后重试');
      if (!data.post) throw new Error('原推数据无效');
      return data;
    }, listener);
  }

  return { load, resolve, resume };
}
