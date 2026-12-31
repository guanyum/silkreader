import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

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
    if (env.SERVER_HOST !== '127.0.0.1' || env.SILK_LAUNCHER !== '1' ||
      Object.keys(env).some(key => /^(COLLECTOR_|X_CLIENT_|SILK_.*_ENV_FILE)/.test(key))) process.exit(2)
    appendFileSync(env.SILK_READER_DB_PATH, 'open;')
    process.on('message', message => {
      appendFileSync(env.SILK_READER_DB_PATH + '.ipc', JSON.stringify(message) + '\n')
    })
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
  for (const name of ['reader-search-worker', 'reader-search-backfill', 'run-metrics-worker', 'timeline-summary-worker', 'chatgpt-auth']) {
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

async function withServer({ home, app, env }, extra, check) {
  const p = await port()
  const url = 'http://127.0.0.1:' + p
  const child = spawn(join(app, 'start.sh'), [], {
    cwd: home,
    env: { ...env, SERVER_PORT: String(p), SILK_SERVER_URL: url, ...extra },
    timeout: 15000,
  })
  const closed = once(child, 'close')
  const output = { stdout: '', stderr: '' }
  for (const stream of ['stdout', 'stderr']) child[stream].on('data', chunk => { output[stream] += chunk })
  async function until(predicate) {
    const deadline = Date.now() + 8000
    while (!predicate()) {
      if (child.exitCode !== null || child.signalCode || Date.now() > deadline)
        assert.fail('Launcher stopped or timed out: ' + output.stdout + output.stderr)
      await delay(25)
    }
  }
  try {
    await until(() => output.stdout.includes('Silk Reader 已就绪 ' + url))
    if (check) await check(until, output)
    const response = await fetch(url + '/api/health', { redirect: 'error', signal: AbortSignal.timeout(2000) })
    assert.deepEqual(await response.json(), { ok: true })
  } finally {
    child.kill('SIGTERM')
    const [code] = await closed
    assert.equal(code, 0, output.stderr)
  }
  return output
}

const xToken = 'mock-x-token-only-for-local-launcher'
const youtube = {
  COLLECTOR_YOUTUBE_API_TOKEN: 'mock-youtube-token-only-for-local-launcher',
  COLLECTOR_YOUTUBE_API_KEY: 'mock-youtube-key',
}

function installYoutube({ put, data }, onStart = '') {
  put('collector-youtube-api/service.mjs', `
    import { appendFileSync, readFileSync } from 'node:fs'
    if (import.meta.main) {
      const env = process.env
      if (env.COLLECTOR_X_API_TOKEN || env.COLLECTOR_XYZ_TOKEN || env.X_CLIENT_SECRET ||
          env.COLLECTOR_YOUTUBE_API_TOKEN !== '${youtube.COLLECTOR_YOUTUBE_API_TOKEN}' ||
          env.COLLECTOR_YOUTUBE_API_KEY !== '${youtube.COLLECTOR_YOUTUBE_API_KEY}') process.exit(2)
      const log = env.STATE_DIRECTORY + '/starts'
      process.on('SIGTERM', () => {
        appendFileSync(log, 'stop\\n')
        process.exit(0)
      })
      appendFileSync(log, Date.now() + '\\n')
      ${onStart}
      setInterval(() => {}, 1000)
    }
  `)
  const path = join(data, 'youtube-api/starts')
  return () => existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : []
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
  for (const key of ['SILK_READER_DB_PATH', 'SILK_READER_MEDIA_CACHE_PATH', 'SILK_CHATGPT_AUTH_FILE']) {
    const result = run({ [key]: bad })
    assert.equal(result.status, 1)
    assert.match(result.stderr, new RegExp(key))
    assert.equal(existsSync(db), false)
  }
  for (const file of ['server/dist/web/index.html', 'server/dist/reader-search-worker.mjs']) {
    rmSync(join(app, file))
    const result = run()
    assert.equal(result.status, 1)
    assert.match(result.stderr, /构建产物或运行依赖/)
    assert.equal(existsSync(db), false)
    put(file, '{}')
  }
})

test('start skips insecure or misdirected credentials without printing their contents', async (t) => {
  const f = fixture(t)
  const { app, put, data } = f
  const secret = 'test-only-secret-that-must-never-be-logged'
  put('private.env', 'SILK_SERVER_URL=https://example.org\nCOLLECTOR_X_API_TOKEN=' + secret)
  put('shared.env', 'SILK_SERVER_URL=http://127.0.0.1:3000\nCOLLECTOR_X_API_TOKEN=' + secret, 0o644)
  for (const name of ['private.env', 'shared.env', 'missing.env']) {
    const result = await withServer(f, { SILK_X_API_ENV_FILE: join(app, name), COLLECTOR_X_API_TOKEN: xToken })
    assert.match(result.stderr, /X API 配置无效/)
    assert.match(result.stderr, /已跳过/)
    assert.equal((result.stdout + result.stderr).includes(secret), false)
    assert.ok(!existsSync(join(data, 'x-api/collector.log')))
  }
})

