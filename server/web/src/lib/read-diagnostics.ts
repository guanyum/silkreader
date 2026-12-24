const debugModeKey = 'silk-reader-debug-mode';
let temporaryDebugMode: boolean | undefined;

export function readDebugMode() {
  if (temporaryDebugMode !== undefined) return { enabled: temporaryDebugMode, temporary: true };
  try { return { enabled: localStorage.getItem(debugModeKey) === 'true', temporary: false }; }
  catch { return { enabled: false, temporary: false }; }
}

export function saveDebugMode(enabled: boolean) {
  try {
    localStorage.setItem(debugModeKey, String(enabled));
    temporaryDebugMode = undefined;
  } catch {
    temporaryDebugMode = enabled;
  }
  return { enabled, temporary: temporaryDebugMode !== undefined };
}

// Passive, per rendered occurrence. Never store content, credentials, or list URLs.
export const readLabels = {
  待: '等待达到可见高度', 发: '正在保存', 读: '已读',
  断: '未进入保存队列', 败: '保存失败', 排: '不参与自动已读',
} as const;
export type ReadLabel = keyof typeof readLabels;
export type Evidence = {
  label: ReadLabel; at: number; reason: string; attempts: number; pixels: number;
};
export type TraceState = { current?: Evidence; issue?: Evidence; seen: boolean };

export class ReadTrace {
  readonly id: string;
  private owner: ReadDiagnostics;
  private state: TraceState = { seen: false };
  maxPixels?: number;
  private listeners = new Set<() => void>();

  constructor(owner: ReadDiagnostics, id: string) {
    this.owner = owner;
    this.id = id;
  }
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  private publish(next: TraceState) {
    this.state = next;
    this.listeners.forEach(fn => fn());
  }
  restart() {
    this.maxPixels = undefined;
    this.publish({ seen: false });
  }
  private set(current: Evidence, issue = false) {
    this.publish({ ...this.state, current, issue: issue ? current : this.state.issue });
  }
  observe(pixels: number) {
    this.maxPixels = Math.max(this.maxPixels ?? 0, pixels);
    if (!this.state.seen) this.publish({ ...this.state, seen: true });
  }
  skipped(pixels: number) {
    this.set({ label: '断', reason: '达到可见高度要求，但本次操作未进入保存队列', pixels, at: Date.now(), attempts: 0 }, true);
  }
  reached(pixels: number) {
    this.owner.enqueue(this, pixels);
  }
  sending(pixels: number, attempts: number) {
    this.set({ label: '发', reason: attempts ? '等待服务器确认' : '等待发送', pixels, attempts, at: Date.now() });
  }
  finish(ok: boolean, reason: string) {
    const current = this.state.current;
    if (current?.label !== '发') return;
    this.set({ ...current, label: ok ? '读' : '败', reason, at: Date.now() }, !ok);
  }
}

export class ReadDiagnostics {
  private readonly cards = new WeakMap<Element, ReadTrace>();
  private readonly queued = new Map<ReadTrace, number>();

  watch(article: HTMLElement, trace: ReadTrace) {
    this.cards.set(article, trace);
    return () => { this.cards.delete(article); };
  }
  find(article: HTMLElement) { return this.cards.get(article); }
  enqueue(trace: ReadTrace, pixels: number) {
    this.queued.set(trace, pixels);
    // confirmRead accepts the ID synchronously. A suppressed ID has no request.
    queueMicrotask(() => {
      if (this.queued.delete(trace)) trace.skipped(pixels);
    });
  }
  request(ids: readonly string[]) {
    if (!this.queued.size) return;
    const batch = [...this.queued].filter(([trace]) => ids.includes(trace.id));
    if (!batch.length) return;
    for (const [trace, pixels] of batch) {
      this.queued.delete(trace);
      trace.sending(pixels, 0);
    }
    return {
      attempt: (count: number) => {
        for (const [trace, pixels] of batch) trace.sending(pixels, count);
      },
      done: (confirmed: readonly string[]) => {
        for (const [trace] of batch) {
          const ok = confirmed.includes(trace.id);
          trace.finish(ok, ok ? '服务器已确认本次自动已读' : '服务器未确认此帖');
        }
      },
      failed: (error: unknown) => {
        const status = error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : null;
        const reason = status ? '服务器返回 HTTP ' + status :
          error instanceof Error && ['TimeoutError','AbortError'].includes(error.name) ? '请求超时或中止' : '未收到有效确认';
        for (const [trace] of batch) trace.finish(false, reason);
      },
    };
  }
}
