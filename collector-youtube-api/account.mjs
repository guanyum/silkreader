import { DatabaseSync } from 'node:sqlite';

const pacific = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const orders = ['alphabetical', 'relevance', 'unread'];
const day = 86400000;
export class CollectionError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
export function* chunks(list, size = 50) {
  for (let i = 0; i < list.length; i += size) yield list.slice(i, i + size);
}

export function openState(file, clock = () => new Date()) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS budget (date TEXT PRIMARY KEY,used INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  const get = db.prepare('SELECT value FROM state WHERE key=?');
  const put = db.prepare('INSERT OR REPLACE INTO state VALUES(?,?)');
  const spend = db.prepare(`INSERT INTO budget VALUES(?,1) ON CONFLICT(date)
    DO UPDATE SET used=used+1 WHERE used<9000 RETURNING used`);
  const used = () => db.prepare('SELECT used FROM budget WHERE date=?').get(pacific.format(clock()))?.used ?? 0;
  return {
    get(key) {
      const row = get.get(key);
      return row && JSON.parse(row.value);
    },
    put(key, value) {
      put.run(key, JSON.stringify(value));
    },
    reserve() {
      if (!spend.get(pacific.format(clock()))) throw new CollectionError('YOUTUBE_QUOTA');
    },
    used,
    close() {
      db.close();
    },
    prune() {
      db.prepare("DELETE FROM state WHERE key LIKE 'UC%' AND json_extract(value,'$.touched')<?").run(
        clock().getTime() - 29 * day,
      );
    },
  };
}

export async function authorize(encoded, fetcher = fetch) {
  const credentials = JSON.parse(Buffer.from(encoded, 'base64').toString());
  const { client_id, client_secret, refresh_token } = credentials;
  if (!client_id || !client_secret || !refresh_token) throw new CollectionError('YOUTUBE_AUTH');
  const response = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: 'refresh_token' }),
  });
  if (!response.ok) {
    // Only a rejected refresh grant warrants asking the owner for new consent.
    const body = response.status === 400 ? await response.json().catch(() => null) : null;
    if (body?.error === 'invalid_grant') throw new CollectionError('YOUTUBE_REAUTH');
    throw new CollectionError(response.status >= 500 || response.status === 429 ? 'YOUTUBE_UNAVAILABLE' : 'YOUTUBE_AUTH');
  }
  const result = await response.json();
  if (!result.access_token || result.scope !== 'https://www.googleapis.com/auth/youtube.readonly')
    throw new CollectionError('YOUTUBE_AUTH');
  return result.access_token;
}

async function readSubscriptions(api, filters) {
  const result = new Map(),
    tokens = new Set();
  let pageToken;
  do {
    if (tokens.has(pageToken) || tokens.size >= 1000) throw new CollectionError('YOUTUBE_UNAVAILABLE');
    tokens.add(pageToken);
    const data = await api('subscriptions', {
      part: 'snippet',
      mine: 'true',
      maxResults: '50',
      ...filters,
      pageToken,
      fields: 'nextPageToken,items(snippet(resourceId/channelId,publishedAt))',
    });
    for (const item of data.items) {
      const id = item.snippet?.resourceId?.channelId;
      const since = Date.parse(item.snippet?.publishedAt);
      if (!/^UC[\w-]{22}$/.test(id) || !Number.isFinite(since)) throw new CollectionError('YOUTUBE_UNAVAILABLE');
      if (filters.forChannelId && !filters.forChannelId.split(',').includes(id))
        throw new CollectionError('YOUTUBE_UNAVAILABLE');
      result.set(id, since);
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return result;
}

// A complete page walk can omit live subscriptions. Rotate the three sorts and
// confirm absences explicitly on two separate successful rounds.
export async function subscriptions(api, store, now) {
  const owner = (await api('channels', { part: 'id', mine: 'true', fields: 'items(id)' })).items[0]?.id;
  if (!/^UC[\w-]{22}$/.test(owner)) throw new CollectionError('YOUTUBE_AUTH');
  const previous = store.get('account');
  const account = previous?.owner === owner ? previous : { owner, round: 0, enabled: now, channels: {} };
  const found = new Map();
  for (const order of account.round ? [orders[account.round % 3]] : orders) {
    for (const [id, since] of await readSubscriptions(api, { order })) found.set(id, since);
  }
  // The three orders can also over-report. An unverified candidate must
  // never start collecting videos. Confirm positives using the ID filter.
  const candidates = [...found.keys()].filter((id) => !account.channels[id]);
  for (const batch of chunks(candidates)) {
    const verified = await readSubscriptions(api, { forChannelId: batch.join(',') });
    for (const id of batch) {
      if (verified.has(id)) found.set(id, verified.get(id));
      else found.delete(id);
    }
  }
  const missing = [];
  for (const [id, row] of Object.entries(account.channels)) {
    if (!found.has(id) && ++row.misses >= 3) missing.push(id);
  }
  // Bound extra lookups if Google returned an unusually short list.
  for (const batch of chunks(
    missing.sort((a, b) => account.channels[b].misses - account.channels[a].misses).slice(0, 200),
  )) {
    const confirmed = await readSubscriptions(api, { forChannelId: batch.join(',') });
    for (const id of batch) {
      if (confirmed.has(id)) found.set(id, confirmed.get(id));
      else if (++account.channels[id].negatives >= 2) delete account.channels[id];
    }
  }
  for (const [id, since] of found) {
    const old = account.channels[id];
    account.channels[id] = { enabled: Math.max(account.enabled, since, old?.enabled ?? 0), misses: 0, negatives: 0 };
  }
  account.round++;
  account.checked = now;
  store.put('account', account);
  return account.channels;
}