test('a changed port skips only the mismatched collector and explains how to recover', async t => {
  const f = fixture(t)
  const { data } = f
  const token = 'only-for-testing-collector-configuration'
  const bytes = 'SILK_SERVER_URL=http://127.0.0.1:3000\nCOLLECTOR_XYZ_TOKEN=' + token
  mkdirSync(data, { recursive: true })
  const path = join(data, 'xyz.env')
  writeFileSync(path, bytes, { mode: 0o600 })
  const result = await withServer(f, { COLLECTOR_X_API_TOKEN: xToken })
  assert.match(result.stderr, /恢复原端口.*保留令牌.*SILK_SERVER_URL/)
  assert.ok(result.stderr.includes(result.stdout.match(/http:\/\/127\.0\.0\.1:\d+/)[0]))
  assert.doesNotMatch(result.stderr, /重新下载/)
  assert.ok(!(result.stdout + result.stderr).includes(token))
  assert.equal(readFileSync(path, 'utf8'), bytes)
  assert.equal(readFileSync(join(data, 'x-api/collector.log'), 'utf8'), 'start;stop;')
})

test('a podcast instance can start without a browser even with a stale executable path', async t => {
  const f = fixture(t)
  const marker = join(f.data, 'xyz/started')
  f.put('collector-xyz/account.mjs', "export const accountFile = dir => dir + '/account.json'")
  f.put('collector-xyz/service.mjs', `
    import { writeFileSync } from 'node:fs'
    if (import.meta.main) {
      const env = process.env
      if (!env.COLLECTOR_XYZ_TOKEN || env.COLLECTOR_XYZ_CHROMIUM_PATH) process.exit(2)
      writeFileSync(env.COLLECTOR_XYZ_STATE_DIR + '/started', 'ready')
      setInterval(() => {}, 1000)
    }
  `)
  const result = await withServer(f, {
    COLLECTOR_XYZ_TOKEN: 'mock-podcast-token-for-the-instance',
    COLLECTOR_XYZ_CHROMIUM_PATH: join(f.app, 'removed-browser'),
  }, until => until(() => existsSync(marker)))
  assert.match(result.stdout, /已启动 小宇宙/)
  assert.doesNotMatch(result.stderr, /配置无效|已跳过/)
})

