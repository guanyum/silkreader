import { join } from 'node:path';
import { openState, authorize, subscriptions, CollectionError, chunks } from './account.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const intervalMs = 15 * 60_000;
const day = 86_400_000;
const videoId = /^[A-Za-z0-9_-]{11}$/;

const runFile = promisify(execFile);
async function readChannelFormats(channelId) {
  const { stdout } = await runFile('python3', [join(import.meta.dirname, 'channel-feed.py'), channelId], {
    timeout: 6000, maxBuffer: 64 * 1024,
  });
  return JSON.parse(stdout);
}

// The feed is authoritative. Size only determines which videos merit two
// supplementary requests, never what the user sees as a confirmed Short.
function playerSize(item) {
  const embedWidth = Number(item.player?.embedWidth), embedHeight = Number(item.player?.embedHeight);
  return Number.isSafeInteger(embedWidth) && embedWidth > 0 && Number.isSafeInteger(embedHeight) && embedHeight > 0
    ? { embedWidth, embedHeight } : {};
}

function formatSession({ youtube, readFeed, store, clock = () => new Date(), logger = console }, scheduled = false) {
  const feeds = new Map();
  const now = clock().getTime();
  const retry = Object.fromEntries(Object.entries(store?.get('formatRepair')?.retry ?? {})
    .filter(([id, until]) => videoId.test(id) && until > now));
  let spent = 0, stopped = false, deadline;
  const available = () => {
    if (stopped || store?.get('backlog')) return 0;
    if (!store) return 8 - spent;
    // Spread spare units across the remaining Pacific day. Leave an extra
    // reserve for on-demand work and cap the burst even just before midnight.
    const share = Math.floor((9000 - store.used() + spent - 200) / remainingRounds(clock()));
    return Math.min(scheduled ? 32 : 8, share - (store.get('cost') ?? 60)) - spent;
  };
  const api = (resource, params) => {
    spent++;
    return youtube(resource, params, undefined, Math.max(1, Math.min(3500, deadline - Date.now())));
  };
  const feed = channelId => {
    if (!readFeed || !channelId) return {};
    if (!feeds.has(channelId)) {
      feeds.set(channelId, Promise.resolve().then(() => readFeed(channelId)).catch(() => {
        logger.warn?.('YouTube channel feed unavailable', channelId);
        return {};
      }));
    }
    return feeds.get(channelId);
  };
  const defer = (id, delay) => { retry[id] = now + delay; };
  const failed = error => {
    logger.error('YouTube format lookup deferred', error.code ?? 'YOUTUBE_UNAVAILABLE');
    if (['YOUTUBE_AUTH', 'YOUTUBE_QUOTA'].includes(error.code)) stopped = true;
  };
  async function confirm(video, inline) {
    const { durationSeconds, embedHeight, embedWidth } = video.preview ?? {};
    if (video.youtubeFormat || retry[video.id] || durationSeconds > 180 ||
        (embedWidth && embedHeight && embedWidth > embedHeight)) return;
    if (inline && !(durationSeconds && embedWidth && embedHeight >= embedWidth)) return;
    deadline ??= Date.now() + (scheduled ? 25_000 : 6000);
    if (Date.now() >= deadline || available() < 2 || (scheduled && inline && spent >= 24)) return;
    try {
      const format = await playlistFormat(api, video);
      if (format) video.youtubeFormat = format;
      else defer(video.id, inline ? intervalMs : day);
    } catch (error) {
      failed(error);
      defer(video.id, inline ? intervalMs : 4 * intervalMs);
    }
  }
  async function identify(videos, channelId) {
    if (!videos.length) return;
    const formats = await feed(channelId);
    for (const video of videos) {
      const format = formats?.[video.id];
      if (format === 'short' || format === 'video') video.youtubeFormat = format;
      else await confirm(video, true);
      // The current response already contains everything videos.list could
      // supply. Don't fetch the same incomplete metadata twice in one round.
      if (!video.youtubeFormat && !retry[video.id]) defer(video.id, intervalMs);
    }
  }

  async function repair(server) {
    if (available() < 1) return;
    deadline = Date.now() + 60_000;
    const { version, candidates } = await server('formatCandidates', {
      version: 2, skip: Object.keys(retry).slice(-4096), before: Number.MAX_SAFE_INTEGER,
    });
    if (version !== 2 || !candidates.length) return;
    const missing = candidates.filter(row => row.missing);
    const details = new Map();
    if (missing.length) {
      try {
        for (const item of await videoDetails(api, missing.map(row => row.id))) details.set(item.id, item);
      } catch (error) {
        failed(error);
        for (const row of missing) defer(row.id, intervalMs);
      }
    }
    const pending = [];
    for (const row of candidates) {
      const { postId, id, channelId, durationSeconds, embedWidth, embedHeight } = row;
      const update = { postId, id, channelId };
      const preview = { durationSeconds, embedWidth, embedHeight };
      if (row.missing) {
        if (retry[id]) continue;
        const item = details.get(id);
        if (item?.snippet?.channelId !== channelId || !asVideo(item)) {
          defer(id, day);
          continue;
        }
        const patch = {};
        const duration = videoDuration(item.contentDetails?.duration);
        if (!(durationSeconds > 0) && duration) patch.durationSeconds = duration;
        if (!embedWidth || !embedHeight) Object.assign(patch, playerSize(item));
        if (Object.keys(patch).length) update.preview = patch;
        Object.assign(preview, patch);
      }
      pending.push({ update, preview, priority: row.priority });
    }

    // Coalesce feed requests by channel across both the normal round and
    // repairs. Only probe a bounded set of channels, two at a time.
    const channels = new Set();
    for (const { update, preview, priority } of pending) {
      if (feeds.has(update.channelId) || preview.durationSeconds > 180) continue;
      if (channels.size < (priority < 2 ? 50 : 12)) channels.add(update.channelId);
    }
    const feedDeadline = Math.min(deadline, Date.now() + 20_000);
    for (const pair of chunks([...channels], 2)) {
      if (Date.now() >= feedDeadline) break;
      await Promise.all(pair.map(feed));
    }
    const changes = [];
    for (const { update, preview } of pending) {
      const format = (await feeds.get(update.channelId))?.[update.id];
      if (format === 'short' || format === 'video') update.youtubeFormat = format;
      else {
        const video = { id: update.id, channelId: update.channelId, preview };
        await confirm(video, false);
        if (video.youtubeFormat) update.youtubeFormat = video.youtubeFormat;
      }
      if (update.youtubeFormat || update.preview) changes.push(update);
    }
    const { updated } = changes.length
      ? await server('reportFormats', { version: 2, formats: changes }) : { updated: 0 };
    const shorts = changes.filter(row => row.youtubeFormat === 'short').length;
    logger.info?.(`YouTube video formats: ${updated} updated, ${shorts} Shorts found, ${missing.length} metadata checks, ${spent} API calls`);
  }
  return {
    get spent() { return spent; },
    identify, repair,
    save() { store.put('formatRepair', { retry }); },
  };
}

