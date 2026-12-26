import { t, locale } from '../i18n.ts';
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ReadTrace, readLabels, type Evidence, type ReadDiagnostics, type ReadLabel } from '@/lib/read-diagnostics';
import { readVisiblePixels } from '@/lib/reader-auto-read';

function RecordDetails({ event, previous = false }: { event: Evidence; previous?: boolean }) {
  const { pixels, attempts, at, label, reason } = event;
  return <div className={`grid gap-1 rounded-xl px-3 py-2 text-sm tabular-nums ${previous ? 'bg-amber-500/10' : 'bg-muted/60'}`}>
    <div className="flex justify-between gap-2 font-medium">
      <span>{previous && t('上次异常 ·') + ' '}{t(readLabels[label])}</span>
      <time className="text-muted-foreground">{new Date(at).toLocaleTimeString(locale(),{hour12:false})}</time>
    </div>
    <p>{t(reason)}</p>
    <p>{t('触发时可见高度')} {Math.floor(pixels)} {t('px · 阈值')} {readVisiblePixels} px</p>
    <p>{t('自动标读请求')} {attempts} {t('次 · 重试')} {Math.max(0, attempts-1)} {t('次')}</p>
  </div>;
}

type MarkProps = {
  diagnostics: ReadDiagnostics;
  postId: string;
  kind: string;
  unread: boolean;
  enabled: boolean;
  eligible: boolean;
  remaining?: number;
};

export function ReadDiagnosticMark({ diagnostics, postId, kind, unread, enabled, eligible, remaining }: MarkProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const wasUnread = useRef(unread);
  const trace = useMemo(() => new ReadTrace(diagnostics, postId), [diagnostics, postId]);
  const { current, issue, seen } = useSyncExternalStore(trace.subscribe, trace.snapshot, trace.snapshot);
  useLayoutEffect(() => {
    if (unread && !wasUnread.current) trace.restart();
    wasUnread.current = unread;
    const article = button.current?.closest('article');
    if (!article || !enabled || !eligible || !unread) return;
    return diagnostics.watch(article, trace);
  }, [trace, diagnostics, enabled, eligible, unread]);

  const label: ReadLabel = !eligible ? '排' : !unread ? '读' : !enabled ? '排' : current?.label ?? '待';
  const tone = label === '败' ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200'
    : label === '断' ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'
    : label === '发' ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground';
  const earlier = issue && issue.label !== label;
  const scope = !eligible ? t('不在本次标读范围') : !enabled ? t('自动已读已关闭') : t('在标读范围内');
  return <span className="absolute top-full left-0 z-10" data-post-swipe-ignore onClick={event => event.stopPropagation()}>
    <button ref={button} type="button" data-read-diagnostic={label} aria-haspopup="dialog"
      aria-label={`${t('自动已读诊断，')}${t(readLabels[label])}${earlier ? t('，有异常记录') : ''}`}
      className="grid size-6 place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => setOpen(true)}>
      <span className={`relative grid size-[17px] place-items-center rounded-[5px] text-[11px] leading-none font-medium ${tone}`}>
        {t(label)}
        {earlier && <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-amber-500 ring-1 ring-card" />}
      </span>
    </button>
    {open && <Dialog open onOpenChange={setOpen}>
      <DialogContent className="max-h-[85dvh] gap-3 overflow-y-auto">
        <DialogTitle>{t('自动已读诊断')}</DialogTitle>
        <DialogDescription>{kind} · #{postId} · {t(readLabels[label])}</DialogDescription>
        <div className="grid gap-1">
          <p>{scope} · {seen ? t('曾进入视口') : t('无进入视口记录')}</p>
          {remaining !== undefined && <p>{t('符合筛选的未读跟帖')} {remaining} {t('条')}</p>}
        </div>
        {current && (!earlier || current !== issue) && <RecordDetails event={current} />}
        {!current && <p className="rounded-xl bg-muted/60 p-3">{label==='待'
          ? `${t('本次最大可见高度')} ${Math.floor(trace.maxPixels ?? 0)} ${t('px，标读阈值')} ${readVisiblePixels} px。`
          : t('本次没有自动标读请求记录。')}</p>}
        {earlier && issue && <RecordDetails event={issue} previous />}
        <p className="text-xs text-muted-foreground">{t('帖子在阅读区内露出至少')} {readVisiblePixels} {t('px 即标读。记录仅保留在当前列表。')}</p>
      </DialogContent>
    </Dialog>}
  </span>;
}
