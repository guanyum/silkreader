import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'silk launcher '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const app = join(home, 'release')
  const data = join(home, '.local/share/silkreader')
  const db = join(data, 'silk-reader.sqlite')
  const env = { PATH: dirname(process.execPath) + ':/usr/bin:/bin', HOME: home }
  const run = (extra) => spawnSync(join(app, 'start.sh'), [], {
    cwd: home, env: { ...env, ...extra }, encoding: 'utf8', timeout: 8000,
  })
  function put(name, content = '', mode = 0o600) {
    const path = join(app, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, { mode })
    chmodSync(path, mode)
  }
  put('server/dist/server.mjs', String.raw`
    import { createServer } from 'node:http'
    import { appendFileSync } from 'node:fs'
    const env = process.env
    if (env.SERVER_HOST !== '127.0.0.1' || env.SILK_LAUNCHER !== '1' || env.COLLECTOR_X_API_TOKEN) process.exit(2)
    appendFileSync(env.SILK_READER_DB_PATH, 'open;')
    const http = createServer((req, res) => {
      const ok = req.url === '/api/health' && !env.FAIL_HEALTH
      res.end(JSON.stringify({ ok }))
    })
    http.listen(Number(env.SERVER_PORT), env.SERVER_HOST, () => process.send({ type: 'silk-listening' }))
    process.on('SIGTERM', () => {
      appendFileSync(env.SILK_READER_DB_PATH, 'stop;')
      http.close(() => process.exit(0))
    })
  `)
  for (const name of ['reader-search-worker', 'run-metrics-worker', 'timeline-summary-worker', 'chatgpt-auth']) {
    put('server/dist/' + name + '.mjs')
  }
  put('server/dist/web/index.html', '<html></html>')
  put('collector-x-api/node_modules/ws/package.json', '{}')
  put('collector-x-api/service.mjs', String.raw`
    import { appendFileSync } from 'node:fs'
    export function service(options) {
      const log = options.X_API_DATA_DIR + '/collector.log'
      if (!options.COLLECTOR_X_API_TOKEN || options.NODE_OPTIONS) throw Error()
      appendFileSync(log, 'start;')
      return () => appendFileSync(log, 'stop;')
    }
  `)
  for (const name of ['start.sh', 'start.mjs']) {
    copyFileSync(new URL('../' + name, import.meta.url), join(app, name))
  }
  return { home, app, data, db, env, put, run }
}

async function port() {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const number = probe.address().port
  probe.close()
  await once(probe, 'close')
  return number
}

test('start refuses missing or unsupported Node and unavailable SQLite before opening SQLite on disk', (t) => {
  const { run, put, app, db } = fixture(t)
  put('bin/node', '#!/bin/sh\necho 22.16.0\n', 0o755)
  for (const [extra, reason] of [
    [{ PATH: '/nonexistent' }, /未找到 Node.js/],
    [{ PATH: join(app, 'bin') }, /22\.16\.0/],
    [{ NODE_OPTIONS: '--no-experimental-sqlite' }, /node:sqlite/],
  ]) {
    const result = run(extra)
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, reason)
    assert.equal(existsSync(db), false)
  }
})

test('start checks the actual data and credential paths and rejects incomplete releases without opening the database', (t) => {
  const { run, put, app, db } = fixture(t)
  put('file')
  const bad = join(app, 'file', 'child')
  for (const key of ['SILK_READER_DB_PATH', 'X_API_DATA_DIR', 'SILK_CHATGPT_AUTH_FILE']) {
    const result = run({ [key]: bad })
    assert.equal(result.status, 1)
    assert.match(result.stderr, new RegExp(key))
    assert.equal(existsSync(db), false)
  }
  for (const file of ['collector-x-api/node_modules/ws/package.json', 'server/dist/reader-search-worker.mjs']) {
    rmSync(join(app, file))
    const result = run()
    assert.equal(result.status, 1)
    assert.match(result.stderr, /构建产物或运行依赖/)
    assert.equal(existsSync(db), false)
    put(file, '{}')
  }
})

