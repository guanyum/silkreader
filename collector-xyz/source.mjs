const id = /^[a-f0-9]{24}$/;
const overlapMs = 2 * 60 * 60 * 1000;
const maxNotesHtml = 24000;
const uploadSize = 20;
const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
function https(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
const showAvatar = (show) => https(show?.image?.thumbnailUrl) ?? https(show?.image?.picUrl);

export function normalizeEpisode(ep, pid, showName) {
  if (
    !ep ||
    !id.test(ep.eid) ||
    (ep.pid ?? ep.podcast?.pid) !== pid ||
    !text(ep.title, 1000) ||
    !Number.isFinite(Date.parse(ep.pubDate))
  )
    return null;
  const trial = ep.trial;
  const full = ep.payType === 'FREE' && ep.isPrivateMedia !== true;
  const audioUrl = full
    ? https(ep.enclosure?.url)
    : trial?.type === 'PARTIAL_ALLOWED'
      ? https(trial.segment)
      : null;
  const previewDuration = Number(trial?.to) - Number(trial?.from);
  return {
    eid: ep.eid,
    pid,
    title: text(ep.title, 1000),
    description: text(ep.description || ep.brief, 24000),
    podcastName: text(ep.podcast?.title || showName, 300),
    publishedAt: new Date(ep.pubDate).toISOString(),
    playback: audioUrl ? (full ? 'free' : 'trial') : 'unavailable',
    audioUrl,
    duration: Math.max(0, Number(!full && previewDuration > 0 ? previewDuration : ep.duration) || 0),
    coverUrl: https(ep.image?.thumbnailUrl || ep.podcast?.image?.thumbnailUrl),
    notesHtml: text(ep.shownotes, maxNotesHtml) || undefined,
  };
}
export async function publicShow(pid, fetcher = fetch) {
  if (!id.test(pid)) throw Error('invalid show');
  const show = (await publicPageData('podcast',pid,fetcher))?.podcast;
  if (show?.pid !== pid || !Array.isArray(show.episodes)) throw Error('unavailable');
  return {
    name: text(show.title, 300),
    avatarUrl: showAvatar(show),
    data: show.episodes,
    public: true,
    more: show.episodeCount > show.episodes.length,
  };
}
async function publicPageData(kind, id, fetcher) {
  const response = await fetcher('https://www.xiaoyuzhoufm.com/' + kind + '/' + id, {
    redirect: 'error',
    headers: { Accept: 'text/html', 'User-Agent': 'Silk-Reader/1.0 (podcast subscription reader)' },
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok) throw Error('unavailable');
  const html = await response.text();
  const data = JSON.parse(
    /<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? 'null',
  );
  return data?.props?.pageProps;
}
export async function publicEpisodeNotes(eid, pid, fetcher = fetch) {
  if (!id.test(eid) || !id.test(pid)) throw Error('invalid episode');
  const episode = (await publicPageData('episode',eid,fetcher))?.episode;
  if (episode?.eid !== eid || (episode.pid ?? episode.podcast?.pid) !== pid) throw Error('unavailable');
  return text(episode.shownotes, maxNotesHtml);
}
export async function subscriptionPage(query, cursor) {
  const page = await query('subscription/list', {
    sortOrder: 'desc',
    sortBy: 'subscribedAt',
    ...(cursor ? { loadMoreKey: cursor } : {}),
  });
  if (!Array.isArray(page?.data)) throw Error('unavailable');
  for (const row of page.data) {
    if (!id.test(row?.pid) || !text(row.title, 300)) throw Error('invalid subscription');
  }
  return page;
}
export async function subscriptions(query) {
  const rows = new Map(),
    seen = new Set();
  let cursor;
  do {
    const page = await subscriptionPage(query, cursor);
    for (const row of page.data) {
      rows.set(row.pid, { pid: row.pid, name: text(row.title, 300), avatarUrl: showAvatar(row) });
    }
    cursor = page.loadMoreKey;
    if (cursor && (seen.has(JSON.stringify(cursor)) || seen.size >= 700)) throw Error('limit');
    seen.add(JSON.stringify(cursor));
  } while (cursor);
  return [...rows.values()];
}
export async function collectShow(
  source,
  { query, publicPage = publicShow, send, now = () => new Date().toISOString() },
) {
  const manual = source.refreshStatus === 'queued';
  const since = Date.parse(source.since);
  const cutoff = source.watermark ? Math.max(since, Date.parse(source.watermark) - overlapMs) : since;
  const start = now();
  let cursor,
    name,
    avatarUrl,
    matched = 0;
  const seen = new Set(),
    cursors = new Set();
  // Commit progress only after all pages covering the overlap have been read.
  do {
    const page = query
      ? await query('episode/list', { pid: source.pid, order: 'desc', ...(cursor ? { loadMoreKey: cursor } : {}) })
      : await publicPage(source.pid);
    if (!Array.isArray(page?.data)) throw Error('unavailable');
    const show = page.data.find((e) => (e.pid ?? e.podcast?.pid) === source.pid && e.podcast)?.podcast;
    name = page.name || show?.title || name;
    avatarUrl = page.avatarUrl || showAvatar(show) || avatarUrl;
    const items = [];
    let olderCount = 0;
    for (const row of page.data) {
      const ep = normalizeEpisode(row, source.pid, name);
      if (!ep) continue;
      if (!manual && Date.parse(ep.publishedAt) < cutoff) {
        olderCount++;
        continue;
      }
      if (seen.has(ep.eid)) continue;
      seen.add(ep.eid);
      items.push(ep);
      if (manual && ++matched >= 50) break;
    }
    cursor = page.loadMoreKey;
    const stop = manual ? matched >= 50 : olderCount > 0 && olderCount === page.data.length;
    const incompletePublicPage = !manual && !query && page.more && !stop;
    if (cursor && !stop && (cursors.has(JSON.stringify(cursor)) || cursors.size >= 300)) throw Error('limit');
    cursors.add(JSON.stringify(cursor));
    const final = !incompletePublicPage && (!cursor || stop);
    for (let i = 0; i < Math.max(items.length, 1); i += uploadSize) {
      const lastUpload = final && i + uploadSize >= items.length;
      const res = await send({
        action: 'episodes',
        pid: source.pid,
        revision: source.revision,
        previous: source.watermark,
        refreshId: manual ? source.refreshId : null,
        partial: !lastUpload,
        items: items.slice(i, i + uploadSize),
        name,
        avatarUrl,
        watermark: lastUpload && !manual ? start : source.watermark,
      });
      if (res.stale) return;
    }
    if (incompletePublicPage) throw Error('auth');
    if (final) break;
  } while (cursor);
}

// Only the service supplies the next key. Never infer one from a local post id.
// A restart or a different local tail just requires seeking from the newest page.
export function historyReader(query) {
  const resume = new Map();
  return async ({ pid, beforeTime, revision, deadline }) => {
    const before = Date.parse(beforeTime);
    if (!id.test(pid) || !Number.isFinite(before)) throw Error('unavailable');
    const hint = resume.get(pid);
    resume.delete(pid);
    let cursor = hint?.before === before && hint.revision === revision ? hint.cursor : null;
    const cursors = new Set();
    do {
      if (Date.now() >= deadline || cursors.size >= 300) throw Error('limit');
      const key = JSON.stringify(cursor);
      if (cursors.has(key)) throw Error('limit');
      cursors.add(key);
      const page = await query('episode/list', { pid, order: 'desc', ...(cursor ? { loadMoreKey: cursor } : {}) });
      if (!Array.isArray(page?.data)) throw Error('unavailable');
      const episodes = new Map();
      for (const row of page.data) {
        const ep = normalizeEpisode(row, pid);
        if (ep && Date.parse(ep.publishedAt) < before) episodes.set(ep.eid, ep);
      }
      cursor = page.loadMoreKey;
      if (cursor && cursors.has(JSON.stringify(cursor))) throw Error('limit');
      if (episodes.size) {
        const items = [...episodes.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, uploadSize);
        const truncated = episodes.size > items.length;
        if (cursor && !truncated) {
          if (resume.size >= 128) resume.delete(resume.keys().next().value);
          resume.set(pid, { before: Date.parse(items.at(-1).publishedAt), revision, cursor });
        }
        return { items, hasMore: truncated || !!cursor };
      }
    } while (cursor);
    return { items: [], hasMore: false };
  };
}

export async function collectPendingNotes(send, readNotes = publicEpisodeNotes) {
  const { episodes } = await send({ action: 'notesPlan' });
  for (const { eid, pid } of episodes) {
    let notesHtml;
    try {
      notesHtml = await readNotes(eid, pid);
    } catch {
      await send({ action: 'episodeNotes', eid, pid, retry: true });
      continue;
    }
    await send({ action: 'episodeNotes', eid, pid, notesHtml });
  }
}
