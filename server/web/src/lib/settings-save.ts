import { isXVideoQuality, type XVideoQuality } from '../../../shared/x-video-quality.ts';

export type SettingValues = {
  translationEnabled: boolean;
  mediaCacheMaxMb: number;
  postDensity: 'small' | 'medium' | 'large';
  autoReadEnabled: boolean;
  translationReplacesOriginal: boolean;
  mobileCategoryFilterSide: 'left' | 'right';
  miniPlayerSide: 'left' | 'right';
  xVideoQuality: XVideoQuality;
  fixedToolbar: boolean;
  actionRetryCount: number;
};
export type SettingKey = keyof SettingValues;
export type SettingPhase = 'loading' | 'ready' | 'saving' | 'checking' | 'saved' | 'unsaved' | 'unknown' | 'load-error';
export type SettingField<T> = { draft: T; confirmed?: T; phase: SettingPhase };
export type SettingsFields = { [K in SettingKey]: SettingField<SettingValues[K]> };
export const SETTINGS_REQUEST_TIMEOUT_MS = 10_000;
const defaults: SettingValues = { translationEnabled: true, mediaCacheMaxMb: 2048, postDensity: 'medium', autoReadEnabled: false, translationReplacesOriginal: false, mobileCategoryFilterSide: 'left', miniPlayerSide: 'right', xVideoQuality: 'default', fixedToolbar: false, actionRetryCount: 3 };
export const settingKeys = Object.keys(defaults) as SettingKey[];
const paths: Record<SettingKey, [string, string]> = {
  translationEnabled: ['collector', 'translationEnabled'],
  mediaCacheMaxMb: ['mediaCache', 'maxMb'], postDensity: ['reader', 'postDensity'], autoReadEnabled: ['reader', 'autoReadEnabled'], translationReplacesOriginal: ['reader', 'translationReplacesOriginal'],
  mobileCategoryFilterSide: ['reader', 'mobileCategoryFilterSide'],
  miniPlayerSide: ['reader', 'miniPlayerSide'],
  xVideoQuality: ['reader', 'xVideoQuality'],
  fixedToolbar: ['reader', 'fixedToolbar'], actionRetryCount: ['reader', 'actionRetryCount'],
};
export function validSetting<K extends SettingKey>(key: K, value: unknown): value is SettingValues[K] {
  switch (key) {
    case 'mediaCacheMaxMb': return [256, 512, 1024, 2048, 4096, 8192].includes(value as number);
    case 'postDensity': return ['small', 'medium', 'large'].includes(value as string);
    case 'xVideoQuality': return isXVideoQuality(value);
    case 'miniPlayerSide':
    case 'mobileCategoryFilterSide': return value === 'left' || value === 'right';
    case 'actionRetryCount': return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10;
    default: return typeof value === 'boolean';
  }
}
export function readSetting<K extends SettingKey>(key: K, data: unknown): SettingValues[K] {
  const [group, field] = paths[key];
  const value = (data as Record<string, Record<string, unknown>> | null)?.[group]?.[field];
  if (key === 'translationReplacesOriginal' && value === undefined && (data as { reader?: unknown } | null)?.reader) return false as SettingValues[K];
  if (!validSetting(key, value)) throw new Error(`Missing confirmed setting: ${key}`);
  return value;
}
export function initialSettingsFields(): SettingsFields {
  return Object.fromEntries(settingKeys.map(key => [key, { draft: defaults[key], phase: 'loading' }])) as SettingsFields;
}
export function settingDisabled(phase: SettingPhase): boolean {
  return ['loading', 'saving', 'checking', 'unknown', 'load-error'].includes(phase);
}
class RejectedSettingError extends Error {}
class SettingResponseError extends Error {}

export async function settingFailure(response: Response) {
  const data = await response.json().catch(() => null);
  if (typeof data?.error === 'string' && data.error.trim() && response.status < 500)
    return data.error.trim().slice(0, 160);
  return response.status >= 500 ? '服务器暂时不可用（' + response.status + '）' : '服务器拒绝了这项设置（' + response.status + '）';
}

// The deadline covers both response headers and body consumption. Racing abort also
// settles when a fetch/body implementation ignores AbortSignal; late results are ignored.
async function requestSettings(controller: AbortController, method: 'GET' | 'PATCH', payload?: object): Promise<unknown> {
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error('Settings request interrupted'));
    controller.signal.addEventListener('abort', onAbort, { once: true });
    if (controller.signal.aborted) onAbort();
  });
  const timer = setTimeout(() => controller.abort(), SETTINGS_REQUEST_TIMEOUT_MS);
  try {
    return await Promise.race([aborted, (async () => {
      const response = await fetch('/api/settings', { method, signal: controller.signal, cache: 'no-store', ...(payload ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) } : {}) });
      // This endpoint's 400 validation returns before its DB transaction. 5xx can
      // happen after commit (cache pruning/history loading), so must be reconciled.
      if (!response.ok) {
        if (method === 'PATCH' && response.status === 400) throw new RejectedSettingError(await settingFailure(response));
        throw new SettingResponseError('服务器请求失败（' + response.status + '）');
      }
      return await response.json();
    })()]);
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', onAbort);
  }
}