export function createClients({ serverUrl, token, apiKey, fetcher = fetch, store }) {
  const endpoint = new URL('/api/v1/collector', serverUrl);
  if (
    (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1')) ||
    endpoint.username ||
    endpoint.password
  )
    throw new Error('SILK_SERVER_URL must use HTTPS or loopback HTTP');
  if (!token || !/^[A-Za-z0-9._~-]{32,}$/.test(token) || !apiKey)
    throw new Error('COLLECTOR_YOUTUBE_API_TOKEN and COLLECTOR_YOUTUBE_API_KEY are required');
  return {
    store,
    readFeed: readChannelFormats,
    authorizeAccount: (encoded) => authorize(encoded, fetcher),
    async server(action, data = {}) {
      let response;
      try {
        response = await fetcher(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(20_000),
          headers: {
            authorization: `Bearer ${token}`,
            'x-silk-collector-kind': 'youtube',
            ...(process.env.SILK_COLLECTOR_RUN ? { 'x-silk-collector-run': process.env.SILK_COLLECTOR_RUN } : {}),
            'content-type': 'application/json',
          },
          body: JSON.stringify({ action, ...data }),
        });
      } catch {
        throw new Error('Silk Server is unreachable');
      }
      if (!response.ok) throw new Error(`Silk Server HTTP ${response.status}`);
      return response.json();
    },
    async youtube(resource, params, access, timeout = 20_000) {
      const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
      for (const [name, value] of Object.entries(params)) if (value) url.searchParams.set(name, value);
      store?.reserve();
      const headers = access ? { authorization: 'Bearer ' + access } : { 'x-goog-api-key': apiKey };
      let response, body;
      try {
        response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(timeout), headers });
        body = await response.json();
      } catch {
        throw new CollectionError('YOUTUBE_UNAVAILABLE');
      }
      if (!response.ok) {
        const reason = body?.error?.errors?.[0]?.reason;
        if (response.status === 404 && reason === 'playlistNotFound') throw new CollectionError('PLAYLIST_NOT_FOUND');
        if (
          response.status === 429 ||
          ['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded'].includes(reason)
        )
          throw new CollectionError('YOUTUBE_QUOTA');
        if (
          response.status === 401 ||
          response.status === 403 ||
          ['keyInvalid', 'accessNotConfigured'].includes(reason)
        )
          throw new CollectionError('YOUTUBE_AUTH');
        throw new CollectionError('YOUTUBE_UNAVAILABLE');
      }
      // YouTube may omit items on a zero-result lookup. A missing field alone is inconclusive.
      if ((resource === 'channels' || resource === 'search' || (resource === 'playlistItems' && params.videoId)) &&
          body?.pageInfo?.totalResults === 0 && body.items === undefined)
        return { ...body, items: [] };
      if (!Array.isArray(body?.items)) throw new CollectionError('YOUTUBE_UNAVAILABLE');
      return body;
    },
  };
}

