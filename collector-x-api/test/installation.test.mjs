import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
const bundle = process.env.SILK_TEST_PACKAGE
const { service } = await import(bundle ? pathToFileURL(join(bundle,'collector-x-api/service.mjs')) : '../service.mjs')
import { fixtureFile } from '../../server/test/fixtures/chatgpt-mock.mjs'

async function until(fn, label) {
  for (let i = 0; i < 145; i++) {
    const v = await fn()
    if (v) return v
    await wait(100)
  }
  assert.fail('timeout ' + label)
}
test(
  'X API binding and backfill, YouTube and podcast pairing, subscriptions, isolation and restart',
  { timeout: 75000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'silk-api-'))
    const socket = createServer().listen(0, '127.0.0.1')
    await once(socket, 'listening')
    const port = String(socket.address().port),
      base = 'http://127.0.0.1:' + port
    socket.close()
    const file = join(home, 'test.sqlite')
    const launch = () => spawn(process.execPath, [
      ...(!bundle ? ['--import', 'tsx'] : []),
      '--import', './test/fixtures/setup-model.mjs',
      bundle ? join(bundle, 'server/dist/server.mjs') : 'src/server.ts',
    ], {
      cwd: new URL('../../server/', import.meta.url),
      env: {
        HOME: home,
        PATH: process.env.PATH,
        SERVER_HOST: '127.0.0.1',
        SILK_LAUNCHER: '1',
        SERVER_PORT: port,
        SILK_READER_DB_PATH: file,
        SILK_CHATGPT_AUTH_FILE: fixtureFile(home),
        SILK_SETUP_FIXTURE: home,
      },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    })
    let log = '', db, child
    function start() {
      child = launch()
      child.stderr.on('data', (b) => (log += b))
      return until(() => fetch(base + '/api/health').then(r => r.ok, () => false), 'start')
    }
    async function stopServer() {
      if (!child || child.exitCode != null || child.signalCode != null) return
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
    const stops = [],
      paths = []
    t.after(async () => {
      stops.forEach((stop) => stop())
      if (!t.passed) console.error(log.slice(-1700), paths)
      await stopServer()
      db?.close()
      await rm(home, { force: true, recursive: true })
    })
    await start()
    db = new DatabaseSync(file)
    const row = (q, ...args) => db.prepare(q).get(...args)
    const root = '/collector-instances'
    let cookie
    async function send(path, body, method = body ? 'POST' : 'GET', fail = false) {
      const r = await fetch(base + '/api' + path, {
        method,
        headers: { 'x-silk-request': 'reader', 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
      const value = await r.json()
      assert.equal(r.ok, !fail, path + ' ' + r.status + ' ' + (value.error || ''))
      return value
    }
    const user = { id: '101', name: 'Reader', username: 'reader' }
    const post = (id, reply) => ({
      id,
      text: 'Silk fixture ' + id,
      created_at: new Date(Date.now() + 1000).toISOString(),
      author_id: user.id,
      ...(reply ? { referenced_tweets: [{ type: 'replied_to', id: reply }] } : {}),
    })
    const article = { id: '2'.repeat(19), title: 'Article title', preview_text: 'Not the full text' }
    let incomplete = false
    let second = false
    async function bind(name, account) {
      const { id, token } = await send(root, { kind: 'x-api', name })
      const path = root + '/' + id
      const transport = async (input, opts) => {
        const u = new URL(input),
          p = u.pathname
        assert.equal(u.origin, 'https://api.x.com')
        paths.push([id, p])
        if (p === '/2/oauth2/token') {
          assert.ok(opts.body.get('code_verifier'))
          return Response.json({ access_token: 'fixture', refresh_token: 'refresh', expires_in: 7000 })
        }
        if (p === '/2/users/me') return Response.json({ data: { id: account, username: name } })
        if (p === '/2/users/by/username/reader') return Response.json({ data: user })
        const batch = (data, meta = {}) => Response.json({ data, meta, includes: { users: [user] } })
        if (p === '/2/tweets/901' || p === '/2/tweets/800' || p === '/2/tweets/700') {
          assert.equal(u.searchParams.get('post.fields'), 'article,entities')
          assert.equal(u.searchParams.get('expansions'), 'article.cover_media,article.media_entities')
          return Response.json({
            data: { id: p.split('/').pop(), article: incomplete ? article : {
              ...article, plain_text: 'Article opening &amp; details.\n\nComplete second paragraph.', media_entities: ['3_777'],
            } },
            includes: { media: [{ media_key: '3_777', type: 'photo', url: 'https://pbs.twimg.com/media/example.jpg' }] },
          })
        }
        if (p.endsWith('/timelines/reverse_chronological')) {
          assert.ok(p.includes('/' + account + '/'))
          if (!u.searchParams.has('pagination_token')) return batch([{ ...post('901'), article }], { next_token: 'second' })
          assert.equal(u.searchParams.get('pagination_token'), 'second')
          second = true
          return batch([post('900', '899')])
        }
        if (p === '/2/tweets')
          return batch(
            u.searchParams
              .get('ids')
              .split(',')
              .map((x) => post(x, x === '899' ? '898' : null)),
          )
        if (p === '/2/users/101/tweets') return batch([{ ...post('800'), article }])
        if (p === '/2/tweets/search/recent') return batch([{ ...post('700'), article }, post('700'), post('901')])
        if (p === '/2/lists/42/tweets') return batch([
          { ...post('901'), article: { ...article, plain_text: 'Other instance body' } },
          { ...post('801'), article },
        ])
        throw Error('unexpected ' + p)
      }
      stops.push(
        service(
          {
            COLLECTOR_X_API_TOKEN: token,
            SILK_SERVER_URL: base,
            X_CLIENT_ID: name === 'one' ? '' : 'test',
            X_API_DATA_DIR: join(home, name),
          },
          transport,
        ),
      )
      const instance = async () => (await send(root)).instances.find((i) => i.id === id)
      await until(async () => (await instance())?.appRevision, 'WS')
      if (name === 'one') {
        const revision = (await instance()).appRevision
        const cfg = { step: 'configure', clientId: 'test', appRevision: revision }
        const route = path + '/application'
        assert.equal((await instance()).configured, false)
        await send(route, { ...cfg, clientId: ' ' }, 'POST', true)
        await send(route, { ...cfg, clientSecret: 'x'.repeat(5000) }, 'POST', true)
        await send(root + '/1/application', cfg, 'POST', true)
        const wrongOrigin = await fetch(base + '/api' + route, {
          method: 'POST',
          headers: {
            'x-silk-request': 'reader',
            'Content-Type': 'application/json',
            Origin: 'https://other.example',
          },
          body: JSON.stringify(cfg),
        })
        assert.equal(wrongOrigin.status, 403)
        assert.deepEqual(await send(route, cfg), { saved: true })
        await send(route, cfg, 'POST', true)
        assert.equal((await instance()).pendingApp, true)
        assert.equal((await instance()).configured, true)
        assert.equal(paths.length, 0)
      }
      assert.ok(!(await send(root + '?capability=fetch_post')).instances.some((i) => i.id === id))
      const oauth = path + '/oauth'
      const { url } = await send(oauth, {
        step: 'start',
        mode: 'manual',
        appRevision: (await instance()).appRevision,
      })
      const params = new URL(url).searchParams
      assert.equal(params.get('code_challenge_method'), 'S256')
      const callback = params.get('redirect_uri') + '?code=fake&state=' + params.get('state')
      await send(oauth, { step: 'exchange', callback: callback + '!' }, 'POST', true)
      const info = await send(oauth, { step: 'exchange', callback })
      assert.equal(info.accountId, account)
      await send(oauth, { step: 'confirm', accountId: account })
      await send(oauth, { step: 'confirm', accountId: account }, 'POST', true)
      const {
        sources: [source],
      } = await send(path + '/sources')
      assert.equal(source.kind, 'following')
      assert.equal(source.enabled, 0)
      return { path, id, source, stop: stops.at(-1) }
    }
    const setup = (action, fields = {}) => send('/onboarding', {action, ...fields})
    const {categories} = await setup('verify')
    assert.equal((await setup('categories', {labels:categories})).step, 3)
    const instanceList = await send(root)
    assert.deepEqual(instanceList.supportedKinds, ['x-api', 'youtube-api', 'xyz'])
    assert.equal(instanceList.instances.length, 0)
    assert.equal(row('select count(*) n from collector_instances').n, 0)
    await send(root, {kind:'unsupported',name:'unsupported'}, 'POST', true)
    const a = await bind('one', '110'),
      b = await bind('two', '120')
    assert.equal(row('select count(*) n from collector_instance_leases').n, 2)
    assert.equal((await send(root + '?capability=keyword_search')).instances.length, 2)
    assert.deepEqual(
      (await send(root + '?capability=fetch_article')).instances.map((i) => i.id),
      [a.id, b.id],
    )
    const owners = await send(root + '?capability=subscribe_author')
    assert.equal(owners.instances.length, 2)
    assert.ok(owners.instances.every((i) => i.available))
    assert.equal(paths.filter((x) => x[1].includes('timelines')).length, 0)
    await send(a.path + '/sources/' + a.source.id, { enabled: true }, 'PATCH')
    assert.equal((await setup('review')).step, 4)
    assert.equal((await setup('start')).capture.state, 'running')
    await until(() => second, 'scheduled page two')
    const progress = () =>
      row('select committed_post_id watermark from crawl_progress where source_id=?', a.source.id).watermark
    await until(() => progress() === '901', 'committed')
    assert.equal((await send('/onboarding')).capture.state, 'success')
    assert.equal((await setup('finish')).required, false)
    await until(() => row("select id from posts where x_post_id='898'"), 'ancestor')
    assert.equal(row("select collector_instance_id i from post_fetch_jobs where x_post_id='898'").i, a.id)
    const timeline = await send('/timeline-entries?qualityMin=0&qualityMax=10')
    assert.ok(timeline.entries.length)
    const { id } = row("select id from posts where x_post_id='901'")
    await send('/posts', { id, isFavorite: true }, 'PATCH')
    assert.equal((await send('/posts?favorite=1')).posts[0].id, id)

    // Reopen the same database in a fresh process, without the initial setup cookie.
    stops.splice(0).forEach(stop => stop())
    db.close()
    db = undefined
    cookie = undefined
    await stopServer()
    await start()
    assert.equal((await send('/onboarding')).required, false)
    assert.equal((await send('/posts?favorite=1')).posts[0].id, id)
    assert.equal((await send(root)).instances.length, 2)

    const same = { placement: 'same', serverUrl: base }
    const yt = await send(root, { kind: 'youtube-api', name: 'Demo video', ...same })
    const xyz = await send(root, { kind: 'xyz', name: 'Demo podcast', ...same })
    assert.ok(yt.id !== xyz.id && yt.token !== xyz.token)
    const data = { HOME: home, PATH: process.env.PATH, SERVER_PORT: port, SILK_READER_DB_PATH: file, SILK_DATA_DIR: home }
    if (bundle) {
      // The package must start both services without a logged-in account or any subscription.
      // Stop before adding fixtures so neither process ever contacts an external platform.
      await stopServer()
      for (const [kind, config] of [
        ['youtube-api', 'COLLECTOR_YOUTUBE_API_TOKEN=' + yt.token + '\nCOLLECTOR_YOUTUBE_API_KEY=mock'],
        ['xyz', 'COLLECTOR_XYZ_TOKEN=' + xyz.token],
      ]) await writeFile(join(home, kind + '.env'), 'SILK_SERVER_URL=' + base + '\n' + config + '\n', { mode: 0o600 })
      child = spawn(join(bundle, 'start.sh'), [], { env: data, cwd: home, stdio: ['ignore', 'ignore', 'pipe'] })
      child.stderr.on('data', b => (log += b))
      await until(() => fetch(base + '/api/health').then(r => r.ok, () => false), 'package')
      await until(async () => (await send(root)).instances.filter(i => i.online && [yt.id, xyz.id].includes(i.id)).length === 2, 'platform pairing')
      await stopServer()
      await start()
    }
    async function machine(kind, token, body, status = 200, run) {
      const response = await fetch(base + '/api/v1/collector', {
        method: 'POST', headers: {
          authorization: 'Bearer ' + token, 'x-silk-collector-kind': kind, 'Content-Type': 'application/json',
          ...(run ? { 'x-silk-collector-run': run } : {}),
        },
        body: JSON.stringify(body),
      })
      const result = await response.json()
      assert.equal(response.status, status, kind + ' ' + body.action + ': ' + result.error)
      return result
    }
    // Server and launcher are real separate processes in the package check.
    // Here simulate the parent IPC notifications while a round is in flight.
    for (const [kind, channel, instance] of [['youtube-api', 'youtube', yt], ['xyz', 'xiaoyuzhou', xyz]]) {
      const info = async () => (await send(root)).instances.find(i => i.id === instance.id)
      const begin = { action: 'beginRound' }
      child.send({ type: 'silk-collector-start', kind, run: 'original' })
      const { roundLease } = await machine(channel, instance.token, begin, 200, 'original')
      assert.ok(roundLease && (await info()).online)
      child.send({ type: 'silk-collector-stop', kind, run: 'original' })
      await until(async () => !(await info()).online, 'collector offline')
      assert.equal((await info()).canReissue, false)
      await machine(channel, instance.token, begin, 409, 'original')
      child.send({ type: 'silk-collector-start', kind, run: 'replacement' })
      const next = await machine(channel, instance.token, begin, 200, 'replacement')
      assert.ok(next.roundLease && next.roundLease !== roundLease)
      child.send({ type: 'silk-collector-stop', kind, run: 'original' })
      await machine(channel, instance.token, { action: 'endRound', roundLease: next.roundLease }, 200, 'replacement')
      child.send({ type: 'silk-collector-stop', kind, run: 'replacement' })
    }
    const category = categories[0]
    const pid = 'a'.repeat(24)
    const channel = 'UC' + 'B'.repeat(22)
    const yPath = '/youtube-sources?collectorInstanceId=' + yt.id
    const pPath = '/podcast-sources?collectorInstanceId=' + xyz.id
    const video = await send(yPath, { channel, category })
    await machine('xiaoyuzhou', xyz.token, { action: 'account', status: 'success', shows: [{ pid, name: 'Weekly' }] })
    const show = await send(pPath, { channel: pid, category })
    await machine('youtube', xyz.token, { action: 'plan' }, 401)
    await machine('xiaoyuzhou', yt.token, { action: 'plan' }, 401)
    const y = await machine('youtube', yt.token, { action: 'plan' })
    const p = await machine('xiaoyuzhou', xyz.token, { action: 'plan' })
    assert.deepEqual(y.sources.map(s => s.id), [video.id])
    assert.deepEqual(p.sources.map(s => s.id), [show.id])
    assert.equal((await send(pPath)).sources[0].account, true)
    assert.equal((await send(yPath)).sources[0].category, category)
    assert.equal((await send(pPath)).sources[0].category, category)
    const youtube = body => machine('youtube', yt.token, body)
    const claimVideo = async () => (await youtube({ action: 'claimChannelRefresh', readerV1: true })).job
    const videoTimeline = async () => (await send('/timeline-entries?channel=youtube&dateRange=all')).entries.map(e => e.post)
    const clip = { id: 'abcdefgh123', channelId: channel, channelName: 'Demo', title: 'First clip', publishedAt: '2024-02-02T00:00:00Z' }
    await send('/youtube-sources/channel/' + channel + '/refresh?collectorInstanceId=' + yt.id, {})
    const refresh = await claimVideo()
    await youtube({ action: 'submitChannelRefresh', runId: refresh.runId, lease: refresh.lease, videos: [clip] })
    const [latest] = await videoTimeline()
    assert.equal(latest.xPostId, 'yt:' + clip.id)
    await send('/reader-search/channel/history', { collectorInstanceId: yt.id, channelId: channel, beforeId: latest.id })
    const previous = await claimVideo()
    const olderClip = { ...clip, id: 'abcdefgh124', title: 'Older clip', publishedAt: '2023-01-01T00:00:00Z' }
    await youtube({ action: 'submitReaderJob', runId: previous.runId, lease: previous.lease, videos: [olderClip] })
    assert.deepEqual((await videoTimeline()).map(post => post.xPostId), [latest.xPostId, 'yt:' + olderClip.id])
    assert.deepEqual((await youtube({ action: 'plan' })).sources, y.sources)

    const podcast = body => machine('xiaoyuzhou', xyz.token, body)
    const channelPath = '/podcast-sources/channel/' + pid
    await send(channelPath + '/refresh', {})
    const [source] = (await podcast({ action: 'plan', manualOnly: true })).sources
    const episode = { pid, eid: 'c'.repeat(24), title: 'Weekly', podcastName: 'Weekly', description: '',
      publishedAt: '2024-02-02T00:00:00.000Z', duration: 60, playback: 'unavailable', audioUrl: null, coverUrl: null }
    await podcast({ action: 'episodes', pid, revision: source.revision, refreshId: source.refreshId, items: [episode] })
    const podcastTimeline = async () => (await send('/timeline-entries?channel=xyz&dateRange=all')).entries.map(e => e.post)
    const [recent] = await podcastTimeline()
    assert.equal(recent.xPostId, 'xyz:' + episode.eid)
    await podcast({ action: 'loginPlan', historyV1: true })
    const job = await send(channelPath + '/history?collectorInstanceId=' + xyz.id, { beforeId: Number(recent.id) })
    const { history } = await podcast({ action: 'loginPlan', historyV1: true })
    assert.equal(history.id, job.id)
    const earlier = { ...episode, eid: 'd'.repeat(24), publishedAt: '2024-02-01T00:00:00.000Z' }
    await podcast({ action: 'episodeHistory', pid, revision: history.revision, historyId: job.id, items: [earlier], hasMore: false })
    assert.deepEqual((await podcastTimeline()).map(post => post.xPostId), [recent.xPostId, 'xyz:' + earlier.eid])
    assert.equal((await podcast({ action: 'plan' })).sources[0].watermark, source.watermark)
    assert.ok((await send(root)).instances.every(i => instanceList.supportedKinds.includes(i.kind)))
  },
)
