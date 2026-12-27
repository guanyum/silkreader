'use client';

import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { languageLabel, locale, t, translationLanguage } from '../i18n.ts';
import type { Language } from '../../../shared/languages';
import { createPortal } from 'react-dom';
import { ExternalLink, ChevronLeft, LoaderCircle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ReaderSheetHeader } from '@/components/reader-sheet-header';
import type { ArticleBackgroundScroll } from '@/lib/article-navigation';
import { bindArticleImages } from '@/lib/article-images';
import { bindReaderSheetDrag } from '@/lib/reader-sheet-drag';
import './external-link-sheet.css';

export type ExternalLinkArticle = { url: string; title?: string; text?: string; description?: string; imageUrl?: string; kind?: 'x-article'; postXId?: string };
type Preview = { url: string; title: string; html: string; articleId?: number; sourceHash?: string; format?: 'captured-text' };
type TranslationEstimate = { requiresConfirmation: boolean; segmentCount: number; batchCount: number; model: string; service?:string };
type TranslationConfirmation = TranslationEstimate & { target: Language; previous?: Language };
type ArticleTranslation = { language: Language; title: string; html: string };
type Translation = { translationTarget?: Language; previousTranslationTarget?: Language; previousTranslationHtml?: string; previousTranslatedTitle?: string; estimate?: TranslationEstimate; cacheHit?: boolean; status: 'idle' | 'translating' | 'ready' | 'error'; completedBatches: number; totalBatches: number; translatedTitle?: string; translatedHtml?: string; error?: string };
const EMPTY_TRANSLATION: Translation = { status: 'idle', completedBatches: 0, totalBatches: 0 };
function validEstimate(value: unknown): value is TranslationEstimate {
  if (!value || typeof value !== 'object') return false;
  const estimate = value as TranslationEstimate;
  return Number.isSafeInteger(estimate.segmentCount) && estimate.segmentCount >= 0
    && typeof estimate.requiresConfirmation === 'boolean'
    && Number.isSafeInteger(estimate.batchCount) && estimate.batchCount >= 0
    && (estimate.service===undefined || typeof estimate.service==='string')
    && typeof estimate.model === 'string' && estimate.model.length > 0;
}
type ReadingState = { phase: 'loading' | 'ready' | 'error' | 'unavailable'; preview: Preview | null; error: string };
type RequestSession = { controller: AbortController; };
const PREVIEW_TIMEOUT_MS = 20_000;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function webUrl(value: string): string {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function validatedPreview(data: unknown, postXId?: string, requireFull = false): Preview {
  if (!data || typeof data !== 'object' || !('url' in data) || typeof data.url !== 'string' || !webUrl(data.url)
    || !('title' in data) || typeof data.title !== 'string' || !('html' in data) || typeof data.html !== 'string' || !data.html.trim()) {
    throw new Error(t('未收到可阅读的正文，请重试或在原站阅读。'));
  }
  if (postXId && 'sourcePostXId' in data && data.sourcePostXId !== postXId) throw new Error(t('文章来源不匹配，现有内容未替换。'));
  if (requireFull && (!('articleId' in data) || !Number.isSafeInteger(data.articleId) || Number(data.articleId) < 1 || !('sourceHash' in data) || typeof data.sourceHash !== 'string' || !data.sourceHash || (postXId && (!('format' in data) || data.format !== 'captured-text' || !('sourcePostXId' in data) || data.sourcePostXId !== postXId)))) throw new Error(t('未收到可验证的全文版本，现有内容未替换。'));
  return { url: webUrl(data.url), title: data.title, html: data.html,
    articleId: 'articleId' in data && typeof data.articleId === 'number' && Number.isSafeInteger(data.articleId) && data.articleId > 0 ? data.articleId : undefined,
    sourceHash: 'sourceHash' in data && typeof data.sourceHash === 'string' ? data.sourceHash : undefined,
    format: 'format' in data && data.format === 'captured-text' ? 'captured-text' as const : undefined };
}

// The deadline covers both headers and body consumption, even when a transport
// ignores AbortSignal. Only the server's cleaned preview HTML reaches the reader.
async function loadPreview(url: string, controller: AbortController, postXId?: string, preferSaved=false): Promise<Preview | null> {
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error(t('正文加载超时，请重试或在原站阅读。')));
    controller.signal.addEventListener('abort', onAbort, { once: true });
    if (controller.signal.aborted) onAbort();
  });
  const timeout = window.setTimeout(() => controller.abort(), PREVIEW_TIMEOUT_MS);
  try {
    return await Promise.race([aborted, (async () => {
      const route = postXId ? `/api/articles/x-preview?url=${encodeURIComponent(url)}&post=${encodeURIComponent(postXId)}${preferSaved?'&saved=1':''}`
        : `/api/articles/preview?url=${encodeURIComponent(url)}${preferSaved?'&saved=1':''}`;
      const response = await fetch(route, {
        method: 'GET', signal: controller.signal, cache: 'no-store',
      });
      const data: unknown = await response.json().catch(() => {
        throw new Error(response.ok ? t('正文响应格式无效，请重试或在原站阅读。') : `${t('正文加载失败（HTTP')} ${response.status}${t('），请重试或在原站阅读。')}`);
      });
      if (!response.ok) {
        if (postXId && response.status === 422 && data && typeof data === 'object'
          && 'code' in data && data.code === 'X_ARTICLE_UNAVAILABLE') return null;
        const error = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' ? data.error.trim() : '';
        throw new Error(t(error) || `${t('正文加载失败（HTTP')} ${response.status}${t('），请重试或在原站阅读。')}`);
      }
      return validatedPreview(data, postXId);
    })()]);
  } finally {
    window.clearTimeout(timeout);
    controller.signal.removeEventListener('abort', onAbort);
  }
}

