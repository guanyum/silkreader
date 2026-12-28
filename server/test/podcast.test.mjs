import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runRound, submitHistory } from '../../collector-xyz/service.mjs';
import { historyReader, normalizeEpisode, publicShow, publicEpisodeNotes, subscriptions, collectShow, collectPendingNotes } from '../../collector-xyz/source.mjs';
import { accountFile, createAccount, importLegacyAccount } from '../../collector-xyz/account.mjs';
import { parsePodcast } from '../shared/xiaoyuzhou.ts';
import { parsePodcastNotes } from '../src/podcast-notes.ts';

const pid = 'a'.repeat(24),
  other = 'b'.repeat(24),
  eid = 'c'.repeat(24);
const date = new Date().toISOString();
const showAvatar = 'https://image.xyzcdn.net/show.png@small';
const newAvatar = 'https://image.xyzcdn.net/new.png@small';
const episodeCover = 'https://image.xyzcdn.net/episode.png@small';
const notesHtml = `<p>养老三大支柱</p><figure><img src="${episodeCover}" alt="对比图"></figure>
<script>not part of the article</script><img src="https://image.xyzcdn.net.example.org/external.png"><p>接着阅读</p>`;
const sample = (overrides = {}) => ({
  pid,
  eid,
  title: 'Gold demand',
  description: 'Gold prices and central banks.',
  pubDate: date,
  podcast: { pid, title: 'Economics Weekly', image: { thumbnailUrl: showAvatar } },
  image: { thumbnailUrl: episodeCover },
  duration: 1900,
  enclosure: { url: 'https://audio.example/full' },
  payType: 'FREE',
  ...overrides,
});

test('小宇宙历史只补一页，复用原始游标，重新定位和异常均不越过末条', async () => {
  const anchor = '2026-01-01T00:00:00.000Z';
  const job = { id: 'history', pid, revision: 3, beforeTime: anchor, deadline: Date.now() + 60000 };
  const older = sample({ pubDate: '2025-12-30T00:00:00Z' });
  const earliest = sample({ eid: 'd'.repeat(24), pubDate: '2025-10-01T00:00:00Z' });
  const keys = [];
  const read = historyReader(async (path, input) => {
    assert.equal(path, 'episode/list');
    assert.equal(input.pid, pid);
    assert.equal(input.order, 'desc');
    keys.push(input.loadMoreKey);
    if (!input.loadMoreKey) return { data: [sample({ pubDate: anchor }), { ...earliest, pid: other }], loadMoreKey: { page: 2 } };
    if (input.loadMoreKey.page === 2) return { data: [older, older], loadMoreKey: 'after-second' };
    return { data: [earliest] };
  });
  const first = await read(job);
  assert.deepEqual(keys, [undefined, { page: 2 }]);
  assert.deepEqual(first, { items: [normalizeEpisode(older, pid)], hasMore: true });
  assert.deepEqual(await read({ ...job, beforeTime: first.items[0].publishedAt }),
    { items: [normalizeEpisode(earliest, pid)], hasMore: false });
  assert.equal(keys.length, 3);
  assert.equal(keys[2], 'after-second');
  assert.deepEqual(await read({ ...job, beforeTime: '2024-01-01T00:00:00Z' }), { items: [], hasMore: false });
  await assert.rejects(historyReader(async () => ({ data: [], loadMoreKey: 'same' }))(job), /limit/);
  await assert.rejects(read({ ...job, deadline: 0 }), /limit/);
  const failed = await submitHistory(job, async () => { throw Error('reauth'); }, async (input) => input);
  assert.deepEqual(failed, { action: 'episodeHistory', historyId: 'history', pid, revision: 3, error: 'reauth' });
});

test('小宇宙历史遇到超大页保留未取的单集，不直接跳到下一页', async () => {
  const episodes = Array.from({ length: 21 }, (_, n) => sample({
    eid: n.toString(16).padStart(24, '0'), pubDate: new Date(Date.parse(date) - 1000 * (n + 1)).toISOString(),
  }));
  const read = historyReader(async (_, input) => {
    assert.equal(input.loadMoreKey, undefined);
    return { data: episodes, loadMoreKey: 'after-all-21' };
  });
  const job = { pid, beforeTime: date, revision: 1, deadline: Date.now() + 60000 };
  const page = await read(job);
  assert.equal(page.items.length, 20);
  assert.equal(page.hasMore, true);
  const rest = await read({ ...job, beforeTime: page.items.at(-1).publishedAt });
  assert.deepEqual(rest.items.map(ep => ep.eid), [episodes[20].eid]);
});

