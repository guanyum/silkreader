import { fork, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { parseEnv } from 'node:util'

const root = import.meta.dirname
const env = process.env
const data = resolve(env.SILK_DATA_DIR || join(homedir(), '.local/share/silkreader'))
const db = resolve(env.SILK_READER_DB_PATH || join(data, 'silk-reader.sqlite'))
const cache = resolve(env.SILK_READER_MEDIA_CACHE_PATH || join(dirname(db), 'media-cache'))
const mountedKey = env.SILK_MODEL_KEY_FILE?.trim()
const auth = resolve(env.SILK_CHATGPT_AUTH_FILE || join(data, 'chatgpt/session.json'))
const collectorData = resolve(env.X_API_DATA_DIR || join(data, 'x-api'))
const kinds = [
  ['x-api', 'X API', 'SILK_X_API_ENV_FILE', 'COLLECTOR_X_API_TOKEN'],
  ['youtube-api', 'YouTube', 'SILK_YOUTUBE_API_ENV_FILE', 'COLLECTOR_YOUTUBE_API_TOKEN'],
  ['xyz', '小宇宙', 'SILK_XYZ_ENV_FILE', 'COLLECTOR_XYZ_TOKEN'],
]
const port = Number(env.SERVER_PORT || 3000)
const host = '127.0.0.1'
const url = 'http://' + host + ':' + port
const dist = join(root, 'server/dist')

class ConfigurationError extends Error {}

function existing(file) {
  try {
    return lstatSync(file)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

function writableDirectory(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  // Exercise the actual directory without creating or modifying a database.
  const probe = join(path, '.silk-check-' + randomUUID())
  writeFileSync(probe, '', { flag: 'wx', mode: 0o600 })
  unlinkSync(probe)
}

function writableFile(path) {
  writableDirectory(dirname(path))
  const info = existing(path)
  if (info) {
    if (!info.isFile()) throw new ConfigurationError('需要普通文件')
    accessSync(path, constants.R_OK | constants.W_OK)
  }
}

function collectorOptions([kind, label, configKey, tokenKey]) {
  const config = resolve(env[configKey] || join(data, kind + '.env'))
  const info = existing(config)
  if (!info && env[configKey]) throw new ConfigurationError('找不到指定的配置文件')
  if (info && (!info.isFile() || (info.mode & 0o077))) {
    throw new ConfigurationError('请使用普通文件，并将权限设为 0600')
  }
  let settings
  try {
    settings = info ? parseEnv(readFileSync(config, 'utf8')) : env
  } catch {
    throw new ConfigurationError('请检查配置文件格式和访问权限')
  }
  if (!info && !settings[tokenKey]) return
  const token = settings[tokenKey]
  if (!token || !/^[A-Za-z0-9._~-]+$/.test(token) || token.length < (kind === 'x-api' ? 24 : 32)) throw new ConfigurationError('缺少有效的实例令牌')
  if ((settings.SILK_SERVER_URL || '').replace(/\/+$/, '') !== url) {
    throw new ConfigurationError('实例地址与当前 Server 不一致。请恢复原端口，或核对同机实例后保留令牌，将 SILK_SERVER_URL 改为 ' + url + ' 再重启')
  }
  // Never pass arbitrary keys from the downloaded file to a child process.
  const options = { SILK_SERVER_URL: url, [tokenKey]: token }
  if (kind === 'x-api') {
    options.X_API_DATA_DIR = collectorData
    options.X_CLIENT_ID = settings.X_CLIENT_ID
    options.X_CLIENT_SECRET = settings.X_CLIENT_SECRET
  } else if (kind === 'youtube-api') {
    if (!settings.COLLECTOR_YOUTUBE_API_KEY?.trim()) throw new ConfigurationError('请填写 COLLECTOR_YOUTUBE_API_KEY')
    options.COLLECTOR_YOUTUBE_API_KEY = settings.COLLECTOR_YOUTUBE_API_KEY
    const encoded = settings.COLLECTOR_YOUTUBE_API_OAUTH_BASE64
    if (encoded) {
      try {
        const auth = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
        if (!['client_id', 'client_secret', 'refresh_token'].every(k => typeof auth[k] === 'string' && auth[k].trim())) throw new ConfigurationError()
      } catch { throw new ConfigurationError('账号授权格式错误，请按 YOUTUBE.md 重新配置') }
      options.COLLECTOR_YOUTUBE_API_OAUTH_BASE64 = encoded
    }
    options.STATE_DIRECTORY = resolve(env.SILK_YOUTUBE_DATA_DIR || join(data, kind))
    writableFile(join(options.STATE_DIRECTORY, 'youtube.sqlite'))
  } else {
    options.COLLECTOR_XYZ_STATE_DIR = resolve(env.COLLECTOR_XYZ_STATE_DIR || join(data, kind))
    const browser = settings.COLLECTOR_XYZ_CHROMIUM_PATH
    if (browser) {
      if (!isAbsolute(browser)) throw new ConfigurationError('请填写 Chromium 的绝对路径')
      accessSync(browser, constants.X_OK)
      options.COLLECTOR_XYZ_CHROMIUM_PATH = browser
    }
  }
  return { kind, label, options, configKey, tokenKey }
}

async function preflight() {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw Error('SERVER_PORT 无效，请填写 1 至 65535 之间的端口号。')
  }
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const probe = new DatabaseSync(':memory:')
    try {
      probe.exec('CREATE TABLE probe (n INTEGER); INSERT INTO probe VALUES (1)')
      if (probe.prepare('SELECT n FROM probe').get()?.n !== 1) throw Error()
    } finally {
      probe.close()
    }
  } catch {
    throw Error('Node.js ' + process.versions.node + ' 未通过内存 SQLite 读写检查，请使用启用 node:sqlite 的 Node.js 24.x。')
  }

  try {
    // Server dependencies are bundled by Vite. Its static imports are also
    // linked by Node before the module opens SQLite.
    for (const name of ['server', 'reader-search-worker', 'run-metrics-worker', 'timeline-summary-worker', 'chatgpt-auth']) {
      accessSync(join(dist, name + '.mjs'), constants.R_OK)
    }
    accessSync(join(dist, 'web/index.html'), constants.R_OK)
  } catch (error) {
    throw Error('构建产物或运行依赖不完整（' + (error.code || '应用入口无效') + '），请重新解压完整分发包，源码用户请按 INSTALL.md 构建。')
  }

  const directories = [
    ['SILK_READER_DB_PATH', () => writableFile(db)],
    ['SILK_READER_MEDIA_CACHE_PATH', () => writableDirectory(cache)],
    ['SILK_CHATGPT_AUTH_FILE', () => writableFile(auth)],
    ['SILK_MODEL_KEY_FILE', () => mountedKey
      ? accessSync(mountedKey, constants.R_OK)
      : writableDirectory(join(homedir(), '.config/silk-reader'))],
  ]
  for (const [name, check] of directories) {
    try {
      check()
    } catch (error) {
      throw Error(name + ' 读写检查失败（' + (error.code || '文件类型无效') + '），请核对路径和权限。')
    }
  }
  // Validate tokens together before loading optional modules. Do not pick
  // a winner when the same credential has been assigned to two platforms.
  const candidates = []
  const tokens = new Set()
  const conflicts = new Set()
  function skip(kind, label, configKey, error) {
    const reason = error instanceof ConfigurationError ? error.message : '请检查平台依赖和文件权限'
    console.error(label + ' 配置无效（' + reason + '），已跳过。请检查 ' + configKey + ' 或 ' + kind + '.env，修正后重启 ./start.sh。')
  }
  for (const spec of kinds) {
    const [kind, label, configKey, tokenKey] = spec
    try {
      const collector = collectorOptions(spec)
      if (!collector) continue
      const token = collector.options[tokenKey]
      if (tokens.has(token)) conflicts.add(token)
      tokens.add(token)
      candidates.push(collector)
    } catch (error) {
      skip(kind, label, configKey, error)
    }
  }
  const configured = []
  for (const collector of candidates) {
    const { kind, label, options, configKey, tokenKey } = collector
    try {
      if (conflicts.has(options[tokenKey])) throw new ConfigurationError('不同实例必须使用各自的令牌')
      if (kind === 'x-api') {
        try { writableDirectory(collectorData) } catch { throw new ConfigurationError('X_API_DATA_DIR 读写检查失败') }
        accessSync(join(root, 'collector-x-api/node_modules/ws/package.json'), constants.R_OK)
        collector.service = (await import('./collector-x-api/service.mjs')).service
        if (typeof collector.service !== 'function') throw Error()
      } else {
        await import('./collector-' + kind + '/service.mjs')
        if (kind === 'xyz') {
          const { accountFile } = await import('./collector-xyz/account.mjs')
          writableFile(accountFile(options.COLLECTOR_XYZ_STATE_DIR, options[tokenKey]))
          accessSync(join(root, 'collector-xyz/node_modules/playwright-core/package.json'), constants.R_OK)
        }
      }
      configured.push(collector)
    } catch (error) {
      skip(kind, label, configKey, error)
    }
  }
  return configured
}

// A run ID is unique to this child. It is not a credential. The Server
// still authenticates each request with the instance's own bearer token.
function supervise(server, { kind, label, options }) {
  const cwd = join(root, 'collector-' + kind)
  let child, retry, stopped = false, delay = 1
  function notify(type, run) {
    if (server.connected) server.send({ type, kind, run }, () => {})
  }
  function start() {
    if (stopped || !server.connected) return
    const run = randomUUID()
    const started = performance.now()
    notify('silk-collector-start', run)
    function closed() {
      child = undefined
      if (stopped || !server.connected) return
      notify('silk-collector-stop', run)
      if (performance.now() - started >= 60000) delay = 1
      console.error(label + ' 采集器已退出，' + delay + ' 秒后自动重启。')
      retry = setTimeout(start, delay * 1000)
      delay = Math.min(delay * 2, 60)
    }
    try {
      child = spawn(process.execPath, [join(cwd, 'service.mjs')], {
        cwd, detached: true, stdio: ['ignore', 'inherit', 'inherit'],
        env: { PATH: env.PATH, HOME: homedir(), LANG: env.LANG, TMPDIR: env.TMPDIR, ...options, SILK_COLLECTOR_RUN: run },
      })
    } catch {
      closed()
      return
    }
    // Failed spawns emit both error and close. Only close schedules a retry.
    child.once('error', () => console.error(label + ' 采集器进程错误，请检查安装。'))
    child.once('close', closed)
  }
  start()
  return () => {
    stopped = true
    clearTimeout(retry)
    const current = child
    if (!current?.pid || current.exitCode !== null || current.signalCode !== null) return
    current.kill('SIGTERM')
    const timeout = setTimeout(() => current.kill('SIGKILL'), 8000)
    timeout.unref()
    current.once('exit', () => clearTimeout(timeout))
  }
}

async function launch() {
  const configured = await preflight()
  const serverEnv = {
    ...env,
    SERVER_HOST: host,
    SERVER_PORT: String(port),
    SILK_LAUNCHER: '1',
    SILK_READER_DB_PATH: db,
    SILK_READER_MEDIA_CACHE_PATH: cache,
    SILK_MODEL_KEY_FILE: mountedKey ? resolve(mountedKey) : '',
    SILK_CHATGPT_AUTH_FILE: auth,
  }
  for (const key of Object.keys(serverEnv)) {
    if (/^(?:COLLECTOR_|YOUTUBE_|PODCAST_|X_CLIENT_|SILK_(?:X_API|YOUTUBE_API|XYZ)_ENV_FILE)/.test(key)) delete serverEnv[key]
  }
  const server = fork(join(dist, 'server.mjs'), [], { env: serverEnv, cwd: join(root, 'server'), detached: true })
  let stopping = false
  const stops = []
  const timer = setTimeout(() => stop('启动超时，请检查 Server 日志和数据库状态。'), 60000)
  function stop(message) {
    if (stopping) return
    stopping = true
    clearTimeout(timer)
    if (message) {
      console.error(message)
      process.exitCode = 1
    }
    for (const release of stops) release()
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM')
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop())
  server.once('error', () => stop('无法运行 Server，请检查 Node.js 和程序目录。'))
  server.once('exit', () => stop('Server 已退出，请检查端口占用和数据库权限。'))
  server.once('message', async (message) => {
    if (message?.type !== 'silk-listening' || stopping) return
    try {
      const response = await fetch(url + '/api/health', { signal: AbortSignal.timeout(5000), redirect: 'error' })
      if (!response.ok || (await response.json()).ok !== true) throw Error()
    } catch {
      return stop('Server 健康检查失败，请查看启动日志。')
    }
    if (stopping) return
    clearTimeout(timer)
    const started = []
    for (const collector of configured) {
      const { kind, label, options, service } = collector
      try {
        stops.push(kind === 'x-api' ? service(options) : supervise(server, collector))
        started.push(label)
      } catch {
        console.error(label + ' 采集器启动失败，已跳过。请检查实例配置后重启 ./start.sh。')
      }
    }
    console.log('Silk Reader 已就绪 ' + url)
    console.log(started.length
      ? '已启动 ' + started.join('、') + '，请在设置中确认连接状态。'
      : '请在设置中选择 X API、YouTube 或小宇宙，按 INSTALL.md 保存配置后重启。')
  })
}

launch().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
