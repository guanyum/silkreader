import { t } from '../i18n.ts';
import { useEffect, useRef, useState } from 'react'
import { historyOptions } from '@/lib/author-actions'
import { readerJson } from '@/lib/reader-json'
import type { Collector } from './collector-instances'
import { Button } from '@/components/ui/button'

type State = {
  id?: string
  runId?: number
  status: string
  observedCount?: number
  error?: string
}

export function AuthorHistory({
  author,
  userId,
  channelId,
  podcast,
  tail,
  choose,
  append,
  instances,
  disabled,
}: {
  author: string
  userId?: string
  channelId?: string | null
  podcast?: { pid: string; instanceId?: number }
  tail?: { id: string; xPostId: string }
  choose: (cap: 'fetch_author_history', platform: 'x' | 'youtube') => Promise<number | undefined>
  append: () => void
  instances: Collector[]
  disabled: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [empty, setEmpty] = useState(false)
  const active = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      active.current?.abort()
    },
    [],
  )
  const rows = historyOptions(instances, podcast ? 'xyz' : channelId ? 'youtube' : 'x', podcast?.instanceId)
  const unavailable = rows.length === 1 && !rows[0].available ? rows[0].reason || t('暂不可用') : ''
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
    setEmpty(false)
    try {
      const id = podcast ? podcast.instanceId : await choose('fetch_author_history', channelId ? 'youtube' : 'x')
      if (!id || signal.aborted) return
      const beforeId = Number(tail.id)
      let url: string
      let body: object
      let status: (job: State) => string
      if (podcast) {
        url =
          '/api/podcast-sources/channel/' + encodeURIComponent(podcast.pid) + '/history?collectorInstanceId=' + id
        body = { beforeId }
        status = (job) => url + '&jobId=' + job.id
      } else if (channelId) {
        url = '/api/reader-search/channel/history'
        body = { collectorInstanceId: id, channelId, beforeId }
        status = (job) => url + '/' + job.id
      } else {
        const path = '/api/authors/' + encodeURIComponent(author.replace(/^@/, '')) + '/refresh'
        url = path + '?collectorInstanceId=' + id + '&beforeId=' + encodeURIComponent(tail.xPostId)
        body = { userId }
        status = () => path + (userId ? '?userId=' + userId : '')
      }
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        body: JSON.stringify(body),
      })
      const job = (await response.json()) as State
      if (!response.ok) throw Error(job.error || t('暂时无法补抓'))
      const statusUrl = status(job)
      const deadline = Date.now() + 135000
      while (!signal.aborted && Date.now() < deadline) {
        const state = await readerJson<State>(statusUrl, signal)
        if (signal.aborted) return
        if (!podcast && !channelId && state.runId !== job.runId) throw Error(t('作者任务已变化，请重试'))
        if (state.status === 'failed') throw Error(state.error || t('补抓失败，请重试'))
        if (state.status === 'success' || state.status === 'classifying') {
          setEmpty(!state.observedCount)
          if (state.observedCount) append()
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 1200))
      }
      if (!signal.aborted) throw Error(t('补抓超时，请稍后重试'))
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : t('补抓失败，请重试'))
    } finally {
      active.current = null
      if (!signal.aborted) setBusy(false)
    }
  }
  return (
    <div className="flex min-h-14 flex-col items-center gap-2 px-4 pb-6 text-sm text-muted-foreground">
      <Button
        type="button"
        variant="outline"
        disabled={busy || disabled || !!unavailable}
        onClick={() => void request()}
      >
        {busy ? t('正在补抓…') : t('补抓更早内容')}
      </Button>
      {empty && <span role="status">{t('本次未抓到更早内容')}</span>}
      {unavailable && (
        <span>
          {rows[0].name} · {unavailable}
        </span>
      )}
      {error && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}
