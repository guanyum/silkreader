import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile, mkdtemp, mkdir, rm, stat, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { credentials } from '../auth.mjs'
import { client, parsePosts } from '../x.mjs'

test('the systemd current symlink starts the collector and validates its configuration', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'silk-x-api-unit-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const current = join(root, 'current')
  await symlink(join(import.meta.dirname, '..'), current, 'dir')
  const result = spawnSync(process.execPath, [join(current, 'service.mjs')], {
    cwd: current,
    env: { COLLECTOR_X_API_TOKEN: '' },
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /请配置 SILK_SERVER_URL/)
})

const author = { id: '100', username: 'writer' }
const at = '2026-11-11T00:00:00.000Z'
const post = (id, reply) => ({
  id,
  author_id: '100',
  text: 'hello',
  created_at: at,
  referenced_posts: reply ? [{ id: reply, type: 'replied_to' }] : [],
})
const batch = (data, extra = {}) => Response.json({ data, includes: { users: [author] }, ...extra })
const api = (handler) => client(async () => 'token', handler)

test('author conversion, long text, media, repost and direct parent use the original IDs', () => {
  const id = '3'.repeat(19)
  const [item] = parsePosts({
    data: [{ ...post(id), referenced_posts: [{ type: 'reposted', id: '10' }] }],
    includes: {
      users: [author],
      posts: [{ ...post('10', '9'), note_post: { text: 'More words' }, attachments: { media_keys: ['media'] } }],
      media: [{ media_key: 'media', type: 'photo', url: 'https://pbs.twimg.com/media/sample.jpg' }],
    },
  })
  assert.equal(item.xPostId, id)
  assert.equal(item.authorHandle, '@writer')
  assert.equal(item.repostPost.replyToXPostId, '9')
  assert.equal(item.repostPost.text, 'More words')
  assert.equal(item.repostPost.authorId, '100')
  assert.equal(item.repostPost.mediaItems.length, 1)
})
test('legacy field fallback is negotiated once; unexpanded repost is fetched by ID', async () => {
  const calls = []
  const x = api(async (url) => {
    calls.push(url)
    if (url.searchParams.has('post.fields'))
      return Response.json({ title: 'invalid post.fields' }, { status: 400 })
    if (url.searchParams.get('ids') === '10') return batch([post('10')])
    return batch([
      { ...post('20'), referenced_posts: undefined, referenced_tweets: [{ type: 'retweeted', id: '10' }] },
    ])
  })
  const result = await x.page({ kind: 'author', userId: '100', sinceId: '11', cursor: 'foo' })
  assert.equal(result.observations[0].repostPost.xPostId, '10')
  assert.equal(calls.length, 3)
  assert.equal(calls[1].searchParams.get('pagination_token'), 'foo')
  assert.equal(calls[1].searchParams.get('since_id'), '11')
  assert.ok(!calls[1].searchParams.has('start_time'))
  assert.equal(calls[2].pathname, '/2/tweets')
})
test('missing primary records, unavailable origin and no authorization must not look like an empty page', async () => {
  for (const data of [
    { errors: [{}], meta: { result_count: 0 } },
    { data: [post('invalid')] },
    { data: [{ ...post('5'), referenced_posts: [{ type: 'reposted', id: '6' }] }] },
  ]) {
    await assert.rejects(api(async () => Response.json(data)).page({ kind: 'list', listId: '12' }))
  }
  await assert.rejects(api(async () => Response.json({}, { status: 401 })).user('writer'), { status: 401 })
  await assert.rejects(
    api(async () => Response.json({}, { status: 429, headers: { 'x-rate-limit-reset': '2000' } })).user('writer'),
    { status: 429, retryAt: 2000000 },
  )
})
test('only explicit recent search uses recency, preserves syntax and first-hit order, and flags incomplete results', async () => {
  const q = '("AI" OR ML) lang:zh'
  const x = api(async (u) => {
    assert.equal(u.pathname, '/2/tweets/search/recent')
    assert.equal(u.searchParams.get('query'), q)
    assert.equal(u.searchParams.get('sort_order'), 'recency')
    if (u.searchParams.has('next_token')) return batch([post('2'), post('1')], { errors: [{}] })
    return batch([post('3'), post('2')], { meta: { next_token: 'more' } })
  })
  const { results, partial } = await x.search(q)
  assert.deepEqual(
    results.map((x) => x.xPostId),
    ['3', '2', '1'],
  )
  assert.equal(partial, true)
})
test('continuations require the same author and a continuous parent chain', async () => {
  const x = api(async (u) => {
    assert.equal(u.pathname, '/2/users/100/tweets')
    return batch([post('8', '7'), post('7', '1'), post('6', '4'), { ...post('5', '1'), author_id: '102' }])
  })
  const thread = await x.continuations({ xPostId: '1', replyCount: 5, authorId: '100' })
  assert.deepEqual(
    thread.map((x) => x.xPostId),
    ['7', '8'],
  )
})
test('credentials are only persisted after confirmation, refresh once, survive restart and reject other accounts', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'silk-cred-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const file = join(dir, 'cred.json')
  let id = '123',
    refresh = 0,
    expired = false
  const options = {
    clientId: 'demo',
    instanceId: '1',
    file,
    transport: async (u, { body }) => {
      if (u.endsWith('/me')) return Response.json({ data: { id, username: 'sample' } })
      if (body.get('grant_type') === 'authorization_code')
        return Response.json({ access_token: 'first', refresh_token: 'initial', expires_in: 1 })
      refresh++
      if (expired) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      return Response.json({ access_token: 'second', refresh_token: 'rotated', expires_in: 8000 })
    },
  }
  const c = await credentials(options)
  const flow = (step, params) =>
    c.oauth({ step, session: 'abc', redirect: 'http://127.0.0.1:8080/callback', ...params })
  await flow('prepare')
  await flow('exchange', { code: 'demo' })
  await assert.rejects(stat(file), { code: 'ENOENT' })
  await flow('confirm', { expectedId: id })
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.deepEqual(await Promise.all([c.access(), c.access(), c.access()]), ['second', 'second', 'second'])
  assert.equal(refresh, 1)
  assert.equal(JSON.parse(await readFile(file)).refresh, 'rotated')
  assert.equal(await (await credentials(options)).access(), 'second')
  id = '333'
  await flow('prepare')
  await assert.rejects(flow('exchange', { code: 'other' }), /不符/)
  assert.equal(c.status().accountId, '123')
  expired = true
  await assert.rejects(c.access(true))
  assert.equal(c.status().authStatus, 'reauth')
  await assert.rejects(credentials({ ...options, instanceId: '2' }), /不符/)
})

