import { SettingsListHeader } from './settings-list-header';
import { SettingsPageHeader } from './settings-management';
import { PodcastLogin } from './podcast-login';
import { SourceAvatar, sourceAuthorKey } from './source-avatar';
import { parsePodcast } from '../../../shared/xiaoyuzhou';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, ChevronDown, ChevronUp, Search, X, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { SourceCategorySelect } from '@/components/source-category-select';
import { useSettingsField, type SettingsMemory } from '@/lib/settings-memory';
import { YouTubePlatformIcon } from './youtube-platform-icon';
import { XiaoyuzhouPlatformIcon } from './xiaoyuzhou-platform-icon';
import { maxManualYouTubeChannels, parseYouTubeChannel } from '../../../shared/youtube';

type Channel = {
  manual: boolean;
  account: boolean;
  pending: boolean;
  titles?: string[];
  id: number;
  channelId?: string | null;
  pid?: string;
  avatarUrl?: string | null;
  category: string;
  name: string;
  url: string;
  enabled: boolean;
  resolved: boolean;
  lastCheckAt: string | null;
  lastError: string | null;
};
type ChannelList = {
  account?: { count: number; connected: boolean; failed: boolean; status?: string };
  configured: boolean;
  sources: Channel[];
};
type ChannelPatch = { enabled: boolean } | { category: string };
type ChannelEdit = { id: number; patch: ChannelPatch; error?: string };
class SubscriptionError extends Error {}
const youtubeEndpoint = '/api/youtube-sources';

