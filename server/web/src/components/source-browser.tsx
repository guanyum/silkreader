import { t } from '../i18n.ts';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ExternalLink, LoaderCircle } from 'lucide-react';
import { isHttpUrl, isMobileSourceViewport, shouldOpenSourceSheet, sourceBrowserHost, xEmbedTarget, type XEmbedTarget } from '@/lib/source-browser';
import { createXWidgetsLoader, observeXEmbed, XEmbedError, type XEmbedFailure, type XEmbedState, type XWidgetsApi } from '@/lib/x-embed';

declare global {
  interface Window { twttr?: XWidgetsApi }
}

const sourceBrowserAnimationMs = 220;
let loadWidgets: ReturnType<typeof createXWidgetsLoader> | null = null;

export type SourceArticlePreview = {
  title?: string;
  description?: string;
  imageUrl?: string;
  displayUrl?: string;
  domain?: string;
};

async function renderXEmbed(container: HTMLDivElement, url: string, target: XEmbedTarget, signal: AbortSignal) {
  if (target.kind === 'unsupported') throw new XEmbedError('unsupported-url');
  loadWidgets ??= createXWidgetsLoader(document, () => window.twttr);
  const api = await loadWidgets();
  if (signal.aborted) return;
  if (target.kind === 'post' ? !api.widgets?.createTweet : !api.widgets?.createTimeline) throw new XEmbedError('widgets-unavailable');
  const options = {
    dnt: true,
    theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  };
  // The official factory resolves when rendering completes, including late
  // completion. Do not infer completion from an iframe's temporary dimensions.
  const widget = target.kind === 'post'
    ? await api.widgets?.createTweet?.(target.postId, container, { ...options, align: 'center' })
    : await api.widgets?.createTimeline?.({ sourceType: 'url', url }, container, {
      ...options, chrome: 'noheader nofooter transparent', height: Math.max(480, container.clientHeight || 640),
    });
  if (!signal.aborted && !widget) throw new XEmbedError('content-unavailable');
}

function embedFailureMessage(failure: XEmbedFailure | null) {
  if (failure === 'script-load' || failure === 'script-timeout') return t('X 嵌入脚本未能加载，可重试或点右上角跳转。');
  if (failure === 'content-timeout') return t('X 暂时未能返回嵌入内容。可以重试，或点右上角跳转到 X。');
  if (failure === 'unsupported-url') return t('这个 X 链接不支持嵌入，请点右上角跳转。');
  return t('X 官方嵌入内容暂时无法加载，可重试或点右上角跳转。');
}

export function SourceLink({ href, className, children, onOpen, 'aria-label': ariaLabel, title }: { href: string; className?: string; children: ReactNode; onOpen: (url: string) => void; 'aria-label'?: string; title?: string }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className={className} aria-label={ariaLabel} title={title} onClick={(event) => handleSourceClick(event, href, onOpen)}>{children}</a>;
}

export function handleSourceClick(event: MouseEvent<HTMLAnchorElement>, href: string, onOpen: (url: string) => void) {
  event.stopPropagation();
  if (!shouldOpenSourceSheet(isMobileSourceViewport(), href)) return;
  event.preventDefault();
  onOpen(href);
}