test('节目 ID、音频权限、试听片段与跨节目过滤', () => {
  assert.equal(parsePodcast('https://www.xiaoyuzhoufm.com/podcast/' + pid + '?from=share'), pid);
  assert.equal(parsePodcast('https://example.org/podcast/' + pid), null);
  assert.equal(normalizeEpisode(sample({ pid: other }), pid), null);
  assert.equal(normalizeEpisode(sample(), pid).playback, 'free');
  assert.equal(normalizeEpisode(sample(), pid).coverUrl, episodeCover);
  const paid = sample({
    isPrivateMedia: true,
    payType: 'PAY_EPISODE',
    trial: { type: 'PARTIAL_ALLOWED', from: 68, to: 180, segment: 'https://audio.example/preview' },
  });
  const trial = normalizeEpisode(paid, pid);
  assert.equal(trial.audioUrl, paid.trial.segment);
  assert.equal(trial.duration, 112);
  assert.equal(normalizeEpisode({ ...paid, trial: undefined }, pid).audioUrl, null);
  assert.equal(normalizeEpisode(sample({ payType: 'UNKNOWN' }), pid).audioUrl, null);
});

test('小宇宙节目说明按顺序保留正文和官方配图，忽略外域和脚本', async () => {
  assert.deepEqual(parsePodcastNotes(notesHtml),[
    {type:'text',text:'养老三大支柱'},
    {type:'image',url:episodeCover,alt:'对比图'},
    {type:'text',text:'接着阅读'},
  ]);
  assert.equal(parsePodcastNotes('<p>只有正文</p>'),null);
  assert.equal(normalizeEpisode(sample({shownotes:notesHtml}),pid).notesHtml,notesHtml);
  const readNotes = (episodeId, showId) => publicEpisodeNotes(episodeId, showId, async () => new Response(
    '<script id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{episode:{eid,pid,shownotes:notesHtml}}}}).replaceAll('<','\\u003c')+'</script>'
  ));
  assert.equal(await readNotes(eid,pid),notesHtml);
  await assert.rejects(readNotes(eid,other),/unavailable/);
  const uploads=[];
  await collectPendingNotes(async batch=>{
    if(batch.action==='notesPlan')return {episodes:[{eid,pid},{eid,pid:other}]};
    uploads.push(batch);
  },readNotes);
  assert.deepEqual(uploads,[{action:'episodeNotes',eid,pid,notesHtml},{action:'episodeNotes',eid,pid:other,retry:true}]);
});

test('账号完整翻页，失败不发部分名册，分页采集只在最末页推进水位', async () => {
  const pages = [
    [{ pid, title: 'A' }],
    [
      { pid, title: 'A', image: { thumbnailUrl: showAvatar } },
      { pid: other, title: 'B' },
    ],
  ];
  const rows = await subscriptions(async () => ({
    data: pages.shift(),
    loadMoreKey: pages.length ? 'page2' : null,
  }));
  assert.equal(rows.length, 2);
  assert.equal(rows.find(row=>row.pid===pid)?.avatarUrl,showAvatar);
  await assert.rejects(
    subscriptions(async () => ({ data: [{ pid, title: 'A' }], loadMoreKey: 'loop' })),
    /limit/,
  );
  const source = { pid, revision: 1, watermark: null, since: '2026-01-01T00:00:00.000Z', refreshStatus: 'idle' };
  const sent = [],
    page = [{ data: [sample()], loadMoreKey: 'pg2' }, { data: [sample({ eid: 'd'.repeat(24) })] }];
  await collectShow(source, {
    query: async () => page.shift(),
    send: async (x) => {
      sent.push(x);
      return {};
    },
    now: () => date,
  });
  assert.deepEqual(
    sent.map((x) => [x.partial, x.watermark]),
    [
      [true, null],
      [false, date],
    ],
  );
  assert.equal(sent[0].avatarUrl, showAvatar);
  assert.equal(sent[0].items[0].coverUrl, episodeCover);
  const publicPage = await publicShow(pid, async () => new Response(
    '<script id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{podcast:{
      pid,title:'Economics Weekly',image:{thumbnailUrl:newAvatar},episodes:[sample()],episodeCount:1
    }}}})+'</script>'
  ));
  assert.equal(publicPage.avatarUrl, newAvatar);
  await assert.rejects(
    collectShow(source, {
      query: null,
      publicPage: async () => ({ data: [sample()], more: true }),
      send: async (batch) => {
        assert.equal(batch.partial, true);
        assert.equal(batch.watermark, null);
        assert.equal(batch.items.length, 1);
        return {};
      },
    }),
    /auth/,
  );
});

