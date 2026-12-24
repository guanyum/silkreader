import { X_ARTICLE_PARSER_VERSION, isXArticleImageUrl } from './x-article-capture.js';
import { ArticleStore } from './article-store.js';
import { fetchPublicArticleImage, type ArticleImage } from './article-fetch.js';

const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const CACHE_TTL = 10 * 60_000;
const MAX_CONCURRENT = 4;
type Fetcher = typeof fetchPublicArticleImage;

/** Only persisted article/media IDs can select upstream URLs. No URL parameter. */
function service(store: ArticleStore, fetcher: Fetcher, now: () => number) {
  const cache = new Map<string, { image: ArticleImage; expires: number }>();
  const active = new Map<string, Promise<ArticleImage>>();
  let bytes = 0;
  const drop = (key: string) => { const entry = cache.get(key); if (entry) bytes -= entry.image.body.byteLength; cache.delete(key); };
  const response = (body: BodyInit | null, status: number, contentType = 'text/plain; charset=utf-8') => new Response(body, { status, headers: {
    'Content-Type': contentType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  } });
  return {
    async image(articleId: string, imageId: string): Promise<Response> {
      if (!/^[1-9]\d*$/.test(articleId) || !Number.isSafeInteger(Number(articleId)) || !/^i\d{1,3}$/.test(imageId)) return response('图片不存在', 404);
      try {
        const article = store.getSourceById(Number(articleId));
        if (!article?.document.images || !Object.hasOwn(article.document.images, imageId)) return response('图片不存在', 404);
        const url = article.document.images[imageId].url;
        if (article.parserVersion !== 'article-preview-v2-images' &&
            !(article.parserVersion === X_ARTICLE_PARSER_VERSION && isXArticleImageUrl(url))) return response('图片不存在', 404);
        const key = `${articleId}/${imageId}`;
        for (const [id, entry] of cache) if (entry.expires <= now()) drop(id);
        const cached = cache.get(key);
        let image: ArticleImage;
        if (cached) { cache.delete(key); cache.set(key, cached); image = cached.image; }
        else {
          let pending = active.get(key);
          if (!pending) {
            if (active.size >= MAX_CONCURRENT) return response('图片正在加载，请稍后重试', 429);
            pending = Promise.resolve().then(() => fetcher(url)).then(result => {
              while (cache.size && (cache.size >= 256 || bytes + result.body.byteLength > MAX_CACHE_BYTES)) drop(cache.keys().next().value!);
              if (result.body.byteLength <= MAX_CACHE_BYTES) { cache.set(key, { image: result, expires: now() + CACHE_TTL }); bytes += result.body.byteLength; }
              return result;
            }).finally(() => { active.delete(key); });
            active.set(key, pending);
          }
          image = await pending;
        }
        return response(new Uint8Array(image.body), 200, image.contentType);
      } catch { return response('图片加载失败，请在原站查看', 502); }
    },
  };
}
export function createArticleImageService(options: { dbFile: string }) {
  return service(new ArticleStore(options), fetchPublicArticleImage, Date.now);
}
export function createArticleImageServiceForTesting(options: { store: ArticleStore; fetcher: Fetcher; now?: () => number }) {
  return service(options.store, options.fetcher, options.now ?? Date.now);
}
