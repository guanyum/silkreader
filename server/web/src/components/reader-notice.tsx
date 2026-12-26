import { t, locale } from '../i18n.ts';
import { X } from 'lucide-react';

/** The same toolbar-anchored pill is used for unread notices and action errors. */
export function ReaderNotice({error,unread,onDismiss,unit=t('条')}:{unit?:string;error?:string;unread?:{unreadTotal:number;time:string}|null;onDismiss?:()=>void}) {
  if(!error&&!unread)return null;
  return <div data-reader-notice={error?'error':'unread'} className={`absolute top-full left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-card/95 px-4 py-2 text-base font-medium shadow-lg backdrop-blur-xl ${error?'pointer-events-auto flex items-center gap-2 text-red-600 dark:text-red-400':'pointer-events-none text-sky-600 dark:text-sky-400'}`} role={error?'alert':'status'} aria-atomic="true">
    <span>{error&&t(error)||`${t('未读')} ${unread!.unreadTotal.toLocaleString(locale())} ${unit} ${t('· 最后刷新')} ${unread!.time}`}</span>
    {error&&onDismiss&&<button type="button" className="shrink-0 rounded-full p-0.5 transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t('关闭错误提示')} onClick={onDismiss}><X className="size-4"/></button>}
  </div>;
}
