import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openState, subscriptions } from '../../collector-youtube-api/account.mjs';
import { collectRound, createClients, nextInterval } from '../../collector-youtube-api/service.mjs';

const id = (n) => 'UC' + String(n).padStart(22, '0');
const now = Date.parse('2026-12-09T14:00:00Z');
const member = (n) => ({ snippet: { resourceId: { channelId: id(n) }, publishedAt: '2020-01-01T00:00:00Z' } });
test('subscription sort omissions need direct, repeated confirmation; partial pages cannot remove membership', async (t) => {
  const store = openState(':memory:');
  t.after(() => store.close());
  let empty = false,
    broken = false,
    verify = true;
  const api = async (resource, p) => {
    if (resource === 'channels') return { items: [{ id: id(444) }] };
    if (p.pageToken) throw Error('offline');
    if (p.forChannelId)
      return {
        items: (!empty ? [member(1), member(2), member(3)] : verify ? [member(3)] : []).filter((m) =>
          p.forChannelId.split(',').includes(m.snippet.resourceId.channelId),
        ),
      };
    const n = ['alphabetical', 'relevance', 'unread'].indexOf(p.order) + 1;
    return { items: empty ? [] : [member(n), member(n), member(4)], nextPageToken: broken ? 'another' : undefined };
  };
  const run = () => subscriptions(api, store, now);
  assert.equal(Object.keys(await run()).length, 3);
  empty = true;
  broken = true;
  await assert.rejects(run(), /offline/);
  assert.equal(store.get('account').round, 1);
  broken = false;
  for (let i = 0; i < 3; i++) assert.equal(Object.keys(await run()).length, 3);
  assert.deepEqual(Object.keys(await run()), [id(3)]);
  verify = false;
  await run();
  await run();
  await run();
  assert.deepEqual(Object.keys(await run()), []);
});

test('only a rejected Google refresh grant requests new consent, without forwarding credentials or provider text', async (t) => {
  const store = openState(':memory:');
  t.after(() => store.close());
  const oauth = Buffer.from(JSON.stringify({ client_id: 'app', client_secret: 'private', refresh_token: 'old' })).toString('base64');
  let report, response;
  const { authorizeAccount } = createClients({
    serverUrl: 'http://127.0.0.1', token: 't'.repeat(40), apiKey: 'fixture',
    fetcher: async url => {
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      return response();
    },
  });
  const run = async (provider, configured = true) => {
    response = provider;
    report = null;
    await collectRound({
      oauth: configured ? oauth : '', store, authorizeAccount, logger: { error() {} },
      server: async (action, data) => {
        if (action === 'plan') return { sources: [], refresh: [] };
        if (action === 'account') report = data;
        return { ok: true };
      },
      youtube: async resource => ({ items: resource === 'channels' ? [{ id: id(1) }] : [] }),
    });
    return report;
  };
  const error = (status, code) => () => Response.json({ error: code, error_description: 'private' }, { status });
  const failed = { connected: false, failed: true, reauth: false, channelIds: [] };
  assert.deepEqual(await run(error(400, 'invalid_grant')), { ...failed, reauth: true });
  for (const bad of [error(400, 'invalid_client'), error(429, 'invalid_grant'), error(503, 'server_error'),
    () => new Response('broken', { status: 400 }), () => { throw Error('network'); }]) {
    assert.deepEqual(await run(bad), failed);
  }
  const success = () => Response.json({ access_token: 'private', scope: 'https://www.googleapis.com/auth/youtube.readonly' });
  assert.deepEqual(await run(success), { ...failed, failed: false, connected: true });
  assert.deepEqual(await run(success, false), { ...failed, failed: false });
});