export function SourceBrowser({ url, article, stacked = false, onClose }: { url: string | null; article?: SourceArticlePreview; stacked?: boolean; onClose: () => void }) {
  const [frameState, setFrameState] = useState<XEmbedState>('loading');
  const [embedFailure, setEmbedFailure] = useState<XEmbedFailure | null>(null);
  const [embedAttempt, setEmbedAttempt] = useState(0);
  const [displayUrl, setDisplayUrl] = useState<string | null>(null);
  const [displayArticle, setDisplayArticle] = useState<SourceArticlePreview | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const xEmbedContainer = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const backdropRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current=onClose;
  const xTarget = useMemo(() => displayUrl && !displayArticle ? xEmbedTarget(displayUrl) : null, [displayArticle, displayUrl]);

  useEffect(() => {
    if (url && isHttpUrl(url)) {
      setDisplayUrl(url);
      setDisplayArticle(article ?? null);
      if (stacked && article) {
        setSheetOpen(true);
        return;
      }
      let secondFrame = 0;
      const firstFrame = window.requestAnimationFrame(() => {
        secondFrame = window.requestAnimationFrame(() => setSheetOpen(true));
      });
      return () => {
        window.cancelAnimationFrame(firstFrame);
        window.cancelAnimationFrame(secondFrame);
      };
    }
    setSheetOpen(false);
    if (!displayUrl) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => {
      setDisplayUrl(null);
      setDisplayArticle(null);
    }, reduceMotion ? 0 : sourceBrowserAnimationMs);
    return () => window.clearTimeout(timer);
  }, [article, displayUrl, stacked, url]);

  useEffect(() => {
    if (!displayUrl || !isHttpUrl(displayUrl)) return;
    if (displayArticle) {
      setFrameState('ready');
      return;
    }
    setFrameState('loading');
    if (xTarget) return;
    const timer = window.setTimeout(() => setFrameState((current) => current === 'ready' ? current : 'blocked'), 5000);
    return () => window.clearTimeout(timer);
  }, [displayArticle, displayUrl, xTarget]);

  useEffect(() => {
    const container = xEmbedContainer.current;
    if (!displayUrl || !xTarget || !container) return;
    // Each attempt gets its own host. A third-party request that finishes after
    // close/retry may still touch the DOM, but only its detached old host.
    const host = document.createElement('div');
    container.replaceChildren(host);
    const controller = new AbortController();
    setEmbedFailure(null);
    const stop = observeXEmbed(
      () => renderXEmbed(host, displayUrl, xTarget, controller.signal),
      (state, failure) => { setFrameState(state); setEmbedFailure(failure ?? null); },
    );
    return () => { stop(); controller.abort(); host.remove(); };
  }, [displayUrl, xTarget, embedAttempt]);

  useEffect(() => {
    if (!displayUrl) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [displayUrl, onClose]);

  useEffect(() => {
    const sheet=sheetRef.current;
    const backdrop=backdropRef.current;
    if(!sheet||!backdrop||!sheetOpen)return;
    let tracking=false;
    let axis:'pending'|'vertical'|'horizontal'='pending';
    let startY=0,startX=0,startedAt=0,offset=0;
    let animationTimer:number|undefined;
    const clearDrag=()=>{
      sheet.style.transition='';sheet.style.transform='';
      backdrop.style.transition='';backdrop.style.opacity='';
    };
    const onTouchStart=(event:TouchEvent)=>{
      if(event.touches.length!==1)return;
      const target=event.target;
      const scrollArea=target instanceof Element?target.closest<HTMLElement>('[data-source-browser-scroll]'):null;
      if(scrollArea&&scrollArea.scrollTop>0){tracking=false;return;}
      tracking=true;axis='pending';offset=0;
      startX=event.touches[0].clientX;startY=event.touches[0].clientY;startedAt=performance.now();
    };
    const onTouchMove=(event:TouchEvent)=>{
      if(!tracking||event.touches.length!==1)return;
      const deltaY=event.touches[0].clientY-startY;
      const deltaX=event.touches[0].clientX-startX;
      if(axis==='pending'&&Math.max(Math.abs(deltaY),Math.abs(deltaX))>=10)axis=Math.abs(deltaY)>Math.abs(deltaX)*1.15?'vertical':'horizontal';
      if(axis!=='vertical'||deltaY<=0)return;
      event.preventDefault();
      offset=Math.min(window.innerHeight,deltaY);
      sheet.style.transition='none';
      sheet.style.transform=`translate3d(0,${offset}px,0)`;
      backdrop.style.transition='none';
      backdrop.style.opacity=String(Math.max(0,1-offset/Math.max(1,sheet.clientHeight)));
    };
    const onTouchEnd=()=>{
      if(!tracking)return;
      tracking=false;
      const velocity=offset/Math.max(1,performance.now()-startedAt);
      const dismiss=axis==='vertical'&&(offset>=88||(offset>=36&&velocity>=0.45));
      sheet.style.transition='transform 220ms cubic-bezier(.22,1,.36,1)';
      backdrop.style.transition='opacity 180ms ease-out';
      sheet.style.transform=dismiss?`translate3d(0,${sheet.clientHeight+32}px,0)`:'translate3d(0,0,0)';
      backdrop.style.opacity=dismiss?'0':'1';
      animationTimer=window.setTimeout(()=>{if(dismiss)closeRef.current();else clearDrag();},sourceBrowserAnimationMs);
    };
    const onTouchCancel=()=>{tracking=false;clearDrag();};
    sheet.addEventListener('touchstart',onTouchStart,{passive:true});
    sheet.addEventListener('touchmove',onTouchMove,{passive:false});
    sheet.addEventListener('touchend',onTouchEnd,{passive:true});
    sheet.addEventListener('touchcancel',onTouchCancel,{passive:true});
    return()=>{
      sheet.removeEventListener('touchstart',onTouchStart);
      sheet.removeEventListener('touchmove',onTouchMove);
      sheet.removeEventListener('touchend',onTouchEnd);
      sheet.removeEventListener('touchcancel',onTouchCancel);
      if(animationTimer!==undefined)window.clearTimeout(animationTimer);
      clearDrag();
    };
  },[displayUrl,sheetOpen]);

  if (!displayUrl || !isHttpUrl(displayUrl)) return null;
  const host = sourceBrowserHost(displayUrl);

  return <div data-source-browser-state={sheetOpen ? 'open' : 'closed'} className="fixed inset-0 z-[90] md:hidden" role="dialog" aria-modal="true" aria-label={t('源页面')}>
    <button ref={backdropRef} type="button" className={`absolute inset-0 bg-black/10 backdrop-blur-xs transition-opacity duration-[220ms] ease-out motion-reduce:transition-none ${sheetOpen ? 'opacity-100' : 'opacity-0'}`} aria-label={t('关闭源页面')} onClick={onClose} />
    <section ref={sheetRef} data-source-browser data-source-browser-scroll={displayArticle ? '' : undefined} className={`absolute inset-x-0 bottom-0 mx-auto w-full max-w-[760px] ${displayArticle?'block min-h-[65dvh] max-h-[92dvh] overflow-y-auto overscroll-contain touch-pan-y [-webkit-overflow-scrolling:touch]':'flex h-[92dvh] flex-col overflow-hidden'} transform-gpu rounded-t-3xl border-x border-t border-border bg-popover text-popover-foreground shadow-lg transition-transform duration-[220ms] ease-out motion-reduce:transition-none ${sheetOpen ? 'translate-y-0' : 'translate-y-full'}`}>
      <header data-source-browser-drag-handle className={`relative z-10 flex h-10 shrink-0 touch-none items-center justify-center bg-popover/95 backdrop-blur-sm ${displayArticle?'sticky top-0':''}`} aria-label={t('下滑关闭源页面')}>
        <span className="h-1.5 w-12 rounded-full bg-muted-foreground/35" />
        <a href={displayUrl} referrerPolicy="no-referrer" data-source-browser-jump className="absolute right-3 top-1 inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2 text-sm font-medium text-primary transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t('跳转到浏览器')} title={t('跳转到浏览器')} onClick={onClose}><ExternalLink className="size-4" />{t('跳转')}</a>
      </header>
      {displayArticle
          ? <article className="mx-auto w-full max-w-2xl px-6 pb-6 pt-4">
              <div className="overflow-hidden rounded-2xl border border-border bg-muted/45">
                {displayArticle.imageUrl && <img src={displayArticle.imageUrl} alt="" className="max-h-[42dvh] w-full object-cover" />}
                <div className="px-4 py-4">
                  <div className="text-xs font-medium text-muted-foreground">X Article</div>
                  {displayArticle.title && <h2 className="mt-2 text-xl font-semibold leading-tight text-foreground">{displayArticle.title}</h2>}
                  {displayArticle.description && <p className="mt-4 whitespace-pre-wrap text-base leading-7 text-foreground">{displayArticle.description}</p>}
                  <div className="mt-4 truncate text-xs text-muted-foreground">{displayArticle.displayUrl || displayArticle.domain || host}</div>
                </div>
              </div>
              <div className="mt-5 rounded-xl border border-border bg-muted/45 px-3 py-2.5 text-sm leading-6 text-muted-foreground">
                {t('X 不允许第三方页面直接内嵌文章，这里展示已抓取的文章预览；可点右上角“跳转”查看全文。')}
              </div>
            </article>
          : <div className="relative min-h-0 flex-1 bg-card">{xTarget
          ? <div data-source-browser-scroll className="size-full overflow-y-auto bg-card px-3 py-4"><div ref={xEmbedContainer} className="mx-auto min-h-full w-full max-w-[550px]" /></div>
          : <iframe key={displayUrl} src={displayUrl} title={host || t('源页面')} className="size-full border-0 bg-background" referrerPolicy="no-referrer" onLoad={() => setFrameState('ready')} />}
        {frameState !== 'ready' && <div className={`absolute inset-0 grid place-items-center px-8 text-center ${frameState === 'blocked' ? 'bg-background' : 'pointer-events-none bg-background/80'}`} role="status" data-x-embed-error={embedFailure ?? undefined}>
          <div className="max-w-xs">
            {(frameState === 'loading' || frameState === 'slow') && <LoaderCircle className="mx-auto mb-3 size-6 animate-spin text-muted-foreground" />}
            <p className="text-sm text-muted-foreground">{frameState === 'slow' ? t('X 加载较慢，仍在等待；也可以重试或点右上角跳转。') : frameState === 'loading' ? (xTarget ? t('正在加载 X 官方嵌入内容…') : t('正在打开源页面…')) : (xTarget ? embedFailureMessage(embedFailure) : t('该页面不允许内嵌预览，请点右上角跳转到浏览器。'))}</p>
            {xTarget && (frameState === 'slow' || frameState === 'blocked') && <button type="button" className="pointer-events-auto mt-3 rounded-full border border-border px-4 py-2 text-sm text-primary" onClick={() => setEmbedAttempt((attempt) => attempt + 1)}>{t('重试')}</button>}
          </div>
        </div>}</div>}
    </section>
  </div>;
}
