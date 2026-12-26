import { Hono } from 'hono'
import { db, immediate } from './db.js'
import { configuredPostCategories, sourceFallback } from './post-categories.js'

type Author = {
  authorId?: string | null
  authorHandle?: string | null
  authorName?: string | null
  authorAvatarUrl?: string | null
}
export const validUserId = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,24}$/.test(value)
const handleOf = (value: unknown) =>
  typeof value === 'string' && /^@?\w{1,15}$/.test(value) ? '@'+value.replace(/^@/,'') : null
const clean = (s: unknown, size: number) => typeof s === 'string' ? s.trim().slice(0,size) || null : null
export function categoryInput(value: unknown) {
  if (value == null) return null
  if (typeof value !== 'string') throw Error('分类无效')
  const category = value.trim()
  if (!category) return null
  if (!configuredPostCategories().includes(category)) throw Error('分类无效')
  return category
}

// Only server observations or a collector's verified identity lookup reach this writer.
// Category changes are explicit user actions and never part of this upsert.
function authorWriter() {
  const upsert = db.prepare(`INSERT INTO subscriptions(platform,external_id,identifier,name,avatar_url,created_at,updated_at)
    VALUES('x',?,?,?,?,?,?)
    ON CONFLICT(platform,external_id) DO UPDATE SET
      identifier=COALESCE(excluded.identifier,identifier), name=COALESCE(excluded.name,name),
      avatar_url=COALESCE(excluded.avatar_url,avatar_url), updated_at=excluded.updated_at
    WHERE (excluded.identifier IS NOT NULL AND identifier IS NOT excluded.identifier)
       OR (excluded.name IS NOT NULL AND name IS NOT excluded.name)
       OR (excluded.avatar_url IS NOT NULL AND avatar_url IS NOT excluded.avatar_url)`)
  return (author: Author, now: string) => {
    if (!validUserId(author.authorId)) return
    const avatar = clean(author.authorAvatarUrl,2048)
    upsert.run(author.authorId,handleOf(author.authorHandle),clean(author.authorName,200),
      avatar && /^https:\/\//i.test(avatar) ? avatar : null,now,now)
  }
}

export function rememberAuthor(author: Author, now: string) {
  authorWriter()(author,now)
}

// The caller runs one transaction per page. Read the defaults once and
// coalesce sparse observations before updating a shared profile.
export function authorPage(observations:Author[], source:unknown, labels:string[], now:string) {
  const pending = new Map<string, Author>()
  const sourceLabel=typeof source==='string' && labels.includes(source) ? source : null
  const byId=new Map<string,string>()
  if(!sourceLabel) {
    const ids = [...new Set(observations.map(o=>o.authorId).filter(validUserId))]
    if(ids.length)for(const row of db.prepare(`SELECT external_id,category FROM subscriptions
      WHERE platform='x' AND external_id IN (SELECT value FROM json_each(?)) AND category IS NOT NULL`).all(JSON.stringify(ids)))
        byId.set(String(row.external_id),String(row.category))
  }
  const attach=db.prepare("UPDATE posts SET x_author_id=? WHERE id=? AND platform='x' AND x_author_id IS NULL")
  return {
    fallback(id:string|null|undefined) {return sourceLabel??sourceFallback(byId.get(id||''),labels)},
    record(postId:number,author:Author,existingId?:string|null) {
      const id=author.authorId
      if(!validUserId(id) || (existingId && existingId!==id))return
      if(!existingId && !attach.run(id,postId).changes)return
      const prior=pending.get(id)
      pending.set(id,{authorId:id,authorHandle:handleOf(author.authorHandle)||prior?.authorHandle,
        authorName:clean(author.authorName,200)||prior?.authorName,
        authorAvatarUrl:author.authorAvatarUrl||prior?.authorAvatarUrl})
    },
    flush() {
      if(!pending.size)return
      const write=authorWriter()
      for(const author of pending.values())write(author,now)
    },
  }
}

export function recordPostAuthor(postId: number, author: Author, now: string) {
  if (!validUserId(author.authorId)) return
  const post = db.prepare("SELECT x_author_id FROM posts WHERE id=? AND platform='x'").get(postId)
  if (!post || (post.x_author_id != null && post.x_author_id !== author.authorId)) return
  if (!post.x_author_id)
    db.prepare('UPDATE posts SET x_author_id=? WHERE id=? AND x_author_id IS NULL').run(author.authorId,postId)
  rememberAuthor(author,now)
}

export function authorFallback(id: unknown, source: unknown, labels = configuredPostCategories()) {
  if (typeof source === 'string' && labels.includes(source)) return source
  const category = validUserId(id)
    ? db.prepare("SELECT category FROM subscriptions WHERE platform='x' AND external_id=?").get(id)?.category
    : null
  return sourceFallback(category,labels)
}

// Keep the two disjoint lookups indexed. An OR under platform='x' can
// turn both the count and the page into walks of the whole X archive.
export const xAuthorPostsSql = `p.id IN (
  SELECT id FROM posts INDEXED BY idx_x_author_id
    WHERE x_author_id=? AND platform='x'
  UNION ALL
  SELECT id FROM posts INDEXED BY idx_posts_author_handle_nocase
    WHERE author_handle=? COLLATE NOCASE AND x_author_id IS NULL AND platform='x'
)`

export function xIdentity(id: unknown, handle?: string | null) {
  if (!validUserId(id)) return
  const row = db.prepare(`SELECT id,external_id AS userId,identifier AS handle,name,category
    FROM subscriptions WHERE platform='x' AND external_id=?`).get(id) ??
    // Old posts can have a verified id without a directory row. An indexed
    // read is enough to browse them; only an explicit subscription registers it.
    db.prepare(`SELECT NULL id,x_author_id userId,author_handle handle,author_name name,NULL category
      FROM posts WHERE platform='x' AND x_author_id=? ORDER BY published_at DESC LIMIT 1`).get(id)
  if (!row || (handle && !row.handle && handle!=='@'+id) || (handle && row.handle && String(row.handle).toLowerCase() !== handle.toLowerCase()
    && !db.prepare("SELECT 1 FROM posts WHERE x_author_id=? AND author_handle=? COLLATE NOCASE LIMIT 1").get(id,handle))) return
  return row as {id:number|null;userId:string;handle:string|null;name:string|null;category:string|null}
}

// Only subscriptions can infer an identity from a handle. Do not silently
// change the scope of browsing, blocking, history or individual post actions.
export function xSubscriptionIdentity(id: unknown, handle: string | null) {
  if (id != null) return xIdentity(id,handle)
  if (!handle || !handleOf(handle)) return
  // Old posts can lack IDs. A renamed account or a handle used by two
  // different accounts must go through a live lookup instead.
  const matches = db.prepare(`SELECT DISTINCT userId FROM (
    SELECT external_id AS userId FROM subscriptions
      WHERE platform='x' AND identifier=? COLLATE NOCASE AND external_id IS NOT NULL
    UNION ALL
    SELECT x_author_id AS userId FROM posts INDEXED BY idx_posts_author_handle_nocase
      WHERE author_handle=? COLLATE NOCASE AND platform='x' AND x_author_id IS NOT NULL
  ) LIMIT 2`).all(handle,handle)
  if (matches.length !== 1) return
  const author = xIdentity(matches[0].userId)
  if (author?.handle?.toLowerCase() === handle.toLowerCase()) return author
}

// A single OR across the two identities can make SQLite walk posts backwards
// for every blocked author. Choose the identity once, before looking up a post.
export function blockedAuthorsSql(withAvatars: boolean) {
  const avatar = withAvatars ? `, CASE WHEN b.x_user_id IS NULL THEN (
    SELECT '/api/posts/' || p.id || '/avatar?size=200' FROM posts p INDEXED BY idx_posts_author_handle_nocase
    WHERE p.author_handle=b.author_handle COLLATE NOCASE AND p.author_avatar_url IS NOT NULL AND p.author_avatar_url<>''
    ORDER BY p.id DESC LIMIT 1
  ) ELSE (
    SELECT '/api/posts/' || p.id || '/avatar?size=200' FROM posts p INDEXED BY idx_x_author_id
    WHERE p.x_author_id=b.x_user_id AND p.author_avatar_url IS NOT NULL AND p.author_avatar_url<>''
    ORDER BY p.id DESC LIMIT 1
  ) END AS avatarUrl` : ''
  return `SELECT b.x_user_id AS userId,b.x_user_id AS xUserId,b.author_handle AS authorHandle,b.author_name AS authorName,b.created_at AS createdAt`+avatar+`
    FROM blocked_authors b ORDER BY b.created_at DESC,b.author_handle COLLATE NOCASE`
}

export function authorDirectory() {
  const router = new Hono()
  router.onError((err,c)=>c.json({error:err.message==='分类无效'?err.message:'作者资料操作失败'},400))
  router.get('/', c => {
    const limit = 40
    const after = Number(c.req.query('after') || 0)
    const query = (c.req.query('q') || '').trim().slice(0,120)
    const filter = c.req.query('filter')
    const where = ["platform='x'"]
    const args: (string|number)[] = []
    if (query) {
      where.push("(instr(lower(name),lower(?))>0 OR instr(lower(identifier),lower(?))>0)")
      args.push(query,query)
    }
    if (filter==='set') where.push('category IS NOT NULL')
    if (filter==='unset') where.push('category IS NULL')
    const total = Number(db.prepare('SELECT count(*) AS n FROM subscriptions WHERE '+where.join(' AND ')).get(...args)?.n)
    if (Number.isSafeInteger(after) && after>0) { where.push('id<?'); args.push(after) }
    const authors = db.prepare(`SELECT id,external_id AS userId,identifier AS handle,name,avatar_url AS avatarUrl,category
      FROM subscriptions WHERE `+where.join(' AND ')+' ORDER BY id DESC LIMIT ?').all(...args,limit+1)
    c.header('Cache-Control','no-store')
    return c.json({authors:authors.slice(0,limit),total,hasMore:authors.length>limit,categories:configuredPostCategories()})
  })
  router.get('/:id/posts', c => {
    const author=xIdentity(c.req.param('id'))
    if (!author) return c.json({error:'找不到作者'},404)
    const posts=db.prepare(`SELECT id,x_post_id AS xPostId,published_at AS publishedAt,
        CASE WHEN json_valid(body_rich_json) THEN substr(json_extract(body_rich_json,'$.text'),1,250) END AS text
        FROM posts WHERE x_author_id=? AND platform='x' ORDER BY published_at DESC,id DESC LIMIT 3`).all(author.userId)
    return c.json({posts})
  })
  router.patch('/:id', async c => {
    const input = await c.req.json()
    if (!input || !Object.hasOwn(input,'category')) return c.json({error:'请选择分类'},400)
    const category=categoryInput(input.category)
    const changed=immediate(()=>db.prepare("UPDATE subscriptions SET category=?,updated_at=? WHERE platform='x' AND external_id=?")
      .run(category,new Date().toISOString(),c.req.param('id')).changes)
    if (!changed) return c.json({error:'找不到作者'},404)
    return c.json({saved:true,category})
  })
  return router
}