test('quota counts failed requests, survives restarts and resets at Pacific midnight', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'youtube-quota-'));
  let stamp = new Date('2026-12-10T07:59:59Z');
  const open = () => openState(join(dir, 'state.sqlite'), () => stamp);
  let store = open();
  t.after(async () => {
    store.close();
    await rm(dir, { force: true, recursive: true });
  });
  const client = createClients({
    store,
    apiKey: 'sample',
    token: 'A'.repeat(32),
    serverUrl: 'https://example.invalid',
    fetcher: async () => {
      throw Error('down');
    },
  });
  await assert.rejects(client.youtube('channels', {}), /UNAVAILABLE/);
  store.close();
  store = open();
  assert.equal(store.used(), 1);
  store.close();
  store = openState(':memory:', () => stamp);
  for (let i = 0; i < 9000; i++) store.reserve();
  assert.throws(() => store.reserve(), /QUOTA/);
  assert.equal(nextInterval(store, stamp), 3600000);
  stamp = new Date('2026-12-10T08:00:00Z');
  assert.equal(store.used(), 0);
  store.reserve();
  assert.equal(store.used(), 1);
});

test('51 channels use two statistics batches, two cross-channel video batches and retry unacknowledged uploads', async (t) => {
  const store = openState(':memory:');
  t.after(() => store.close());
  const sources = Array.from({ length: 51 }, (_, i) => ({
    id: i + 1,
    manual: true,
    enabled: 1,
    channelId: id(i),
    identifier: id(i),
    channelCheckedAt: new Date(now).toISOString(),
    enabledAt: new Date(now - 3600000).toISOString(),
    pendingIds: [],
    revision: 1,
  }));
  const calls = [],
    reports = [];
  let down = true;
  const clients = {
    store,
    clock: () => new Date(now),
    logger: { error() {} },
    server: async (action, data) => {
      if (action === 'plan') return { sources, refresh: [] };
      if (action === 'report') {
        if (data.sourceId === 1 && down) throw Error('offline');
        reports.push(data);
        return { accepted: true };
      }
      return { ok: true };
    },
    youtube: async (resource, p) => {
      calls.push(resource);
      if (resource === 'channels')
        return {
          items: p.id.split(',').map((id) => ({
            id,
            snippet: { title: id },
            statistics: { videoCount: '1' },
            contentDetails: { relatedPlaylists: { uploads: 'UU' + id.slice(2) } },
          })),
        };
      if (resource === 'playlistItems')
        return {
          items: [
            {
              contentDetails: {
                videoId: p.playlistId.slice(-11),
                videoPublishedAt: new Date(now - 1000).toISOString(),
              },
            },
          ],
        };
      return {
        items: p.id.split(',').map((v) => ({
          id: v,
          snippet: {
            channelId: id(+v),
            title: 'video',
            channelTitle: 'test',
            publishedAt: new Date(now - 1000).toISOString(),
          },
          status: { privacyStatus: 'public' },
        })),
      };
    },
  };
  assert.deepEqual(await collectRound(clients), { succeeded: 50, failed: 1 });
  assert.equal(calls.filter((x) => x === 'channels').length, 2);
  assert.equal(calls.filter((x) => x === 'videos').length, 2);
  assert.equal(store.get(id(0)), undefined);
  down = false;
  calls.length = 0;
  assert.deepEqual(await collectRound(clients), { succeeded: 1, failed: 0 });
  assert.equal(calls.filter((x) => x === 'playlistItems').length, 1);
  assert.equal(new Set(reports.flatMap((r) => r.result.videos.map((v) => v.id))).size, 51);
});

