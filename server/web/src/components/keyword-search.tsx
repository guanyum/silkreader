import { t } from '../i18n.ts';
import type { Collector } from './collector-instances'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { X } from 'lucide-react'
import { readerJson } from '@/lib/reader-json'
import './keyword-search.css'

export type SearchScope = 'local' | 'external'
type SearchState = {
  fromHistory?: boolean
  query: string
  status: 'idle' | 'loading' | 'processing' | 'succeeded' | 'failed'
  id?: string
  count: number
  error?: string
  collectorInstance?: string | null
  collectorDeletedAt?: string | null
  collectorKind?: string
  partial?: number
  collectorInstanceId?: number
}
type Snapshot = {
  id: string
  query: string
  status: 'running' | 'processing' | 'succeeded' | 'failed'
  count: number
  error?: string
  collectorInstance?: string | null
  collectorDeletedAt?: string | null
  collectorKind?: string
  partial?: number
  collectorInstanceId?: number
}
const idle: SearchState = { query: '', status: 'idle', count: 0 }

export function useXKeywordSearch(enabled: boolean) {
  const [state, setState] = useState<SearchState>(idle)
  const current = useRef<AbortController | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const stop = useCallback(() => {
    current.current?.abort()
    current.current = null
    clearTimeout(timer.current)
  }, [])
  const reset = useCallback(() => {
    stop()
    setState(idle)
  }, [stop])
  // History starts its GET in the same click that enables this panel.
  // A cleanup on that enable transition would abort the new request.
  useEffect(() => {
    if (!enabled) reset()
  }, [enabled, reset])
  useEffect(() => stop, [stop])
  async function start(query: string, existingId?: string, collectorInstanceId?: number) {
    stop()
    if (!query) {
      setState(idle)
      return
    }
    const request = new AbortController()
    current.current = request
    const active = () => current.current === request
    const fail = (error: unknown) => {
      if (active())
        setState((old) => ({
          ...old,
          query,
          status: 'failed',
          error: error instanceof Error ? error.message : t('搜索失败，请重试'),
        }))
    }
    setState({ query, status: 'loading', count: 0, collectorInstanceId })
    const submitTimeout = setTimeout(() => request.abort(new Error(t('请求超时，请重试'))), 15000)
    try {
      const submit = async () => {
        const response = await fetch('/api/reader-search', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query, collectorInstanceId }),
          signal: request.signal,
        })
        const data = await response.json()
        clearTimeout(submitTimeout)
        if (!response.ok || typeof data.id !== 'string') throw new Error(data.error || t('无法创建搜索'))
        return data.id as string
      }
      const jobId = existingId ?? (await submit())
      clearTimeout(submitTimeout)
      let failures = 0
      async function poll() {
        if (!active()) return

        try {
          const job = await readerJson<Snapshot>(
            '/api/reader-search/' + encodeURIComponent(jobId) + '?summary=1',
            request.signal,
            10000,
          )
          if (!active()) return
          failures = 0
          setState({
            fromHistory: !!existingId,
            query: job.query,
            id: job.id,
            status: job.status === 'running' ? 'loading' : job.status,
            error: job.error,
            count: job.count,
            collectorInstance: job.collectorInstance,
            collectorDeletedAt: job.collectorDeletedAt,
            collectorKind: job.collectorKind,
            collectorInstanceId: job.collectorInstanceId,
            partial: job.partial,
          })
          if (job.status === 'succeeded' || job.status === 'failed') return
        } catch (error) {
          if (!active()) return
          const status = (error as { status?: number }).status
          if ((status && status < 500) || ++failures >= 3) {
            fail(error)
            return
          }
        }
        timer.current = setTimeout(() => void poll(), 1500)
      }
      await poll()
    } catch (error) {
      fail(error)
    } finally {
      clearTimeout(submitTimeout)
    }
  }
  return { state, start, reset }
}

