export function listScrollProgress(scrollTop: number, scrollHeight: number, clientHeight: number) {
  if (![scrollTop, scrollHeight, clientHeight].every(Number.isFinite)) return 0;
  const maximum = scrollHeight - clientHeight;
  return maximum > 0 ? Math.max(0, Math.min(1, scrollTop / maximum)) : 0;
}

export function topicReadProgress(total: number, ordinal: number, rowFraction: number, complete: boolean) {
  if (![total, ordinal, rowFraction].every(Number.isFinite) || total <= 0) return 0;
  if (complete) return 1;
  const position = Math.max(0, ordinal - 1 + Math.max(0, Math.min(1, rowFraction)));
  return Math.min(0.99, position / total);
}

export type FeedProgressState = {
  identity: string;
  total: number | null;
  fractions: Map<string, number>;
  position: number;
};
export type FeedProgressInput = {
  strictCompletion?: boolean;
  identity: string;
  keys: string[];
  completedKeys: string[];
  total: number | null;
  ready: boolean;
  hasMore: boolean;
  loading: boolean;
  error: boolean;
};
export function createFeedProgress(): FeedProgressState {
  return { identity: '', total: null, fractions: new Map(), position: 0 };
}
export function copyFeedProgress(state: FeedProgressState): FeedProgressState {
  return { ...state, fractions: new Map(state.fractions) };
}

// The denominator is a count, never the height of the currently loaded page.
// Only already-loaded entry identities are retained; no full-result snapshot.
export function feedReadProgress(state: FeedProgressState, input: FeedProgressInput,
  rows: { key: string; top: number; height: number }[], viewportBottom: number, atTop: boolean, atEnd: boolean) {
  if (state.identity !== input.identity) Object.assign(state, createFeedProgress(), { identity: input.identity });
  state.position = 0;
  state.fractions.clear();
  if (!input.ready) return 0;
  const keys = new Set(input.keys);
  const completed = new Set(input.completedKeys.filter(key => keys.has(key)));
  if (state.total === null && input.total !== null && Number.isFinite(input.total) && input.total >= 0) {
    // The first successful count may arrive after local unread removals.
    state.total = Math.max(input.total + completed.size, keys.size);
  }
  // Recompute the current position. Only duplicate DOM occurrences within this
  // measurement share their largest fraction; earlier scroll positions do not.
  if (!atTop) for (const row of rows) {
    if (!keys.has(row.key) || !Number.isFinite(row.top) || !Number.isFinite(row.height) || row.height <= 0) continue;
    const fraction = Math.max(0, Math.min(1, (viewportBottom - row.top) / row.height));
    state.fractions.set(row.key, Math.max(state.fractions.get(row.key) ?? 0, fraction));
  }
  if (atTop || state.total === null || state.total === 0) return 0;
  // Backdated arrivals may exceed the original estimate. Keep partial progress
  // below completion until a successful exhausted cursor and the real footer.
  const total = Math.max(state.total, keys.size);
  const position = [...state.fractions.values()].reduce((sum, fraction) => sum + fraction, 0);
  // Confirmed read IDs can satisfy completion after removal from the DOM, but
  // they must not pin the position bar above the content the user is viewing.
  const covered = position + [...completed].filter(key => !state.fractions.has(key)).length;
  const complete = keys.size > 0 && !input.hasMore && !input.loading && !input.error && atEnd && (!input.strictCompletion || covered >= total);
  state.position = complete ? 1 : Math.min(0.99, position / total);
  return state.position;
}
