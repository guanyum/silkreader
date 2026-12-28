import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

if (process.env.SILK_TEST_BUILD === '1') {
  test('reader trace traffic is compiled out unless explicitly enabled', () => {
    const assets = join(import.meta.dirname, '../dist/web/assets')
    const chunks = readdirSync(assets).filter(name => name.endsWith('.js'))
    assert.ok(chunks.length)
    const scripts = chunks.map(name => readFileSync(join(assets, name), 'utf8'))
    const enabled = process.env.SILK_READER_TRACE === '1'
    for (const marker of ['/__reader_trace', 'X-Silk-Page-Id']) {
      assert.equal(scripts.some(js => js.includes(marker)), enabled, marker)
    }
    assert.ok(scripts.some(js => js.includes('x-silk-request')))
  })
}
