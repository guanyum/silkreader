import { t, locale } from '../i18n.ts';
import { SettingsListHeader } from './settings-list-header';
import { SettingsPageHeader } from './settings-management';
import { PodcastLogin } from './podcast-login';
import { SourceAvatar, sourceAuthorKey } from './source-avatar';
import { parsePodcast } from '../../../shared/xiaoyuzhou';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
  account?: { connected: boolean; failed: boolean; status?: string };
  configured: boolean;
  sources: Channel[];
};
type ChannelPatch = { enabled: boolean } | { category: string };
type ChannelEdit = { id: number; patch: ChannelPatch; error?: string };
class SubscriptionError extends Error {}
const youtubeEndpoint = '/api/youtube-sources';

function status(channel: Channel) {
  if (channel.lastError) return channel.lastError;
  if (!channel.enabled) return t('已暂停');
  if (!channel.lastCheckAt) return t('等待首次采集');
  return `${t('上次检查')} ${new Date(channel.lastCheckAt).toLocaleString(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

async function request<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method,
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(10_000),
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new SubscriptionError(result?.error || `${t('服务器返回错误（')}${response.status}）`);
  if (!result) throw new SubscriptionError(t('没有收到有效的服务器响应'));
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
        <li><button className="text-primary" onClick={lookup.retry}>{t('视频标题读取失败，点击重试')}</button></li>
      ) : !titles ? (
        <li className="text-muted-foreground">{t('正在读取视频标题…')}</li>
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
        <li className="text-muted-foreground">{t('暂无')}{podcast ? t('单集') : t('视频')}</li>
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
  const platform = podcast ? t('小宇宙') : 'YouTube';
  const itemLabel = podcast ? t('节目') : t('频道');
  const categoryTitle = podcast ? t('节目分类') : t('频道分类');
  const itemContent = podcast ? t('单集') : t('视频');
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
      if (!Array.isArray(value.sources)) throw new SubscriptionError(t('订阅列表无效'));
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
        setError(t('暂时无法读取') + platform + itemLabel + '。');
    }
  }
  useEffect(() => {
    void load();
    const refresh = () => {
      if (document.visibilityState === 'visible' && !serial.current) void load();
    };
    const timer = setInterval(refresh, 30_000);
    // Refresh authorization feedback after leaving instance management.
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
        : error instanceof Error && error.name === 'TimeoutError' ? t('请求超时，请检查网络') : t('网络连接中断，请稍后重试'));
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
      setDialogError(podcast ? t('请输入小宇宙节目链接。') : t('请输入 YouTube 频道链接或 @handle。'));
      return;
    }
    if ((!podcast || category !== '') && !categories.includes(category)) {
      setDialogError(t('请选择默认分类。'));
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
      const field = 'category' in edit.patch ? t('分类') : t('采集开关');
      return edit.error ? (
        <div key={field} role="alert" className="mt-2 flex flex-wrap items-center gap-1 text-xs text-destructive">
          <span className="min-w-0 break-words">{field}{t('未保存，')}{edit.error}</span>
          <Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => change(channel, edit.patch)}>{t('重试')}</Button>
          <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => discard(edit)}>{t('放弃')}</Button>
        </div>
      ) : <p key={field} role="status" className="mt-2 text-xs text-muted-foreground">{t('正在保存')}{field}…</p>;
    });
  }
  function select(channel: Channel) {
    const draft = edits.find(edit => edit.id === channel.id && 'category' in edit.patch)?.patch;
    return (
      <SourceCategorySelect
        id={(podcast ? 'podcast' : 'youtube') + '-category-' + channel.id}
        sourceName={channel.name}
        podcast={podcast}
        categories={categories}
        value={draft && 'category' in draft ? draft.category : channel.category ?? ''}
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
        aria-label={`${enabled ? t('暂停') : t('启用')} ${channel.name}`}
        onCheckedChange={(enabled) => change(channel, { enabled })}
      />
    );
  }
  const failure = error && (
    <div role="alert" className="my-3 flex items-center gap-2 text-sm text-destructive">
      {error}
      <Button onClick={() => void load()} variant="ghost" size="sm">
        {t('重新读取')}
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
          <SettingsPageHeader
            title={categoryTitle}
            count={state && (!term || podcast || search.data) ? visible.length : undefined}
            back={() => onPage?.(null)}
          />
          {podcast && <p className="settings-gutter pt-3 text-xs leading-5 text-muted-foreground">{t('AI 优先为每集分类，失败时才使用默认分类。')}</p>}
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
                    ? t('未设默认分类')
                    : t('待维护') + ' ' + pending.length
                  : key === 'all'
                    ? t('全部')
                    : podcast
                      ? t('已设默认分类')
                      : t('已配置')}
              </button>
            ))}
            <Button
              className="ml-auto"
              size="icon"
              variant="ghost"
              aria-label={t('搜索') + itemLabel}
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
                placeholder={t('搜索') + itemLabel + t('或最近') + itemContent}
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
            <Button variant="ghost" onClick={search.retry}>{t('搜索失败，点击重试')}</Button>
          ) : !visible.length && (
            <p className="py-12 text-center text-sm text-muted-foreground">
              {!state
                ? t('正在读取') + itemLabel + '…'
                : term
                  ? !podcast && !search.data
                    ? t('正在搜索频道…')
                    : t('没有匹配的') + itemLabel
                  : filter === 'pending'
                    ? podcast
                      ? t('没有未设默认分类的节目')
                      : t('没有待维护的频道')
                    : podcast && filter === 'configured' ? t('没有已设默认分类的节目') : t('暂无') + itemLabel}
            </p>
          )}
          {visible.slice(0, shown).map((channel, i) => {
            const expandedNow = expanded === undefined ? i === 0 : expanded === channel.id;
            const author = sourceAuthorKey(channel, podcast)
              ?? (!podcast && channel.manual && parseYouTubeChannel(channel.url)?.identifier.startsWith('@')
                ? 'yt:manual-' + channel.id : null);
            return (
              <CategoryRow key={channel.id} name={channel.name} avatarUrl={channel.avatarUrl}
                open={author && onOpenAuthor ? () => onOpenAuthor(author) : undefined} itemContent={itemContent}
                expanded={expandedNow} toggle={() => setExpanded(expandedNow ? null : channel.id)}
                select={select(channel)}>
                {expandedNow && (
                  <>
                    <RecentTitles channel={channel} podcast={podcast} instanceId={instanceId} />
                    <div className="flex items-center gap-2 pl-1 text-xs text-muted-foreground">
                      <span className="min-w-0 flex-1 truncate">
                        {channel.manual
                          ? channel.account
                            ? t('手动订阅 · 账号订阅')
                            : t('手动订阅')
                          : channel.account
                            ? t('账号订阅')
                            : t('已取消订阅')}
                      </span>
                      {(channel.manual || channel.account) && (
                        <>
                          {edits.some(edit => edit.id === channel.id && 'enabled' in edit.patch) && t('当前')}
                          {channel.enabled ? t('采集中') : t('已暂停')}
                          {toggle(channel)}
                        </>
                      )}
                    </div>
                  </>
                )}
                {editStatus(channel)}
              </CategoryRow>
            );
          })}
          {shown < visible.length && (
            <Button className="w-full" variant="ghost" onClick={() => setShown(shown + 40)}>
              {t('加载更多')}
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
        action={t('添加') + itemLabel}
        secondaryAction={podcast && state?.configured && !account?.connected &&
          <PodcastLogin instanceId={instanceId} onConnected={() => void load()} />}
        disabled={busy || !state?.configured || (!podcast && manual.length >= maxManualYouTubeChannels)}
        onAdd={() => setOpen(true)}
      />
      {failure}
      {account?.failed ? (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {podcast
            ? account.status === 'unavailable' ? t('暂时无法同步') : t('读取失败，请检查账号授权')
            : account.status === 'reauth' ? t('需要重新授权') : t('账号同步失败')}
        </p>
      ) : account?.connected && account.status === 'syncing' ? (
        <p role="status" className="mb-2 text-sm text-muted-foreground">{t('已连接，正在同步')}</p>
      ) : null}
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border text-sm">
        <button
          className="flex w-full items-center gap-2 px-4 py-3 text-left"
          onClick={() => setShowManual(!showManual)}
          aria-expanded={showManual}
        >
          <b className="flex-1 font-medium">{t('手动订阅')}</b>
          <span className="text-muted-foreground">
            {manual.length}
            {podcast ? ' ' + t('档节目') : ' / ' + maxManualYouTubeChannels}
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
                  aria-label={t('移除') + ' ' + channel.name}
                >
                  <Trash2 />
                </Button>
              </div>
            ))
          ) : (
            <p className="p-4 text-muted-foreground">{t('还没有手动订阅。')}</p>
          ))}
        <button
          className="flex w-full items-center gap-2 px-4 py-3 text-left"
          onClick={() => onPage?.(!podcast && pending.length ? 'pending' : 'all')}
        >
          <b className="flex-1 font-medium">{categoryTitle}</b>
          {!podcast && pending.length > 0 && <span className="text-xs text-destructive">{pending.length} {t('个待维护')}</span>}
          <span className="text-muted-foreground">{state ? channels.length + (podcast ? ' ' + t('档节目') : ' ' + t('个频道')) : '—'}</span>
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
              {t('添加')}{platform}
              {itemLabel}
            </DialogTitle>
            <DialogDescription>
              {podcast ? t('从启用时起追更新集。') : t('只收录启用后发布的公开视频。')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={add} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={platform + '-channel-link'}>{podcast ? t('节目链接') : t('频道链接或 @handle')}</Label>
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
                {t('取消')}
              </Button>
              <Button type="submit" disabled={busy || (!podcast && !categories.includes(category))}>
                {busy ? t('添加中…') : dialogError ? t('重试添加') : t('添加')}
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
            <AlertDialogTitle>{t('移除这个')}{itemLabel}？</AlertDialogTitle>
            <AlertDialogDescription aria-live="polite">
              {removing?.account
                ? removing.enabled
                  ? t('移除手动订阅后仍会通过账号订阅采集。')
                  : t('移除手动订阅后，账号订阅会保留，采集仍处于暂停状态。')
                : t('将停止采集该') + itemLabel + t('的新') + itemContent + '。'}
              {t('已收藏的')}{itemContent}{t('会保留。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removeError && <p role="alert" className="text-sm text-destructive">{t('移除失败，')}{removeError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('取消')}</AlertDialogCancel>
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
              {busy ? t('移除中…') : removeError ? t('重试移除') : t('确认移除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}


function CategoryRow({
  name,
  detail,
  itemContent,
  avatarUrl,
  open,
  expanded,
  toggle,
  select,
  children,
}: {
  name: string;
  detail?: string | null;
  itemContent: string;
  avatarUrl?: string | null;
  open?: () => void;
  expanded: boolean;
  toggle: () => void;
  select: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="rounded-2xl border border-border p-3">
      <div className="flex items-center gap-2">
        {open ? (
          <button
            type="button"
            className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`${t('打开')} ${name} ${t('的')}${itemContent}${t('列表')}`}
            onClick={open}
          >
            <SourceAvatar name={name} url={avatarUrl} />
          </button>
        ) : (
          <SourceAvatar name={name} url={avatarUrl} />
        )}
        <button
          type="button"
          className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={expanded}
          onClick={toggle}
        >
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {name}
            {detail && detail !== name && (
              <span className="block truncate text-xs font-normal text-muted-foreground">{detail}</span>
            )}
          </span>
          {expanded ? <ChevronUp className="size-4 shrink-0" /> : <ChevronDown className="size-4 shrink-0" />}
        </button>
        <div className="max-w-[43%] shrink-0">{select}</div>
      </div>
      {children}
    </article>
  );
}

type Author = {
  id: number;
  userId: string;
  name: string | null;
  avatarUrl: string | null;
  handle: string | null;
  category: string | null;
};
type AuthorResult = { authors: Author[]; total: number; categories: string[]; hasMore: boolean };
type AuthorDraft = { value: string; error: string };
const directory = '/api/x-authors';

function RecentPosts({ userId }: { userId: string }) {
  const lookup = useChannelLookup<{ posts: { id: number; text: string | null; publishedAt: string | null }[] }>(
    directory + '/' + userId + '/posts',
    userId,
  );
  return (
    <ul className="my-3 ml-5 space-y-2 border-l-2 border-primary/20 pl-6 text-sm leading-5">
      {lookup.failed ? (
        <li>
          <button className="text-primary" onClick={lookup.retry}>
            {t('帖子读取失败，点击重试')}
          </button>
        </li>
      ) : !lookup.data ? (
        <li className="text-muted-foreground">{t('正在读取帖子…')}</li>
      ) : !lookup.data.posts.length ? (
        <li className="text-muted-foreground">{t('暂无帖子')}</li>
      ) : (
        lookup.data.posts.map((post) => (
          <li key={post.id} className="line-clamp-3 break-words">
            {post.text?.trim() || t('媒体帖子')}
          </li>
        ))
      )}
    </ul>
  );
}

export function XAuthorCategories({
  memory,
  onOpenAuthor,
  back,
}: {
  memory?: SettingsMemory;
  onOpenAuthor?: (key: string, userId?: string) => void;
  back: () => void;
}) {
  const [filter, setFilter] = useSettingsField<'all' | 'set' | 'unset'>(memory, 'x.filter', 'all');
  const [query, setQuery] = useSettingsField(memory, 'x.query', '');
  const [searching, setSearching] = useSettingsField(memory, 'x.search', false);
  const [expanded, setExpanded] = useSettingsField<number | null>(memory, 'x.expanded', null);
  const [pages, setPages] = useSettingsField(memory, 'x.pages', 1);
  const [drafts, setDrafts] = useSettingsField<Record<string, AuthorDraft>>(memory, 'x.drafts', {});
  const [result, setResult] = useState<AuthorResult>();
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const focus = useRef(false);
  const path = directory + '?' + new URLSearchParams({ filter, q: query.trim() });
  const cache = useRef<{ path: string; pages: number; result: AuthorResult } | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const latest = cache.current;
    const cached = latest?.path === path ? latest : undefined;
    if (!cached) {
      setResult(undefined);
      cache.current = undefined;
    }
    setLoading(true);
    setError('');
    // Replay only the number of pages previously visible on Back, preserving the anchor and expansion.
    async function load() {
      let page = cached?.pages ?? 0;
      let current = cached?.result;
      try {
        while (page < pages && (!current || current.hasMore)) {
          const after = current?.authors.at(-1)?.id;
          const batch: AuthorResult = await request<AuthorResult>(
            path + (after ? '&after=' + after : ''),
            'GET',
            undefined,
            AbortSignal.any([signal, AbortSignal.timeout(10000)]),
          );
          if (signal.aborted) return;
          current = { ...batch, authors: [...(current?.authors ?? []), ...batch.authors] };
          cache.current = { path, pages: ++page, result: current };
          setResult(current);
        }
      } catch {
        if (!signal.aborted) setError(t('作者列表读取失败'));
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    const timer = setTimeout(load, query.trim() ? 200 : 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, pages, retry]);
  function discard(id: string) {
    setDrafts((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }
  async function change(row: Author, value: string) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const uid = row.userId;
    setDrafts((old) => ({ ...old, [uid]: { value, error: '' } }));
    try {
      await request(directory + '/' + uid, 'PATCH', { category: value || null });
      discard(uid);
      const current = cache.current;
      if (current) {
        const keep = filter === 'all' || !!value === (filter === 'set');
        const authors = current.result.authors.flatMap((a) =>
          a.userId !== uid ? [a] : keep ? [{ ...a, category: value || null }] : [],
        );
        current.result = { ...current.result, authors, total: current.result.total + (keep ? 0 : -1) };
        if (!authors.length && current.result.hasMore) {
          cache.current = undefined;
          setRetry((v) => v + 1);
        }
        setResult(current.result);
      }
    } catch (cause) {
      const error = cause instanceof SubscriptionError ? cause.message : t('请检查网络后重试');
      setDrafts((old) => ({ ...old, [uid]: { value, error } }));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }
  function reset() {
    setExpanded(null);
    setPages(1);
  }
  return (
    <section className="settings-ui mx-auto min-h-screen max-w-2xl bg-card" aria-label={t('作者分类')}>
      <div className="sticky top-0 z-10 bg-card">
        <SettingsPageHeader title={t('作者分类')} back={back} count={result?.total} />
        <p className="settings-gutter pt-3 text-xs leading-5 text-muted-foreground">
          {t('AI 未能分类时，优先用来源分类，再用作者分类。')}
        </p>
        <div className="settings-gutter flex flex-wrap items-center gap-1.5 py-3">
          {(
            [
              ['all', t('全部')],
              ['unset', t('未设默认分类')],
              ['set', t('已设默认分类')],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              disabled={saving}
              aria-pressed={filter === key}
              className={
                'rounded-full px-3 py-2 text-xs font-medium max-[360px]:px-2 ' +
                (filter === key ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')
              }
              onClick={() => {
                if (key !== filter) {
                  setFilter(key);
                  reset();
                }
              }}
            >
              {label}
            </button>
          ))}
          <Button
            className="ml-auto"
            size="icon"
            variant="ghost"
            aria-label={searching ? t('关闭搜索') : t('搜索作者')}
            disabled={saving}
            onClick={() => {
              focus.current = !searching;
              setSearching(!searching);
              setQuery('');
              reset();
            }}
          >
            {searching ? <X /> : <Search />}
          </Button>
        </div>
        {searching && (
          <div className="settings-gutter pb-3">
            <Input
              autoFocus={focus.current}
              type="search"
              placeholder={t('搜索昵称或账号')}
              aria-label={t('搜索昵称或账号')}
              value={query}
              disabled={saving}
              onChange={(event) => {
                setQuery(event.target.value);
                reset();
              }}
            />
          </div>
        )}
      </div>
      <div className="settings-gutter space-y-2.5 pb-8">
        {result?.authors.map((row) => {
          const draft = drafts[row.userId];
          const name = row.name || row.handle || row.userId;
          return (
            <CategoryRow
              key={row.userId}
              name={name}
              detail={row.handle}
              avatarUrl={row.avatarUrl}
              itemContent={t('帖子')}
              expanded={expanded === row.id}
              toggle={() => setExpanded(expanded === row.id ? null : row.id)}
              open={onOpenAuthor ? () => onOpenAuthor(row.handle || '@' + row.userId, row.userId) : undefined}
              select={
                <SourceCategorySelect
                  id={'x-category-' + row.id}
                  categories={result.categories}
                  value={draft?.value ?? row.category ?? ''}
                  disabled={saving || loading}
                  sourceName={name}
                  onChange={(value) => void change(row, value)}
                />
              }
            >
              {expanded === row.id && <RecentPosts userId={row.userId} />}
              {draft?.error && (
                <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-destructive">
                  {t('分类未保存，')}{draft.error}
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={saving || loading}
                    onClick={() => void change(row, draft.value)}
                  >
                    {t('重试')}
                  </Button>
                  <Button variant="ghost" size="xs" disabled={saving} onClick={() => discard(row.userId)}>
                    {t('放弃')}
                  </Button>
                </div>
              )}
            </CategoryRow>
          );
        })}
        {loading ? (
          <p className="text-center text-sm text-muted-foreground">{t('正在读取作者…')}</p>
        ) : error ? (
          <Button variant="ghost" onClick={() => setRetry((v) => v + 1)}>
            {error}{t('，点击重试')}
          </Button>
        ) : !result?.authors.length ? (
          <p className="py-12 text-center text-sm text-muted-foreground">{t('没有匹配的作者')}</p>
        ) : (
          result.hasMore && (
            <Button className="w-full" variant="ghost" disabled={saving} onClick={() => setPages((n) => n + 1)}>
              {t('加载更多')}
            </Button>
          )
        )}
      </div>
    </section>
  );
}
