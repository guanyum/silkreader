import { shortKeyword } from '../../../shared/reader-search.ts'
import { t } from '../i18n.ts';
import type { Collector } from './collector-instances'
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { X } from 'lucide-react'
import { readerJson } from '@/lib/reader-json'
import { SourceAvatar } from './source-avatar'
import { XPlatformIcon } from './x-platform-icon'
import { YouTubePlatformIcon } from './youtube-platform-icon'
import { XiaoyuzhouPlatformIcon } from './xiaoyuzhou-platform-icon'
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

export type SearchAuthor = {
  id: number
  platform: 'x' | 'youtube' | 'xyz'
  name: string
  identifier: string | null
  avatarUrl: string | null
}

function AuthorPlatform({ platform }: Pick<SearchAuthor, 'platform'>) {
  const Icon = platform === 'x' ? XPlatformIcon : platform === 'youtube' ? YouTubePlatformIcon : XiaoyuzhouPlatformIcon
  return <span className="shrink-0"><Icon className="size-4" />
    <span className="sr-only">{platform === 'x' ? 'X' : platform === 'youtube' ? 'YouTube' : t('小宇宙')}</span>
  </span>
}

function useAuthorSuggestions(term: string) {
  const [result, setResult] = useState<{ term: string; authors: SearchAuthor[] }>()
  useEffect(() => {
    if (!term) { setResult(undefined); return }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const { authors } = await readerJson<{ authors: SearchAuthor[] }>(
          '/api/search-authors?q=' + encodeURIComponent(term), controller.signal, 5000,
        )
        if (!controller.signal.aborted && Array.isArray(authors)) setResult({ term, authors })
      } catch {
        // Suggestions are optional. Submitting the original keyword must still work.
        if (!controller.signal.aborted) setResult(undefined)
      }
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [term])
  return term && result?.term === term ? result.authors : []
}

type BarProps = {
  author: SearchAuthor | null
  onAuthor: (value: SearchAuthor | null) => void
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
  author,
  onAuthor,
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
  const hint = author ? t('搜索正文或译文') :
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
  const listId = useId()
  const [suggest, setSuggest] = useState(false)
  const [composing, setComposing] = useState(false)
  const [index, setIndex] = useState(-1)
  const local = scope !== 'external'
  const tooShort = local && shortKeyword(draft)
  const showMinimum = tooShort && !composing
  const term = local && suggest && !author && !composing && !/^https?:\/\//i.test(draft.trim()) &&
    !(scope === 'local' && id && id.length >= 15) ? draft.trim() : ''
  const options = useAuthorSuggestions(term)
  const active = options[index]
  function dismiss() {
    setSuggest(false)
    setIndex(-1)
  }
  function select(value: SearchAuthor | null) {
    onAuthor(value)
    input.current?.focus({ preventScroll: true })
    dismiss()
  }
  return (
    <div className="relative w-full min-w-0">
      <form
        className="keyword-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          dismiss()
          if (!busy && !tooShort) onSubmit()
        }}
        onKeyDown={(e) => {
          if (composing || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
            if (e.key === 'Enter') e.preventDefault()
            return
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            if (options.length) dismiss()
            else onClose()
          }
          if (!options.length || e.target !== input.current) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const next = e.key === 'ArrowDown' ? (index + 1) % options.length :
              index <= 0 ? options.length - 1 : index - 1
            setIndex(next)
            document.getElementById(listId + next)?.scrollIntoView({ block: 'nearest' })
          } else if (e.key === 'Enter' && active) {
            e.preventDefault()
            select(active)
          }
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
          aria-describedby={showMinimum ? listId + '-minimum' : undefined}
          role={local ? 'combobox' : undefined}
          aria-autocomplete={local ? 'list' : undefined}
          aria-expanded={local ? !!options.length : undefined}
          aria-controls={options.length ? listId : undefined}
          aria-activedescendant={active ? listId + index : undefined}
          onFocus={() => setSuggest(true)}
          onBlur={dismiss}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onChange={(e) => { setSuggest(true); setIndex(-1); onDraft(e.target.value) }}
        />
        <button
          className="keyword-submit"
          type="submit"
          disabled={busy || tooShort || (scope === 'external' && (!draft.trim() || !current?.available))}
        >
          {t('搜索')}
        </button>
        <button className="keyword-cancel" type="button" onClick={onClose} aria-label={t('取消搜索')}>
          <X size={17} />
        </button>
      </form>
      {showMinimum && (
        <p id={listId + '-minimum'} role="status" className="px-2 pt-1 text-xs text-muted-foreground">
          {t('关键词至少需要 3 个字符')}
        </p>
      )}
      {local && author && (
        <button type="button" className="keyword-author-chip" aria-label={t('移除作者筛选') + ' ' + author.name}
          onMouseDown={e => e.preventDefault()} onClick={() => select(null)}>
          <AuthorPlatform platform={author.platform} />
          <bdi className="truncate">{author.platform === 'x' && author.identifier || author.name}</bdi>
          <X className="size-4 shrink-0" />
        </button>
      )}
      {options.length > 0 && (
        <div id={listId} role="listbox" aria-label={t('搜索作者')} className="keyword-authors">
          {options.map((row, i) => (
            <button type="button" key={row.id} role="option" id={listId + i} aria-selected={index === i}
              tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={() => select(row)}>
              <SourceAvatar name={row.name} url={row.avatarUrl} />
              <span className="min-w-0 flex-1 text-start">
                <bdi className="block truncate font-medium">{row.name}</bdi>
                {row.identifier && row.identifier !== row.name &&
                  <bdi className="block truncate text-xs text-muted-foreground">{row.identifier}</bdi>}
              </span>
              <AuthorPlatform platform={row.platform} />
            </button>
          ))}
        </div>
      )}
      {!author && !options.length && scope !== 'favorites' && id && current?.kind !== 'youtube-api' && (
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