test('web application setup is private, restartable and never replaces an active grant before same-account confirmation', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'silk-app-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const file = join(dir, 'cred.json')
  let account = '101',
    failures = false
  const calls = [],
    reports = []
  const options = {
    file,
    instanceId: 'example',
    notify: (data) => reports.push(data),
    transport: async (u, { body, headers }) => {
      if (u.endsWith('/me')) return Response.json({ data: { id: account, username: 'reader' } })
      const app = headers.authorization
        ? Buffer.from(headers.authorization.slice(6), 'base64').toString()
        : body.get('client_id')
      calls.push([app, body.get('grant_type')])
      if (failures) return Response.json({ error: 'invalid_client' }, { status: 401 })
      return Response.json({
        access_token: 'access-' + calls.length,
        refresh_token: 'refresh-' + calls.length,
        expires_in: 600,
      })
    },
  }
  let c = await credentials(options)
  const flow = (step, data = {}) =>
    c.oauth({ step, session: 'session', appRevision: c.status().appRevision, ...data })
  const exchange = async () => {
    const { clientId } = await flow('prepare', { redirect: 'http://localhost/callback' })
    await flow('exchange', { code: 'mock', expectedId: c.status().accountId })
    return clientId
  }
  assert.equal(c.status().configured, false)
  await assert.rejects(flow('configure', { clientId: 'bad id' }), /Client ID/)
  const orig = c.status().appRevision
  await flow('configure', { clientId: 'typo' })
  await assert.rejects(flow('configure', { clientId: 'stale', appRevision: orig }), /已变化/)
  await flow('discard')
  assert.equal(c.status().configured, false)
  await flow('configure', { clientId: 'public' })
  assert.equal(calls.length, 0)
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  c = await credentials(options)
  assert.equal(c.status().pendingApp, true)
  assert.equal(c.status().authStatus, 'unbound')
  assert.equal(await exchange(), 'public')
  await flow('confirm', { expectedId: '101' })
  assert.equal(c.status().pendingApp, false)
  assert.equal(await c.access(), 'access-1')
  await flow('configure', { clientId: 'new', clientSecret: 'mock-secret' })
  c = await credentials(options)
  assert.equal(c.status().pendingApp, true)
  assert.equal(c.status().authStatus, 'authorized')
  failures = true
  await assert.rejects(exchange(), /未完成/)
  failures = false
  assert.equal(await c.access(), 'access-1')
  account = '102'
  await assert.rejects(exchange(), /不符/)
  assert.equal(await c.access(true), 'access-4')
  assert.deepEqual(calls.at(-1), ['public', 'refresh_token'])
  account = '101'
  await exchange()
  await flow('cancel')
  await assert.rejects(flow('confirm', { expectedId: '101' }), /失效/)
  assert.equal(await c.access(), 'access-4')
  await flow('discard')
  assert.equal((await flow('prepare')).clientId, 'public')
  await flow('configure', { clientId: 'new', clientSecret: 'mock-secret' })
  await assert.rejects(flow('exchange', { code: 'stale' }), /失效/)
  assert.equal(await exchange(), 'new')
  assert.equal(await c.access(), 'access-4')
  await flow('confirm', { expectedId: '101' })
  c = await credentials(options)
  assert.equal(c.status().pendingApp, false)
  assert.equal(await c.access(), 'access-6')
  await c.access(true)
  assert.deepEqual(calls.at(-1), ['new:mock-secret', 'refresh_token'])
  assert.ok(!JSON.stringify(reports).includes('mock-secret'))
  assert.equal((await stat(file)).mode & 0o777, 0o600)
})

test('configuration write failures and insecure transport keep the previous settings intact', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'silk-app-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const file = join(dir, 'cred.json')
  const c = await credentials({ file, instanceId: 'test', clientId: 'original', allowAppSecret: false })
  const req = { step: 'configure', appRevision: c.status().appRevision, clientId: 'replacement' }
  await assert.rejects(c.oauth({ ...req, clientSecret: 'fixture-secret' }), /HTTPS/)
  await mkdir(file)
  await assert.rejects(c.oauth(req), /保存失败/)
  assert.equal(c.status().pendingApp, false)
  assert.equal((await c.oauth({ step: 'prepare' })).clientId, 'original')
})
test('author history uses exclusive until_id and leaves ordinary refresh unchanged',async()=>{
  const requests=[]
  const x=api(async url=>{
    const u=new URL(url)
    if(u.pathname.includes('by/username'))return Response.json({data:author})
    requests.push(u.searchParams)
    return batch([post('99')])
  })
  assert.equal((await x.author('@writer','100'))[0].xPostId,'99')
  await x.author('@writer')
  assert.equal(requests[0].get('until_id'),'100')
  assert.equal(requests[1].has('until_id'),false)
  await assert.rejects(x.author('@writer','oops'))
})
