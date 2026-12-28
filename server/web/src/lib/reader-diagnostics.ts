// Only deployments with a same-origin diagnostic receiver should enable this at build time.
declare const __SILK_READER_TRACE__: boolean;

let pageId = '';
let eventSequence = 0;

export function readerPageId(): string {
  return pageId;
}

export function traceReaderEvent(event: string, fields: Record<string, string | number | boolean | undefined> = {}): void {
  if (!__SILK_READER_TRACE__ || !pageId) return;
  const query = new URLSearchParams({event, page: pageId, seq: String(++eventSequence)});
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) query.set(key, String(value).slice(0, 120));
  }
  const url = `/__reader_trace?${query}`;
  try {
    if (navigator.sendBeacon?.(url, '')) return;
    void fetch(url, {method: 'POST', keepalive: true, cache: 'no-store'}).catch(() => undefined);
  } catch {
    // Diagnostics must never affect reading or gestures.
  }
}

export function installReaderDiagnostics(): void {
  if (!__SILK_READER_TRACE__ || pageId) return;
  pageId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const originalFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    let parsed: URL;
    try { parsed = new URL(url, window.location.href); }
    catch { return originalFetch(input, init); }
    if (parsed.origin !== window.location.origin || !parsed.pathname.startsWith('/api/')) return originalFetch(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('X-Silk-Page-Id', pageId);
    return originalFetch(input, {...init, headers});
  }) as typeof window.fetch;
  traceReaderEvent('page_start');
  window.addEventListener('pagehide', () => traceReaderEvent('page_hide'));
}