test('preflight checks only the current podcast instance session path', async t => {
  const f = fixture(t)
  const { app, put } = f
  const token = 'mock-podcast-token-for-the-instance'
  put('collector-xyz/service.mjs')
  put('collector-xyz/account.mjs', `
    export function accountFile(dir, token) {
      if (token !== '${token}') throw Error('unexpected token')
      return dir + '/accounts/instance/account.json'
    }
  `)
  const state = join(app, 'custom')
  // A directory at the session path cannot be used as a regular file.
  mkdirSync(join(state, 'accounts/instance/account.json'), { recursive: true })
  const result = await withServer(f, { COLLECTOR_XYZ_STATE_DIR: state, COLLECTOR_XYZ_TOKEN: token })
  assert.match(result.stderr, /小宇宙.*需要普通文件/)
  assert.match(result.stderr, /已跳过/)
  assert.ok(!result.stderr.includes(token))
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

test('each additional collector checks its own credentials without stopping X', async t => {
  const f = fixture(t)
  const { put, app, data } = f
  const secret = 'temporary-credential'.repeat(2)
  put('xyz.env', 'COLLECTOR_XYZ_TOKEN=' + secret, 0o644)
  const result = await withServer(f, {
    SILK_XYZ_ENV_FILE: join(app, 'xyz.env'),
    COLLECTOR_YOUTUBE_API_TOKEN: secret,
    COLLECTOR_X_API_TOKEN: xToken,
  })
  assert.match(result.stderr, /YouTube.*COLLECTOR_YOUTUBE_API_KEY/)
  assert.match(result.stderr, /小宇宙.*0600/)
  assert.ok(!(result.stdout + result.stderr).includes(secret))
  assert.equal(readFileSync(join(data, 'x-api/collector.log'), 'utf8'), 'start;stop;')
})

test('a duplicate instance token skips both conflicting platforms', async t => {
  const f = fixture(t)
  const starts = installYoutube(f)
  const shared = youtube.COLLECTOR_YOUTUBE_API_TOKEN
  const result = await withServer(f, { ...youtube, COLLECTOR_X_API_TOKEN: shared })
  assert.match(result.stderr, /各自的令牌/)
  assert.match(result.stderr, /X API/)
  assert.match(result.stderr, /YouTube/)
  assert.ok(!(result.stdout + result.stderr).includes(shared))
  assert.ok(!existsSync(join(f.data, 'x-api/collector.log')))
  assert.deepEqual(starts(), [])
})

test('missing X dependencies and inaccessible state only affect a configured X instance', async t => {
  const f = fixture(t)
  f.put('file')
  const bad = { X_API_DATA_DIR: join(f.app, 'file', 'child') }
  const settings = { COLLECTOR_X_API_TOKEN: xToken }
  const broken = await withServer(f, { ...bad, ...settings })
  assert.match(broken.stderr, /X API 配置无效/)
  assert.match(broken.stderr, /已跳过/)
  rmSync(join(f.app, 'collector-x-api/node_modules/ws/package.json'))
  const missing = await withServer(f, settings)
  assert.match(missing.stderr, /X API 配置无效/)
  assert.match(missing.stderr, /已跳过/)
  rmSync(join(f.app, 'collector-x-api/service.mjs'))
  const unused = await withServer(f, bad)
  assert.doesNotMatch(unused.stderr, /X API|已跳过/)
  assert.ok(!existsSync(join(f.data, 'x-api/collector.log')))
})

test('a throwing X service cannot leak credentials or prevent YouTube from running', async t => {
  const f = fixture(t)
  const starts = installYoutube(f)
  f.put('collector-x-api/service.mjs', 'export function service(options) { throw Error(options.COLLECTOR_X_API_TOKEN) }')
  const result = await withServer(f, { ...youtube, COLLECTOR_X_API_TOKEN: xToken }, async until => {
    await until(() => starts().length > 0)
  })
  assert.match(result.stderr, /X API.*已跳过/)
  assert.match(result.stdout, /已启动 YouTube/)
  assert.doesNotMatch(result.stdout, /X API/)
  assert.ok(!(result.stdout + result.stderr).includes(xToken))
  assert.equal(starts().length, 2)
  assert.equal(starts().at(-1), 'stop')
})

test('unexpected clean exit and signal restart only the affected collector with increasing delay', async t => {
  const f = fixture(t)
  const starts = installYoutube(f, `
    appendFileSync(log + '.runs', env.SILK_COLLECTOR_RUN + '\\n')
    const count = readFileSync(log, 'utf8').trim().split('\\n').length
    if (count === 1) process.exit(0)
    if (count === 2) process.kill(process.pid, 'SIGKILL')
  `)
  const runs = join(f.data, 'youtube-api/starts.runs')
  const result = await withServer(f, { ...youtube, COLLECTOR_X_API_TOKEN: xToken }, async until => {
    await until(() => existsSync(runs) && readFileSync(runs, 'utf8').trim().split('\n').length >= 3)
  })
  assert.deepEqual([...result.stderr.matchAll(/(\d+) 秒后自动重启/g)].map(m => m[1]), ['1', '2'])
  const ids = readFileSync(runs, 'utf8').trim().split('\n')
  assert.equal(new Set(ids).size, 3)
  const messages = readFileSync(f.db + '.ipc', 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(messages, ['start', 'stop', 'start', 'stop', 'start'].map((action, i) => ({
    type: 'silk-collector-' + action, kind: 'youtube-api', run: ids[Math.floor(i / 2)],
  })))
  const [first, second, third, last] = starts()
  assert.ok(second - first >= 950 && third - second >= 1950, starts().join(','))
  assert.equal(last, 'stop')
  assert.equal(starts().length, 4)
  assert.equal(readFileSync(join(f.data, 'x-api/collector.log'), 'utf8'), 'start;stop;')
  assert.equal(readFileSync(f.db, 'utf8'), 'open;stop;')
  for (const secret of Object.values(youtube)) assert.ok(!(result.stdout + result.stderr).includes(secret))
})

test('stopping during backoff cancels the pending restart after a failed collector exit', async t => {
  const f = fixture(t)
  const starts = installYoutube(f, 'process.exit(3)')
  await withServer(f, youtube, async (until, output) => {
    await until(() => starts().length > 0 && /YouTube.*1 秒后自动重启/.test(output.stderr))
  })
  assert.equal(starts().length, 1)
  assert.equal(readFileSync(f.db, 'utf8'), 'open;stop;')
})