const chineseTitleLocales = ['zh-CN', 'zh-Hans', 'zh-SG', 'zh'];
const localizedTitleVersion = 2;
const localizedTitleFields = chineseTitleLocales.map((locale) => `${locale}/title`).join(',');
const videoFields =
  `items(id,snippet(channelId,channelTitle,title,localized/title,publishedAt,liveBroadcastContent,thumbnails(maxres/url,standard/url,high/url,medium/url)),contentDetails(duration),localizations(${localizedTitleFields}),status(privacyStatus,embeddable,madeForKids),liveStreamingDetails(actualEndTime),player(embedWidth,embedHeight))`;

function videoDuration(value) {
  if (typeof value !== 'string') return undefined;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!match) return undefined;
  const [days, hours, minutes, seconds] = match.slice(1).map(part => Number(part ?? 0));
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds;
  return Number.isSafeInteger(total) && total > 0 ? total : undefined;
}

function asVideo(item) {
  const snippet = item.snippet;
  if (!snippet?.title || !snippet.channelTitle || !snippet.publishedAt || item.status?.privacyStatus !== 'public')
    return null;
  const live = snippet.liveBroadcastContent;
  if ((live === 'upcoming' || live === 'live') && !item.liveStreamingDetails?.actualEndTime) return null;
  const localizedTitle = chineseTitleLocales.map((locale) => item.localizations?.[locale]?.title)
    .find((title) => typeof title === 'string' && title.trim() && title.trim() !== snippet.title.trim());
  const thumbnails = snippet.thumbnails;
  const thumbnailUrl = thumbnails?.maxres?.url ?? thumbnails?.standard?.url ?? thumbnails?.high?.url ?? thumbnails?.medium?.url;
  const durationSeconds = videoDuration(item.contentDetails?.duration);
  const preview = {
    ...playerSize(item),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(durationSeconds ? { durationSeconds } : {}),
    ...(typeof item.status.embeddable === 'boolean' ? { embeddable: item.status.embeddable } : {}),
    // null records an inconclusive check. Only an explicit false permits native playback.
    madeForKids: typeof item.status.madeForKids === 'boolean' ? item.status.madeForKids : null,
  };
  return {
    id: item.id,
    channelId: snippet.channelId,
    preview,
    channelName: snippet.channelTitle,
    title: snippet.title,
    localizedTitle: localizedTitle ?? snippet.localized?.title ?? null,
    localizedTitleVersion,
    ...(preview.embedWidth ? { squarePlayer: preview.embedHeight === preview.embedWidth } : {}),
    publishedAt: snippet.publishedAt,
  };
}

async function videoDetails(youtube, ids) {
  return (await youtube('videos', {
    part: 'id,snippet,localizations,status,liveStreamingDetails,player,contentDetails',
    maxHeight: '480',
    id: ids.join(','),
    hl: 'zh-CN',
    fields: videoFields,
  })).items;
}

export async function collectSource(youtube, source, time = new Date(), readFeed) {
  let channel = { id: source.channelId, uploadsId: source.uploadsId, title: source.name, fresh: false };
  if (
    !channel.id ||
    !channel.uploadsId ||
    !source.channelCheckedAt ||
    Date.parse(source.channelCheckedAt) < time.getTime() - 25 * day
  ) {
    const params = source.channelId
      ? { id: source.channelId }
      : source.identifier.startsWith('@')
        ? { forHandle: source.identifier }
        : { id: source.identifier };
    const result = await youtube('channels', { ...channelFields, ...params });
    channel = channelInfo(result.items[0]);
  }
  const candidates = await scanUploads(youtube, channel, source);
  const details = new Map();
  for (const batch of chunks([...candidates]))
    for (const item of await videoDetails(youtube, batch)) details.set(item.id, item);
  const result = resultFor(channel, candidates, details, Date.parse(source.enabledAt));
  await formatSession({ youtube, readFeed }).identify(result.videos, channel.id);
  return result;
}