test('start rejects insecure or misdirected credentials without printing their contents', (t) => {
  const { run, app, put, db } = fixture(t)
  const secret = 'test-only-secret-that-must-never-be-logged'
  put('private.env', 'SILK_SERVER_URL=https://example.org\nCOLLECTOR_X_API_TOKEN=' + secret)
  put('shared.env', 'SILK_SERVER_URL=http://127.0.0.1:3000\nCOLLECTOR_X_API_TOKEN=' + secret, 0o644)
  for (const name of ['private.env', 'shared.env', 'missing.env']) {
    const result = run({ SILK_X_API_ENV_FILE: join(app, name) })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /X API 配置/)
    assert.equal((result.stdout + result.stderr).includes(secret), false)
    assert.equal(existsSync(db), false)
  }
})

test('a changed port explains how to keep the token and recover without opening the database', t => {
  const { run, db, data } = fixture(t)
  const token = 'only-for-testing-collector-configuration'
  const bytes = 'SILK_SERVER_URL=http://127.0.0.1:3000\nCOLLECTOR_XYZ_TOKEN=' + token
  mkdirSync(data, { recursive: true })
  const path = join(data, 'xyz.env')
  writeFileSync(path, bytes, { mode: 0o600 })
  const result = run({ SERVER_PORT: '3100' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /恢复原端口.*保留令牌.*SILK_SERVER_URL.*http:\/\/127\.0\.0\.1:3100/)
  assert.doesNotMatch(result.stderr, /重新下载/)
  assert.ok(!(result.stdout + result.stderr).includes(token))
  assert.equal(readFileSync(path, 'utf8'), bytes)
  assert.ok(!existsSync(db))
})

test('preflight checks only the current podcast instance session path', t => {
  const { app, run, db, put } = fixture(t)
  const token = 'mock-podcast-token-for-the-instance'
  put('collector-xyz/service.mjs')
  put('collector-xyz/account.mjs', `
    export function accountFile(dir, token) {
      if (token !== '${token}') throw Error('unexpected token')
      return dir + '/accounts/instance/account.json'
    }
  `)
  put('collector-xyz/node_modules/playwright-core/package.json', '{}')
  const state = join(app, 'custom')
  // A directory at the session path cannot be used as a regular file.
  mkdirSync(join(state, 'accounts/instance/account.json'), { recursive: true })
  const result = run({ COLLECTOR_XYZ_STATE_DIR: state, COLLECTOR_XYZ_TOKEN: token, SILK_SERVER_URL: 'http://127.0.0.1:3000' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /小宇宙.*需要普通文件/)
  assert.ok(!existsSync(db))
})

test('installation examples honor the chosen directory and preserve existing files and symlinks', t => {
  const { env, home, data } = fixture(t)
  const downloads = join(home, 'Downloads')
  mkdirSync(downloads)
  for (const [guide, kind] of [['README.md', 'youtube-api'], ['INSTALL.md', 'x-api']]) {
    const body = readFileSync(new URL('../' + guide, import.meta.url), 'utf8')
    const script = [...body.matchAll(/`{3}sh\n([\s\S]*?)\n`{3}/g)]
      .map(match => match[1]).find(cmd => cmd.includes('SILK_DATA_DIR'))
    assert.ok(script, guide)
    const source = join(downloads, 'silk-' + kind + '-4.env')
    const install = extra => spawnSync('/bin/sh', ['-c', script], { env: { ...env, ...extra }, cwd: home, encoding: 'utf8' })
    const custom = join(home, 'chosen data')
    const target = join(custom, kind + '.env')
    const settings = { SILK_DATA_DIR: custom }
    const original = join(data, kind + '.env')
    assert.notEqual(install(settings).status, 0)
    assert.ok(!existsSync(target))
    writeFileSync(source, 'first')
    assert.equal(install(settings).status, 0)
    assert.ok(!existsSync(original))
    assert.equal(statSync(target).mode & 0o777, 0o600)
    writeFileSync(source, 'different')
    const repeated = install(settings)
    assert.notEqual(repeated.status, 0)
    assert.match(repeated.stderr, /EEXIST/)
    assert.equal(readFileSync(target, 'utf8'), 'first')
    assert.equal(install().status, 0)
    assert.equal(readFileSync(original, 'utf8'), 'different')
    rmSync(original)
    symlinkSync(target, original)
    assert.notEqual(install().status, 0)
    assert.equal(readFileSync(target, 'utf8'), 'first')
  }
})

test('start never announces a failed health check or launches a collector for an unhealthy server', async (t) => {
  const { run, db, data } = fixture(t)
  const p = await port()
  const result = run({
    SERVER_PORT: p, FAIL_HEALTH: '1', SILK_SERVER_URL: 'http://127.0.0.1:' + p,
    COLLECTOR_X_API_TOKEN: 'test-only-collector-instance',
  })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /健康检查失败/)
  assert.doesNotMatch(result.stdout, /已就绪/)
  assert.equal(readFileSync(db, 'utf8'), 'open;stop;')
  assert.equal(existsSync(join(data, 'x-api/collector.log')), false)
})

test('start needs no npm, honors loopback, preserves data, and starts the configured collector on restart', async (t) => {
  const { app, home, data, env, db } = fixture(t)
  const p = await port()
  const url = 'http://127.0.0.1:' + p
  const marker = join(data, 'x-api/collector.log')
  for (const configured of [false, true]) {
    if (configured) {
      writeFileSync(join(data, 'x-api.env'), 'SILK_SERVER_URL=' + url + '\nCOLLECTOR_X_API_TOKEN=test-only-collector-instance\nNODE_OPTIONS=ignored\n', { mode: 0o600 })
    }
    const child = spawn(join(app, 'start.sh'), [], {
      cwd: home, env: { ...env, SERVER_PORT: String(p), SERVER_HOST: '0.0.0.0' }, timeout: 8000,
    })
    let stdout = ''
    let stderr = ''
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      if (stdout.includes(url)) child.kill('SIGTERM')
    })
    const [code] = await once(child, 'close')
    assert.equal(code, 0, stderr)
    assert.ok(stdout.includes(url))
    assert.equal(existsSync(marker), configured)
    assert.equal(readdirSync(data, { recursive: true }).some((name) => name.includes('.silk-check-')), false)
  }
  assert.equal(readFileSync(db, 'utf8'), 'open;stop;open;stop;')
  assert.equal(readFileSync(marker, 'utf8'), 'start;stop;')
})

test('each additional collector checks its own credentials before opening the database', t => {
  const { run, db, put, app } = fixture(t)
  const secret = 'temporary-credential'.repeat(2)
  const url = 'SILK_SERVER_URL=http://127.0.0.1:3000\n'
  put('youtube.env', url + 'COLLECTOR_YOUTUBE_API_TOKEN=' + secret)
  put('xyz.env', url + 'COLLECTOR_XYZ_TOKEN=' + secret, 0o644)
  for (const [settings, reason] of [
    [{ SILK_YOUTUBE_API_ENV_FILE: join(app, 'youtube.env') }, /COLLECTOR_YOUTUBE_API_KEY/],
    [{ SILK_XYZ_ENV_FILE: join(app, 'xyz.env') }, /0600/],
    [{ SILK_SERVER_URL: 'http://127.0.0.1:3000', COLLECTOR_XYZ_TOKEN: secret, COLLECTOR_X_API_TOKEN: secret }, /各自的令牌/],
  ]) {
    const result = run(settings)
    assert.equal(result.status, 1)
    assert.match(result.stderr, reason)
    assert(!result.stderr.includes(secret))
    assert(!existsSync(db))
  }
})