type BarProps = {
  openPostId: (id: string) => void
  chosen?: number
  instances: Collector[]
  scope: SearchScope | 'favorites'
  draft: string
  input: RefObject<HTMLInputElement | null>
  busy: boolean
  onScope: (s: SearchScope, id?: number) => void
  onDraft: (value: string) => void
  onSubmit: () => void
  onClose: () => void
}
export function KeywordSearchBar({
  openPostId,
  chosen,
  instances,
  scope,
  draft,
  input,
  busy,
  onScope,
  onDraft,
  onSubmit,
  onClose,
}: BarProps) {
  const labels = { 'x-api': t('X API · 最近 7 天'), 'youtube-api': 'YouTube' }
  const current = scope === 'external' ? instances.find((row) => row.id === chosen) : undefined
  const hint =
    scope === 'favorites'
      ? t('搜索已收藏的帖子')
      : scope === 'local'
        ? t('搜索正文、译文或作者')
        : current?.kind === 'youtube-api'
          ? t('搜索 YouTube 视频')
          : current?.kind === 'x-api'
            ? t('近 7 天 · 相关性')
            : t('搜索 X 帖子')
  const id = draft
    .trim()
    .match(
      /^(?:https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:\w+|i\/web)\/status\/)?([1-9]\d{0,24})(?:[/?#].*)?$/i,
    )?.[1]
  return (
    <div className="w-full min-w-0">
      <form
        className="keyword-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) onSubmit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            onClose()
          }
          if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229))
            e.preventDefault()
        }}
      >
        {scope !== 'favorites' && (
          <select
            className="ci-scope"
            aria-label={t('搜索范围')}
            value={scope === 'local' ? 'local' : (current?.id ?? 'history')}
            onChange={(e) =>
              e.target.value === 'local' ? onScope('local') : onScope('external', Number(e.target.value))
            }
          >
            <option value="local">{t('站内')}</option>
            {scope === 'external' && !current && (
              <option value="history" disabled>
                {t('搜索记录')}
              </option>
            )}
            {(['x-api', 'youtube-api'] as const).map(
              (kind) =>
                instances.some((r) => r.kind === kind) && (
                  <optgroup key={kind} label={t(labels[kind])}>
                    {instances
                      .filter((r) => r.kind === kind)
                      .map((r) => (
                        <option key={r.id} value={r.id} disabled={!r.available}>
                          {[r.name, r.handle, r.reason].filter(Boolean).join(' · ')}
                        </option>
                      ))}
                  </optgroup>
                ),
            )}
          </select>
        )}
        <input
          ref={input}
          className="keyword-query"
          type="search"
          enterKeyHint="search"
          maxLength={100}
          value={draft}
          placeholder={hint}
          aria-label={t('搜索关键词')}
          onChange={(e) => onDraft(e.target.value)}
        />
        <button
          className="keyword-submit"
          type="submit"
          disabled={busy || (scope === 'external' && (!draft.trim() || !current?.available))}
        >
          {t('搜索')}
        </button>
        <button className="keyword-cancel" type="button" onClick={onClose} aria-label={t('取消搜索')}>
          <X size={17} />
        </button>
      </form>
      {scope !== 'favorites' && id && current?.kind !== 'youtube-api' && (
        <button
          type="button"
          className="block py-2 text-left text-sm font-medium text-primary"
          onClick={() => openPostId(id)}
        >
          {t('打开 X 帖子 ·')} {id}
        </button>
      )}
    </div>
  )
}

export function XSearchResults({ state, retry }: { state: SearchState; retry: () => void }) {
  const platform =
    state.collectorKind === 'youtube-api' ? 'YouTube' : state.collectorKind?.startsWith('x-') ? 'X' : ''
  const metadata = [
    state.collectorInstance && state.collectorInstance + (state.collectorDeletedAt ? t('（已删除）') : ''),
    state.collectorKind === 'x-api' && !state.fromHistory && t('近 7 天 · 相关性'),
    state.partial ? t('仅返回部分结果') : '',
  ].filter(Boolean).join(' · ')
  return (
    <section aria-label={t('外部搜索结果')} className="space-y-1 px-4 py-3 text-sm [overflow-wrap:anywhere]">
      <strong>
        {platform} {t('搜索')}{state.query ? ' · ' + state.query : ''}
      </strong>
      {metadata && <div className="text-xs text-muted-foreground">{metadata}</div>}
      <div role="status">
        {state.status === 'idle'
          ? t('输入关键词后搜索所选平台')
          : state.status === 'loading'
            ? t('正在等待 Collector 搜索…')
            : state.status === 'processing'
              ? state.count + ' ' + t('条结果 · AI 待完成')
              : state.status === 'succeeded'
                ? state.count
                  ? state.count + ' ' + t('条结果')
                  : t('没有找到相关帖子')
                : null}
      </div>
      {state.status === 'failed' && (
        <div role="alert">
          {state.error}{' '}
          <button type="button" className="text-primary" onClick={retry}>
            {t('重新搜索')}
          </button>
        </div>
      )}
    </section>
  )
}