test('追更回看两小时，混合页面继续翻页，单集发布时间可晚于本轮启动', async () => {
  const source = {
    pid,
    revision: 1,
    since: '2026-01-02T00:00:00.000Z',
    watermark: '2026-01-02T06:04:00.000Z',
  };
  const start = '2026-01-02T06:19:00.000Z';
  const older = sample({ eid: 'd'.repeat(24), pubDate: '2026-01-02T04:03:59.999Z' });
  const late = sample({ pubDate: '2026-01-02T06:00:00.000Z' });
  const laterThanStart = sample({ eid: 'e'.repeat(24), pubDate: '2026-01-02T06:20:00.000Z' });
  const boundary = sample({ eid: 'f'.repeat(24), pubDate: '2026-01-02T04:04:00.000Z' });
  const pages = [
    { data: [older, late, laterThanStart], loadMoreKey: 'page2' },
    { data: [late, boundary], loadMoreKey: 'page3' },
    { data: [older], loadMoreKey: 'page4' },
  ];
  const sent = [];
  await collectShow(source, {
    query: async () => pages.shift(),
    send: async (batch) => { sent.push(batch); return { ok: true }; },
    now: () => start,
  });
  assert.deepEqual(sent.map((batch) => batch.items.map((item) => item.eid)), [
    [late.eid, laterThanStart.eid],
    [boundary.eid],
    [],
  ]);
  assert.deepEqual(sent.map((batch) => [batch.partial, batch.watermark]), [
    [true, source.watermark],
    [true, source.watermark],
    [false, start],
  ]);

  const partial = [];
  await assert.rejects(collectShow(source, {
    query: async (_, params) => {
      if (params.loadMoreKey) throw Error('unavailable');
      return { data: [late], loadMoreKey: 'page2' };
    },
    send: async (batch) => { partial.push(batch); return { ok: true }; },
    now: () => start,
  }), /unavailable/);
  assert.deepEqual(partial.map((batch) => [batch.partial, batch.watermark]), [[true, source.watermark]]);
});

test('续期轮换后重启可复用，凭据文件仅服务账户可读', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'silk-podcast-account-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const old = { 'x-jike-access-token': 'old', 'x-jike-refresh-token': 'refresh' };
  let used = 0;
  const fetcher = async (url, opts) => {
    if (url.includes('app_auth_tokens.refresh')) {
      used++;
      assert.match(opts.headers.cookie, /x-jike-refresh-token=refresh/);
      const headers = new Headers();
      headers.append('Set-Cookie', 'x-jike-access-token=new; Secure');
      headers.append('Set-Cookie', 'x-jike-refresh-token=rotated; Secure');
      return new Response(null, { status: 200, headers });
    }
    return opts.headers['x-jike-access-token'] === 'old'
      ? new Response(null, { status: 401 })
      : Response.json({ data: [] });
  };
  const a = createAccount(dir, 'same-instance', fetcher);
  await a.save(old);
  await a.query('subscription/list', {});
  const b = createAccount(dir, 'same-instance', fetcher);
  assert.equal((await b.read())['x-jike-refresh-token'], 'rotated');
  await b.query('episode/list', { pid });
  assert.equal(used, 1);
  assert.equal((await stat(accountFile(dir, 'same-instance'))).mode & 0o777, 0o600);
  const fresh = { 'x-jike-access-token': 'new-login', 'x-jike-refresh-token': 'new-refresh' };
  await Promise.all([a.save(fresh), a.save(old, 'new')]);
  assert.deepEqual(await b.read(), fresh);
});