export function ExternalLinkSheet({ article, onClose, preferSaved=false, fullscreen = false, onExpand, onBack, backgroundScroll, onCaptureBackgroundScroll }: {
  article: ExternalLinkArticle | null; preferSaved?:boolean; onClose: () => void; fullscreen?: boolean; onExpand: () => void; onBack: () => void;
  backgroundScroll?: ArticleBackgroundScroll; onCaptureBackgroundScroll?: (scroll: ArticleBackgroundScroll) => void;
}) {
  const [confirmation, setConfirmation] = useState<TranslationConfirmation | null>(null);
  const [recaptureBusy, setRecaptureBusy] = useState(false);
  const [recaptureMessage, setRecaptureMessage] = useState('');
  const recaptureSessionRef = useRef<RequestSession | null>(null);
  const [translationBusy, setTranslationBusy] = useState(false);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const confirmationRef = useRef<HTMLDivElement | null>(null);
  const confirmationOpenRef = useRef(false);
  confirmationOpenRef.current = Boolean(confirmation);
  const [reading, setReading] = useState<ReadingState>({ phase: 'loading', preview: null, error: '' });
  const [translation, setTranslation] = useState<Translation>(EMPTY_TRANSLATION);
  // The last complete version remains readable during a replacement, including
  // after cancellation, failed requests or a temporary polling failure.
  const [saved, setSaved] = useState<ArticleTranslation | null>(null);
  const [language, setLanguage] = useState<'original' | 'translated'>('original');
  const translationModelRef = useRef<TranslationEstimate | null>(null);
  const translationSessionRef = useRef<RequestSession | null>(null);
  const positionsRef = useRef({ original: 0, translated: 0 });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const sessionRef = useRef<RequestSession | null>(null);
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const fullscreenRef = useRef(fullscreen);
  const previousFullscreen = useRef(fullscreen);
  const onBackRef = useRef(onBack);
  fullscreenRef.current = fullscreen; onBackRef.current = onBack;
  const titleId = useId();
  const open = article !== null;
  const text = article?.text?.trim() ? article.text : '';
  const xPostId = article?.kind === 'x-article' && /^[1-9]\d{0,24}$/.test(article.postXId ?? '') ? article.postXId : undefined;
  const canRecapture = Boolean(article && webUrl(article.url) && (article.kind !== 'x-article' || xPostId));
  const xPreviewOnly = article?.kind === 'x-article' && !text && (!xPostId || reading.phase === 'unavailable');

  useLayoutEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  function cancelRequest() {
    const session = sessionRef.current;
    sessionRef.current = null; // Invalidate before abort dispatches any callbacks.
    session?.controller.abort();
    const recaptureSession = recaptureSessionRef.current;
    recaptureSessionRef.current = null;
    recaptureSession?.controller.abort();
    const translationSession = translationSessionRef.current;
    translationSessionRef.current = null;
    translationSession?.controller.abort();
  }

  function close() {
    if (fullscreenRef.current) { onBackRef.current(); return; }
    if (closingRef.current) return;
    closingRef.current = true;
    cancelRequest();
    onCloseRef.current();
  }

  async function requestPreview(url: string, postXId?: string) {
    if (closingRef.current || sessionRef.current || recaptureSessionRef.current) return;
    const session: RequestSession = { controller: new AbortController() };
    sessionRef.current = session;
    setReading({ phase: 'loading', preview: null, error: '' });
    try {
      const preview = await loadPreview(url, session.controller, postXId, preferSaved);
      if (sessionRef.current !== session) return;
      setReading({ phase: preview ? 'ready' : 'unavailable', preview, error: '' });
    } catch (error) {
      if (sessionRef.current !== session) return;
      setReading({ phase: 'error', preview: null, error: error instanceof TypeError ? t('网络连接失败，请重试或在原站阅读。') : error instanceof Error ? t(error.message) : t('无法加载正文，请重试或在原站阅读。') });
    } finally {
      if (sessionRef.current === session) sessionRef.current = null;
    }
  }

  async function recaptureArticle() {
    if (!article || !canRecapture || closingRef.current || sessionRef.current || recaptureSessionRef.current || translationSessionRef.current || confirmation) return;
    const session: RequestSession = { controller: new AbortController() };
    recaptureSessionRef.current = session;
    setRecaptureBusy(true);
    setRecaptureMessage(t('正在重新获取链接原文，现有正文仍可阅读…'));
    let timer: number | undefined;
    let onAbort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Error(t('等待采集超时，后台可能仍在处理，请稍后重试。')));
      session.controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    const deadline = window.setTimeout(() => session.controller.abort(), 180_000);
    try {
      let route = '/api/articles/refresh';
      let method = 'POST';
      let taskId = '';
      let next: Preview;
      for (;;) {
        const response = await Promise.race([aborted, (async () => {
          const result = await fetch(route, { method, signal: session.controller.signal, cache: 'no-store',
            ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: article.url, ...(xPostId ? { postXId: xPostId } : {}) }) } : {}),
          });
          const data = await result.json().catch(() => { throw new Error(t('采集响应格式无效，请稍后重试。')); });
          if (!data || typeof data !== 'object') throw new Error(t('采集响应格式无效，请稍后重试。'));
          if (!result.ok || data.status === 'failed' || data.status === 'queue_full') throw new Error(typeof data.error === 'string' ? t(data.error) : `${t('采集失败（HTTP')} ${result.status}${t('），请稍后重试。')}`);
          return data;
        })()]);
        if (recaptureSessionRef.current !== session) return;
        if (response.status === 'ready') {
          next = validatedPreview(response.preview, xPostId, true);
          if (xPostId && (new URL(next.url).pathname.replace(/\/$/, '') !== new URL(article.url).pathname.replace(/\/$/, '')
            || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(new URL(next.url).hostname))) throw new Error(t('文章链接不匹配，现有内容未替换。'));
          break;
        }
        if (!['queued', 'fetching', 'waiting_collector'].includes(response.status)) throw new Error(t('采集状态无效，请稍后重试。'));
        if (typeof response.taskId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(response.taskId) || (taskId && taskId !== response.taskId)) throw new Error(t('采集任务不匹配，请稍后重试。'));
        taskId = response.taskId;
        route = `/api/articles/refresh/${encodeURIComponent(taskId)}`;
        setRecaptureMessage(response.status === 'waiting_collector' ? t('原采集器离线，正在等待它重新上线，现有正文仍可阅读…') : t('正在重新获取链接原文，现有正文仍可阅读…'));
        await Promise.race([aborted, new Promise<void>(resolve => { timer = window.setTimeout(resolve, 1500); })]);
        if (recaptureSessionRef.current !== session) return;
        method = 'GET';
      }
      const previous = reading.preview;
      const unchanged = previous?.articleId === next.articleId && previous?.sourceHash === next.sourceHash;
      if (!unchanged) {
        setTranslation(EMPTY_TRANSLATION);
        setSaved(null);
        translationModelRef.current = null;
        setStatusUnavailable(false);
        setConfirmation(null);
        setLanguage('original');
        positionsRef.current = { original: 0, translated: 0 };
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
      }
      setReading({ phase: 'ready', preview: next, error: '' });
      setRecaptureMessage(unchanged ? t('已核验全文，正文没有变化，现有译文已保留。') : t('已重新采集并核验全文；翻译需另行点击。'));
      // No background generation on refresh. Only check for a language mismatch
      // if the original is still the same version and the cache could be stale.
      if (unchanged && saved?.language !== translationLanguage()) void requestTranslation(undefined, true);
    } catch (error) {
      if (recaptureSessionRef.current === session) setRecaptureMessage(`${t('未能恢复全文：')}${error instanceof Error ? t(error.message) : t('采集失败，请稍后重试。')} ${t('现有内容已保留。')}`);
    } finally {
      window.clearTimeout(deadline);
      if (timer !== undefined) window.clearTimeout(timer);
      session.controller.signal.removeEventListener('abort', onAbort);
      if (recaptureSessionRef.current === session) { recaptureSessionRef.current = null; setRecaptureBusy(false); }
    }
  }

  function changeLanguage(next: 'original' | 'translated') {
    if (scrollRef.current) positionsRef.current[language] = scrollRef.current.scrollTop;
    setLanguage(next);
  }

  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = positionsRef.current[language];
  }, [language]);

  const displayed = language === 'translated' ? saved : null;
  const renderedArticleHtml = displayed?.html ?? reading.preview?.html ?? '';
  // React assigns innerHTML when this prop object changes, even if its string is
  // unchanged. Keep it stable across status/dialog renders so managed image DOM
  // survives; tie the binding to the same object in case React discards the memo.
  const articleHtml = useMemo(() => ({ __html: renderedArticleHtml }), [renderedArticleHtml]);

  useLayoutEffect(() => {
    if (!scrollRef.current || !open) return;
    return bindArticleImages(scrollRef.current, reading.preview?.articleId);
  }, [open, article?.url, article?.imageUrl, reading.preview?.articleId, articleHtml]);

  async function requestTranslation(confirmedEstimate?: TranslationConfirmation, inspectOnly = false) {
    const preview = reading.preview;
    if (closingRef.current || (!inspectOnly && recaptureSessionRef.current) || translationSessionRef.current || !preview?.articleId || !preview.sourceHash) return;
    const session: RequestSession = { controller: new AbortController() };
    translationSessionRef.current = session; // Synchronous lock also covers clicks before React renders.
    const target = translationLanguage();
    setTranslationBusy(true);
    setStatusUnavailable(false);
    setConfirmation(null);
    let onAbort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Error(t('暂时无法读取翻译状态，后台可能仍在处理；点击查看进度恢复。')));
      session.controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    let pollTimer: number | undefined;
    try {
      let method = 'GET';
      let submitted = false;
      let taskModel = statusUnavailable ? translationModelRef.current?.model : undefined;
      let taskService = statusUnavailable ? translationModelRef.current?.service : undefined;
      let mayStart = inspectOnly || !statusUnavailable; // “查看进度” is read-only even if the job has since failed.
      for (;;) {
        const requestDeadline = window.setTimeout(() => session.controller.abort(), PREVIEW_TIMEOUT_MS);
        let data: unknown;
        try {
          data = await Promise.race([aborted, (async () => {
            const query = new URLSearchParams();
            if (taskModel) query.set('model',taskModel);
            if (taskService) query.set('service',taskService);
            const response = await fetch(`/api/articles/${preview.articleId}/${method === 'POST' ? 'translate' : `translation${taskModel ? '?'+query.toString() : ''}`}`, {
              method, signal: session.controller.signal, cache: 'no-store',
              ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceHash: preview.sourceHash, model: taskModel, service:taskService, target, ...(confirmedEstimate?.requiresConfirmation ? { confirmLongArticle: true } : {}), ...(confirmedEstimate?.previous ? { retranslate: true } : {}) }) } : {}),
            });
            const result: unknown = await response.json().catch(() => { throw new Error(`${t('翻译响应无效（HTTP')} ${response.status}${t('），请稍后重试。')}`); });
            if (!response.ok) {
              const error = result && typeof result === 'object' && 'error' in result && typeof result.error === 'string' ? result.error.trim().slice(0, 500) : '';
              throw new Error(t(error) || `${t('翻译请求失败（HTTP')} ${response.status}${t('），请稍后重试。')}`);
            }
            return result;
          })()]);
        } finally { window.clearTimeout(requestDeadline); }
        if (translationSessionRef.current !== session) return;
        if (!data || typeof data !== 'object') throw new Error(t('翻译响应格式无效，请重试。'));
        const result = data as Translation & { articleId?: number; sourceHash?: string };
        if (result.articleId !== preview.articleId || result.sourceHash !== preview.sourceHash || !['idle', 'translating', 'ready', 'error'].includes(result.status) || (method === 'POST' && result.status === 'idle')) {
          throw new Error(t('翻译版本不匹配或响应无效，请重试。'));
        }
        if (!Number.isSafeInteger(result.completedBatches) || !Number.isSafeInteger(result.totalBatches)
          || result.completedBatches < 0 || result.totalBatches < result.completedBatches
          || (result.error !== undefined && typeof result.error !== 'string')) {
          throw new Error(t('翻译响应格式无效，请重试。'));
        }
        if (result.status === 'ready' && (typeof result.translatedHtml !== 'string' || !result.translatedHtml.trim() || typeof result.translatedTitle !== 'string')) {
          throw new Error(t('未收到完整译文，请重试。'));
        }
        if (!validEstimate(result.estimate)) throw new Error(t('无法确认翻译批次，请稍后重试。'));
        if ((result.translationTarget || 'zh') !== target) throw new Error(t('翻译语言已更改，请重试。'));
        const previous = result.previousTranslationTarget !== target ? result.previousTranslationTarget : undefined;
        if (inspectOnly && (!previous || (result.status !== 'idle' && result.status !== 'error'))) return;
        if (previous && typeof result.previousTranslationHtml === 'string' && result.previousTranslationHtml.trim()
          && typeof result.previousTranslatedTitle === 'string') {
          setSaved({ language: previous, title: result.previousTranslatedTitle, html: result.previousTranslationHtml });
          if (!inspectOnly && !submitted && language !== 'translated') changeLanguage('translated');
        }
        if (taskModel && (result.estimate.model !== taskModel || result.estimate.service !== taskService)) throw new Error(t('翻译模型发生变化，请重新确认。'));
        taskModel = result.estimate.model;
        taskService = result.estimate.service;
        translationModelRef.current = result.estimate;
        setTranslation({ ...result, cacheHit: (result.status === 'ready' && !submitted) || (method === 'POST' && result.cacheHit === true) });
        // GET is read-only. Resolve cache/running work before considering a new model call.
        if (method === 'GET' && mayStart && (result.status === 'idle' || result.status === 'error')) {
          if (!validEstimate(result.estimate)) throw new Error(t('无法确认翻译批次，请稍后重试。'));
          const confirmed = confirmedEstimate && confirmedEstimate.target === target && confirmedEstimate.previous === previous
            && confirmedEstimate.model === result.estimate.model && confirmedEstimate.service === result.estimate.service
            && confirmedEstimate.requiresConfirmation === result.estimate.requiresConfirmation;
          if ((previous || result.estimate.requiresConfirmation) && !confirmed) {
            setConfirmation({ ...result.estimate, target, previous });
            return;
          }
          method = 'POST';
          mayStart = false;
          submitted = true;
          continue;
        }
        mayStart = false; // A running job that later fails must wait for another explicit retry.
        if (result.status === 'ready') {
          setSaved({ language: target, title: result.translatedTitle!, html: result.translatedHtml! });
          changeLanguage('translated');
          return;
        }
        if (result.status === 'error' || result.status === 'idle') return;
        await Promise.race([aborted, new Promise<void>(resolve => { pollTimer = window.setTimeout(resolve, 1000); })]);
        if (translationSessionRef.current !== session) return;
        method = 'GET';
      }
    } catch (error) {
      if (translationSessionRef.current !== session) return;
      setStatusUnavailable(true);
      setTranslation(current => ({ ...current, error: error instanceof TypeError ? t('网络连接失败，后台可能仍在处理；点击查看进度恢复。') : error instanceof Error ? t(error.message) : t('暂时无法读取翻译状态，请查看进度。') }));
    } finally {
      if (pollTimer !== undefined) window.clearTimeout(pollTimer);
      session.controller.signal.removeEventListener('abort', onAbort);
      if (translationSessionRef.current === session) { translationSessionRef.current = null; setTranslationBusy(false); }
    }
  }

  useLayoutEffect(() => {
    closingRef.current = false;
    setConfirmation(null);
    setRecaptureBusy(false);
    setRecaptureMessage('');
    setTranslationBusy(false);
    setStatusUnavailable(false);
    setTranslation(EMPTY_TRANSLATION);
    setSaved(null);
    translationModelRef.current = null;
    setLanguage('original');
    positionsRef.current = { original: 0, translated: 0 };
    const previewOnly = article?.kind === 'x-article' && !xPostId;
    setReading({ phase: text || previewOnly ? 'ready' : 'loading', preview: null, error: '' });
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    if (article && !text && !previewOnly) void requestPreview(article.url, xPostId);
    return cancelRequest;
  }, [article?.url, text, xPostId, preferSaved]);

  useLayoutEffect(() => {
    if (!open) return;
    return bindReaderSheetDrag({ getSurface: () => confirmationOpenRef.current ? null : surfaceRef.current, getScrollSurface: () => scrollRef.current,
      getOverlay: () => backdropRef.current, bottom: true, handleOnly: fullscreen, onClose: close });
  }, [open, article?.url, fullscreen]);

  // Keep one modal lifetime while articles change. Save exact inline values and
  // inert attributes so closing restores the page (including a parent overlay).
  useLayoutEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    const surface = surfaceRef.current;
    if (!root || !surface) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const scrollX = backgroundScroll?.x ?? window.scrollX;
    const scrollY = backgroundScroll?.y ?? window.scrollY;
    onCaptureBackgroundScroll?.({ x: scrollX, y: scrollY });
    const body = document.body;
    const html = document.documentElement;
    const properties = ['position', 'top', 'left', 'right', 'width', 'overflow', 'padding-right', 'box-sizing'];
    const previousStyles = properties.map(name => [name, body.style.getPropertyValue(name), body.style.getPropertyPriority(name)]);
    const previousHtmlOverflow = [html.style.getPropertyValue('overflow'), html.style.getPropertyPriority('overflow')];
    const previousScrollBehavior = [html.style.getPropertyValue('scroll-behavior'), html.style.getPropertyPriority('scroll-behavior')];
    const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);
    if (scrollbarWidth) body.style.setProperty('padding-right', `${(parseFloat(window.getComputedStyle(body).paddingRight) || 0) + scrollbarWidth}px`);
    body.style.setProperty('position', 'fixed');
    body.style.setProperty('top', `${-scrollY}px`);
    body.style.setProperty('left', `${-scrollX}px`);
    body.style.setProperty('right', '0');
    body.style.setProperty('width', '100%');
    body.style.setProperty('box-sizing', 'border-box');
    body.style.setProperty('overflow', 'hidden');
    html.style.setProperty('overflow', 'hidden');
    const backgrounds = Array.from(body.children).filter(node => node !== root);
    const previousInert = backgrounds.map(node => [node, node.getAttribute('inert')] as const);
    backgrounds.forEach(node => node.setAttribute('inert', ''));
    const focusTitle = () => (confirmationOpenRef.current ? confirmationRef.current : titleRef.current ?? surface)?.focus({ preventScroll: true });
    focusTitle();
    const focusable = () => Array.from((confirmationOpenRef.current ? confirmationRef.current ?? surface : surface).querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter(node => node.tabIndex >= 0 && !node.closest('[inert]') && node.getClientRects().length > 0 && window.getComputedStyle(node).visibility !== 'hidden');
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (confirmationOpenRef.current) setConfirmation(null); else close();
      } else if (event.key === 'Tab') {
        const nodes = focusable();
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;
        if (!first) { event.preventDefault(); surface.focus({ preventScroll: true }); }
        else if (!nodes.includes(active as HTMLElement) || (event.shiftKey ? active === first : active === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
        }
        event.stopPropagation();
      }
    };
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !(confirmationOpenRef.current ? confirmationRef.current ?? surface : surface).contains(event.target)) focusTitle();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocus, true);
      previousInert.forEach(([node, value]) => value === null ? node.removeAttribute('inert') : node.setAttribute('inert', value));
      previousStyles.forEach(([name, value, priority]) => value ? body.style.setProperty(name, value, priority) : body.style.removeProperty(name));
      previousHtmlOverflow[0] ? html.style.setProperty('overflow', ...previousHtmlOverflow as [string, string]) : html.style.removeProperty('overflow');
      html.style.setProperty('scroll-behavior', 'auto');
      window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
      previousScrollBehavior[0] ? html.style.setProperty('scroll-behavior', ...previousScrollBehavior as [string, string]) : html.style.removeProperty('scroll-behavior');
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!confirmation) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    confirmationRef.current?.focus({ preventScroll: true });
    return () => { if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [confirmation]);

  useLayoutEffect(() => {
    if (previousFullscreen.current === fullscreen) return;
    previousFullscreen.current = fullscreen;
    const label = fullscreen ? t('返回文章浮层') : t('展开为全文阅读');
    surfaceRef.current?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.focus({ preventScroll: true });
  }, [fullscreen]);

  if (!article) return null;
  const preview = reading.preview;
  const sourceUrl = preview?.url || webUrl(article.url);
  const title = displayed?.title || preview?.title || article.title || t('文章阅读');
  const canTranslate = Boolean(preview?.articleId && preview.sourceHash) && (!text || Boolean(preview)) && !xPreviewOnly;
  const unavailable = xPreviewOnly ? t('尚无可验证的文章全文，无法翻译摘要。') : text && !preview ? t('此已保存正文尚无可验证的原文版本，暂不可翻译。') : reading.phase === 'ready' && !canTranslate ? t('此正文暂不可翻译，请重新打开后再试。') : '';
  const hostname = sourceUrl ? new URL(sourceUrl).hostname.replace(/^www\./, '') : '';
  const sourceJump = <a className="external-link-sheet-original inline-flex shrink-0 items-center justify-center rounded-full p-[0.35rem] text-xs text-muted-foreground transition hover:bg-muted hover:text-foreground" href={sourceUrl || undefined} target="_blank" rel="noopener noreferrer" aria-label={t('在新窗口打开原站')} title={`${t('跳转到')} ${hostname || t('原站')}`}>
    <ExternalLink className="size-4" aria-hidden="true" />
  </a>;
  const headerActions = <>{canRecapture && <button type="button" className="grid h-8 min-w-8 place-items-center whitespace-nowrap rounded-full px-1 text-xs text-muted-foreground transition hover:bg-muted disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t('重抓')} title={t('重新采集文章全文')} disabled={recaptureBusy || translationBusy || Boolean(confirmation) || reading.phase === 'loading'} onClick={() => void recaptureArticle()}>
    {recaptureBusy ? <LoaderCircle size={16} className="external-link-sheet-spinner" aria-hidden="true" /> : t('重抓')}
  </button>}{sourceJump}</>;
  // The reading sheet has no keyboard. Its fixed inset must remain native
  // even when a toolbar transition leaves both visual bounds stale.
  return createPortal(
    <div ref={rootRef} className="external-link-sheet-root" data-fullscreen={fullscreen} data-external-link-sheet onClick={event => event.stopPropagation()}>
      <div ref={backdropRef} className="external-link-sheet-backdrop" aria-hidden="true" onClick={fullscreen ? undefined : close} />
      <section ref={surfaceRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className="external-link-sheet-surface" data-fullscreen={fullscreen}>
        {fullscreen ? <header data-reader-sheet-handle className="external-link-sheet-page-header relative touch-none select-none cursor-grab active:cursor-grabbing" aria-label={t('下滑返回文章浮层')}>
          <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-2 h-1.5 w-12 -translate-x-1/2 rounded-full bg-muted-foreground/35" />
          <button type="button" className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t('返回文章浮层')} onClick={onBack}><ChevronLeft className="size-5" />{t('返回')}</button>
          <span className="text-base font-semibold">{t('文章阅读')}</span>
          <div className="ml-auto flex items-center gap-1">{headerActions}</div>
        </header> : <ReaderSheetHeader label={t('下滑关闭文章阅读')} expandLabel={t('展开为全文阅读')} onExpand={onExpand} actions={headerActions} />}
        <div ref={scrollRef} className="external-link-sheet-scroll" tabIndex={0} aria-label={t('文章正文')} aria-busy={!text && !xPreviewOnly && reading.phase === 'loading'}
          onClick={event => {
            // In-page article links scroll only this reader, without modifying
            // the application URL or adding history entries owned by the parent.
            const target = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
            if (!target) return;
            event.preventDefault();
            const id = target.getAttribute('href')?.slice(1);
            const destination = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>('[id]') ?? []).find(node => node.id === id);
            destination?.scrollIntoView({ block: 'start' });
          }}>
          <article className="external-link-sheet-content" lang={displayed?.language}>
            <p className="external-link-sheet-eyebrow">{text && !preview ? t('已保存正文') : xPreviewOnly ? t('X Article · 内容预览') : displayed ? t('{language} · 译文', { language: languageLabel(displayed.language) }) : preview?.format === 'captured-text' ? t('X Article · 已采集全文') : t('网页正文 · 原文')}</p>
            <h2 dir="auto" id={titleId} ref={titleRef} tabIndex={-1} className="external-link-sheet-title">{title}</h2>
            {text && !preview ? <div dir="auto" className="external-link-article external-link-article-text">{text}</div>
              : xPreviewOnly ? <>
                {article.imageUrl && webUrl(article.imageUrl) && <img className="external-link-sheet-cover" src={webUrl(article.imageUrl)} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                {article.description?.trim() && <div dir="auto" className="external-link-article external-link-article-text external-link-sheet-preview">{article.description}</div>}
                <p className="external-link-sheet-preview-note">{xPostId ? t('暂无文章全文，请点击右上角「重抓」重新获取。') : t('尚无文章全文，可在原站阅读。')}</p>
              </>
              : reading.phase === 'loading' ? <div className="external-link-sheet-status" role="status"><LoaderCircle className="external-link-sheet-spinner" size={22} aria-hidden="true" /><p>{t('正在加载文章正文…')}</p></div>
                : reading.phase === 'error' ? <div className="external-link-sheet-status external-link-sheet-error" role="alert">
                  <p>{t('暂时无法在这里阅读')}</p><p className="external-link-sheet-error-detail">{t(reading.error)}</p>
                  <Button type="button" variant="outline" onClick={() => void requestPreview(article.url, xPostId)}><RotateCcw aria-hidden="true" />{t('重新加载')}</Button>
                </div>
                  : preview && <div dir="auto" className={`external-link-article${preview.format === 'captured-text' ? ' external-link-article-captured' : ''}`} dangerouslySetInnerHTML={articleHtml} />}
          </article>
        </div>
        <footer className="external-link-sheet-footer">
          {recaptureMessage && <p className="external-link-sheet-translation-status" role="status" aria-live="polite">{recaptureMessage}</p>}
          {translation.status === 'translating' && !statusUnavailable && <p className="external-link-sheet-translation-status" role="status"><LoaderCircle className="external-link-sheet-spinner" size={14} aria-hidden="true" />{t('正在翻译')}{translation.totalBatches > 0 ? ` · ${translation.completedBatches}/${translation.totalBatches}` : '…'}{t('，可继续阅读原文')}</p>}
          {(translation.status === 'error' || statusUnavailable) && <p className="external-link-sheet-translation-error" role="alert">{t(translation.error || '翻译失败，请点击重试。')}</p>}
          {unavailable && <p id={`${titleId}-translation-note`} className="external-link-sheet-translation-status">{unavailable}</p>}
          {translation.status === 'ready' && <p className="external-link-sheet-translation-status" role="status">{translation.cacheHit ? t('已读取缓存译文') : t('译文已保存')}</p>}
          {saved && <div className="external-link-sheet-languages" role="group" aria-label={t('阅读语言')}>
            <button type="button" aria-pressed={language === 'original'} onClick={() => changeLanguage('original')}>{t('原文')}</button>
            <button type="button" aria-pressed={language === 'translated'} onClick={() => {
              if (language === 'original' && saved.language !== translationLanguage() && !translationBusy) void requestTranslation();
              else changeLanguage('translated');
            }}>{languageLabel(saved.language)}</button>
          </div>}
          {(!saved || statusUnavailable || translation.status === 'error') && <button type="button" className="external-link-sheet-translate" disabled={!canTranslate || recaptureBusy || translationBusy || Boolean(confirmation)} aria-describedby={unavailable ? `${titleId}-translation-note` : undefined} onClick={() => void requestTranslation()}>
            {statusUnavailable ? t('查看翻译进度') : translationBusy ? translation.status === 'translating' ? t('正在翻译…') : t('正在检查…') : translation.status === 'error' ? t('重试翻译') : t('翻译成{language}', { language: languageLabel(translationLanguage()) })}
          </button>}
        </footer>
        {confirmation && <div className="external-link-confirm-backdrop">
          <div ref={confirmationRef} className="external-link-confirm" role="alertdialog" aria-modal="true" aria-labelledby={`${titleId}-confirm`} aria-describedby={`${titleId}-estimate`} tabIndex={-1}>
            <h3 id={`${titleId}-confirm`}>{confirmation.previous
              ? t('现有译文为{previous}，要重新翻译为{language}吗？', { previous: languageLabel(confirmation.previous), language: languageLabel(confirmation.target) })
              : t('翻译这篇长文？')}</h3>
            <div id={`${titleId}-estimate`}>
              <p>{t('使用模型：')}{confirmation.model}</p>
              <p>{t('正文共 {segments} 段，将分 {batches} 批翻译。', { segments: confirmation.segmentCount.toLocaleString(locale()), batches: confirmation.batchCount.toLocaleString(locale()) })}</p>
              <p>{confirmation.previous ? t('确认后才开始翻译，取消将保留现有译文。') : t('确认后才开始调用模型。取消后可继续阅读原文。')}</p>
            </div>
            <div className="external-link-confirm-actions">
              <button type="button" onClick={() => setConfirmation(null)}>{t('取消')}</button>
              <button type="button" onClick={() => void requestTranslation(confirmation)}>{t('确认翻译')}</button>
            </div>
          </div>
        </div>}
      </section>
    </div>, document.body,
  );
}
