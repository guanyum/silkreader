import { t } from '../i18n.ts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Ban, ChevronRight, Search } from 'lucide-react';
import { useSettingsField, type SettingsMemory } from '@/lib/settings-memory';
import { settingFailure } from '@/lib/settings-save';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { SourceAvatar, sourceAuthorKey } from './source-avatar';
import { XPlatformIcon } from './x-platform-icon';
import { YouTubePlatformIcon } from './youtube-platform-icon';
import { XiaoyuzhouPlatformIcon } from './xiaoyuzhou-platform-icon';

export function SettingsPageHeader({ title, count, back, action }: {
  title: string; count?: number; back: () => void; action?: ReactNode;
}) {
  return <header className="sticky top-0 z-10 flex min-h-14 items-center gap-2 border-b border-border bg-card settings-gutter">
    <Button variant="ghost" size="icon" aria-label={t('返回设置')} onClick={back}><ArrowLeft /></Button>
    <h1 className="settings-page-title flex flex-1 items-center gap-2">
      {title}
      {count !== undefined && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">{count}</span>}
    </h1>
    {action ?? <button type="button" className="p-2 text-sm font-semibold text-primary" onClick={back}>{t('设置')}</button>}
  </header>;
}

type BlockList = {
  authors: { userId?: string; xUserId?: string; authorHandle: string; authorName: string | null; avatarUrl: string | null }[];
  subscriptions: { platform: 'youtube' | 'podcast'; id: number; name: string; url: string; channelId?: string | null; pid?: string; avatarUrl: string | null }[];
};
type Entry = ({ platform: 'x'; userId?: string; handle: string; avatarUrl: string | null } | BlockList['subscriptions'][number]) & {
  key: string; name: string; detail: string;
};
const platforms = { x: 'X', youtube: 'YouTube', podcast: '小宇宙' };
const avatarColors = [
  'bg-blue-100 text-blue-800', 'bg-orange-100 text-orange-800', 'bg-emerald-100 text-emerald-800',
  'bg-violet-100 text-violet-800', 'bg-sky-100 text-sky-800', 'bg-pink-100 text-pink-800', 'bg-slate-100 text-slate-800',
];

function avatarColor(key: string) {
  let hash = 0;
  for (const character of key) hash = (31 * hash + character.codePointAt(0)!) >>> 0;
  return avatarColors[hash % avatarColors.length];
}

function entries(data: BlockList): Entry[] {
  return [
    ...data.authors.map(({ authorHandle, authorName, avatarUrl, userId, xUserId }) => ({
      platform: 'x' as const, handle: authorHandle, userId:userId||xUserId, avatarUrl, key: 'x:' + (userId||xUserId||authorHandle.toLowerCase()),
      name: authorName || authorHandle, detail: authorName && authorName !== authorHandle ? authorHandle : t('账号'),
    })),
    ...data.subscriptions.map(source => ({
      ...source, key: source.platform + ':' + source.id, detail: t(platforms[source.platform]),
    })),
  ];
}

async function readBlocked(signal: AbortSignal, withAvatars = true) {
  const response = await fetch('/api/blocked-authors?scope=all' + (withAvatars ? '' : '&avatars=0'), { cache: 'no-store', signal });
  if (!response.ok) throw new Error();
  return entries(await response.json());
}

export function BlockedAuthorsSetting({ memory, expanded, navigate, onOpenAuthor }: {
  memory?:SettingsMemory; expanded: boolean; navigate: () => void; onOpenAuthor?: (key: string, userId?:string) => void;
}) {
  const [items, setItems] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useSettingsField(memory,'query','');
  const [unresolved, setUnresolved] = useState<string | null>(null);
  const [target, setTarget] = useState<Entry | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener('youtube-sources-changed', refresh);
    window.addEventListener('podcast-sources-changed', refresh);
    return () => {
      window.removeEventListener('youtube-sources-changed', refresh);
      window.removeEventListener('podcast-sources-changed', refresh);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    async function load() {
      try {
        const result = await readBlocked(AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]), expanded);
        if (!controller.signal.aborted) setItems(result);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [revision, expanded]);

  function openAuthor(row: Entry) {
    const key = row.platform === 'x' ? row.handle : sourceAuthorKey(row, row.platform === 'podcast');
    setUnresolved(key ? null : row.key);
    if (key) onOpenAuthor?.(key,row.platform==='x' ? row.userId : undefined);
  }

  async function resume(entry: Entry) {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    setError('');
    try {
      if (!unconfirmed) {
        const signal = AbortSignal.timeout(15_000);
        const response = entry.platform === 'x'
          ? await fetch('/api/blocked-authors?handle=' + encodeURIComponent(entry.handle) + (entry.userId ? '&userId='+entry.userId : ''), { method: 'DELETE', signal })
          : await fetch('/api/' + entry.platform + '-sources/' + entry.id, {
              method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }), signal,
            });
        if (!response.ok) throw new Error(await settingFailure(response));
      }
      if (unconfirmed) {
        await verifyResume(entry, t('当前仍处于屏蔽状态。'));
      } else {
        finishResume(entry);
      }
    } catch (cause) {
      await verifyResume(entry, cause instanceof Error && cause.name === 'Error' ? cause.message : t('网络请求中断。'));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  function finishResume(entry: Entry) {
    setItems(rows => rows?.filter(row => row.key !== entry.key) ?? null);
    setTarget(null);
    if (entry.platform !== 'x') window.dispatchEvent(new Event(entry.platform + '-sources-changed'));
  }

  async function verifyResume(entry: Entry, reason: string) {
    try {
      const rows = await readBlocked(AbortSignal.timeout(10_000));
      setItems(rows);
      setUnconfirmed(false);
      if (!rows.some(row => row.key === entry.key)) finishResume(entry);
      else setError(t('取消屏蔽失败，') + reason);
    } catch {
      setUnconfirmed(true);
      setError(t('未能确认取消屏蔽结果，请检查网络后重新读取名单。'));
    }
  }

  if (!expanded) return (
    <button type="button" className="flex w-full items-center gap-2 rounded-2xl border border-border px-4 py-3.5 text-left text-sm" onClick={navigate}>
      <Ban className="mr-1 size-[19px] text-muted-foreground" />
      <b className="flex-1 font-medium">{t('屏蔽抓取')}</b>
      <span className="text-muted-foreground">{failed ? t('读取失败') : items ? items.length + ' ' + t('位作者') : t('读取中…')}</span>
      <ChevronRight className="size-4 text-muted-foreground" />
    </button>
  );

  const term = query.trim().toLowerCase();
  const shown = items?.filter(row => {
    const identity = row.platform === 'x' ? row.handle : row.url.split('/').pop() ?? '';
    return [row.name, t(platforms[row.platform]), identity].some(value => value.toLowerCase().includes(term));
  });
  return <div className="settings-ui mx-auto min-h-screen max-w-2xl bg-card pb-8">
    <SettingsPageHeader title={t('屏蔽抓取')} count={items?.length} back={navigate} />
    <section className="settings-gutter pt-4">
      <label className="relative block">
        <Search className="absolute left-3.5 top-3 size-4 text-muted-foreground" />
        <input className="h-10 w-full rounded-xl bg-muted pl-10 pr-3 text-base placeholder:text-muted-foreground"
          type="search" aria-label={t('搜索屏蔽名单')} placeholder={t('搜索作者、账号、频道或节目')} value={query} onChange={e => { setUnresolved(null); setQuery(e.target.value); }} />
      </label>
      <p className="my-3.5 text-xs leading-5 text-muted-foreground">{t('已暂停采集新内容，历史帖子会保留。')}</p>
      {failed && <p role="alert" className="mb-3 text-sm text-destructive">{t('屏蔽名单读取失败。')}
        <button type="button" className="text-primary" onClick={() => setRevision(value => value + 1)}>{t('重新读取')}</button>
      </p>}
      {!failed && !shown && <p role="status" className="text-sm text-muted-foreground">{t('读取中…')}</p>}
      {shown && <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
        {!shown.length && <p className="p-5 text-center text-sm text-muted-foreground">{term ? t('没有匹配的作者') : t('当前没有屏蔽中的作者')}</p>}
        {shown.map(row => <div key={row.key} className="flex items-center gap-3 px-3.5 py-3.5">
          <button type="button" className="shrink-0 rounded-full focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t('打开') + ' ' + t(platforms[row.platform]) + ' ' + row.name + ' ' + t('的作者列表')} onClick={() => openAuthor(row)}>
            <SourceAvatar name={row.name} url={row.avatarUrl} colors={avatarColor(row.key)} />
          </button>
          <div className="min-w-0 flex-1">
            <b className="block truncate text-sm font-medium">{row.name}</b>
            <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              {row.platform === 'x' ? <XPlatformIcon className="size-3.5 shrink-0 text-foreground" /> :
                row.platform === 'youtube' ? <YouTubePlatformIcon className="size-4" /> : <XiaoyuzhouPlatformIcon className="size-4" />}
              <span className="truncate">{row.detail}</span>
            </span>
            {unresolved === row.key && <p role="status" className="mt-1 text-xs leading-5 text-muted-foreground">{t('频道尚未解析，暂时无法打开列表')}</p>}
          </div>
          <button type="button" disabled={saving || failed} aria-label={t('取消屏蔽') + ' ' + t(platforms[row.platform]) + ' ' + row.name}
            className="shrink-0 rounded-full border border-border px-3 py-1.5 text-sm font-semibold text-primary disabled:opacity-50"
            onClick={() => { setError(''); setUnconfirmed(false); setTarget(row); }}>{t('取消屏蔽')}</button>
        </div>)}
      </div>}
    </section>
    <AlertDialog open={!!target} onOpenChange={open => { if (!open && !lock.current) setTarget(null); }}>
      <AlertDialogContent className="settings-ui">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('取消屏蔽这个作者？')}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">
            {target && <>{t('恢复采集')} {t(platforms[target.platform])} {t('上「')}{target.name}」{target.platform === 'x' && target.name !== target.handle ? '（' + target.handle + '）' : ''}{t('的新内容。')}</>}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving}>{t('取消')}</AlertDialogCancel>
          <AlertDialogAction disabled={saving} onClick={() => target && void resume(target)}>
            {saving ? t('正在确认…') : unconfirmed ? t('重新读取名单') : error ? t('重试恢复') : t('确认取消屏蔽')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