type Confirmed = <K extends SettingKey>(key: K, value: SettingValues[K], data: unknown) => void;
export class SettingsSaveController {
  fields = initialSettingsFields();
  readonly errors = new Map<SettingKey,string>();
  private active = false;
  private epoch = 0;
  private requests = new Map<SettingKey | 'initial' | 'retry', AbortController>();
  private notify: (fields: SettingsFields) => void;
  private confirmed: Confirmed;
  private loaded: (data: unknown) => void;
  constructor(notify: (fields: SettingsFields) => void, confirmed: Confirmed, loaded: (data: unknown) => void = () => {}) {
    this.notify = notify;
    this.confirmed = confirmed;
    this.loaded = loaded;
  }
  private update<K extends SettingKey>(key: K, next: Partial<SettingField<SettingValues[K]>>) {
    this.fields = { ...this.fields, [key]: { ...this.fields[key], ...next } };
    this.notify(this.fields);
  }
  private begin(key: SettingKey | 'initial' | 'retry') {
    const controller = new AbortController();
    this.requests.set(key, controller);
    const epoch = this.epoch;
    return { controller, current: () => this.active && epoch === this.epoch && this.requests.get(key) === controller };
  }
  async start() {
    this.dispose();
    this.active = true;
    this.errors.clear();
    this.fields = initialSettingsFields();
    this.notify(this.fields);
    return this.load('initial', settingKeys);
  }
  async retryLoad() {
    if (!this.active || this.requests.has('initial') || this.requests.has('retry')) return;
    // Never replace a draft, a pending write or its independent read-back.
    const missing = settingKeys.filter(key => this.fields[key].phase === 'load-error');
    if (!missing.length) return;
    for (const key of missing) this.update(key, { phase: 'loading' });
    return this.load('retry', missing);
  }
  private async load(request: 'initial' | 'retry', keys: SettingKey[]) {
    const task = this.begin(request);
    try {
      const data = await requestSettings(task.controller, 'GET');
      if (!task.current()) return;
      for (const key of keys) {
        try { const value = readSetting(key, data); this.update(key, { draft: value, confirmed: value, phase: 'ready' }); this.confirmed(key, value, data); }
        catch { this.update(key, { phase: 'load-error' }); }
      }
      this.loaded(data);
    } catch {
      if (task.current()) for (const key of keys) this.update(key, { phase: 'load-error' });
    } finally { if (task.current()) this.requests.delete(request); }
  }
  dispose() {
    this.active = false;
    this.epoch++;
    for (const request of this.requests.values()) request.abort();
    this.requests.clear();
  }
  draft<K extends SettingKey>(key: K, value: SettingValues[K]) {
    if (!this.active || settingDisabled(this.fields[key].phase) || !validSetting(key, value)) return;
    this.update(key, { draft: value, phase: value === this.fields[key].confirmed ? 'ready' : 'unsaved' });
  }
  async save<K extends SettingKey>(key: K, value: SettingValues[K] = this.fields[key].draft) {
    const field = this.fields[key];
    if (!this.active || this.requests.has(key) || settingDisabled(field.phase) || !validSetting(key, value)) return;
    if (value === field.confirmed) { this.update(key, { draft: value, phase: 'ready' }); return; }
    // Synchronous lock before any await/React render; each payload contains one key.
    const task = this.begin(key);
    this.errors.delete(key);
    this.update(key, { draft: value, phase: 'saving' });
    try {
      const data = await requestSettings(task.controller, 'PATCH', { [key]: value });
      if (readSetting(key, data) !== value) throw new Error('Setting not confirmed');
      if (!task.current()) return;
      this.update(key, { confirmed: value, phase: 'saved' });
      this.confirmed(key, value, data);
    } catch (error) {
      if (!task.current()) return;
      this.errors.set(key, error instanceof RejectedSettingError || error instanceof SettingResponseError ? error.message :
        task.controller.signal.aborted ? '保存请求超时' : error instanceof TypeError ? '网络连接中断' : '没有收到有效的保存结果');
      if (error instanceof RejectedSettingError) this.update(key, { phase: 'unsaved' });
      else {
        // Never replay a write after a lost response, including a post-commit 5xx.
        this.requests.delete(key);
        await this.reload(key);
      }
    } finally { if (task.current()) this.requests.delete(key); }
  }
  async reload<K extends SettingKey>(key: K) {
    if (!this.active || this.requests.has(key) || this.requests.has('initial')) return;
    const field = this.fields[key];
    if (field.phase === 'load-error') return this.retryLoad();
    if (!['saving', 'unknown', 'unsaved'].includes(field.phase)) return;
    const task = this.begin(key);
    this.update(key, { phase: 'checking' });
    try {
      const data = await requestSettings(task.controller, 'GET');
      const value = readSetting(key, data);
      if (!task.current()) return;
      // An automatic read-back cannot authorize another write. If the user
      // explicitly rechecks and finds a mismatch, let them retry the draft.
      const matches = value === field.draft;
      const manual = field.phase !== 'saving';
      if (matches) this.errors.delete(key);
      else if (manual) this.errors.set(key, '服务器当前值与所选值不同');
      this.update(key, { confirmed: value, phase: matches ? 'saved' : manual ? 'unsaved' : 'unknown' });
      this.confirmed(key, value, data);
    } catch {
      if (task.current()) this.update(key, { phase: 'unknown' });
    } finally { if (task.current()) this.requests.delete(key); }
  }
}