test('实例重建不会沿用旧会话，共用状态目录的登录相互独立', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'silk-podcast-binding-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const first = 'first-instance-token';
  const second = 'replacement-token';
  const old = { 'x-jike-access-token': 'old', 'x-jike-refresh-token': 'old-refresh' };
  const fresh = { 'x-jike-access-token': 'fresh', 'x-jike-refresh-token': 'new-refresh' };
  const calls = [];
  const fetcher = async (_url, opts) => {
    calls.push(opts.headers['x-jike-access-token']);
    return Response.json({ data: [{ pid, title: 'Example' }] });
  };
  assert.throws(() => createAccount(dir, ''), /令牌/);
  assert.ok(!accountFile(dir, first).includes(first));
  const prior = createAccount(dir, first, fetcher);
  await prior.save(old);
  const replacement = createAccount(dir, second, fetcher);
  assert.equal(await replacement.read(), null);
  await assert.rejects(replacement.query('episode/list', { pid }), /reauth/);
  const reports = [];
  const send = async (payload) => { reports.push(payload); };
  await runRound({ account: replacement, send, accountOnly: true });
  assert.deepEqual(reports, [{ action: 'account', status: 'disconnected' }]);
  assert.deepEqual(calls, []);
  await replacement.save(fresh);
  await runRound({ account: createAccount(dir, second, fetcher), send, accountOnly: true });
  assert.equal(reports[1].shows[0].pid, pid);
  assert.deepEqual(calls, ['fresh']);
  assert.deepEqual(await prior.read(), old);
  assert.deepEqual(await replacement.read(), fresh);
});

test('旧版账号仅可停机显式迁移一次，已有登录不覆盖，失败保留源文件', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'silk-podcast-legacy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'account.json');
  const token = 'original-instance';
  const owner = createAccount(dir, token);
  const other = createAccount(dir, 'other-instance');
  const session = { 'x-jike-access-token': 'legacy', 'x-jike-refresh-token': 'refresh' };
  await writeFile(source, JSON.stringify(session), { mode: 0o600 });
  assert.equal(await owner.read(), null);
  assert.equal(await other.read(), null);
  await other.save({ ...session, 'x-jike-access-token': 'other' });
  await assert.rejects(importLegacyAccount(dir, 'other-instance'), { code: 'EEXIST' });
  assert.equal((await other.read())['x-jike-access-token'], 'other');
  assert.deepEqual(JSON.parse(await readFile(source, 'utf8')), session);
  const result = execFileSync(process.execPath, [path.resolve(import.meta.dirname, '../../collector-xyz/service.mjs'), '--import-legacy-account'], {
    env: { COLLECTOR_XYZ_TOKEN: token, COLLECTOR_XYZ_STATE_DIR: dir },
    encoding: 'utf8', timeout: 10000,
  });
  assert.match(result, /已移动/);
  assert.doesNotMatch(result, /original-instance|legacy|refresh/);
  assert.deepEqual(await owner.read(), session);
  assert.equal((await stat(accountFile(dir, token))).mode & 0o777, 0o600);
  await assert.rejects(stat(source), { code: 'ENOENT' });
  await assert.rejects(importLegacyAccount(dir, 'replacement'), { code: 'ENOENT' });
  assert.equal(await createAccount(dir, 'replacement').read(), null);
});

test('并发迁移不会将旧会话复制给不同的实例', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'silk-podcast-import-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'account.json');
  const session = { 'x-jike-access-token': 'old', 'x-jike-refresh-token': 'refresh' };
  await writeFile(source, JSON.stringify(session), { mode: 0o600 });
  const tokens = ['instance-a', 'instance-b'];
  const results = await Promise.allSettled(tokens.map(token => importLegacyAccount(dir, token)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const states = await Promise.all(tokens.map(token => createAccount(dir, token).read()));
  assert.deepEqual(states.filter(Boolean), [session]);
});

test('独立安装使用随包二维码编码器输出可展示的 PNG', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'silk-podcast-qr-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const id = 'a'.repeat(24);
  const account = createAccount(dir, 'test-instance', async endpoint => {
    assert.ok(endpoint.endsWith('/auth/qrcode/create'));
    return Response.json({ id, url: 'https://h5.xiaoyuzhoufm.com/oauth?qrcode_id=' + id });
  });
  let image;
  await assert.rejects(account.login((state, png) => {
    assert.equal(state, 'ready');
    image = png;
    return { stale: true };
  }, () => true), /login expired/);
  assert.match(image, /^data:image\/png;base64,[a-zA-Z0-9+/=]{20,500000}$/);
  assert.equal(Buffer.from(image.split(',')[1], 'base64').subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(await account.read(), null);
});
