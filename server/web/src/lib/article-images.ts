const ARTICLE_IMAGES_MAX_RETAINED_BYTES = 64 * 1024 * 1024;
const ARTICLE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const ARTICLE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

function showImageFailure(image: HTMLImageElement, reason = '图片加载失败') {
  if (!image.parentNode) return;
  const notice = image.ownerDocument.createElement('span');
  notice.className = 'external-link-image-failure';
  notice.setAttribute('role', 'img');
  const alt = image.getAttribute('alt')?.trim().slice(0, 160);
  const message = `${alt ? `${alt}：` : ''}${reason}，可通过顶部“跳转”在原站查看。`;
  notice.setAttribute('aria-label', message);
  notice.textContent = message;
  image.replaceWith(notice);
}

/** Only server-issued article media paths are fetched. Native <img> requests cannot
 * carry the reader marker, so HTML contains inert data paths until this binding runs. */
export function bindArticleImages(root: HTMLElement, articleId?: number): () => void {
  let disposed = false;
  let retainedBytes = 0;
  const queue: HTMLImageElement[] = [];
  const requests = new Map<HTMLImageElement, { controller: AbortController; timer: number }>();
  const blobs = new Map<HTMLImageElement, string>();
  const scheduled = new Set<HTMLImageElement>();
  const images = Array.from(root.querySelectorAll<HTMLImageElement>('img'));
  const onError = (event: Event) => showImageFailure(event.currentTarget as HTMLImageElement);
  for (const image of images) image.addEventListener('error', onError);

  async function load(image: HTMLImageElement) {
    const path = image.getAttribute('data-article-image-src') || '';
    const expected = new RegExp(`^/api/articles/${articleId}/images/i\\d+$`);
    if (!Number.isSafeInteger(articleId) || !expected.test(path)) { showImageFailure(image); return; }
    if (retainedBytes >= ARTICLE_IMAGES_MAX_RETAINED_BYTES) { showImageFailure(image, '本页图片加载量已达上限'); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20_000);
    requests.set(image, { controller, timer });
    try {
      const response = await fetch(path, { method: 'GET', headers: { 'x-silk-request': 'reader' },
        signal: controller.signal, credentials: 'same-origin', mode: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer' });
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || '';
      const length = Number(response.headers.get('content-length'));
      if (!response.ok || !ARTICLE_IMAGE_TYPES.has(type) || length > ARTICLE_IMAGE_MAX_BYTES || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new Error('Invalid article image');
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > ARTICLE_IMAGE_MAX_BYTES) { await reader.cancel(); throw new Error('Article image too large'); }
          chunks.push(new Uint8Array(value));
        }
      } finally { reader.releaseLock(); }
      if (disposed) return;
      if (controller.signal.aborted) throw new Error('Article image timed out');
      if (!size) throw new Error('Empty article image');
      if (retainedBytes + size > ARTICLE_IMAGES_MAX_RETAINED_BYTES) { showImageFailure(image, '本页图片加载量已达上限'); return; }
      retainedBytes += size;
      const url = URL.createObjectURL(new Blob(chunks, { type }));
      blobs.set(image, url);
      image.referrerPolicy = 'no-referrer'; image.loading = 'lazy'; image.decoding = 'async';
      image.src = url;
    } catch {
      if (!disposed) showImageFailure(image);
    } finally {
      window.clearTimeout(timer); requests.delete(image); drain();
    }
  }
  function drain() {
    while (!disposed && requests.size < 4 && queue.length) void load(queue.shift()!);
  }
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const image = entry.target as HTMLImageElement;
      observer?.unobserve(image);
      if (scheduled.has(image)) continue;
      scheduled.add(image); queue.push(image);
    }
    drain();
  }, { root, rootMargin: '240px' }) : null;
  for (const image of images) {
    if (!image.hasAttribute('data-article-image-src')) continue;
    if (observer) observer.observe(image);
    else { scheduled.add(image); queue.push(image); }
  }
  drain();
  return () => {
    disposed = true; observer?.disconnect(); queue.length = 0;
    for (const image of images) image.removeEventListener('error', onError);
    for (const { controller, timer } of requests.values()) { window.clearTimeout(timer); controller.abort(); }
    for (const [image, url] of blobs) {
      if (image.getAttribute('src') === url) image.removeAttribute('src');
      URL.revokeObjectURL(url);
    }
    blobs.clear(); retainedBytes = 0;
  };
}