async function scanUploads(youtube, channel, source, seen = new Set(), sweep = false) {
  // Overlap all successful rounds so delayed publication and playlist changes can be rechecked.
  const cutoff = Math.max(
    Date.parse(source.enabledAt),
    source.lastCheckAt ? Date.parse(source.lastCheckAt) - day : 0,
  );
  const candidates = new Set(source.pendingIds);
  let pageToken;
  for (let page = 0; page < 50; page++) {
    const list = await youtube('playlistItems', {
      part: 'snippet,contentDetails',
      playlistId: channel.uploadsId,
      maxResults: '50',
      pageToken,
      fields: 'nextPageToken,items(snippet(publishedAt),contentDetails(videoId,videoPublishedAt))',
    });
    let recent = false;
    for (const item of list.items) {
      const id = item.contentDetails?.videoId;
      const added = Date.parse(item.snippet?.publishedAt),
        published = Date.parse(item.contentDetails?.videoPublishedAt);
      const dates = [added, published].filter(Number.isFinite);
      if (dates.length && Math.max(...dates) < cutoff) continue;
      recent = true;
      if (typeof id === 'string' && videoId.test(id) && !seen.has(id)) candidates.add(id);
    }
    pageToken = list.nextPageToken;
    if (
      !pageToken ||
      (!recent && list.items.length > 0) ||
      (!sweep && list.items.some((item) => seen.has(item.contentDetails?.videoId)))
    ) {
      pageToken = undefined;
      break;
    }
  }
  if (pageToken) throw new CollectionError('YOUTUBE_HISTORY_LIMIT');
  return candidates;
}

function resultFor(channel, candidates, details, enabled) {
  const videos = [],
    pendingIds = [];
  for (const id of candidates) {
    const item = details.get(id);
    if (!item) continue;
    if (item.snippet?.channelId !== channel.id) continue;
    const published = Date.parse(item.snippet.publishedAt);
    if (!Number.isFinite(published) || published <= enabled) continue;
    const video = asVideo(item);
    if (video) videos.push(video);
    else if (['live', 'upcoming'].includes(item.snippet.liveBroadcastContent)) pendingIds.push(item.id);
  }
  // The server validates the complete report before it advances the channel's progress.
  if (videos.length > 2500 || pendingIds.length > 1000) throw new CollectionError('YOUTUBE_HISTORY_LIMIT');
  return { channel, videos, pendingIds };
}

function channelAvatarUrl(item) {
  const thumbnails = item?.snippet?.thumbnails;
  return ['medium', 'default', 'high']
    .map(size => thumbnails?.[size]?.url)
    .find(url => typeof url === 'string' && url.trim()) ?? null;
}

function channelInfo(item) {
  if (item === undefined) throw new CollectionError('CHANNEL_NOT_FOUND');
  const uploadsId = item?.contentDetails?.relatedPlaylists?.uploads;
  if (!item?.snippet?.title || !uploadsId || !item.id) throw new CollectionError('YOUTUBE_UNAVAILABLE');
  return {
    id: item.id, title: item.snippet.title, uploadsId, fresh: true,
    count: item.statistics?.videoCount, avatarUrl: channelAvatarUrl(item),
  };
}
const channelFields = {
  part: 'snippet,contentDetails,statistics',
  fields: 'pageInfo(totalResults),items(id,snippet(title,thumbnails(medium/url,default/url,high/url)),contentDetails/relatedPlaylists/uploads,statistics/videoCount)',
};

async function checkAccount({ oauth, server, youtube, store, logger, authorizeAccount = authorize }, now) {
  let members = {}, failed = false, reauth = false;
  if (oauth) {
    try {
      const token = await authorizeAccount(oauth);
      members = await subscriptions((resource, params) => youtube(resource, params, token), store, now);
    } catch (error) {
      failed = true;
      reauth = error instanceof CollectionError && error.code === 'YOUTUBE_REAUTH';
      logger.error('YouTube 账号订阅读取失败，本轮仅处理手动订阅', error instanceof CollectionError ? error.code : 'OAUTH_UNAVAILABLE');
      const last = store.get('account');
      if (last && last.checked < now - 29 * day) store.put('account', null);
    }
  } else if (store.get('account')) store.put('account', null);
  await server('account', { connected: Boolean(oauth) && !failed, failed, reauth, channelIds: Object.keys(members),
    ...(Object.keys(members).length ? { channelSince: Object.fromEntries(Object.entries(members)
      .filter(([,member])=>Number.isFinite(member.enabled))
      .map(([id,member])=>[id,new Date(member.enabled).toISOString()])) } : {}),
  });
  return members;
}

