import assert from 'node:assert/strict'
import { test } from 'node:test'
import { client } from '../x.mjs'
import { lookupAuthor } from '../service.mjs'

const writer = { id: '101', username: 'writer' }
const post = { id: '80', author_id: writer.id, text: 'foo', created_at: '2026-12-12T12:00:00Z' }
const page = { data: [post], includes: { users: [writer] }, meta: { result_count: 1 } }
const api = (body) => client(async () => 'fixture', async () => Response.json(body))
const timeline = (body, before) => api(body).author('@writer', before, writer.id)

test('only an explicit, error-free empty timeline can end author history', async () => {
  for (const before of [undefined, '90']) {
    for (const ok of [{ meta: { result_count: 0 } }, { data: [], meta: { result_count: 0 } }])
      assert.deepEqual(await timeline(ok, before), [])
    for (const bad of [
      {}, { data: [] }, { data: {}, meta: { result_count: 0 } }, { data: null, meta: { result_count: 0 } },
      { data: [], meta: { result_count: 0, next_token: 'more' } },
      { data: [], meta: { result_count: 0 }, errors: [{ detail: 'fixture-secret' }] },
      { data: [], meta: { result_count: 0 }, errors: {} },
      { ...page, meta: { result_count: 2 } }, { ...page, errors: [{ parameter: 'ids' }] },
    ]) await assert.rejects(timeline(bad, before), e => e.status >= 400 && !e.message.includes('fixture-secret'))
  }
})

test('refresh and history reject wrong, missing and mixed authors before expanding reposts', async () => {
  const wrong = { ...post, id: '81', author_id: '102', referenced_tweets: [{ type: 'retweeted', id: '1' }] }
  for (const before of [undefined, '90']) {
    for (const data of [[wrong], [post, wrong], [{ ...post, author_id: undefined }]]) {
      let requests = 0
      const x = client(async () => 'fixture', async (url) => {
        assert.equal(url.pathname, '/2/users/101/tweets')
        requests++
        return Response.json({ data })
      })
      await assert.rejects(x.author('@old_name', before, '101'), /作者身份不匹配/)
      assert.equal(requests, 1)
    }
    assert.equal((await timeline(page, before))[0].authorId, writer.id)
  }
  await assert.rejects(timeline(page, '80'), /时间范围/)
  await assert.rejects(api(page).author('@writer', undefined, 'not-an-id'), /作者 ID/)
})

test('a handle lookup verifies a case-insensitive exact username and a stable ID', async () => {
  assert.deepEqual(await api({ data: writer }).user('@WRITER'), writer)
  await assert.rejects(api({ data: writer }).user('@other'), /作者身份不匹配/)
  await assert.rejects(api({ data: { ...writer, id: 'bad' } }).user('writer'), /无法确认作者身份/)
})

test('user problem details are classified and sanitized, including HTTP 200 failures', async () => {
  for (const [problem, message] of [
    [{ type: 'https://api.x.com/2/problems/resource-not-found' }, /不存在|未找到/],
    [{ type: 'https://api.x.com/2/problems/not-authorized-for-resource' }, /无权/],
    [{ code: 63 }, /冻结/],
  ]) {
    const error = { resource_type: 'user', resource_id: 'writer', ...problem, detail: 'fixture-secret' }
    await assert.rejects(api({ errors: [error] }).user('writer'), e =>
      message.test(e.message) && !e.message.includes('fixture-secret'))
    await assert.rejects(timeline({ errors: [{ ...error, resource_id: writer.id }] }), e =>
      message.test(e.message) && !e.message.includes('fixture-secret'))
  }
})

test('typed user failures take precedence over an empty or partial page; a missing quoted post does not', async () => {
  const problem = {
    type: 'https://api.x.com/2/problems/resource-not-found', resource_type: 'user', resource_id: writer.id,
  }
  await assert.rejects(timeline({ ...page, errors: [problem] }), /作者不存在/)
  const quoted = { ...problem, parameter: 'ids', resource_type: 'tweet', resource_id: '79' }
  const data = [{ ...post, referenced_tweets: [{ type: 'quoted', id: '79' }] }]
  assert.equal((await timeline({ ...page, data, errors: [quoted] }))[0].authorId, writer.id)
  const suspended = { ...problem, type: undefined, code: 63 }
  const x = client(async () => 'fixture', async () => Response.json({ errors: [suspended] }, { status: 403 }))
  await assert.rejects(x.author('@writer', '90', writer.id), /冻结/)
  await assert.rejects(x.user('@writer'), /无权/)
})

test('the user RPC deadline aborts pending requests and blocks late retries before the Server times out', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let requestCount = 0
  const started = Promise.withResolvers()
  const x = client(async () => 'fixture', async (url, { signal }) => {
    requestCount++
    started.resolve(signal)
    await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  })
  let retry
  const lookup = lookupAuthor(x, (run) => { retry = run; return run() }, '@writer')
  const signal = await started.promise
  t.mock.timers.tick(47_999)
  assert.equal(signal.aborted, false)
  t.mock.timers.tick(1)
  await assert.rejects(lookup, /超时/)
  assert.equal(signal.aborted, true)
  await assert.rejects(retry(), /超时/)
  assert.equal(requestCount, 1)
})

test('an expired RPC does not start a new read after token refresh finishes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const started = Promise.withResolvers()
  const refreshed = Promise.withResolvers()
  let requests = 0, operation
  const x = client(async (force) => {
    if (!force) return 'fixture'
    started.resolve()
    return refreshed.promise
  }, async () => {
    requests++
    return Response.json({}, { status: 401 })
  })
  const lookup = lookupAuthor(x, (run) => (operation = run()), 'writer')
  await started.promise
  t.mock.timers.tick(48_000)
  await assert.rejects(lookup, /超时/)
  refreshed.resolve('fixture')
  await assert.rejects(operation, /超时/)
  assert.equal(requests, 1)
})