function status(channel: Channel) {
  if (channel.lastError) return channel.lastError;
  if (!channel.enabled) return '已暂停';
  if (!channel.lastCheckAt) return '等待首次采集';
  return `上次检查 ${new Date(channel.lastCheckAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

async function request<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method,
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(10_000),
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new SubscriptionError(result?.error || `服务器返回错误（${response.status}）`);
  if (!result) throw new SubscriptionError('没有收到有效的服务器响应');
  return result as T;
}

// Keep the current results during background refresh, never across different queries.
function useChannelLookup<T>(path: string | null, revision: unknown, delay = 0) {
  const [result, setResult] = useState<{ path: string; data?: T }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    let active = true;
    let timeout: ReturnType<typeof setTimeout>;
    const load = async () => {
      timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const data = await request<T>(path, 'GET', undefined, controller.signal);
        if (active) setResult({ path, data });
      } catch {
        if (active) setResult({ path });
      } finally {
        clearTimeout(timeout);
      }
    };
    const timer = setTimeout(load, delay);
    return () => {
      active = false;
      clearTimeout(timer);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [path, revision, delay, attempt]);
  const current = result?.path === path ? result : undefined;
  return {
    data: current?.data,
    failed: !!current && !current.data,
    retry() { setResult(undefined); setAttempt((value) => value + 1); },
  };
}

function scoped(path: string, instanceId?: number) {
  return instanceId ? path + (path.includes('?') ? '&' : '?') + 'collectorInstanceId=' + instanceId : path;
}
function RecentTitles({ channel, podcast, instanceId }: { channel: Channel; podcast: boolean; instanceId?: number }) {
  const lookup = useChannelLookup<{ titles: string[] }>(
    podcast ? null : scoped(`${youtubeEndpoint}/${channel.id}/titles`, instanceId), channel.lastCheckAt,
  );
  const titles = podcast ? (channel.titles ?? []) : lookup.data?.titles;
  return (
    <ul className="my-3 ml-5 space-y-2 border-l-2 border-primary/20 pl-6 text-sm leading-5">
      {lookup.failed ? (
        <li><button className="text-primary" onClick={lookup.retry}>视频标题读取失败，点击重试</button></li>
      ) : !titles ? (
        <li className="text-muted-foreground">正在读取视频标题…</li>
      ) : titles.length ? (
        titles.map((title, index) => (
          <li
            className="relative break-words before:absolute before:top-2 before:-left-[29px] before:size-2 before:rounded-full before:bg-primary/50"
            key={index}
          >
            {title}
          </li>
        ))
      ) : (
        <li className="text-muted-foreground">暂无{podcast ? '单集' : '视频'}</li>
      )}
    </ul>
  );
}

export type ChannelPage = 'pending' | 'all' | 'configured' | null;
export function YouTubeSourcesSetting({
  memory,
  instanceId,
  categories,
  categoryRevision,
  podcast = false,
  page,
  onPage,
  onOpenAuthor,
}: {
  memory?: SettingsMemory;
  categories: readonly string[];
  categoryRevision?: number;
  instanceId?: number;
  podcast?: boolean;
  page?: ChannelPage;
  onPage?: (page: ChannelPage) => void;
  onOpenAuthor?: (key: string) => void;
}) {
  const platform = podcast ? '小宇宙' : 'YouTube';
  const itemLabel = podcast ? '节目' : '频道';
  const categoryTitle = podcast ? '节目分类' : '频道分类';
  const itemContent = podcast ? '单集' : '视频';
  const endpoint = podcast ? '/api/podcast-sources' : youtubeEndpoint;
  const prefix = (podcast ? 'podcast' : 'youtube') + (instanceId ?? '') + '.';
  const [filter, setFilter] = useSettingsField<'pending' | 'all' | 'configured'>(memory, prefix+'filter', page ?? (podcast ? 'all' : 'pending'));
  const [shown, setShown] = useSettingsField(memory, prefix+'shown', 40);
  const [query, setQuery] = useSettingsField(memory, prefix+'query', '');
  const [expanded, setExpanded] = useSettingsField<number | null | undefined>(memory, prefix+'expanded', undefined);
  const [searching, setSearching] = useSettingsField(memory, prefix+'searching', false);
  const [showManual, setShowManual] = useSettingsField(memory, prefix+'showManual', false);
  const focusSearch = useRef(false);
  const [category, setCategory] = useState('');
  const [state, setState] = useState<ChannelList | null>(null);
  const [open, setOpen] = useState(false);
  const [candidate, setCandidate] = useState('');
  const [error, setError] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [removeError, setRemoveError] = useState('');
  // Preserve failed choices on Back, never carry over another mount's in-flight state.
  const editKey = prefix + 'failedEdits';
  const [edits, setEdits] = useState<ChannelEdit[]>((memory?.get(editKey) as ChannelEdit[] | undefined) ?? []);
  useEffect(() => {
    memory?.set(editKey, edits.filter(edit => edit.error));
  }, [memory, editKey, edits]);
  const [busy, setBusy] = useState(false);
  const serial = useRef(false),
    generation = useRef(0);
  async function load() {
    const current = ++generation.current;
    try {
      const value = await request<ChannelList>(scoped(podcast ? endpoint : endpoint + '?summary=1', instanceId));
      if (!Array.isArray(value.sources)) throw new SubscriptionError('订阅列表无效');
      if (current === generation.current && !serial.current) {
        setState(value);
        // A refresh may confirm an interrupted write. Keep every other draft intact.
        setEdits(previous => previous.filter(({ id, patch }) => {
          const row = value.sources.find(source => source.id === id);
          return row && ('category' in patch ? row.category !== patch.category : row.enabled !== patch.enabled);
        }));
        setRemovingId(id => id !== null && value.sources.some(row => row.id === id && row.manual) ? id : null);
        setError('');
      }
    } catch {
      if (current === generation.current && !serial.current)
        setError('暂时无法读取' + platform + itemLabel + '。');
    }
  }
  useEffect(() => {
    void load();
    const refresh = () => {
      if (document.visibilityState === 'visible' && !serial.current) void load();
    };
    const timer = setInterval(refresh, 30_000);
    // The account summary stays mounted behind the instance dialog.
    if (!podcast) {
      window.addEventListener('silk-collectors', refresh);
      window.addEventListener('focus', refresh);
    }
    return () => {
      window.removeEventListener('silk-collectors', refresh);
      window.removeEventListener('focus', refresh);
      clearInterval(timer);
      generation.current++;
    };
  }, [categoryRevision, podcast, instanceId]);

  async function save<T>(
    operation: () => Promise<T>,
    accept: (value: T) => void,
    report: (message: string) => void,
  ) {
    if (serial.current) return;
    serial.current = true;
    setBusy(true);
    let saved = false;
    try {
      generation.current++;
      accept(await operation());
      saved = true;
      window.dispatchEvent(new Event('silk-collectors'));
      window.dispatchEvent(new Event(podcast ? 'podcast-sources-changed' : 'youtube-sources-changed'));
    } catch (error) {
      report(error instanceof SubscriptionError ? error.message
        : error instanceof Error && error.name === 'TimeoutError' ? '请求超时，请检查网络' : '网络连接中断，请稍后重试');
    } finally {
      serial.current = false;
      setBusy(false);
      if (saved) void load();
    }
  }

  function closeAdd() {
    setOpen(false);
    setCandidate('');
    setCategory('');
    setDialogError('');
  }

  function add(event: FormEvent) {
    event.preventDefault();
    const parsed = podcast
      ? parsePodcast(candidate)
        ? { url: candidate.trim() }
        : null
      : parseYouTubeChannel(candidate);
    if (!parsed) {
      setDialogError(podcast ? '请输入小宇宙节目链接。' : '请输入 YouTube 频道链接或 @handle。');
      return;
    }
    if ((!podcast || category !== '') && !categories.includes(category)) {
      setDialogError('请选择默认分类。');
      return;
    }
    setDialogError('');
    void save(
      () => request<Channel>(scoped(endpoint,instanceId), 'POST', { channel: parsed.url, category }),
      () => {
        setShowManual(true);
        closeAdd();
      },
      setDialogError,
    );
  }

  const channels = state?.sources ?? [];
  const manual = channels.filter((channel) => channel.manual);
  const removing = manual.find((channel) => channel.id === removingId);
  const pending = channels.filter((channel) => channel.pending);
  const account = state?.account;

  function discard(edit: ChannelEdit) {
    setEdits(previous => previous.filter(item => item !== edit));
  }
  function change(channel: Channel, body: ChannelPatch) {
    if (serial.current) return;
    const edit = { id: channel.id, patch: body };
    setEdits(previous => [...previous.filter(item =>
      item.id !== channel.id || ('category' in item.patch) !== ('category' in body)), edit]);
    void save(
      () => request(scoped(endpoint + '/' + channel.id,instanceId), 'PATCH', body),
      () => {
        discard(edit);
        setState(
          (previous) =>
            previous && {
              ...previous,
              sources: previous.sources.map((row) =>
                row.id === channel.id
                  ? {
                      ...row,
                      ...body,
                      ...('category' in body ? { pending: false } : { lastError: null, lastCheckAt: null }),
                    }
                  : row,
              ),
            },
        );
      },
      error => setEdits(previous => previous.map(item => item === edit ? {...item, error} : item)),
    );
  }
  function editStatus(channel: Channel) {
    return edits.filter(edit => edit.id === channel.id).map(edit => {
      const field = 'category' in edit.patch ? '分类' : '采集开关';
      return edit.error ? (
        <div key={field} role="alert" className="mt-2 flex flex-wrap items-center gap-1 text-xs text-destructive">
          <span className="min-w-0 break-words">{field}未保存，{edit.error}</span>
          <Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => change(channel, edit.patch)}>重试</Button>
          <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => discard(edit)}>放弃</Button>
        </div>
      ) : <p key={field} role="status" className="mt-2 text-xs text-muted-foreground">正在保存{field}…</p>;
    });
  }
  function select(channel: Channel) {
    const draft = edits.find(edit => edit.id === channel.id && 'category' in edit.patch)?.patch;
    return (
      <SourceCategorySelect
        id={(podcast ? 'podcast' : 'youtube') + '-category-' + channel.id}
        sourceName={channel.name}
        required={!podcast}
        podcast={podcast}
        categories={categories}
        value={draft && 'category' in draft ? draft.category : channel.category}
        disabled={busy}
        onChange={(value) => change(channel, { category: value })}
      />
    );
  }
  function toggle(channel: Channel) {
    const draft = edits.find(edit => edit.id === channel.id && 'enabled' in edit.patch)?.patch;
    const enabled = draft && 'enabled' in draft ? draft.enabled : channel.enabled;
    return (
      <Switch
        checked={enabled}
        disabled={busy}
        aria-label={`${enabled ? '暂停' : '启用'} ${channel.name}`}
        onCheckedChange={(enabled) => change(channel, { enabled })}
      />
    );
  }
  const failure = error && (
    <div role="alert" className="my-3 flex items-center gap-2 text-sm text-destructive">
      {error}
      <Button onClick={() => void load()} variant="ghost" size="sm">
        重新读取
      </Button>
    </div>
  );
  const term = query.trim().toLowerCase();
  const search = useChannelLookup<{ ids: number[] }>(
    page && !podcast && term && state ? scoped(`${youtubeEndpoint}/search?q=${encodeURIComponent(term)}`, instanceId) : null,
    state, 200,
  );
  if (page) {
    const matches = new Set(search.data?.ids);
    const visible = channels.filter(
      (c) =>
        (filter === 'all' || (filter === 'pending' ? (podcast ? !c.category : c.pending) : !!c.category)) &&
        (!term || (podcast
          ? [c.name, c.url, ...(c.titles ?? [])].some((value) => value.toLowerCase().includes(term))
          : matches.has(c.id))),
    );
    return (
      <section className="settings-ui mx-auto min-h-screen max-w-2xl bg-card" aria-label={categoryTitle}>
        <div className="sticky top-0 z-10 bg-card">
          <SettingsPageHeader title={categoryTitle} back={() => onPage?.(null)} />
          {podcast && <p className="settings-gutter pt-3 text-xs leading-5 text-muted-foreground">AI 优先为每集分类，失败时才使用默认分类。</p>}
          <div className="settings-gutter flex flex-wrap items-center gap-1.5 py-3">
            {(
              (podcast ? ['all', 'pending', 'configured'] : ['pending', 'all', 'configured']) as (
                | 'all'
                | 'pending'
                | 'configured'
              )[]
            ).map((key) => (
              <button
                key={key}
                aria-pressed={filter === key}
                className={`rounded-full px-3 py-2 text-xs font-medium max-[360px]:px-2 ${filter === key ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}
                onClick={() => {
                  setFilter(key);
                  setShown(40);
                  setExpanded(undefined);
                  window.scrollTo(0, 0);
                }}
              >
                {key === 'pending'
                  ? podcast
                    ? '未设默认分类'
                    : '待维护 ' + pending.length
                  : key === 'all'
                    ? '全部'
                    : podcast
                      ? '已设默认分类'
                      : '已配置'}
              </button>
            ))}
            <Button
              className="ml-auto"
              size="icon"
              variant="ghost"
              aria-label={'搜索' + itemLabel}
              onClick={() => {
                focusSearch.current = !searching;
                setSearching(!searching);
                setQuery('');
              }}
            >
              {searching ? <X /> : <Search />}
            </Button>
          </div>
          {searching && (
            <div className="settings-gutter pb-3">
              <Input
                autoFocus={focusSearch.current}
                placeholder={'搜索' + itemLabel + '或最近' + itemContent}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setShown(40);
                }}
              />
            </div>
          )}
        </div>
        <div className="settings-gutter space-y-2.5 pb-8">
          {failure}
          {search.failed ? (
            <Button variant="ghost" onClick={search.retry}>搜索失败，点击重试</Button>
          ) : !visible.length && (
            <p className="py-12 text-center text-sm text-muted-foreground">
              {!state
                ? '正在读取' + itemLabel + '…'
                : term
                  ? !podcast && !search.data
                    ? '正在搜索频道…'
                    : '没有匹配的' + itemLabel
                  : filter === 'pending'
                    ? podcast
                      ? '没有未设默认分类的节目'
                      : '没有待维护的频道'
                    : podcast && filter === 'configured' ? '没有已设默认分类的节目' : '暂无' + itemLabel}
            </p>
          )}
          {visible.slice(0, shown).map((channel, i) => {
            const expandedNow = expanded === undefined ? i === 0 : expanded === channel.id;
            const author = sourceAuthorKey(channel, podcast)
              ?? (!podcast && channel.manual && parseYouTubeChannel(channel.url)?.identifier.startsWith('@')
                ? 'yt:manual-' + channel.id : null);
            return (
              <article className="rounded-2xl border border-border p-3" key={channel.id}>
                <div className="flex items-center gap-2">
                  {author && onOpenAuthor ? (
                    <button type="button" className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`打开 ${channel.name} 的${itemContent}列表`} onClick={() => {
                        onOpenAuthor(author);
                      }}>
                      <SourceAvatar name={channel.name} url={channel.avatarUrl} />
                    </button>
                  ) : <SourceAvatar name={channel.name} url={channel.avatarUrl} />}
                  <button
                    type="button"
                    className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left"
                    aria-expanded={expandedNow}
                    onClick={() => setExpanded(expandedNow ? null : channel.id)}
                  >
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{channel.name}</span>
                    {expandedNow ? (
                      <ChevronUp className="size-4 shrink-0" />
                    ) : (
                      <ChevronDown className="size-4 shrink-0" />
                    )}
                  </button>
                  <div className="max-w-[43%] shrink-0">{select(channel)}</div>
                </div>
                {expandedNow && (
                  <>
                    <RecentTitles channel={channel} podcast={podcast} instanceId={instanceId} />
                    <div className="flex items-center gap-2 pl-1 text-xs text-muted-foreground">
                      <span className="min-w-0 flex-1 truncate">
                        {channel.manual
                          ? channel.account
                            ? '手动订阅 · 账号订阅'
                            : '手动订阅'
                          : channel.account
                            ? '账号订阅'
                            : '已取消订阅'}
                      </span>
                      {(channel.manual || channel.account) && (
                        <>
                          {edits.some(edit => edit.id === channel.id && 'enabled' in edit.patch) && '当前'}
                          {channel.enabled ? '采集中' : '已暂停'}
                          {toggle(channel)}
                        </>
                      )}
                    </div>
                  </>
                )}
                {editStatus(channel)}
              </article>
            );
          })}
          {shown < visible.length && (
            <Button className="w-full" variant="ghost" onClick={() => setShown(shown + 40)}>
              加载更多
            </Button>
          )}
        </div>
      </section>
    );
  }
  return (
    <section aria-labelledby={platform + '-sources-heading'}>
      <SettingsListHeader
        icon={podcast ? XiaoyuzhouPlatformIcon : YouTubePlatformIcon}
        title={platform}
        titleId={platform + '-sources-heading'}
        action={'添加' + itemLabel}
        disabled={busy || !state?.configured || (!podcast && manual.length >= maxManualYouTubeChannels)}
        onAdd={() => setOpen(true)}
      />
      {failure}
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border text-sm">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <b className="font-medium">账号订阅</b>
          <span className="text-muted-foreground">
            {!state
              ? '读取中…'
              : account?.failed
                ? podcast
                  ? account.status === 'unavailable' ? '暂时无法同步' : '读取失败，请检查账号授权'
                  : account.status === 'reauth' ? '需要重新授权' : '账号同步失败'
                : account?.connected
                  ? account.status === 'syncing'
                    ? '已连接，正在同步'
                    : account.count + (podcast ? ' 档节目' : ' 个频道')
                  : '未连接'}
          </span>
          {podcast && state?.configured && !account?.connected && <PodcastLogin instanceId={instanceId} onConnected={() => void load()} />}
        </div>
        <button
          className="flex w-full items-center gap-2 px-4 py-3 text-left"
          onClick={() => setShowManual(!showManual)}
          aria-expanded={showManual}
        >
          <b className="flex-1 font-medium">手动订阅</b>
          <span className="text-muted-foreground">
            {manual.length}
            {podcast ? ' 档节目' : ' / ' + maxManualYouTubeChannels}
          </span>
          {showManual ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4 text-muted-foreground" />}
        </button>
        {showManual &&
          (manual.length ? (
            manual.map((channel) => (
              <div key={channel.id} className="flex items-center gap-3 p-3">
                {toggle(channel)}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="truncate font-medium">{channel.name}</b>
                    {select(channel)}
                  </div>
                  <div className="mt-1 truncate text-xs text-muted-foreground">
                    {channel.url.replace('https://www.', '')}
                  </div>
                  <div
                    className={channel.lastError ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
                  >
                    {status(channel)}
                  </div>
                  {editStatus(channel)}
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  onClick={() => { setRemoveError(''); setRemovingId(channel.id); }}
                  aria-label={'移除 ' + channel.name}
                >
                  <Trash2 />
                </Button>
              </div>
            ))
          ) : (
            <p className="p-4 text-muted-foreground">还没有手动订阅。</p>
          ))}
        <button
          className="flex w-full items-center gap-2 px-4 py-3 text-left"
          onClick={() => onPage?.(!podcast && pending.length ? 'pending' : 'all')}
        >
          <b className="flex-1 font-medium">{categoryTitle}</b>
          {!podcast && pending.length > 0 && <span className="text-destructive">{pending.length} 个待维护</span>}
          <ChevronRight className="size-4 text-muted-foreground" />
        </button>
      </div>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !serial.current) closeAdd();
        }}
      >
        <DialogContent className="settings-ui w-[calc(100%-2rem)] sm:max-w-[420px]">
          <DialogHeader className="text-left">
            <DialogTitle>
              添加{platform}
              {itemLabel}
            </DialogTitle>
            <DialogDescription>
              {podcast ? '从启用时起追更新集。' : '只收录启用后发布的公开视频。'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={add} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={platform + '-channel-link'}>{podcast ? '节目链接' : '频道链接或 @handle'}</Label>
              <Input
                id={platform + '-channel-link'}
                placeholder={podcast ? 'https://www.xiaoyuzhoufm.com/podcast/…' : 'https://www.youtube.com/@mkbhd'}
                value={candidate}
                disabled={busy}
                onChange={(event) => {
                  setCandidate(event.target.value);
                  setDialogError('');
                }}
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={Boolean(dialogError)}
              />
            </div>
            <SourceCategorySelect
              id={platform + '-category'}
              categories={categories}
              value={category}
              disabled={busy}
              required={!podcast}
              podcast={podcast}
              onChange={(value) => {
                setCategory(value);
                setDialogError('');
              }}
            />
            {dialogError && (
              <p role="alert" className="text-sm text-destructive">
                {dialogError}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={busy} onClick={closeAdd}>
                取消
              </Button>
              <Button type="submit" disabled={busy || (!podcast && !categories.includes(category))}>
                {busy ? '添加中…' : dialogError ? '重试添加' : '添加'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={!!removing}
        onOpenChange={(next) => {
          if (!next && !serial.current) { setRemovingId(null); setRemoveError(''); }
        }}
      >
        <AlertDialogContent className="settings-ui w-[calc(100%-2rem)] sm:max-w-[420px]">
          <AlertDialogHeader>
            <AlertDialogTitle>移除这个{itemLabel}？</AlertDialogTitle>
            <AlertDialogDescription aria-live="polite">
              {removing?.account
                ? removing.enabled
                  ? '移除手动订阅后仍会通过账号订阅采集。'
                  : '移除手动订阅后，账号订阅会保留，采集仍处于暂停状态。'
                : '将停止采集该' + itemLabel + '的新' + itemContent + '。'}
              已收藏的{itemContent}会保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removeError && <p role="alert" className="text-sm text-destructive">移除失败，{removeError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                const channel = removing;
                if (!channel) return;
                setRemoveError('');
                void save(
                  () => request(scoped(`${endpoint}/${channel.id}`,instanceId), 'DELETE'),
                  () => {
                    setRemovingId(null);
                  },
                  setRemoveError,
                );
              }}
            >
              {busy ? '移除中…' : removeError ? '重试移除' : '确认移除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
