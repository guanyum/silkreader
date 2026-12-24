import { useEffect, useRef, useState } from 'react'
import { readerJson } from '@/lib/reader-json'
import type { Collector } from './collector-instances'
import { Button } from '@/components/ui/button'

type State = {
  id?: string
  runId?: number
  status: string
  observedCount?: number
  error?: string
  hasMore?: number
}

export function AuthorHistory({
  author,
  channelId,
  podcast,
  tail,
  choose,
  append,
  instances,
  disabled,
}: {
  author: string
  channelId?: string | null
  podcast?: { pid: string; instanceId?: number }
  tail?: { id: string; xPostId: string }
  choose: (
    cap: 'fetch_author_history',
    platform: 'x' | 'youtube',
    exclude: number[],
  ) => Promise<number | undefined>
  append: () => void
  instances: Collector[]
  disabled: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [exhausted, setExhausted] = useState<number[]>([])
  const active = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      active.current?.abort()
    },
    [],
  )
  const rows = instances.filter((c) => {
    if (!c.enabled || !c.capabilities.includes('fetch_author_history')) return false
    if (podcast) return c.kind === 'xyz' && c.id === podcast.instanceId && c.available
    if (channelId) return c.kind === 'youtube-api'
    return (c.kind === 'x-api' && !!c.accountId)
  })
  const available = rows.filter((c) => !exhausted.includes(c.id))
  // Retain the footer height until the local cursor has loaded the inserted rows.
  // Otherwise the browser clamps scrollY when the user is at the very bottom.
  if (!rows.length) return null
  if (!tail) return <div aria-hidden="true" className="h-14" />
  async function request() {
    if (active.current || disabled || !tail) return
    const controller = new AbortController()
    const { signal } = controller
    active.current = controller
    setBusy(true)
    setError('')
    try {
      const id = podcast
        ? podcast.instanceId
        : await choose('fetch_author_history', channelId ? 'youtube' : 'x', exhausted)
      if (!id || signal.aborted) return
      const beforeId = Number(tail.id)
      let url: string
      let body: object
      let status: (job: State) => string
      if (podcast) {
        url = '/api/podcast-sources/channel/' + encodeURIComponent(podcast.pid) + '/history?collectorInstanceId=' + id
        body = { beforeId }
        status = (job) => url + '&jobId=' + job.id
      } else if (channelId) {
        url = '/api/reader-search/channel/history'
        body = { collectorInstanceId: id, channelId, beforeId }
        status = (job) => url + '/' + job.id
      } else {
        const path = '/api/authors/' + encodeURIComponent(author.replace(/^@/, '')) + '/refresh'
        url = path + '?collectorInstanceId=' + id + '&beforeId=' + encodeURIComponent(tail.xPostId)
        body = {}
        status = () => path
      }
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        body: JSON.stringify(body),
      })
      const job = (await response.json()) as State
      if (!response.ok) throw Error(job.error || '暂时无法补抓')
      const statusUrl = status(job)
      const deadline = Date.now() + 135000
      while (!signal.aborted && Date.now() < deadline) {
        const state = await readerJson<State>(statusUrl, signal)
        if (signal.aborted) return
        if (!podcast && !channelId && state.runId !== job.runId) throw Error('作者任务已变化，请重试')
        if (state.status === 'failed') throw Error(state.error || '补抓失败，请重试')
        if (state.status === 'success' || state.status === 'classifying') {
          if (!state.observedCount || state.hasMore === 0) setExhausted((ids) => [...ids, id])
          if (state.observedCount) append()
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 1200))
      }
      if (!signal.aborted) throw Error('补抓超时，请稍后重试')
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : '补抓失败，请重试')
    } finally {
      active.current = null
      if (!signal.aborted) setBusy(false)
    }
  }
  return (
    <div className="flex min-h-14 flex-col items-center gap-2 px-4 pb-6 text-sm text-muted-foreground">
      {available.length ? (
        <Button
          type="button"
          variant="outline"
          disabled={busy || disabled || !available.some((c) => c.available)}
          onClick={() => void request()}
        >
          {busy ? '正在补抓…' : '补抓更早内容'}
        </Button>
      ) : (
        <span role="status">没有更早的可用内容</span>
      )}
      {error && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}
