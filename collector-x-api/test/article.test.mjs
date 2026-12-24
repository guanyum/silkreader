import assert from 'node:assert/strict'
import test from 'node:test'
import { client, parsePosts } from '../x.mjs'
import { searchCapture } from '../article.mjs'

// Synthetic IDs exercise string precision without referring to real posts.
const post = '1'.repeat(19)
const id = '2'.repeat(19)
const url = 'https://x.com/i/article/' + id
const title = 'Fixture'
const text = '🚀 Part one\n\nPart two.'
const media = ['111', '222', '333', '444'].map(n => ({
  type: 'photo', media_key: '3_' + n, url: 'https://pbs.twimg.com/media/figure' + n + '.jpg',
}))
const sample = (article, extra = {}) => ({
  data: { id: post, text: 'Launch', article, ...extra }, includes: { media },
})

test('article card merges canonical link and cover. Only verified body photos are placed at block boundaries', () => {
  const [capture] = parsePosts(sample({
    title, plain_text: text, cover_media: '3_444',
    media_entities: ['3_333', { media_id: '222', offset: 2 }, { media_key: '3_111', offset: 11 },
      '3_333', '3_444', '3_999', null, { media_key: '3_555', type: 'photo', url: 'https://bad.example/file' }],
  }, { entities: { urls: [{ url: 'https://t.co/abc', expanded_url: url + '?s=20' }] } }))
  assert.equal(capture.links.length, 1)
  assert.equal(capture.links[0].url, url)
  assert.equal(capture.links[0].shortUrl, 'https://t.co/abc')
  assert.equal(capture.links[0].imageUrl, media[3].url)
  assert.equal(capture.articleText, text)
  assert.deepEqual(capture.articleImages, [
    { offset: 11, url: media[0].url },
    { offset: text.length, url: media[2].url },
    { offset: text.length, url: media[1].url },
  ])
  assert.deepEqual(capture.mediaItems, [])
})

test('article body cannot be borrowed from a quote or from an unrelated attachment', () => {
  const data = sample(undefined, { referenced_tweets: [{ type: 'quoted', id: '121' }] })
  data.includes.tweets = [{ id: '121', article: { id, title, plain_text: text, media_entities: ['111'] } }]
  const [capture] = parsePosts(data)
  assert.equal(capture.articleText, undefined)
  assert.equal(capture.quotePost.articleText, text)
  assert.deepEqual(capture.quotePost.articleImages, [{ offset: text.length, url: media[0].url }])
})

test('single article uses only the owning post lookup and supports legacy fields', async () => {
  const seen = []
  const api = client(async () => 'fixture', async (url, opts) => {
    assert.equal(url.origin + url.pathname, 'https://api.x.com/2/tweets/' + post)
    assert.equal(opts.headers.Authorization, 'Bearer fixture')
    assert.equal(url.searchParams.get('media.fields'), 'media_key,type,url')
    seen.push(url.searchParams.get('expansions'))
    if (url.searchParams.has('post.fields')) return Response.json({ error: 'invalid post.fields' }, { status: 400 })
    assert.equal(url.searchParams.get('tweet.fields'), 'article,entities')
    return Response.json(sample({ id, title, plain_text: text }))
  })
  await assert.rejects(api.article('no-id', id))
  assert.equal((await api.article(post, id)).articleText, text)
  assert.deepEqual(seen, Array(2).fill('article.cover_media,article.media_entities'))
})

test('summary, ambiguous identity, truncation, mismatches and partial responses never replace a full source', async () => {
  const article = { id, title, plain_text: text }
  for (const json of [
    sample({ id, title, preview_text: 'preview only' }),
    sample({ ...article, id: '111' }),
    sample(article, { id: '222' }),
    sample(article, { entities: { urls: [{ url: url + '1' }] } }),
    sample({ ...article, truncated: true }),
    sample({ ...article, plain_text: '字'.repeat(99999) + '🚀' }),
    { ...sample(article), errors: [{ detail: 'unavailable' }] },
  ]) {
    const api = client(async () => 'fixture', async () => Response.json(json))
    await assert.rejects(api.article(post, id), e => [404, 422].includes(e.status))
  }
})

test('oversized search result keeps a usable article reference within the byte limit', () => {
  const [capture] = parsePosts(sample({ id, title, plain_text: '文'.repeat(20000) }))
  const slim = searchCapture(capture)
  assert.equal(slim.articleText, undefined)
  assert.equal(slim.links[0].url, url)
  assert.ok(Buffer.byteLength(JSON.stringify(slim)) <= 48000)
  assert.equal(capture.articleText.length, 20000)
})

test('unsupported timeline expansions do not disable explicit article lookup', async () => {
  const api = client(async () => 'fixture', async (url) => {
    const expand = url.searchParams.get('expansions').includes('article.media_entities')
    if (url.pathname === '/2/tweets') {
      if (expand) return Response.json({ error: 'invalid expansions' }, { status: 400 })
      return Response.json(sample({ id, title }))
    }
    assert.ok(expand)
    return Response.json(sample({ id, title, plain_text: text }))
  })
  assert.equal((await api.lookup([post]))[0].links[0].url, url)
  assert.equal((await api.article(post, id)).articleText, text)
})