async function collectBatch(clients, clock, logger) {
  const { server, youtube, store } = clients;
  const { sources, refresh, channelAvatars, formatRepair } = await server('plan', {
    version: 2, localizedTitles: localizedTitleVersion, madeForKids: true, channelAvatars: true, formatRepair: true,
  });
  const roundId = randomUUID(),
    startedAt = clock().toISOString(),
    now = Date.parse(startedAt);
  const counts = { succeeded: 0, failed: 0 };
  const members = await checkAccount({ ...clients, logger }, now);
  const ids = new Set(Object.keys(members));
  const known = new Map(),
    channels = new Map();
  const report = async (source, result) => {
    const payload = { sourceId: source.id, revision: source.revision, roundId, startedAt, result };
    try {
      return await server('report', payload);
    } catch {
      return await server('report', payload);
    }
  };
  async function failed(source, error) {
    counts.failed++;
    if (source) {
      const code =
        error instanceof CollectionError && error.code !== 'PLAYLIST_NOT_FOUND' ? error.code : 'YOUTUBE_UNAVAILABLE';
      await report(source, { error: code });
    }
    if (error.code === 'YOUTUBE_QUOTA') throw error;
  }
  // Revalidate public metadata in batches independently of current subscriptions.
  for (const batch of chunks(refresh)) {
    try {
      const videos = (await videoDetails(youtube, batch)).map(asVideo).filter(Boolean);
      await server('refresh', { localizedTitles: localizedTitleVersion, madeForKids: true, ids: batch, videos });
    } catch (error) {
      if (error.code === 'YOUTUBE_QUOTA') throw error;
      logger.error('YouTube metadata refresh failed');
      break;
    }
  }
  for (const source of sources) {
    const id = source.channelId ?? (source.identifier.startsWith('UC') ? source.identifier : null);
    if (id) known.set(id, source);
    if (source.manual && source.enabled && id) ids.add(id);
  }
  for (const source of sources) {
    if (!source.manual || !source.enabled || source.channelId || !source.identifier.startsWith('@')) continue;
    try {
      const item = channelInfo(
        (await youtube('channels', { ...channelFields, forHandle: source.identifier })).items[0],
      );
      const bound = await server('prepare', {
        sourceId: source.id,
        revision: source.revision,
        channelId: item.id,
        uploadsId: item.uploadsId,
        title: item.title,
        avatarUrl: item.avatarUrl,
        account: !!members[item.id],
        enabledAt: source.enabledAt,
      });
      if (bound.stale) continue;
      known.set(item.id, bound);
      channels.set(item.id, item);
      ids.add(item.id);
    } catch (error) {
      await failed(source, error);
    }
  }
  const activeChannels = [...ids].filter(id => !channels.has(id) && known.get(id)?.enabled !== 0);
  const activeIds = new Set(activeChannels);
  const avatarDueAt = now - 25 * day;
  const avatarIsCurrent = source => source.avatarCheckedAt && Date.parse(source.avatarCheckedAt) > avatarDueAt;
  const metadataOnly = channelAvatars
    ? [...known].filter(([id, source]) => !activeIds.has(id) && !channels.has(id) && !avatarIsCurrent(source))
        .sort(([, first], [, second]) => (first.avatarCheckedAt ?? '').localeCompare(second.avatarCheckedAt ?? ''))
        .slice(0, 50).map(([id]) => id)
    : [];
  for (const batch of chunks([...activeChannels, ...metadataOnly])) {
    const scheduled = batch.filter(id => activeIds.has(id));
    try {
      const response = await youtube('channels', { ...channelFields, id: batch.join(','), maxResults: '50' });
      const byId = new Map(response.items.map(item => [item.id, item]));
      for (const id of scheduled) {
        const item = byId.get(id);
        if (item?.snippet?.title && item.contentDetails?.relatedPlaylists?.uploads)
          channels.set(id, channelInfo(item));
        else await failed(known.get(id), new CollectionError(item ? 'YOUTUBE_UNAVAILABLE' : 'CHANNEL_NOT_FOUND'));
      }
      if (channelAvatars) {
        const avatars = batch.flatMap(channelId => {
          const source = known.get(channelId);
          if (!source || (activeIds.has(channelId) && !channels.has(channelId))) return [];
          const item = byId.get(channelId);
          if (item && !item.snippet) return [];
          const avatarUrl = channelAvatarUrl(item);
          // An account sync can create a source before its first upload check.
          const title = typeof item?.snippet?.title === 'string' ? item.snippet.title.trim() : '';
          const missingName = !source.name || source.name === channelId;
          if (source.avatarUrl === avatarUrl && avatarIsCurrent(source) && !(missingName && title)) return [];
          return [{ sourceId: source.id, revision: source.revision, channelId, avatarUrl, ...(title ? { title } : {}) }];
        });
        if (avatars.length) {
          try {
            await server('channelAvatars', { checkedAt: startedAt, avatars });
          } catch {
            logger.error('YouTube channel avatar report deferred');
          }
        }
      }
    } catch (error) {
      if (scheduled.length && (error.code === 'YOUTUBE_QUOTA' || error.code === 'YOUTUBE_AUTH')) throw error;
      counts.failed += scheduled.length;
    }
  }

  const queue = [];
  for (const [id, channel] of channels) {
    const source = known.get(id);
    if (source && !source.enabled) continue;
    const accountStart = members[id]?.enabled;
    const manualStart = source?.manual ? Date.parse(source.enabledAt) : undefined;
    if (!accountStart && !manualStart) continue;
    const enabled = Math.max(
      source ? Date.parse(source.enabledAt) : 0,
      Math.min(accountStart ?? Infinity, manualStart ?? Infinity),
    );
    const previous = store.get(id);
    const state = previous?.enabled === enabled ? previous : { enabled, seen: [], pending: [], last: 0 };
    const due = now - (state.sweep ?? state.last) >= day;
    const changed = state.count !== channel.count || channel.count === undefined;
    const pending = new Set([...state.pending, ...(state.formatRetry ?? []), ...(source?.pendingIds ?? [])]);
    const firstCheck = clients.initialCapture && queue.length === 0;
    // Preflight can discover account subscriptions minutes before the user
    // starts collection. Still stagger the other new channels over the first day.
    const newAccount = !source || (!source.manual && !source.channelCheckedAt && !source.lastCheckAt);
    if (!firstCheck && newAccount && !previous && (enabled >= now || clients.initialCapture)) {
      // Spread first-day reconciliation across 96 slots instead of a burst.
      const offset = Buffer.from(id.slice(2, 10), 'base64url').readUInt32BE() % 96;
      store.put(id, { ...state, count: channel.count, last: now, sweep: now - offset * intervalMs, touched: now });
      continue;
    }
    if (firstCheck || changed || due || pending.size || !state.last || (!newAccount && !source.channelCheckedAt)) {
      queue.push({
        id,
        channel,
        source,
        enabled,
        state,
        pending,
        due,
        scan: firstCheck || changed || due || !state.last || (!newAccount && !source.channelCheckedAt),
      });
    }
  }
  queue.sort((a, b) => a.state.last - b.state.last);
  // Keep time for subsequent rounds. Spend only the current share on uploads,
  // saving space for details and delayed streams. Quota reservation is global.
  const startUsed = store.used();
  const limit =
    startUsed +
    Math.max(
      12,
      Math.floor((9000 - startUsed) / remainingRounds(clock())) -
        Math.ceil(ids.size / 50) -
        Math.ceil(Object.keys(members).length / 50) -
        2,
    );
  const jobs = [],
    allIds = new Set();
  for (const job of queue) {
    if (jobs.length && store.used() + Math.ceil(allIds.size / 50) >= limit) break;
    const { channel, state, pending, source, enabled, scan } = job;
    try {
      const candidates =
        scan && channel.count !== '0'
          ? await scanUploads(
              youtube,
              channel,
              {
                enabledAt: new Date(enabled).toISOString(),
                lastCheckAt: state.last ? new Date(state.last).toISOString() : source?.lastCheckAt,
                pendingIds: [...pending],
              },
              new Set(state.seen),
              job.due,
            )
          : pending;
      job.candidates = candidates;
      for (const id of candidates) allIds.add(id);
      jobs.push(job);
    } catch (error) {
      await failed(source, error);
    }
  }

  const details = new Map();
  for (const batch of chunks([...allIds])) {
    for (const item of await videoDetails(youtube, batch)) details.set(item.id, item);
  }
  store.put('backlog', queue.length - jobs.length);
  for (const job of jobs) {
    const { channel, id, state, candidates, enabled, scan } = job;
    let source = job.source;
    try {
      const result = resultFor(channel, candidates, details, enabled);
      if (!source && result.videos.length) {
        source = await server('prepare', {
          channelId: id,
          uploadsId: channel.uploadsId,
          title: channel.title,
          avatarUrl: channel.avatarUrl,
          account: true,
          enabledAt: new Date(enabled).toISOString(),
        });
        if (!source.enabled || source.stale) continue;
      }
      if (source) {
        await clients.formats.identify(result.videos, id);
        const ack = await report(source, result);
        if (!ack.accepted && !ack.duplicate) continue;
      }
      // Only advance after a successful, idempotent server receipt.
      const seen = [...new Set([...result.videos.map((v) => v.id), ...state.seen])].slice(0, 150);
      store.put(id, {
        enabled,
        count: channel.count,
        seen,
        pending: result.pendingIds,
        // Give a delayed Atom feed one more poll without delaying ingestion.
        formatRetry: clients.readFeed ? result.videos
          .filter(video => !video.youtubeFormat && !state.seen.includes(video.id) &&
            !(state.formatRetry ?? []).includes(video.id) && Date.parse(video.publishedAt) >= now - day)
          .map(video => video.id).slice(0, 50) : [],
        sweep: job.due ? now : (state.sweep ?? now),
        last: scan ? now : state.last,
        touched: now,
      });
      counts.succeeded++;
    } catch (error) {
      counts.failed++;
      logger.error('YouTube report deferred', error.code ?? 'SERVER_UNAVAILABLE');
    }
  }
  store.prune();
  return { counts, formatRepair };
}

