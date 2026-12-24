/** Request-local retries only. A desired-state payload is reused unchanged. */
export function normalizeActionRetryCount(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10 ? value : 3;
}
export class ReaderRequestError extends Error {
  constructor(public status: number) { super(`Reader request failed (${status})`); }
}
export async function requestReaderAction(
  url: string, payload: unknown, retries: number,
  options: { onAttempt?: (count: number) => void; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; timeoutMs?: number; method?: 'PATCH' | 'POST' } = {},
): Promise<Response> {
  const send = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms) => new Promise(resolve => setTimeout(resolve, ms)));
  const body = JSON.stringify(payload);
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12000);
    try {
      options.onAttempt?.(attempt + 1);
      const response = await send(url, { method: options.method ?? 'PATCH', headers: { 'content-type': 'application/json' }, body, signal: controller.signal });
      if (!response.ok) throw new ReaderRequestError(response.status);
      // Consume the body before clearing the timeout; a headers-only response is
      // not a confirmed operation and a broken stream is retried with the same body.
      const bytes = await response.arrayBuffer();
      return new Response(response.status === 204 ? null : bytes, { status: response.status, headers: response.headers });
    } catch (error) {
      const transient = error instanceof ReaderRequestError
        ? error.status === 408 || error.status === 429 || error.status >= 500
        : error instanceof TypeError || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name));
      if (!transient || attempt >= normalizeActionRetryCount(retries)) throw error;
    } finally { clearTimeout(timer); }
    await sleep(Math.min(1200, 300 * (attempt + 1)));
  }
}
/** Atomic multi-key acquisition prevents overlapping batches without a retry queue. */
export function acquireReaderAction(locks: Set<string>, keys: string[]): (() => void) | null {
  if (keys.some(key => locks.has(key))) return null;
  keys.forEach(key => locks.add(key));
  return () => keys.forEach(key => locks.delete(key));
}

/** Read saves can overlap. An explicit reversal waits for saves in its scope. */
export function createReadWrites() {
  const pending = new Map<string, { reads: Set<Promise<void>>; restoringUnread: boolean }>();
  return {
    isRestoringUnread: (key: string) => pending.get(key)?.restoringUnread === true,
    begin(keys: readonly string[], isRead: boolean): { wait?: Promise<void[]>; finish: () => void } | null {
      const scopes = [...new Set(keys)].map(key => [key, pending.get(key) ?? { reads: new Set<Promise<void>>(), restoringUnread: false }] as const);
      if (scopes.some(([, state]) => state.restoringUnread)) return null;
      for (const [key, state] of scopes) pending.set(key, state);
      const clearIfIdle = () => {
        for (const [key, state] of scopes) if (!state.restoringUnread && !state.reads.size) pending.delete(key);
      };
      if (!isRead) {
        for (const [, state] of scopes) state.restoringUnread = true;
        return {
          wait: Promise.all(new Set(scopes.flatMap(([, state]) => [...state.reads]))),
          finish: () => {
            for (const [, state] of scopes) state.restoringUnread = false;
            clearIfIdle();
          },
        };
      }
      let resolve!: () => void;
      const done = new Promise<void>(complete => { resolve = complete; });
      for (const [, state] of scopes) state.reads.add(done);
      return { finish: () => {
        for (const [, state] of scopes) state.reads.delete(done);
        clearIfIdle();
        resolve();
      } };
    },
  };
}
