export type XWidgetsApi = {
  widgets?: {
    createTweet?: (postId: string, container: HTMLElement, options: Record<string, unknown>) => Promise<HTMLElement | undefined>;
    createTimeline?: (source: { sourceType: 'url'; url: string }, container: HTMLElement, options: Record<string, unknown>) => Promise<HTMLElement | undefined>;
  };
};

export type XEmbedFailure = 'script-load' | 'script-timeout' | 'widgets-unavailable' | 'unsupported-url' | 'content-unavailable' | 'content-timeout';
export class XEmbedError extends Error {
  readonly code: XEmbedFailure;
  constructor(code: XEmbedFailure) { super(code); this.name = 'XEmbedError'; this.code = code; }
}

// One shared script request; failed requests are removed and never poison retries.
export function createXWidgetsLoader(doc: Document, getApi: () => XWidgetsApi | undefined, scriptTimeoutMs = 15_000) {
  let pending: Promise<XWidgetsApi> | null = null;
  return function loadXWidgets(): Promise<XWidgetsApi> {
    const api = getApi();
    if (api?.widgets) return Promise.resolve(api);
    if (pending) return pending;
    pending = new Promise<XWidgetsApi>((resolve, reject) => {
      const id = 'x-widgets-script';
      const existing = doc.getElementById(id) as HTMLScriptElement | null;
      const script = existing ?? doc.createElement('script');
      let settled = false;
      const finish = (failure?: XEmbedFailure) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        script.removeEventListener('load', loaded);
        script.removeEventListener('error', failed);
        const ready = getApi();
        if (!failure && ready?.widgets) resolve(ready);
        else { script.remove(); reject(new XEmbedError(failure ?? 'widgets-unavailable')); }
      };
      const loaded = () => finish();
      const failed = () => finish('script-load');
      const timer = setTimeout(() => finish('script-timeout'), scriptTimeoutMs);
      script.addEventListener('load', loaded, { once: true });
      script.addEventListener('error', failed, { once: true });
      if (!existing) {
        script.id = id;
        script.src = 'https://platform.twitter.com/widgets.js';
        script.async = true;
        script.charset = 'utf-8';
        doc.head.appendChild(script);
      }
    }).catch((error: unknown) => { pending = null; throw error; });
    return pending;
  };
}

export type XEmbedState = 'loading' | 'slow' | 'ready' | 'blocked';

// A slow response remains recoverable, even after its actionable timeout.
// A cancelled/older attempt can never publish state into a newer sheet.
export function observeXEmbed(
  render: () => Promise<unknown>,
  onState: (state: XEmbedState, failure?: XEmbedFailure) => void,
  slowAfterMs = 10_000,
  errorAfterMs = 30_000,
) {
  let active = true;
  onState('loading');
  const timer = setTimeout(() => { if (active) onState('slow'); }, slowAfterMs);
  const deadline = setTimeout(() => { if (active) onState('blocked', 'content-timeout'); }, errorAfterMs);
  void Promise.resolve().then(() => active ? render() : undefined).then(() => {
    if (active) onState('ready');
  }, (error: unknown) => {
    if (active) onState('blocked', error instanceof XEmbedError ? error.code : 'content-unavailable');
  }).finally(() => { clearTimeout(timer); clearTimeout(deadline); });
  return () => { active = false; clearTimeout(timer); clearTimeout(deadline); };
}
