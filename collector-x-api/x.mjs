import { articleId, parseArticle } from './article.mjs'
import { ApiError, diagnosis, embeddedError, httpError } from './errors.mjs'
export { ApiError }

// All identifiers stay strings, including the outer event of a repost.
export const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,24}$/.test(id)
const userFields = 'id,name,username,profile_image_url'
const articleExpansions = 'article.cover_media,article.media_entities'
const fields = (modern, expandArticles) => ({
  [modern ? 'post.fields' : 'tweet.fields']:
    'created_at,entities,attachments,article,conversation_id,lang,public_metrics,' +
    (modern ? 'note_post' : 'author_id,referenced_tweets,note_tweet'),
  expansions:
    'author_id,attachments.media_keys,' +
    (expandArticles ? articleExpansions + ',' : '') +
    (modern ? 'referenced_posts' : 'referenced_tweets.id,referenced_tweets.id.author_id'),
  'user.fields': userFields,
  'media.fields': 'media_key,type,url,preview_image_url,variants,width,height,duration_ms',
})
export function client(accessToken, transport = fetch) {
  // Only the tweet dialect explicitly expands the authors of referenced posts.
  // Negotiate independently so a 400 on one route cannot change another route.
  const dialects = new Map()
  const unsupported = new Set()
  async function get(path, query = {}, posts = true, retryFields = true, retryAuth = true, deadline) {
    deadline?.throwIfAborted()
    const url = new URL('https://api.x.com/2/' + path)
    const single = /^tweets\/\d+$/.test(path)
    const endpoint = path.replace(/\/\d+/g, '/:id')
    const modern = dialects.get(endpoint) ?? single
    const params = single ? {
      [modern ? 'post.fields' : 'tweet.fields']: 'article,entities',
      expansions: articleExpansions,
      'media.fields': 'media_key,type,url',
    } : fields(modern, !unsupported.has(endpoint))
    url.search = new URLSearchParams({ ...(posts ? params : {}), ...query }).toString()
    const token = await accessToken(false)
    deadline?.throwIfAborted()
    const timeout = AbortSignal.timeout(18000)
    const r = await transport(url, {
      headers: { Authorization: 'Bearer ' + token },
      signal: deadline ? AbortSignal.any([deadline, timeout]) : timeout,
      redirect: 'error',
    })
    const body = await r.json().catch(error => {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') throw error
      return null
    })
    deadline?.throwIfAborted()
    if (r.status === 401 && retryAuth) {
      await accessToken(true, token)
      return get(path, query, posts, retryFields, false, deadline)
    }
    // Some timeline endpoints do not accept article expansions. Keep the
    // original polling field set available independently of single-post lookup.
    if (r.status === 400 && posts && !single && !unsupported.has(endpoint)
        && !/referenced_(?:tweets|posts)|(?:post|tweet)\.fields/i.test(JSON.stringify(body))
        && /article\.(cover_media|media_entities)|expansions/i.test(JSON.stringify(body))) {
      unsupported.add(endpoint)
      return get(path, query, posts, retryFields, retryAuth, deadline)
    }
    if (
      r.status === 400 &&
      posts &&
      retryFields &&
      /(?:post|tweet)\.fields|expansions|note_(?:post|tweet)|referenced_(?:posts|tweets)/i.test(
        JSON.stringify(body),
      )
    ) {
      dialects.set(endpoint, !modern)
      return get(path, query, posts, false, retryAuth, deadline)
    }
    if (!r.ok || !body) {
      const delay = r.headers.get('retry-after')?.trim() || ''
      const retryAt = /^\d+$/.test(delay) ? Date.now() + Number(delay) * 1000 : Date.parse(delay)
      if (r.ok) throw Object.assign(new ApiError('X 响应解析失败', 422), { httpStatus:r.status, reason:'response_parse_failed' })
      const userTarget = /^users\/by\/username\/(\w+)$/.exec(path)?.[1] || /^users\/(\d+)\/tweets$/.exec(path)?.[1]
      if (userTarget && [403,404].includes(r.status)) {
        const problem = embeddedError(body, 'user', userTarget)
        if (problem && problem.status === r.status) throw Object.assign(problem, { httpStatus:r.status })
      }
      throw httpError(r.status, Math.max(Number(r.headers.get('x-rate-limit-reset')) * 1000 || 0, retryAt || 0))
    }
    return body
  }
  async function user(handle, deadline) {
    const username = typeof handle === 'string' ? handle.replace(/^@/, '') : ''
    if (!/^[A-Za-z0-9_]{1,15}$/.test(username)) throw new ApiError('X 账号格式无效', 400)
    const json = await get('users/by/username/' + username, { 'user.fields': userFields }, false, true, true, deadline)
    const failure = embeddedError(json, 'user', username)
    if (failure) throw failure
    const { data } = json
    if (!validId(data?.id) || typeof data.username !== 'string' || !data.username)
      throw new ApiError('无法确认作者身份', 422)
    if (username.toLowerCase() !== data.username.toLowerCase()) throw new ApiError('作者身份不匹配', 422)
    return data
  }
  async function hydrate(json, scheduled = false, partial) {
    const included = json.includes || {}
    const entries = Array.isArray(json.data) ? json.data : json.data ? [json.data] : []
    const posts = new Map([...array(included.tweets), ...array(included.posts)].filter(p => validId(p?.id)).map(p => [p.id,p]))
    const users = new Map(array(included.users).filter(u => validId(u?.id)).map(u => [u.id,u]))
    const media = array(included.media).filter(Boolean)
    if (partial) for (const item of entries) posts.set(item.id, item)
    const roots = new Set(
      entries.flatMap((p) =>
        references(p)
          .filter((r) => isRT(r) && validId(r.id))
          .map((r) => r.id),
      ),
    )
    const missing = [...roots].filter((id) => {
      if (partial?.requested.has(id)) return false
      const p = posts.get(id)
      return !p || !validId(p.author_id) || !Number.isFinite(Date.parse(p.created_at))
    })
    // A missing resource is local to the affected event. Auth, quota and
    // transport errors must remain distinguishable from a deleted post.
    async function supplement(...args) {
      if (partial?.gate) return {}
      try {
        const result = await get(...args)
        if (partial) {
          const resource = args[0] === 'tweets' ? 'tweet' : 'user'
          for (const id of args[1].ids.split(',')) {
            const error = embeddedError(result, resource, id)
            if (error) partial.record(resource, id, error)
          }
        }
        return result
      } catch (e) {
        if (partial) {
          for (const id of args[1].ids.split(',')) partial.record(args[0] === 'tweets' ? 'tweet' : 'user', id, e)
          return {}
        }
        if (scheduled && [403, 404].includes(e.status)) return {}
        throw e
      }
    }
    if (missing.length) {
      const result = await supplement('tweets', { ids: missing.join(',') })
      for (const p of array(result.data)) if (missing.includes(p?.id)) posts.set(p.id, p)
      for (const u of array(result.includes?.users)) if (u?.username) users.set(u.id, u)
      media.push(...array(result.includes?.media).filter(Boolean))
      if (!scheduled && !partial && missing.some((id) => !posts.has(id))) throw new ApiError('转发原帖尚未补齐', 422)
    }
    // An embedded post with author_id need not have a matching includes.users entry.
    const authors = scheduled ? [...entries] : []
    for (const id of roots) authors.push(posts.get(id))
    const ids = [
      ...new Set(authors.map((p) => p?.author_id).filter((id) => validId(id) && !users.get(id)?.username)),
    ]
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100)
      const result = await supplement('users', { ids: batch.join(','), 'user.fields': userFields }, false)
      for (const u of array(result.data)) if (batch.includes(u?.id) && u.username) users.set(u.id, u)
    }
    const includes = { posts: [...posts.values()], users: [...users.values()], media }
    if (partial) {
      const good = []
      for (const entry of entries) {
        let item
        try {
          item = parsePosts({data:[entry], includes})[0]
        } catch {
          partial.fail(entry.id, 'response_parse_failed')
          continue
        }
        const original = item?.repostPost
        if (!item || typeof item.bodyText !== 'string' ||
            (!item.bodyText.trim() && !item.isRepost && !item.mediaItems.length && !item.quotePost && !item.articleText && !item.links.length) ||
            (scheduled && !Number.isFinite(Date.parse(item.publishedAt)))) {
          partial.fail(entry.id, 'response_parse_failed')
        } else if (scheduled && !item.authorHandle) {
          partial.dependency(entry.id, 'user', item.authorId)
        } else if (item.isRepost && !Number.isFinite(Date.parse(original?.publishedAt))) {
          partial.dependency(entry.id, 'tweet', original?.xPostId)
        } else if (item.isRepost && !original.authorHandle) {
          partial.dependency(entry.id, 'user', original.authorId)
        } else good.push(item)
      }
      return good
    }
    const observations = parsePosts({ ...json, includes })
    if (observations.length !== entries.length) throw new ApiError('X 返回的主记录缺少有效 ID', 422)
    return observations
  }
  async function search(query) {
    const results = new Map()
    let next
    const pages = new Set()
    do {
      let json, items
      try {
        json = await get('tweets/search/recent', {
          query,
          sort_order: 'relevancy',
          max_results: '30',
          ...(next ? { next_token: next } : {}),
        })
        items = await hydrate(json)
        if (!items.length && json.meta?.result_count !== 0) throw new Error('X 搜索未返回有效结果')
      } catch (error) {
        if (results.size && !error.status) return { results: [...results.values()], partial: true }
        throw error
      }
      for (const item of items) {
        const saved = results.get(item.xPostId)
        if (saved?.links[0]?.cardType === 'x_article' &&
            (item.links[0]?.cardType !== 'x_article' || (saved.articleText && !item.articleText))) continue
        results.set(item.xPostId, item)
      }
      if (json.errors?.length && !items.length) throw new Error('X 搜索未返回完整结果')
      if (json.errors?.length) return { results: [...results.values()].slice(0, 30), partial: true }
      next = json.meta?.next_token
      if (next && (pages.has(next) || pages.size >= 9)) {
        if (results.size) return { results: [...results.values()].slice(0, 30), partial: true }
        throw new Error('X 返回重复的搜索游标')
      }
      pages.add(next)
    } while (next && results.size < 30)
    return { results: [...results.values()].slice(0, 30), partial: false }
  }
  async function author(handle, beforeId, userId) {
    if (beforeId !== undefined && !validId(beforeId)) throw new ApiError('无效历史边界', 400)
    if (userId != null && !validId(userId)) throw new ApiError('无效作者 ID', 400)
    const info = userId == null ? await user(handle) : { id: userId }
    const json = await get('users/' + info.id + '/tweets', { max_results: '50', ...(beforeId ? { until_id: beforeId } : {}) })
    if (json.errors != null && !Array.isArray(json.errors)) throw new ApiError('作者时间线读取失败', 422)
    const failure = embeddedError(json, 'user', info.id)
    if (failure) throw failure
    if (json.data === undefined || (Array.isArray(json.data) && !json.data.length)) {
      if (json.errors?.length || json.meta?.result_count !== 0 || json.meta?.next_token)
        throw new ApiError('作者时间线读取失败', 422)
      return []
    }
    if (!Array.isArray(json.data) || json.data.length > 50 ||
        (json.meta?.result_count != null && json.meta.result_count !== json.data.length))
      throw new ApiError('作者时间线返回部分主记录', 422)
    // Reject the whole page before following reposts or advancing an older-history boundary.
    if (json.data.some((post) => post?.author_id !== info.id)) throw new ApiError('作者身份不匹配', 422)
    if (json.errors?.some((e) => e?.parameter === 'ids')) {
      const referenced = new Set(json.data.flatMap((p) => array(references(p)).map((r) => r?.id)).filter(validId))
      if (json.errors.some((e) => e?.parameter === 'ids' && !referenced.has(e.resource_id ?? e.value)))
        throw new ApiError('作者时间线返回部分主记录', 422)
    }
    if (beforeId && json.data.some((post) => !validId(post.id) || BigInt(post.id) >= BigInt(beforeId)))
      throw new ApiError('历史抓取结果不符合当前时间范围', 422)
    return hydrate(json)
  }
  async function continuations(root) {
    if (!validId(root.authorId) || !validId(root.xPostId) || !root.replyCount) return []
    const found = [],
      seen = new Set()
    let cursor
    // A bounded author timeline works for posts outside recent keyword search.
    do {
      const json = await get('users/' + root.authorId + '/tweets', {
        since_id: root.xPostId,
        max_results: '100',
        ...(cursor ? { pagination_token: cursor } : {}),
      })
      const rows = await hydrate(json)
      found.push(
        ...rows.filter(
          (p) =>
            p.authorId === root.authorId &&
            p.isReply &&
            (!root.conversationId || p.conversationId === root.conversationId),
        ),
      )
      cursor = json.meta?.next_token
      if (seen.has(cursor)) break
      seen.add(cursor)
    } while (cursor && seen.size < 3)
    // Server accepts at most twenty. Only include descendants, oldest parents first.
    const accepted = new Set([root.xPostId]),
      thread = []
    found.sort((a, b) => (BigInt(a.xPostId) < BigInt(b.xPostId) ? -1 : 1))
    for (const p of found) {
      if (!accepted.has(p.replyToXPostId) || accepted.has(p.xPostId)) continue
      accepted.add(p.xPostId)
      thread.push(p)
      if (thread.length === 20) break
    }
    return thread
  }
  // Background lookups have independent receipts, unlike atomic timeline pages.
  async function lookupBatch(ids, scheduled = false) {
    if (!ids.length || ids.length > 100 || !ids.every(validId)) throw new Error('帖子 ID 无效')
    const json = await get('tweets', { ids: ids.join(',') })
    const failures = new Map(), dependencies = new Map()
    const partial = {
      requested: new Set(ids),
      record(resource, id, error) {
        dependencies.set(resource + id, error)
        if ([401,402,429].includes(error.status)) this.gate = error
      },
      fail(id, reason) {
        failures.set(id, {stage:'lookup',reason,httpStatus:200})
      },
      dependency(id, resource, key) {
        const stage = resource === 'tweet' ? 'repost' : 'author'
        const cause = dependencies.get(resource + key) || this.gate
        const targetFailure = resource === 'tweet' ? failures.get(key) : undefined
        const detail = cause ? diagnosis(cause, stage) : { ...(targetFailure ?? {reason:'dependency_missing',httpStatus:200}), stage }
        // A deleted repost origin says nothing about the wrapper's existence.
        if (detail.reason === 'deleted') detail.reason = 'target_missing'
        failures.set(id, detail)
      },
    }
    const requestError = embeddedError(json, 'tweet', '')
    if ([401,402,429].includes(requestError?.status)) partial.gate = requestError
    const rows = new Map(), parents = new Set()
    for (const p of Array.isArray(json.data) ? json.data : [json.data]) {
      if (!ids.includes(p?.id) || !validId(p.id)) continue
      const refs = references(p)
      if (!Array.isArray(refs) || refs.some(r => !validId(r?.id))) {
        partial.fail(p.id, 'response_parse_failed')
        continue
      }
      rows.set(p.id,p)
      for (const r of refs) if (['quoted','replied_to'].includes(r.type) && r.id !== p.id) parents.add(r.id)
    }
    const expanded = [...array(json.includes?.tweets), ...array(json.includes?.posts)]
    for (const id of ids) {
      if (rows.has(id) || failures.has(id)) continue
      const error = embeddedError(json, 'tweet', id)
      if (error) {
        if (error.reason === 'deleted' && expanded.some(p => p?.id === id)) partial.fail(id,'response_parse_failed')
        else failures.set(id, diagnosis(error))
        if ([401,402,429].includes(error.status)) partial.gate = error
        continue
      }
      // Only use an already-expanded direct reply/quote in this same response.
      // Never request another post to infer a missing target's visibility.
      const parent = parents.has(id) && expanded.find(p => p?.id === id)
      if (parent && validId(parent.author_id) && Number.isFinite(Date.parse(parent.created_at)) &&
          (parent.text || parent.note_tweet?.text || parent.note_post?.text) &&
          Array.isArray(references(parent)) && references(parent).every(r => validId(r?.id) && !isRT(r)) &&
          (!json.errors || (Array.isArray(json.errors) && json.errors.every(e =>
            typeof e?.resource_id === 'string' && e.resource_id !== id)))) rows.set(id, parent)
      else partial.fail(id, 'missing')
    }
    const items = await hydrate({...json,data:[...rows.values()]}, scheduled, partial)
    return {items, failures, gate:partial.gate}
  }
  async function lookup(ids, scheduled = false) {
    return (await lookupBatch(ids, scheduled)).items
  }
  async function page(source) {
    const list = source.kind === 'list',
      feed = source.kind === 'following'
    const target = list ? source.listId : source.userId
    if (!validId(target)) throw new ApiError('缺少来源 ID', 422)
    const route = list
      ? 'lists/' + target + '/tweets'
      : 'users/' + target + (feed ? '/timelines/reverse_chronological' : '/tweets')
    const query = { max_results: '100' }
    if (!list) {
      if (source.sinceId) query.since_id = source.sinceId
      else query.start_time = new Date(source.enabledAt).toISOString().replace(/\.\d+Z$/, 'Z')
    }
    if (source.cursor) query.pagination_token = source.cursor
    const response = await get(route, query)
    if (!Array.isArray(response.data) && response.meta?.result_count !== 0) throw new ApiError('时间线没有有效结果', 422)
    if (
      response.meta?.result_count > (response.data?.length || 0) ||
      (response.errors?.length && (!response.data?.length || response.errors.some(e => e.parameter === 'ids')))
    )
      throw new ApiError('时间线返回部分主记录', 422)
    const items = await hydrate(response, true)
    const observations = items.map(item => {
      if (source.kind === 'author' && item.authorId !== target) throw new ApiError('作者身份不匹配',422)
      const { xPostId, publishedAt } = item
      if (!Number.isFinite(Date.parse(publishedAt))) throw new ApiError('X 时间线主记录缺少发布时间', 422)
      const reason = missingReason(item)
      if (!reason) return item
      // Older servers cannot persist a deferred event before advancing the cursor.
      if (!Array.isArray(source.pendingIds)) throw new ApiError(reason, 422)
      return { xPostId, publishedAt, deferredReason: reason }
    })
    return { observations, next: response.meta?.next_token || null }
  }
  async function recover(ids) {
    const complete = new Map()
    for (const item of await lookup(ids, true)) {
      if (ids.includes(item.xPostId) && Number.isFinite(Date.parse(item.publishedAt)) && !missingReason(item))
        complete.set(item.xPostId, item)
    }
    return [...complete.values()]
  }
  async function article(postXId, expectedId) {
    if (!validId(postXId) || !validId(expectedId)) throw new ApiError('文章标识无效', 400)
    const json = await get('tweets/' + postXId)
    const failure = embeddedError(json, 'tweet', postXId)
    if (failure) throw failure
    if (json.data?.id !== postXId)
      throw Object.assign(new ApiError('X 未返回目标帖子', 422), {httpStatus:200, reason:'capture_rejected'})
    let item
    try {
      item = parsePosts(json)[0]
    } catch {
      throw Object.assign(new ApiError('X 文章响应解析失败', 422), {httpStatus:200, reason:'response_parse_failed'})
    }
    const card = item.links[0]
    if (card?.cardType !== 'x_article' || articleId(card.url) !== expectedId ||
        typeof card.title !== 'string' || !card.title.trim() || !item.articleText || item.articleTruncated || json.errors?.length)
      throw Object.assign(new ApiError('X 未返回可验证的文章全文', 422), {httpStatus:200})
    return item
  }
  return { get, user, search, author, lookup, lookupBatch, page, recover, continuations, article }
}
function missingReason(item) {
  if (!item.authorHandle) return '发帖人资料缺失'
  if (!item.isRepost) return null
  const original = item.repostPost
  if (!original || !Number.isFinite(Date.parse(original.publishedAt))) return '转发原帖缺失或不可见'
  if (!original.authorHandle) return '转发原作者资料缺失'
  return null
}
const array = value => Array.isArray(value) ? value : []
const references = (p) => p.referenced_posts?.length ? p.referenced_posts : p.referenced_tweets || []
const isRT = (r) => r.type === 'retweeted' || r.type === 'reposted'
export function parsePosts(json) {
  const { users = [], media = [], posts, tweets = [] } = json.includes || {}
  const rows = Array.isArray(json.data) ? json.data : json.data ? [json.data] : []
  function build(p, nested = false) {
    const u = users.find((u) => u.id === p.author_id)
    const note = p.note_post || p.note_tweet
    const links = (note?.entities?.urls || p.entities?.urls || []).map((l) => ({
      shortUrl: l.url,
      url: l.unwound_url || l.expanded_url || l.url,
      displayUrl: l.display_url,
      title: l.title,
      description: l.description,
      imageUrl: l.images?.[0]?.url,
    }))
    const mediaItems = (p.attachments?.media_keys || []).flatMap((key) => {
      const m = media.find((x) => x.media_key === key)
      if (!m) return []
      if (m.type === 'photo') return m.url ? [{ type: 'image', url: m.url }] : []
      const variants = m.variants || []
      const mp4 = variants
        .filter((v) => v.content_type === 'video/mp4')
        .sort((a, b) => (b.bit_rate || 0) - (a.bit_rate || 0))[0]
      const hls = variants.find((v) => /mpegurl/i.test(v.content_type))
      return mp4 || hls
        ? [
            {
              type: 'video',
              url: mp4?.url || hls.url,
              hlsUrl: hls?.url,
              posterUrl: m.preview_image_url,
              durationMs: m.duration_ms,
            },
          ]
        : []
    })
    const refs = references(p)
    const reply = refs.find((r) => r.type === 'replied_to')?.id || null
    const quote = refs.find((r) => r.type === 'quoted')?.id
    const repost = refs.find(isRT)?.id
    const related = (id) => {
      if (nested || !validId(id) || id === p.id) return null
      const record = (posts || tweets).find((x) => x.id === id)
      return record ? build(record, true) : { xPostId: id, text: '' }
    }
    const article = parseArticle(p.article, media, links)
    const text = note?.text || p.text || p.article?.title || ''
    return {
      xPostId: p.id,
      sourceUrl: 'https://x.com/' + (u?.username || 'i/web') + '/status/' + p.id,
      authorId: p.author_id,
      authorHandle: u?.username ? '@' + u.username : null,
      authorName: u?.name,
      authorAvatarUrl: u?.profile_image_url,
      sourceLanguage: p.lang,
      publishedAt: p.created_at,
      ...(nested ? { text } : { bodyText: text }),
      links,
      ...article,
      mediaItems,
      isReply: Boolean(reply),
      replyToXPostId: reply,
      parentXPostId: reply,
      replyCount: p.public_metrics?.reply_count || 0,
      isRepost: Boolean(repost),
      repostPost: related(repost),
      quotePost: related(quote),
      conversationId: p.conversation_id,
      extractionMethod: 'x-api-v2',
    }
  }
  return rows.filter((x) => validId(x.id)).map((p) => build(p))
}
