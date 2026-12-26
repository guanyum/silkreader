import WebSocket from 'ws'
import { randomUUID, createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { credentials } from './auth.mjs'
import { client } from './x.mjs'
import { searchCapture } from './article.mjs'

export function service(env = process.env, transport = fetch) {
  const token = env.COLLECTOR_X_API_TOKEN
  const base = (env.SILK_SERVER_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '')
  if (!token || token.length < 24 || !/^https?:\/\//.test(base))
    throw Error('请配置 SILK_SERVER_URL 与独立采集令牌')
  const owner = randomUUID()
  const headers = {
    authorization: 'Bearer ' + token,
    'x-collector-owner': owner,
    'x-silk-collector-kind': 'x-api',
  }
  let socket,
    stopped = false,
    reconnect
  async function connect() {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/api/v1/collector/control', {
      headers,
      handshakeTimeout: 15000,
    })
    socket = ws
    const send = (data) => {
      if (ws.readyState === 1) ws.send(JSON.stringify(data))
    }
    let lease,
      cred,
      api,
      running = false,
      retryAfter = 0,
      timer,
      last = Date.now(),
      flush,
      wake
    const batch = new Map()
    const active = new Set()
    function status(data) {
      send({ type: 'api.status', ...data, authorHistoryV1: true, articleRefreshV1: true })
    }
    async function write(payload) {
      if (ws.readyState !== 1) throw Error('连接已断开')
      const response = await fetch(base + '/api/v1/collector', {
        headers: { ...headers, 'content-type': 'application/json', 'x-collector-lease': lease },
        method: 'POST',
        redirect: 'error',
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000),
      })
      if (!response.ok) throw Error('Server 拒绝采集结果 (' + response.status + ')')
      return response.json()
    }
    async function read(action, attempts = 3) {
      if (Date.now() < retryAfter) throw Error('等待 X API 恢复请求')
      for (let i = 0; i < attempts; i++) {
        try {
          return await action()
        } catch (e) {
          if (e.status === 401) cred.expired()
          if (e.status === 402) retryAfter = Math.max(retryAfter,Number(e.retryAt)||0,Date.now() + 60 * 60_000)
          if (e.status === 429) retryAfter = Math.max(retryAfter,e.retryAt > Date.now() ? e.retryAt : Date.now() + 15 * 60_000)
          if (e.status === 402 || e.status === 429)
            send({type:'api.limit',status:e.status,retryAt:retryAfter})
          if (i + 1 === attempts || (e.status && e.status < 500) || ws.readyState !== 1) throw e
          await new Promise((r) => setTimeout(r, 500 * (i + 1)))
        }
      }
    }
    async function scheduled() {
      if (running || !cred || cred.status().authStatus !== 'authorized' || Date.now() < retryAfter) return
      running = true
      try {
        await cred.access()
        const { sources } = await write({ action: 'apiPlan' })
        for (let source of sources) {
          try {
            while (source && ws.readyState === 1) {
              if (source.checkBeforeRead) {
                const check = await write({ action: 'apiCheck', sourceId: source.sourceId, runId: source.runId,
                  page: source.page, version: source.version })
                if (!check.allowed) return
              }
              const page = await read(() => api.page(source), 1)
              // Only retry previously deferred events after reading the live page.
              // A failure here must not replay the timeline or drop its results.
              if (source.pendingIds?.length) {
                try {
                  page.recovered = await read(() => api.recover(source.pendingIds), 1)
                  page.attemptedIds = source.pendingIds
                } catch (e) {
                  page.recoveryStatus = e.status
                  page.recoveryRetryAt = retryAfter
                  page.recoveryError = e.status ? e.message : '补查时网络请求失败'
                  if (e.status === 403 || e.status === 404) page.attemptedIds = source.pendingIds
                }
              }
              const result = await write({
                action: 'apiPage',
                runId: source.runId,
                sourceId: source.sourceId,
                version: source.version,
                page: source.page,
                ...page,
              })
              if (Date.now() < retryAfter || cred.status().authStatus !== 'authorized') return
              source = result.more
            }
          } catch (e) {
            if (source)
              await write({
                action: 'apiFailure',
                runId: source.runId,
                sourceId: source.sourceId,
                version: source.version,
                page: source.page,
                resetCursor: Boolean(source.cursor && e.status === 400),
                httpStatus: e.status || (cred.status().authStatus === 'reauth' ? 401 : 0),
                retryAfter,
                error: e instanceof TypeError || e.name === 'TimeoutError' ? 'X API 网络请求失败或超时' : e.message,
              })
            if (Date.now() < retryAfter || cred.status().authStatus !== 'authorized') return
          }
        }
      } catch {
        /* Committed pages are resumed by the next plan. */
      } finally {
        running = false
      }
    }
    async function lookupBatch() {
      const requests = [...batch.values()].slice(0, 100)
      for (const m of requests) batch.delete(m.xPostId)
      if (batch.size) flush = setTimeout(() => lookupBatch().catch(() => ws.close()), 80)
      let items = [],
        reason
      try {
        items = await read(() => api.lookup(requests.map((r) => r.xPostId)))
      } catch (e) {
        reason = e.message
      }
      for (const { xPostId, runId } of requests) {
        const observation = items.find((p) => p.xPostId === xPostId)
        if (!observation) {
          await write({
            action: 'failContextPost',
            xPostId,
            runId,
            error: reason || '未返回该帖，可能已删除或不可见',
          })
          continue
        }
        let threadReplies = []
        if (observation.replyCount) {
          try {
            threadReplies = await read(() => api.continuations(observation))
          } catch {
            /* An unavailable continuation must not discard a valid root. */
          }
        }
        await write({ action: 'ingestContextPost', xPostId, observation, threadReplies, runId })
      }
    }
    async function handle(m) {
      if (m.type === 'lease.granted') {
        lease = m.leaseToken
        const identity = createHash('sha256')
          .update(base + ':' + m.collectorInstanceId)
          .digest('hex')
        cred = await credentials({
          file: resolve(env.X_API_DATA_DIR || './data', identity + '.json'),
          clientId: env.X_CLIENT_ID,
          clientSecret: env.X_CLIENT_SECRET,
          instanceId: identity,
          allowAppSecret:
            base.startsWith('https://') || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname),
          transport,
          notify: status,
        })
        api = client(cred.access, (url, options) => {
          if (Date.now() < retryAfter) throw Error('等待 X API 恢复请求')
          return transport(url, options)
        })
        status(cred.status())
        timer = setInterval(() => {
          if (Date.now() - last > 28000) return ws.terminate()
          send({ type: 'heartbeat' })
          scheduled()
        }, 10000)
        wake = setTimeout(scheduled, 250)
        return
      }
      if (m.type === 'heartbeat.ack') {
        last = Date.now()
        return
      }
      if (!cred) return
      if (m.type === 'api.rpc') {
        try {
          const data = m.step === 'user' ? await read(() => api.user(m.handle)) : await cred.oauth(m)
          send({ type: 'api.reply', id: m.id, data })
        } catch (e) {
          send({ type: 'api.reply', id: m.id, error: e.message })
        }
        return
      }
      if (m.type === 'api.wake') return scheduled()
      if (m.type === 'article.fetch') {
        const { taskId, postXId, articleId } = m
        const parts = /^article-([1-9]\d{0,24})-([1-9]\d{0,24})-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.exec(taskId)
        if (!parts || parts[1] !== postXId || parts[2] !== articleId || active.has(taskId)) return
        const task = { taskId, postXId, articleId }
        active.add(taskId)
        try {
          send({ type: 'article.fetch.ack', ...task })
          let observation
          try {
            observation = await read(() => api.article(postXId, articleId))
          } catch (e) {
            const httpStatus = e.status || (Date.now() < retryAfter ? 429 : undefined)
            return await write({ action: 'article.fail', ...task, diagnostic: {
              stage: 'response_parse', httpStatus,
              reason: httpStatus === 422 ? 'capture_rejected' : httpStatus === 404 ? 'target_missing' :
                httpStatus === 401 ? 'login_required' : 'network_error',
            } })
          }
          await write({ action: 'article.capture', ...task, observation })
        } finally {
          active.delete(taskId)
        }
        return
      }
      if (m.type === 'post.fetch.request') {
        send({ type: 'post.fetch.ack', xPostId: m.xPostId, runId: m.runId, state: 'fetching' })
        batch.set(m.xPostId, m)
        if (batch.size === 1) flush = setTimeout(() => lookupBatch().catch(() => ws.close()), 80)
        return
      }
      if (m.type === 'author.fetch.request') {
        if (active.has(m.authorHandle)) return
        active.add(m.authorHandle)
        send({ type: 'author.fetch.ack', authorHandle: m.authorHandle, state: 'fetching', runId: m.runId })
        try {
          const observations = await read(() => api.author(m.authorHandle,m.beforeId,m.userId))
          await write({ action: 'ingestAuthorPosts', authorHandle: m.authorHandle, observations, runId: m.runId })
        } catch (e) {
          await write({
            action: 'failAuthorFetch',
            authorHandle: m.authorHandle,
            error: e.message,
            runId: m.runId,
          })
        } finally {
          active.delete(m.authorHandle)
        }
      }
      if (m.type === 'keyword.search') {
        let result
        try {
          const { results, partial } = await read(() => api.search(m.query))
          result = {
            partial,
            results: results.map((capture) => ({
              xPostId: capture.xPostId,
              authorHandle: capture.authorHandle,
              authorName: capture.authorName,
              bodyText: capture.bodyText,
              publishedAt: capture.publishedAt,
              capture: searchCapture(capture),
            })),
          }
        } catch (e) {
          result = { error: e.message }
        }
        await write({ action: 'finishKeywordSearch', jobId: m.jobId, ...result })
      }
    }
    ws.on('message', (data) => {
      try {
        handle(JSON.parse(data.toString())).catch(() => ws.close())
      } catch {
        ws.close()
      }
    })
    ws.on('error', () => {})
    ws.on('close', () => {
      clearInterval(timer)
      clearTimeout(flush)
      clearTimeout(wake)
      cred?.cancel()
      if (!stopped)
        reconnect = setTimeout(() => {
          if (!stopped) connect()
        }, 5000)
    })
  }
  connect()
  return () => {
    stopped = true
    clearTimeout(reconnect)
    socket?.close()
  }
}
// The service unit uses current/service.mjs. Node resolves its symlink in
// import.meta.url but keeps the invocation path in argv on older Node releases.
const isMain = import.meta.main ??
  (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
if (isMain) {
  const stop = service()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
