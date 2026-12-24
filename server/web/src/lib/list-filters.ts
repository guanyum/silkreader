import { parseContentFilter, type ReaderContentFilter } from '../../../shared/reader-content-filter.ts';
import { defaultPostCategories } from '../../../shared/post-categories.ts';

export type ListFilterSnapshot = {
  onlyUnread: boolean;
  qualityMin: number;
  qualityMax: number;
  dateRange: DateRange;
};
export type DateRange = '1d' | '5d' | '30d' | 'all';
type QualityDate = Pick<ListFilterSnapshot, 'qualityMin' | 'qualityMax' | 'dateRange'>;
export type ModeFilterState = {
  category: string;
  lists: Record<string, ListFilterSnapshot>;
  qualityDate?: QualityDate;
  contentFilters?: ReaderContentFilter;
  defaultQualityMin?: number;
  retentionPolicyVersion?: number;
};

export const timelineFiltersStorageKey = 'silk-reader-timeline-filters';
export const favoriteFiltersStorageKey = 'silk-reader-favorite-filters';
export const globalQualityDateStorageKey = 'silk-reader-global-quality-date';
const maxStoredLists = 50;
const maxCategoryLength = 24;
const retentionPolicyVersion = 2;
export const retentionScore = 6;

export const defaultListFilters: ListFilterSnapshot = {
  onlyUnread: true,
  qualityMin: retentionScore,
  qualityMax: 10,
  dateRange: '1d',
};

function defaultFiltersForQuality(qualityMin: number): ListFilterSnapshot {
  return {...cloneListFilters(defaultListFilters),qualityMin,...(qualityMin===0?{onlyUnread:false,dateRange:'all' as const}:{})};
}

export function parseDateRange(value: unknown): DateRange {
  return value === '1d' || value === '5d' || value === '30d' ? value : 'all';
}

function parseQualityDate(raw: unknown): QualityDate | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { qualityMin, qualityMax, dateRange } = raw as Partial<QualityDate>;
  if (typeof qualityMin !== 'number' || !Number.isInteger(qualityMin) || qualityMin < 0 || qualityMin > 10) return;
  if (typeof qualityMax !== 'number' || !Number.isInteger(qualityMax) || qualityMax < qualityMin || qualityMax > 10) return;
  if (dateRange !== parseDateRange(dateRange)) return;
  return { qualityMin, qualityMax, dateRange };
}

function readStorageJson(raw: string | null | undefined): unknown {
  try { return raw ? JSON.parse(raw) : undefined; } catch { return undefined; }
}

export function defaultModeFilterState(defaultQualityMin = retentionScore): ModeFilterState {
  return { category: '全部', lists: { 全部: defaultFiltersForQuality(defaultQualityMin) }, retentionPolicyVersion };
}

export function isValidCategory(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= maxCategoryLength;
}

export function parseCategory(value: unknown): string {
  return isValidCategory(value) ? value : '全部';
}

export function categoryFilterOptions(
  configured: readonly string[] | null,
  stats: readonly {category: string}[] | null,
  selected: string,
) {
  // null means the summary is still pending. An empty result is authoritative.
  const labels = configured ?? (stats === null ? defaultPostCategories : []);
  const matches = new Set(stats?.map(item => item.category));
  const options = new Set(['全部']);
  for (const label of labels) {
    if (stats === null || matches.has(label) || label === selected) options.add(label);
  }
  // Historical categories follow the configured order. Keep the current filter
  // reachable until the reader switches away, even after the last unread post.
  for (const category of matches) if (category) options.add(category);
  if (selected) options.add(selected);
  return [...options];
}

export function cloneListFilters(snapshot: ListFilterSnapshot): ListFilterSnapshot {
  return {
    onlyUnread: snapshot.onlyUnread,
    qualityMin: snapshot.qualityMin,
    qualityMax: snapshot.qualityMax,
    dateRange: snapshot.dateRange,
  };
}

export function parseListFilterSnapshot(raw: unknown, defaultQualityMin = retentionScore): ListFilterSnapshot {
  if (!raw || typeof raw !== 'object') return defaultFiltersForQuality(defaultQualityMin);
  const stored = raw as Partial<ListFilterSnapshot>;
  const qualityMin = Number.isInteger(stored.qualityMin) && Number(stored.qualityMin) >= 0 && Number(stored.qualityMin) <= 10 ? Number(stored.qualityMin) : defaultQualityMin;
  const qualityMax = Number.isInteger(stored.qualityMax) && Number(stored.qualityMax) >= qualityMin && Number(stored.qualityMax) <= 10 ? Number(stored.qualityMax) : 10;
  return {
    onlyUnread: stored.onlyUnread === true,
    qualityMin,
    qualityMax,
    dateRange: parseDateRange(stored.dateRange),
  };
}

