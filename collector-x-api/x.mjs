import { articleId, parseArticle } from './article.mjs'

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
export class ApiError extends Error {
  constructor(message, status = 0, retryAt = 0) {
    super(message)
    this.status = status
    this.retryAt = retryAt
  }
}
export function client(accessToken, transport = fetch) {
  // Only the tweet dialect explicitly expands the authors of referenced posts.
  // Negotiate independently so a 400 on one route cannot change another route.
  const dialects = new Map()
  const unsupported = new Set()
  async function get(path, query = {}, posts = true, retryFields = true, retryAuth = true) {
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
    const r = await transport(url, {
      headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(18000),
      redirect: 'error',
    })
    const body = await r.json().catch(() => null)
    if (r.status === 401 && retryAuth) {
      await accessToken(true, token)
      return get(path, query, posts, retryFields, false)
    }
    // Some timeline endpoints do not accept article expansions. Keep the
    // original polling field set available independently of single-post lookup.
    if (r.status === 400 && posts && !single && !unsupported.has(endpoint)
        && !/referenced_(?:tweets|posts)|(?:post|tweet)\.fields/i.test(JSON.stringify(body))
        && /article\.(cover_media|media_entities)|expansions/i.test(JSON.stringify(body))) {
      unsupported.add(endpoint)
      return get(path, query, posts, retryFields, retryAuth)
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
      return get(path, query, posts, false, retryAuth)
    }
    if (!r.ok || !body) {
      const delay = r.headers.get('retry-after')?.trim() || ''
      const retryAt = /^\d+$/.test(delay) ? Date.now() + Number(delay) * 1000 : Date.parse(delay)
      throw new ApiError(
        {
          400: 'X 拒绝了查询参数',
          401: 'X 授权已失效',
          402: 'X API 额度不足，请检查开发者账户余额',
          403: 'X 账号无权读取此内容',
          404: 'X 找不到此内容',
          429: 'X 请求受限，稍后重试',
        }[r.status] || 'X 请求失败 (' + r.status + ')',
        r.status,
        Math.max(Number(r.headers.get('x-rate-limit-reset')) * 1000 || 0, retryAt || 0),
      )
    }
    return body
  }
  async function user(handle) {
    const username = handle.replace(/^@/, '')
    if (!/^[A-Za-z0-9_]{1,15}$/.test(username)) throw new Error('X 账号格式无效')
    const { data } = await get('users/by/username/' + username, {'user.fields':userFields}, false)
    if (!validId(data?.id) || !data.username) throw new Error('无法确认作者身份')
    return data
  }
  async function hydrate(json, scheduled = false) {
    const included = json.includes || {}
    const entries = Array.isArray(json.data) ? json.data : json.data ? [json.data] : []
    const posts = new Map([...(included.tweets || []), ...(included.posts || [])].map((p) => [p.id, p]))
    const users = new Map((included.users || []).map((u) => [u.id, u]))
    const media = [...(included.media || [])]
    const roots = new Set(
      entries.flatMap((p) =>
        references(p)
          .filter((r) => isRT(r) && validId(r.id))
          .map((r) => r.id),
      ),
    )
    const missing = [...roots].filter((id) => {
      const p = posts.get(id)
      return !p || !validId(p.author_id) || !Number.isFinite(Date.parse(p.created_at))
    })
    // A missing resource is local to the affected event. Auth, quota and
    // transport errors must remain distinguishable from a deleted post.
    async function supplement(...args) {
      try {
        return await get(...args)
      } catch (e) {
        if (scheduled && [403, 404].includes(e.status)) return {}
        throw e
      }
    }
    if (missing.length) {
      const result = await supplement('tweets', { ids: missing.join(',') })
      for (const p of result.data || []) if (roots.has(p.id)) posts.set(p.id, p)
      for (const u of result.includes?.users || []) if (u.username) users.set(u.id, u)
      media.push(...(result.includes?.media || []))
      if (!scheduled && missing.some((id) => !posts.has(id))) throw new ApiError('转发原帖尚未补齐', 422)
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
      for (const u of result.data || []) if (batch.includes(u.id) && u.username) users.set(u.id, u)
    }
    const observations = parsePosts({
      ...json,
      includes: {
        posts: [...posts.values()],
        users: [...users.values()],
        media,
      },
    })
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
          sort_order: 'recency',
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
  async function author(handle,beforeId,userId) {
    if (beforeId !== undefined && !validId(beforeId)) throw new Error('无效历史边界')
    const info = validId(userId) ? {id:userId} : await user(handle)
    const json = await get('users/' + info.id + '/tweets', { max_results: '50', ...(beforeId ? { until_id: beforeId } : {}) })
    if (!json.data?.length && (json.errors?.length || json.meta?.result_count !== 0))
      throw new Error('作者时间线读取失败')
    return (await hydrate(json)).filter((x) => x.authorId === info.id).slice(0, 50)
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
  async function lookup(ids, scheduled = false) {
    if (!ids.length || ids.length > 100 || !ids.every(validId)) throw new Error('帖子 ID 无效')
    return hydrate(await get('tweets', { ids: ids.join(',') }), scheduled)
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
    if (json.data?.id !== postXId) throw new ApiError('X 未返回目标帖子', 404)
    const [item] = parsePosts(json)
    const card = item.links[0]
    if (card?.cardType !== 'x_article' || articleId(card.url) !== expectedId ||
        typeof card.title !== 'string' || !card.title.trim() || !item.articleText || item.articleTruncated || json.errors?.length)
      throw new ApiError('X 未返回可验证的文章全文', 422)
    return item
  }
  return { get, user, search, author, lookup, page, recover, continuations, article }
}
function missingReason(item) {
  if (!item.authorHandle) return '发帖人资料缺失'
  if (!item.isRepost) return null
  const original = item.repostPost
  if (!original || !Number.isFinite(Date.parse(original.publishedAt))) return '转发原帖缺失或不可见'
  if (!original.authorHandle) return '转发原作者资料缺失'
  return null
}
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
