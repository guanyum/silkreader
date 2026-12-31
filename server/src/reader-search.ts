import { Worker } from 'node:worker_threads';
import type { SearchPage, SearchRequest } from './reader-search-worker.ts';

// One read connection per server. Share only simultaneous identical scans.
// Repeated searches after a completed write must see the current database.
export function createReaderSearch(dbFile: string, options: { workerUrl?: URL; timeoutMs?: number; backfill?: boolean } = {}) {
  const source = new URL(import.meta.url).pathname.endsWith('.ts');
  const url = options.workerUrl ?? new URL(source ? './reader-search-worker.ts' : './reader-search-worker.mjs', import.meta.url);
  const backfill = options.backfill ? new Worker(
    new URL(source ? './reader-search-backfill.ts' : './reader-search-backfill.mjs', import.meta.url),
    { workerData: { dbFile } },
  ) : undefined;
  backfill?.once('error', () => console.error('Search index backfill interrupted. Using literal search until indexing resumes on restart.'));
  backfill?.unref();
  const pending = new Map<string, { result: Promise<SearchPage>; listeners: Set<AbortSignal | undefined> }>();
  let tail: Promise<unknown> = Promise.resolve();
  let worker: Worker | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function start() {
    // Inherit the server's TS loader and SQL instrumentation preloads.
    const w = new Worker(url, { workerData: { dbFile } });
    const reset = () => { if (worker === w) worker = undefined; };
    w.once('error', reset);
    w.once('exit', reset);
    return w;
  }

  async function run(input: SearchRequest, expires: number) {
    const remaining = expires - Date.now();
    if (stopped || remaining <= 0) throw Error('Search unavailable');
    clearTimeout(idle);
    const w = worker ??= start();
    try {
      return await new Promise<SearchPage>((resolve, reject) => {
        const timeout = setTimeout(fail, remaining);
        function cleanup() {
          clearTimeout(timeout);
          w.off('error', fail);
          w.off('exit', fail);
          w.off('message', receive);
        }
        function fail() { cleanup(); reject(Error('Search unavailable')); }
        function receive(page: SearchPage | null) {
          cleanup();
          if (page) resolve(page);
          else reject(Error('Search query failed'));
        }
        w.once('error', fail);
        w.once('exit', fail);
        w.once('message', receive);
        w.postMessage(input);
      });
    } catch (error) {
      if (worker === w) worker = undefined;
      await w.terminate();
      throw error;
    } finally {
      if (!stopped && worker === w) {
        idle = setTimeout(() => {
          if (worker === w) { worker = undefined; void w.terminate(); }
        }, 30_000);
        idle.unref();
      }
    }
  }

  function get(input: SearchRequest, signal?: AbortSignal, revision = 0): Promise<SearchPage> {
    if (stopped || signal?.aborted) return Promise.reject(Error('Search unavailable'));
    const key = JSON.stringify([revision, input]);
    const existing = pending.get(key);
    if (existing) {
      existing.listeners.add(signal);
      return existing.result;
    }
    if (pending.size >= 8) return Promise.reject(Error('Search busy'));
    const expires = Date.now() + (options.timeoutMs ?? 90_000);
    const listeners = new Set([signal]);
    const result = tail.then(() => {
      if ([...listeners].every(s => s?.aborted)) throw Error('Search cancelled');
      return run(input, expires);
    }).finally(() => pending.delete(key));
    pending.set(key, { result, listeners });
    tail = result.then(() => {}, () => {});
    return result;
  }

  async function stop() {
    stopped = true;
    clearTimeout(idle);
    await worker?.terminate();
    await backfill?.terminate();
    await tail;
  }
  return { get, stop };
}