// YouTube's channel playlist prefixes are undocumented. Require exact membership
// in just one list, even when the upload is too old to be on its first page.
async function playlistFormat(youtube, { channelId, id }) {
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(channelId) || !videoId.test(id)) return;
  const matches = [];
  for (const [prefix, format] of [['UUSH', 'short'], ['UULF', 'video']]) {
    const playlistId = prefix + channelId.slice(2);
    try {
      const { items } = await youtube('playlistItems', {
        part: 'snippet,contentDetails', playlistId, videoId: id,
        fields: 'pageInfo(totalResults),items(snippet(playlistId,videoOwnerChannelId),contentDetails(videoId))',
      });
      if (!items.length) continue;
      if (items.length !== 1 || items[0]?.snippet?.playlistId !== playlistId ||
          items[0]?.snippet?.videoOwnerChannelId !== channelId || items[0]?.contentDetails?.videoId !== id) return;
      matches.push(format);
    } catch (error) {
      if (error.code !== 'PLAYLIST_NOT_FOUND') throw error;
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}

function remainingRounds(time) {
  const pacific = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Los_Angeles',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const [h, m] = pacific.format(time).split(':').map(Number);
  return Math.max(1, Math.ceil((1440 - 60 * h - m) / 15));
}
export function nextInterval(store, time) {
  const left = 9000 - store.used();
  const projected = (store.get('cost') ?? 0) * remainingRounds(time);
  if (left <= 0 || projected > 2 * left) return 4 * intervalMs;
  if (projected > left) return 2 * intervalMs;
  return intervalMs;
}
export async function collectRound(clients) {
  const { store = openState(':memory:'), clock = () => new Date(), logger = console } = clients;
  const before = store.used();
  const formats = formatSession({ ...clients, clock, store, logger }, true);
  try {
    let result;
    try {
      result = await collectBatch({ ...clients, store, formats }, clock, logger);
    } finally {
      // Track the cost of regular collection separately from optional repairs.
      const cost = Math.max(0, store.used() - before - formats.spent);
      store.put('cost', Math.ceil(((store.get('cost') ?? cost) * 3 + cost) / 4));
    }
    if (result.formatRepair === true) {
      try {
        await formats.repair(clients.server);
      } catch {
        logger.error('YouTube format repair deferred');
      }
    }
    return result.counts;
  } finally {
    formats.save();
    if (!clients.store) store.close();
  }
}

// A channel may have only one known result from a search. An uploads
// playlist cursor at its head would read newer items again. Start just
// before the visible tail instead. One click requests one results page.
export async function collectReaderPage(job, { youtube, readFeed, store, clock=()=>new Date() }) {
  const history=!!job.channelId
  const page=await youtube('search',{
    part:'snippet',type:'video',maxResults:history?'50':'30',
    ...(history?{channelId:job.channelId,publishedBefore:job.beforeTime,order:'date'}:{q:job.query,order:'relevance'}),
    fields:'nextPageToken,pageInfo(totalResults),items(id/videoId)',
  })
  const ids=[...new Set(page.items.map(row=>row.id?.videoId).filter(id=>typeof id==='string'&&videoId.test(id)))]
  const details=ids.length?await videoDetails(youtube,ids):[]
  const byId=new Map(details.map(asVideo).filter(Boolean).map(item=>[item.id,item]))
  const videos=ids.map(id=>byId.get(id)).filter(video=>video&&Date.parse(video.publishedAt)<=clock().getTime()&&
    (!history||(video.channelId===job.channelId&&Date.parse(video.publishedAt)<Date.parse(job.beforeTime))))
  await formatSession({ youtube, readFeed, store, clock }).identify(videos, job.channelId)
  return {videos,hasMore:!!page.nextPageToken}
}

// A channel refresh reads the head of the uploads list even when its
// total count is unchanged. It never updates scheduled channel state.
export async function collectChannelRefresh({ server, youtube, readFeed, store, clock = () => new Date() }) {
  const { job } = await server('claimChannelRefresh', { handles: true, readerV1: true });
  if (!job) return false;
  if (job.reader) {
    let result
    try { result=await collectReaderPage(job,{youtube,readFeed,store,clock}) }
    catch(e){result={error:e instanceof CollectionError?e.code:'YOUTUBE_UNAVAILABLE'}}
    const payload={runId:job.runId,lease:job.lease,...result}
    try { await server('submitReaderJob',payload) } catch { await server('submitReaderJob',payload) }
    return true
  }
  let result;
  try {
    const { items } = await youtube('channels', {
      ...channelFields,
      ...(job.handle ? { forHandle: job.handle } : { id: job.channelId }),
    });
    const channel = channelInfo(job.handle ? items[0] : items.find((item) => item.id === job.channelId));
    if (job.handle) {
      // Bind before reading uploads, even for an empty channel. This can merge
      // the source with an existing subscription or find it has been paused.
      const bound = await server('prepare', {
        sourceId: job.sourceId, revision: job.revision, enabledAt: job.enabledAt,
        refreshRunId: job.runId, lease: job.lease, handle: job.handle,
        channelId: channel.id, uploadsId: channel.uploadsId, title: channel.title, avatarUrl: channel.avatarUrl,
      });
      if (bound.stale || !bound.enabled) return true;
    }
    const ids = new Set();
    if (channel.count !== '0') {
      const uploads = await youtube('playlistItems', {
        part: 'contentDetails',
        playlistId: channel.uploadsId,
        maxResults: '50',
        fields: 'items(contentDetails/videoId)',
      });
      for (const row of uploads.items.slice(0, 50)) {
        const id = row.contentDetails?.videoId;
        if (typeof id === 'string' && videoId.test(id)) ids.add(id);
      }
    }
    const videos = ids.size
      ? (await videoDetails(youtube, [...ids]))
          .map(asVideo)
          .filter(
            (video) =>
              video &&
              ids.has(video.id) &&
              video.channelId === channel.id &&
              Date.parse(video.publishedAt) <= clock().getTime(),
          )
      : [];
    await formatSession({ youtube, readFeed, store, clock }).identify(videos, channel.id);
    result = { videos, avatarUrl: channel.avatarUrl };
  } catch (error) {
    const code = error instanceof CollectionError ? error.code : 'YOUTUBE_UNAVAILABLE';
    result = { error: code === 'PLAYLIST_NOT_FOUND' ? 'YOUTUBE_UNAVAILABLE' : code };
  }
  const payload = { runId: job.runId, lease: job.lease, ...result };
  try {
    await server('submitChannelRefresh', payload);
  } catch {
    await server('submitChannelRefresh', payload);
  }
  return true;
}

// Keep interactive jobs responsive even while a large subscription round
// is waiting for the network. Only one interactive request runs at a time.
async function pollInteractive(clients, signal) {
  while (!signal.aborted) {
    let handled = false;
    try {
      handled = await collectChannelRefresh(clients);
    } catch (error) {
      console.error(`YouTube channel refresh deferred: ${error.message}`);
    }
    await sleep(handled ? 1000 : 5000, undefined, { signal }).catch(() => {});
  }
}

async function main() {
  process.title = 'collector-youtube-api';
  const token = process.env.COLLECTOR_YOUTUBE_API_TOKEN ?? process.env.YOUTUBE_COLLECTOR_TOKEN;
  const apiKey = process.env.COLLECTOR_YOUTUBE_API_KEY ?? process.env.YOUTUBE_API_KEY;
  const oauth = process.env.COLLECTOR_YOUTUBE_API_OAUTH_BASE64 ?? process.env.YOUTUBE_OAUTH_BASE64;
  if (!token || !apiKey) throw Error('COLLECTOR_YOUTUBE_API_TOKEN and COLLECTOR_YOUTUBE_API_KEY are required');
  const store = openState(join(process.env.STATE_DIRECTORY ?? '.', 'youtube.sqlite'));
  const clients = createClients({
    store,
    serverUrl: process.env.SILK_SERVER_URL,
    token,
    apiKey,
  });
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop.abort());
  const interactive = pollInteractive(clients, stop.signal);
  let dueAt = 0, accountDue = 0;
  while (!stop.signal.aborted) {
    if (Date.now() >= dueAt) {
      const started = Date.now();
      let retrySoon = false;
      try {
        const { roundLease, setup, initialCapture, retryRound } = await clients.server('beginRound');
        retrySoon = !!setup || !!initialCapture || !!retryRound;
        // Before the first capture only sync membership, never scan uploads.
        if (setup && started >= accountDue) {
          accountDue = started + intervalMs;
          await checkAccount({ ...clients, store, oauth, logger:console },started);
        }
        if (roundLease) {
          const server = (action, data) => clients.server(action, { ...data, roundLease });
          const renew = setInterval(() => void server('renewRound').catch(() => {}), 60000);
          let checkedChannels = 0;
          try {
            const result = await collectRound({ ...clients, server, store, oauth, initialCapture });
            checkedChannels = result.succeeded;
            if (result.succeeded + result.failed > 0)
              console.log(`YouTube channels: ${result.succeeded} succeeded, ${result.failed} failed`);
          } finally {
            clearInterval(renew);
            const receipt = await server('endRound',initialCapture ? {checkedChannels} : {});
            if (initialCapture && (!receipt.setup || receipt.initialChecked)) retrySoon = false;
          }
        }
      } catch (error) {
        console.error(`YouTube collection round failed: ${error.message}`);
      }
      dueAt = started + (retrySoon ? 5000 : nextInterval(store, new Date()));
    }
    if (stop.signal.aborted) break;
    const delay = Math.max(0, dueAt - Date.now());
    await sleep(delay, undefined, { signal: stop.signal }).catch((error) => {
      if (error.name !== 'AbortError') throw error;
    });
  }
  await interactive;
  store.close();
}

if (process.argv[1] && import.meta.filename === realpathSync(process.argv[1]))
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
