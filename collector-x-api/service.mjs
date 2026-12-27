import WebSocket from 'ws'
import { randomUUID, createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { credentials } from './auth.mjs'
import { ApiError, client, validId } from './x.mjs'
import { diagnosis, httpError } from './errors.mjs'
import { searchCapture } from './article.mjs'

// The Server waits 55s for this RPC. Include token refresh, backoff and all
// attempts in one deadline and leave time to deliver the reply.
export async function lookupAuthor(api, read, handle) {
  const controller = new AbortController()
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new ApiError('查询 X 作者超时，请稍后重试', 408)
      controller.abort(error)
      reject(error)
    }, 48_000)
  })
  try {
    return await Promise.race([read(() => api.user(handle, controller.signal)), timeout])
  } finally {
    clearTimeout(timer)
  }
}

function authorError(e) {
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return '查询 X 作者超时，请稍后重试'
  if (e instanceof ApiError || ['等待 X API 恢复请求', '请重新授权 X 账号', 'X 授权未完成，请检查应用、回调地址和授权状态'].includes(e.message))
    return e.message
  return 'X 作者查询请求失败，请稍后重试'
}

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
      cooldownStatus,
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
      if (response.status === 409 && ['ingestContextPost','failContextPost'].includes(payload.action)) {
        const body = await response.json().catch(() => null)
        if (body?.error === '帖子任务已失效') return
      }
      if (!response.ok) throw Error('Server 拒绝采集结果 (' + response.status + ')')
      return response.json()
    }
    function applyGate(e) {
      if (e.status === 401) cred.expired()
      if (e.status !== 402 && e.status !== 429) return
      cooldownStatus = e.status
      const now = Date.now()
      retryAfter = Math.max(retryAfter, e.status === 402 ? Math.max(Number(e.retryAt) || 0, now + 3600000) :
        e.retryAt > now ? e.retryAt : now + 900000)
      send({type:'api.limit', status:e.status, retryAt:retryAfter})
    }
    async function read(action, attempts = 3) {
      if (Date.now() < retryAfter) throw httpError(cooldownStatus, retryAfter)
      for (let i = 0; i < attempts; i++) {
        try {
          return await action()
        } catch (e) {
          applyGate(e)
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
                  const result = await read(() => api.lookupBatch(source.pendingIds, true), 1)
                  page.recovered = result.items
                  // Spend a pending event's budget only on an actual content result.
                  page.attemptedIds = source.pendingIds.filter(id => {
                    const failure = result.failures.get(id)
                    return !failure || (failure.httpStatus === 200 &&
                      (failure.scoped || ['response_parse_failed','missing','dependency_missing'].includes(failure.reason)))
                  })
                  if (result.gate) {
                    applyGate(result.gate)
                    page.recoveryStatus = result.gate.status
                    page.recoveryRetryAt = retryAfter
                    page.recoveryError = result.gate.message
                  } else if (page.attemptedIds.length !== source.pendingIds.length) {
                    page.recoveryError = '部分补查请求暂不可用，已保留重试次数'
                  }
                } catch (e) {
                  page.recoveryStatus = e.status
                  page.recoveryRetryAt = retryAfter
                  page.recoveryError = e.status ? e.message : '补查时网络请求失败'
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
      const ids = requests.map(r => r.xPostId).filter(validId)
      let result, error
      try {
        if (ids.length) result = await read(() => api.lookupBatch(ids))
      } catch (e) {
        error = diagnosis(e)
      }
      if (result?.gate && result.gate.status !== 401) applyGate(result.gate)
      try {
        for (const { xPostId, runId, requestedAt } of requests) {
          const observation = result?.items.find(p => p.xPostId === xPostId)
          if (!observation) {
            const failure = result?.failures.get(xPostId) || error || {stage:'lookup',reason:'invalid_id'}
            await write({
              action: 'failContextPost', xPostId, runId, requestedAt,
              error: 'X API 未能补抓该帖',
              diagnostic: { targetXPostId:xPostId, ...failure },
            })
            continue
          }
          let threadReplies = []
          if (observation.replyCount && !result.gate && cred.status().authStatus === 'authorized') {
            try {
              threadReplies = await read(() => api.continuations(observation))
            } catch {
              /* An unavailable continuation must not discard a valid root. */
            }
          }
          await write({ action: 'ingestContextPost', xPostId, observation, threadReplies, runId, requestedAt })
        }
      } finally {
        if (result?.gate?.status === 401) applyGate(result.gate)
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
        api = client(async (...args) => {
          try {
            return await cred.access(...args)
          } catch (error) {
            if (cred.status().authStatus === 'reauth') throw httpError(401)
            throw error
          }
        }, (url, options) => {
          if (Date.now() < retryAfter) throw httpError(cooldownStatus, retryAfter)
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
          const data = m.step === 'user' ? await lookupAuthor(api, read, m.handle) : await cred.oauth(m)
          send({ type: 'api.reply', id: m.id, data })
        } catch (e) {
          send({ type: 'api.reply', id: m.id, error: m.step === 'user' ? authorError(e) : e.message })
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
            const diagnostic = diagnosis(e, e.httpStatus === 200 ? 'response_parse' : 'response_wait')
            if (diagnostic.reason === 'deleted') diagnostic.reason = 'target_missing'
            return await write({ action: 'article.fail', ...task, diagnostic })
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
            error: authorError(e),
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
