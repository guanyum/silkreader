import { t } from '../i18n.ts';
'use client';

import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Share2 } from 'lucide-react';
import { postSharePayload, type SharePostData } from '@/lib/post-share';

export type { SharePostData } from '@/lib/post-share';

function imageExtension(mime: string) {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/avif') return 'avif';
  return null;
}

export function PostShareButton({ post, list = false, compact = false, label = t('分享帖子') }: { post: SharePostData; list?: boolean; compact?: boolean; label?: string }) {
  const imageKey = JSON.stringify(post.imageUrls);
  const root = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(!list);
  const [prepared, setPrepared] = useState<{ key: string; files: File[]; failed: boolean } | null>(null);
  const [shareError, setShareError] = useState('');

  useEffect(() => {
    if (!list || !post.imageUrls.length || !root.current || typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '250px' });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [list, imageKey]);

  useEffect(() => {
    setPrepared(null);
    setShareError('');
    if (!visible || !post.imageUrls.length) return;
    const controller = new AbortController();
    void Promise.allSettled(post.imageUrls.map(async (url, index) => {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(t('图片读取失败'));
      const blob = await response.blob();
      const extension = imageExtension(blob.type);
      if (!extension) throw new Error(t('图片格式不支持'));
      return new File([blob], `silk-reader-${index + 1}.${extension}`, { type: blob.type });
    })).then((results) => {
      if (controller.signal.aborted) return;
      const files = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
      setPrepared({ key: imageKey, files, failed: files.length !== post.imageUrls.length });
    });
    return () => controller.abort();
  }, [imageKey, visible]);

  const files = prepared?.key === imageKey ? prepared.files : [];
  const loading = post.imageUrls.length > 0 && prepared?.key !== imageKey;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  let canShareImages = false;
  try { canShareImages = files.length > 0 && typeof navigator.canShare === 'function' && navigator.canShare({ files }); } catch {}
  const imageUnavailable = post.imageUrls.length > 0 && !loading && (prepared?.failed || !canShareImages);
  const disabled = !canShare || loading;
  const title = !canShare ? t('当前浏览器不支持系统分享') : loading ? t('正在准备图片') : imageUnavailable ? post.text.trim() ? t('仅分享文字') : t('仅分享 Silk Reader 链接') : label;

  function share() {
    if (disabled) return;
    setShareError('');
    const data = postSharePayload(post, files, post.imageUrls.length > 0 && !imageUnavailable);
    try {
      void navigator.share(data).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setShareError(t('系统分享未能打开，请重试。'));
      });
    } catch {
      setShareError(t('系统分享未能打开，请重试。'));
    }
  }

  return <span ref={root} data-post-share className="relative z-10 inline-flex shrink-0 items-center">
    <button type="button" className={`inline-flex shrink-0 items-center rounded-full text-muted-foreground transition hover:text-foreground disabled:cursor-wait disabled:opacity-50 ${compact || !list ? 'p-[0.35rem]' : 'p-2'} ${list ? 'hover:bg-background' : 'hover:bg-muted'}`} aria-label={title} title={title} disabled={disabled} onClick={share}><span data-post-share-glyph aria-hidden="true">{loading ? <LoaderCircle className="size-4 animate-spin" /> : <Share2 className="size-4" />}</span></button>
    {imageUnavailable && <span className={list ? 'sr-only' : 'absolute right-0 top-full w-max whitespace-nowrap text-[11px] leading-3 text-muted-foreground'} role="status">{post.text.trim() ? t('仅分享文字') : t('仅分享链接')}</span>}
    {shareError && <span className="absolute right-0 bottom-full z-20 w-max max-w-44 rounded-md bg-popover p-1 text-xs text-destructive shadow-sm" role="alert">{shareError}</span>}
  </span>;
}