export function parseModeFilterState(raw: unknown, defaultQualityMin = retentionScore): ModeFilterState {
  if (!raw || typeof raw !== 'object') return defaultModeFilterState(defaultQualityMin);
  const stored = raw as { category?: unknown; lists?: unknown };
  if (stored.lists && typeof stored.lists === 'object' && !Array.isArray(stored.lists)) {
    const lists: Record<string, ListFilterSnapshot> = {};
    for (const [key, snapshot] of Object.entries(stored.lists as Record<string, unknown>)) {
      if (!isValidCategory(key)) continue;
      lists[key] = parseListFilterSnapshot(snapshot, defaultQualityMin);
    }
    const category = parseCategory(stored.category);
    if (!lists[category]) lists[category] = parseListFilterSnapshot(null, defaultQualityMin);
    return pruneModeFilterState({ category, lists, retentionPolicyVersion });
  }
  const snapshot = parseListFilterSnapshot(raw, defaultQualityMin);
  const category = parseCategory(stored.category);
  return { category, lists: { [category]: snapshot }, retentionPolicyVersion };
}

export function readStoredModeFilterState(
  raw: string | null | undefined,
  defaultQualityMin = retentionScore,
  legacyGlobalQualityDate?: string | null,
): ModeFilterState {
  const stored = readStorageJson(raw) as { qualityDate?: unknown; contentFilters?: unknown; retentionPolicyVersion?: unknown } | undefined;
  const parsed = parseModeFilterState(stored, defaultQualityMin);
  if (defaultQualityMin === retentionScore && stored?.retentionPolicyVersion !== retentionPolicyVersion) {
    for (const snapshot of Object.values(parsed.lists)) {
      if (snapshot.qualityMin === 3) {
        snapshot.qualityMin = retentionScore;
        snapshot.qualityMax = Math.max(snapshot.qualityMax, retentionScore);
      }
    }
  }
  const qualityDate = parseQualityDate(stored?.qualityDate) ??
    parseQualityDate(readStorageJson(legacyGlobalQualityDate)) ??
    parseQualityDate(parsed.lists[parsed.category]);
  const content = stored?.contentFilters;
  const contentFilters = content && typeof content === 'object' && !Array.isArray(content)
    ? parseContentFilter(content as Record<string, unknown>)
    : null;
  return { ...parsed, defaultQualityMin, qualityDate, ...(contentFilters ? { contentFilters } : {}) };
}

export function listFiltersFor(state: ModeFilterState, category: string): ListFilterSnapshot {
  const key = parseCategory(category);
  // The last active category holds this mode's unread choice, including in
  // legacy snapshots with contradictory choices for different categories.
  const defaults = defaultFiltersForQuality(state.defaultQualityMin ?? retentionScore);
  const onlyUnread = state.lists[state.category]?.onlyUnread ?? defaults.onlyUnread;
  return { ...cloneListFilters(state.lists[key] ?? defaults), ...state.qualityDate, onlyUnread };
}

export function rememberListFilters(state: ModeFilterState, category: string, snapshot: ListFilterSnapshot): ModeFilterState {
  const key = parseCategory(category);
  const normalized = parseListFilterSnapshot(snapshot);
  const { qualityMin, qualityMax, dateRange } = normalized;
  return pruneModeFilterState({
    ...state,
    category: key,
    qualityDate: { qualityMin, qualityMax, dateRange },
    lists: { ...state.lists, [key]: normalized },
  });
}

export function switchModeList(
  currentState: ModeFilterState,
  currentCategory: string,
  currentSnapshot: ListFilterSnapshot,
  nextState: ModeFilterState,
  nextCategory: string,
): { currentState: ModeFilterState; nextState: ModeFilterState; filters: ListFilterSnapshot } {
  const saved = rememberListFilters(currentState, currentCategory, currentSnapshot);
  const category = parseCategory(nextCategory);
  const sameMode = currentState === nextState;
  const base = sameMode ? saved : nextState;
  const filters = listFiltersFor(base, category);
  const next = rememberListFilters(base, category, filters);
  return {
    currentState: sameMode ? next : saved,
    nextState: next,
    filters,
  };
}

function pruneModeFilterState(state: ModeFilterState): ModeFilterState {
  const keys = Object.keys(state.lists);
  if (keys.length <= maxStoredLists) return state;
  const lists = { ...state.lists };
  for (const key of keys) {
    if (key === state.category) continue;
    delete lists[key];
    if (Object.keys(lists).length <= maxStoredLists) break;
  }
  return { ...state, lists };
}