test('OAuth account overlaps manual channels once, respects pause, and auth failure keeps manual scans', async (t) => {
  const store = openState(':memory:');
  t.after(() => store.close());
  const sources = [1, 2].map((n) => ({
    id: n,
    manual: true,
    enabled: n === 1 ? 1 : 0,
    channelId: id(n),
    identifier: id(n),
    enabledAt: new Date(now - 60000).toISOString(),
    revision: 1,
    pendingIds: [],
    channelCheckedAt: new Date(now).toISOString(),
  }));
  const calls = [],
    status = [];
  let expired = false;
  const clients = {
    store,
    oauth: 'opaque',
    clock: () => new Date(now),
    logger: { error() {} },
    authorizeAccount: async () => {
      if (expired) throw Error('expired');
      return 'readonly';
    },
    server: async (action, data) => {
      if (action === 'plan') return { sources, refresh: [] };
      if (action === 'account') status.push(data);
      return { accepted: true };
    },
    youtube: async (resource, p, token) => {
      if (p.mine) {
        assert.equal(token, 'readonly');
        return { items: resource === 'channels' ? [{ id: id(555) }] : [member(1), member(2), member(3)] };
      }
      assert.equal(token, undefined);
      assert.equal(resource, 'channels');
      calls.push(p.id.split(','));
      return {
        items: p.id.split(',').map((id) => ({
          id,
          snippet: { title: id },
          statistics: { videoCount: '0' },
          contentDetails: { relatedPlaylists: { uploads: 'UU' + id.slice(2) } },
        })),
      };
    },
  };
  await collectRound(clients);
  assert.deepEqual(calls, [[id(1), id(3)]]);
  assert.equal(status[0].channelIds.length, 3);
  expired = true;
  await collectRound(clients);
  assert.deepEqual(calls[1], [id(1)]);
  assert.equal(status[1].failed, true);
  assert.equal(Object.keys(store.get('account').channels).length, 3);
});

test('channel avatar metadata refresh covers idle and paused channels without polling their uploads', async t => {
  const store = openState(':memory:', () => new Date(now));
  t.after(() => store.close());
  const recent = new Date(now).toISOString();
  const old = new Date(now - 26 * 86_400_000).toISOString();
  const avatarUrl = i => 'https://yt3.googleusercontent.com/channel' + i;
  const sources = [0, 1, 2].map(i => ({
    id: i + 1, manual: true, enabled: i === 0 ? 1 : 0, revision: i + 1,
    channelId: id(i), identifier: id(i), enabledAt: old, channelCheckedAt: recent, pendingIds: [],
    ...(i === 2 ? { avatarUrl: avatarUrl(i), avatarCheckedAt: recent } : {}),
  }));
  // The avatar may already have been saved by an older collector without a name.
  Object.assign(sources[0],{name:id(0),avatarUrl:avatarUrl(0),avatarCheckedAt:recent});
  // An enabled channel with no new uploads will not go through the normal report path.
  store.put(id(0), { enabled: Date.parse(old), last: now - 1000, sweep: now - 1000, count: '0', seen: [], pending: [], touched: now });
  const requests = [], reports = [];
  const result = await collectRound({
    store, clock: () => new Date(now),
    logger: { error() {} },
    server: async (action, data) => {
      if (action === 'plan') {
        assert.equal(data.channelAvatars,true);
        return { sources, refresh: [], channelAvatars: true };
      }
      if (action === 'channelAvatars') reports.push(data);
      else assert.equal(action, 'account');
      return { accepted: true };
    },
    youtube: async (resource, p) => {
      requests.push([resource, p.id]);
      assert.ok(p.fields.includes('thumbnails(medium/url,default/url,high/url)'));
      return {
        items: [0, 1].map(i => ({
          id: id(i), snippet: { title: 'Channel ' + i, thumbnails: { default: { url: avatarUrl(i) } } },
          ...(i === 0 ? {
            contentDetails: { relatedPlaylists: { uploads: 'UU' + id(i).slice(2) } },
            statistics: { videoCount: '0' },
          } : {}),
        })),
      };
    },
  });
  assert.deepEqual(requests, [['channels', id(0) + ',' + id(1)]]);
  assert.deepEqual(reports, [{
    checkedAt: recent,
    avatars: [0, 1].map(i => ({ sourceId: i + 1, revision: i + 1, channelId: id(i), avatarUrl: avatarUrl(i), title: 'Channel ' + i })),
  }]);
  assert.deepEqual(result, { succeeded: 0, failed: 0 });
});

