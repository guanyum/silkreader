import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { languages } from '../shared/languages.ts'
import { allPosts, initial, visiblePosts, withEdits } from './feed.ts'
import { demoPosts } from './fixtures.ts'
import { notice } from './labels.ts'

const dist = join(import.meta.dirname, 'dist')
const read = file => readFileSync(join(dist, file), 'utf8')

test('only local assets, no backend, remote embeds or server code in any JS chunk', () => {
  const files = readdirSync(dist, { recursive: true }).filter(name => statSync(join(dist, name)).isFile())
  assert.ok(files.length < 20_000)
  assert.match(read('index.html'), /src="\/assets\/index-.*\.js"/)
  assert.match(read('LICENSE.txt'), /MIT License/)
  assert.match(read('THIRD_PARTY_NOTICES.txt'), /Third-party notices/)
  assert.match(read('_headers'), /connect-src 'none'/)
  for (const file of files) {
    assert.match(file, /^(?:index\.html|_headers|(?:LICENSE|THIRD_PARTY_NOTICES)\.txt|favicon-thread\.png|tour\.(?:mp4|png)|art\/[\w-]+\.svg|assets\/[\w-]+\.(?:js|css))$/)
    assert.ok(statSync(join(dist, file)).size <= 25 * 1024 ** 2, file)
    if (file.endsWith('.js')) {
      const unexpected = read(file).match(/\/api\/|\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(|https?:\/\/[^/]+\/embed\//)
      assert.equal(unexpected?.[0], undefined, file + ' contains ' + unexpected?.[0])
    }
  }
})

test('single static production site, no version URLs or runtime script', () => {
  const config = JSON.parse(readFileSync(new URL('./wrangler.jsonc', import.meta.url)))
  assert.equal(config.main, undefined)
  assert.equal(config.preview_urls, false)
  assert.deepEqual(config.assets, { directory: './dist', not_found_handling: 'single-page-application' })
  const workflow = readFileSync(new URL('../../.github/workflows/demo.yml', import.meta.url), 'utf8')
  assert.equal(workflow.split('on:\n')[1].split('\n\n')[0], '  push:\n    branches: [main]')
})

test('every locale has a notice and local fixtures with unique detail links', () => {
  for (const locale of languages) {
    assert.ok(notice(locale).every(Boolean))
    const records = demoPosts(locale).flatMap(p => [p, ...p.replies ?? []])
    assert.equal(new Set(records.map(p => p.xPostId)).size, records.length)
    for (const p of records) {
      assert.ok(p.explanation && p.text && p.scoreReason)
      for (const file of [p.avatarUrl, ...p.media.map(m => m.url), ...Object.values(p.video ?? {})]) {
        assert.match(file, /^\/[\w./-]+$/)
        assert.ok(statSync(join(dist, file)).isFile())
      }
    }
  }
})

test('filters compose, searches include translated text, session edits leave originals intact', () => {
  const posts = demoPosts('zh')
  assert.equal(visiblePosts(posts, initial).length, 8)
  const query = posts[1].translation
  assert.ok(query)
  assert.deepEqual(visiblePosts(posts, { ...allPosts, query }), [posts[1]])
  assert.equal(visiblePosts(posts, { ...allPosts, saved: 'later', media: 'video' }).length, 1)
  assert.equal(visiblePosts(posts, { ...initial, category: '设计', media: 'images' }).length, 2)
  const sorted = visiblePosts(posts, { ...allPosts, min: 8, sort: 'score' })
  assert.ok(sorted.every((p,i) => p.qualityScore >= 8 && (!i || p.qualityScore <= sorted[i-1].qualityScore)))
  const edit = withEdits(posts[1], { '2': { unread: false, bookmark: null } })
  assert.ok(!edit.favorite && !edit.unread)
  assert.ok(posts[1].unread && posts[1].favorite)
})
