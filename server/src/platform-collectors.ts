import { Hono, type Context } from 'hono'
import { randomUUID } from 'node:crypto'
import { db, immediate, maintenanceMode } from './db.js'
import { configuredPostCategories as categories } from './post-categories.js'
import { createPodcastSources } from './podcast-sources.js'
import { createYouTubeSources } from './youtube-sources.js'
import { enabled, instanceRow, platformIdentity, platformSeen, readerHeartbeat, readerOnline } from './collector-instances.js'
import { mayCollect, platformReceipt, setupRequired } from './onboarding.js'
import { jobs, platformIds } from './collector-lifecycle.js'

type Platform = 'youtube-api' | 'xyz'
export function platforms(app: Hono, xToken: string, modelConfigured: () => boolean) {
  const youtubeToken = undefined, xyzToken = undefined, yt = false, xyz = false
  function create(kind: Platform, id: number) {
    const prefix = kind === 'xyz' ? '/api/podcast-sources' : '/api/youtube-sources'
    const options = {
      db,
      immediate,
      categories,
      instanceId: id,
      provisioned: !!instanceRow(id) && (id > 3 || (kind === 'xyz' ? xyz : yt)),
    }
    const source =
      kind === 'xyz'
        ? createPodcastSources({
            ...options,
            modelConfigured,
            historyAvailable: () => readerOnline(id) && enabled(id),
            token: id === 3 ? xyzToken : undefined,
            otherTokens: [xToken, youtubeToken],
          })
        : createYouTubeSources({
            ...options,
            token: id === 2 ? youtubeToken : undefined,
            xCollectorToken: xToken,
          })
    return { source, api: new Hono().route(prefix, source.router) }
  }
  const cache = new Map<number, ReturnType<typeof create>>()
  function get(kind: Platform, id: number) {
    if (!cache.has(id)) cache.set(id, create(kind, id))
    return cache.get(id)!
  }
  const legacy = (kind: Platform) => (kind === 'xyz' ? 3 : 2)
  for (const kind of ['youtube-api', 'xyz'] as const) {
    const prefix = kind === 'xyz' ? '/api/podcast-sources' : '/api/youtube-sources'
    app.all(prefix + '/*', async (c, next) => {
      if (c.req.path.endsWith('/avatar')) return next()
      const query = c.req.query('collectorInstanceId')
      const ids = platformIds(kind)
      const suffix = c.req.path.slice(prefix.length)
      const source = suffix.match(/^\/(\d+)(?:\/|$)/) ??
        (kind === 'youtube-api' ? suffix.match(/^\/channel\/manual-(\d+)(?:\/|$)/) : null)
      const owner =
        source &&
        db.prepare('SELECT collector_instance_id AS id FROM crawl_sources WHERE id=?').get(Number(source[1]))
          ?.id
      const id =
        query === undefined
          ? owner && ids.includes(Number(owner))
            ? Number(owner)
            : (ids[0] ?? legacy(kind))
          : Number(query)
      if (query !== undefined && !ids.includes(id)) return c.json({ error: '实例不存在' }, 404)
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
        // Complete the request before checking that its target is still live.
        const request = new Request(c.req.raw.url, {
          method: c.req.method,
          headers: c.req.raw.headers,
          body: await c.req.raw.arrayBuffer(),
        })
        if (!ids.includes(id) || !instanceRow(id)) return c.json({ error: '采集器尚未配置' }, 503)
        if (!enabled(id) && /\/(refresh|login|history)$/.test(c.req.path)) return c.json({ error: '请先恢复采集' }, 409)
        return get(kind, id).api.fetch(request)
      }
      return get(kind, id).api.fetch(c.req.raw)
    })
  }
  function identity(c: Context) {
    const channel = c.req.header('x-silk-collector-kind')
    if (channel !== 'youtube' && channel !== 'xiaoyuzhou') return
    const kind: Platform = channel === 'youtube' ? 'youtube-api' : 'xyz'
    const header = c.req.header('authorization')
    const old = legacy(kind)
    const id = get(kind, old).source.authorized(header) ? old : platformIdentity(header, kind)
    if (!id || !instanceRow(id)) return
    return { id, kind }
  }
  function machine(c: Context, input: any) {
    const target = identity(c)
    if (!target) return c.json({ error: 'unauthorized' }, 401)
    const { id, kind } = target
    const row = db.prepare('SELECT enabled,round_key,round_until,last_seen FROM collector_instances WHERE id=?').get(id)!
    const now = Date.now()
    const live = Number(row.round_until) > now
    const owns = live && row.round_key === input?.roundLease
    const action = input?.action
    const draining = !row.enabled && jobs(id) > 0
    if(action!=='claimChannelRefresh'||now-Number(row.last_seen)>30000)platformSeen(id, kind)
    if(kind==='youtube-api'&&action==='claimChannelRefresh'&&input.readerV1===true)readerHeartbeat(id)
    if (kind === 'xyz' && action === 'loginPlan') readerHeartbeat(id, input.historyV1 === true)
    // Short polls are not rounds. Only acquisition work has a bounded lease.
    if (action === 'beginRound') {
      if (!row.enabled || live) return c.json({ paused: true })
      if (!mayCollect(id)) return c.json({ paused:true, setup:true })
      const roundLease = randomUUID()
      db.prepare('UPDATE collector_instances SET round_key=?,round_until=? WHERE id=?').run(
        roundLease,
        now + 180000,
        id,
      )
      return c.json({ roundLease, ...(setupRequired() ? {initialCapture:true} : {}) })
    }
    if (action === 'endRound' || action === 'renewRound') {
      if (!owns) return c.json({ error: '本轮已结束' }, 409)
      const end = action === 'endRound'
      db.prepare('UPDATE collector_instances SET round_key=?,round_until=? WHERE id=?').run(
        end ? null : row.round_key,
        end ? null : now + 180000,
        id,
      )
      if (end && setupRequired())
        return c.json({ ok:true, setup:true, initialChecked:platformReceipt(id,kind,input.checkedChannels) })
      return c.json({ ok: true })
    }
    if (setupRequired() && !owns) {
      if (action==='claimChannelRefresh') return c.json({job:null})
      if (action==='plan' && kind==='xyz') return c.json({sources:[]})
      if (!['account','loginPlan','loginUpdate'].includes(action)) return c.json({error:'等待首次采集'},409)
    }
    const formatRepair = kind === 'youtube-api' && (action === 'formatCandidates' || action === 'reportFormats')
    if ((input?.roundLease || formatRepair) && !owns) return c.json({ error: '本轮已结束' }, 409)
    if (!row.enabled && !owns) {
      if (action === 'loginPlan' && !(draining && input.historyV1 === true)) return c.json({ id: null })
      if (action === 'claimChannelRefresh' && !draining) return c.json({ job: null })
      if (action === 'plan' && kind === 'xyz' && !draining) return c.json({ sources: [] })
      if (
        !draining ||
        !(
          ['claimChannelRefresh', 'submitChannelRefresh','submitReaderJob'].includes(action) ||
          (kind === 'xyz' &&
            ((action === 'plan' && input.manualOnly === true) || (action === 'episodes' && input.refreshId) ||
              (action === 'loginPlan' && input.historyV1 === true) || action === 'episodeHistory'))
        )
      )
        return c.json({ error: '已暂停' }, 409)
    }
    const result = get(kind, id).source.machine(input)
    if (action === 'account' || action === 'episodeHistory') platformSeen(id, kind)
    return result
  }
  return {
    identity,
    machine,
    expire() {
      const yt = get('youtube-api', 2).source
      if ('expire' in yt) yt.expire()
    },
    prune() {
      for (const id of cache.keys()) if (!instanceRow(id)) cache.delete(id)
    },
    follows(id:number,channel:string) {
      const source=cache.get(id)?.source
      return !!source && 'follows' in source && source.follows(channel)
    },
    forSource(kind: Platform, sourceId: number) {
      const id = Number(
        db.prepare('SELECT collector_instance_id AS id FROM crawl_sources WHERE id=?').get(sourceId)?.id,
      )
      return id && instanceRow(id)?.kind === kind ? get(kind, id).source : undefined
    },
    paused() {
      return (['youtube-api', 'xyz'] as const)
        .flatMap((kind) => platformIds(kind).map((id) => get(kind, id).source.pausedSubscriptions()))
        .flat()
    },
  }
}