test('Pacific day with 937 subscriptions, 100 manual channels and a simultaneous release on every channel', async (t) => {
  const start = Date.parse('2026-12-10T08:00:00Z'),
    published = start + 6 * 3600000;
  let time = start;
  const clock = () => new Date(time),
    store = openState(':memory:', clock);
  t.after(() => store.close());
  const roster = Array.from(
    { length: 1037 },
    (_, i) => 'UC' + Buffer.from(String(i).padStart(6, '0')).toString('base64url') + 'A'.repeat(14),
  );
  const numbers = new Map(roster.map((key, i) => [key, i]));
  const subs = roster.slice(0, 937);
  const sources = new Map(
    roster
      .slice(937)
      .map((key, i) => [
        key,
        {
          id: i + 937,
          manual: true,
          enabled: 1,
          channelId: key,
          identifier: key,
          revision: 1,
          enabledAt: new Date(start - 1000).toISOString(),
          pendingIds: [],
          channelCheckedAt: clock().toISOString(),
        },
      ]),
  );
  const received = new Set();
  const clients = {
    store,
    clock,
    oauth: 'test',
    authorizeAccount: async () => 'ok',
    server: async (action, p) => {
      if (action === 'plan') return { sources: [...sources.values()], refresh: [] };
      if (action === 'prepare') {
        const row = {
          ...p,
          id: numbers.get(p.channelId),
          identifier: p.channelId,
          revision: 1,
          enabled: 1,
          pendingIds: [],
          channelCheckedAt: clock().toISOString(),
        };
        sources.set(p.channelId, row);
        return row;
      }
      if (action === 'report') for (const video of p.result.videos) received.add(video.id);
      return { accepted: true };
    },
    youtube: async (resource, p) => {
      store.reserve();
      if (resource === 'subscriptions') {
        const cursor = Number(p.pageToken || 0),
          list = p.forChannelId?.split(',') ?? subs;
        return {
          items: list
            .slice(cursor, cursor + 50)
            .map((channelId) => ({ snippet: { resourceId: { channelId }, publishedAt: '2023-01-01T00:00:00Z' } })),
          nextPageToken: cursor + 50 < list.length ? String(cursor + 50) : undefined,
        };
      }
      if (p.mine) return { items: [{ id: id(1) }] };
      if (resource === 'channels')
        return {
          items: p.id
            .split(',')
            .map((id) => ({
              id,
              snippet: { title: id },
              statistics: { videoCount: time >= published ? '2' : '1' },
              contentDetails: { relatedPlaylists: { uploads: 'UU' + id.slice(2) } },
            })),
        };
      if (resource === 'playlistItems')
        return {
          items:
            time < published
              ? []
              : [
                  {
                    contentDetails: {
                      videoId: String(numbers.get('UC' + p.playlistId.slice(2))).padStart(11, '0'),
                      videoPublishedAt: new Date(published).toISOString(),
                    },
                  },
                ],
        };
      return {
        items: p.id
          .split(',')
          .map((v) => ({
            id: v,
            snippet: {
              channelId: roster[+v],
              title: 'release',
              channelTitle: 'test',
              publishedAt: new Date(published).toISOString(),
            },
            status: { privacyStatus: 'public' },
          })),
      };
    },
  };
  let rounds = 0,
    complete;
  while (time < start + 86400000) {
    await collectRound(clients);
    rounds++;
    if (received.size === 1037) complete ??= time;
    const next = time + nextInterval(store, clock());
    if (next >= start + 86400000) break;
    time = next;
  }
  t.diagnostic(
    JSON.stringify({
      rounds,
      units: store.used(),
      received: received.size,
      catchupMinutes: (complete - published) / 60000,
    }),
  );
  assert.equal(received.size, 1037);
  assert.ok(store.used() < 9000);
});
