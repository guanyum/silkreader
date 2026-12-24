import { X_ARTICLE_MAX_CHARS, X_ARTICLE_PARSER_VERSION, normalizeArticleImages } from './x-article-capture.js';
import { ArticleStore, articleContentHash, type ArticleStoreOptions, type StoredArticle } from './article-store.js';
import { bindArticleImages, escapeHtml, parseArticle, type ArticleImages } from './article-document.js';
import { validatePublicArticleUrl } from './article-fetch.js';
import type { ArticlePreview } from './article-preview.js';

export { X_ARTICLE_PARSER_VERSION };
export type CapturedArticlePost = { xPostId: string; sourceUrl: string | null; bodyRichJson: string; updatedAt?: string };
export class XArticlePreviewError extends Error {
  readonly status: 400 | 422;
  readonly code;
  constructor(invalid = false) {
    super(invalid ? '文章引用无效，请重新打开帖子。' : '尚无可验证的文章全文，无法翻译摘要。');
    this.status = invalid ? 400 : 422;
    this.code = invalid ? 'X_ARTICLE_INVALID_REFERENCE' : 'X_ARTICLE_UNAVAILABLE';
  }
}

function articleUrl(input: unknown): string {
  if (typeof input !== 'string' || input.length > 4096) throw new XArticlePreviewError(true);
  let url: URL;
  try { url = new URL(input); } catch { throw new XArticlePreviewError(true); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash
    || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname)
    || !/^\/i\/article\/[1-9]\d{0,24}\/?$/.test(url.pathname)) throw new XArticlePreviewError(true);
  return `https://x.com${url.pathname.replace(/\/$/, '')}`;
}

// Captures store plain text, not the original X DOM. Preserve paragraphs/line
// breaks; protect explicit code fences/backticks and visible public URL targets.
// Captured markup is always escaped, never treated as trusted source HTML.
function inline(text: string): string {
  return text.split(/(`[^`\n]+`|https?:\/\/[^\s<>"`]+)/g).map(part => {
    if (/^`[^`\n]+`$/.test(part)) return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
    if (/^https?:\/\//.test(part)) {
      try {
        const url = validatePublicArticleUrl(part).href;
        return `<a href="${escapeHtml(url)}">${escapeHtml(part)}</a>`;
      } catch { /* Unsafe destinations remain visible text. */ }
    }
    return escapeHtml(part).replace(/\n/g, '<br>');
  }).join('');
}
function textHtml(text: string): string {
  const parts = text.replace(/\r\n?/g, '\n').split(/(^```[^\n]*\n[\s\S]*?\n```[ \t]*(?:\n|$))/m);
  return parts.map(part => {
    const code = part.match(/^```[^\n]*\n([\s\S]*?)\n```[ \t]*(?:\n|$)$/);
    if (code) return `<pre><code>${escapeHtml(code[1])}</code></pre>`;
    return part.split(/\n\n+/).filter(p => p.trim()).map(p => `<p>${inline(p)}</p>`).join('');
  }).join('');
}

function capturedDocument(title: string, text: string, input: unknown, url: string) {
  const items = normalizeArticleImages(input, text);
  const images: ArticleImages = {};
  let body = '', start = 0;
  for (const [i, image] of (items ?? []).entries()) {
    const id = 'i' + i;
    images[id] = { url: image.url };
    body += textHtml(text.slice(start, image.offset)) + `<img data-silk-image="${id}">`;
    start = image.offset;
  }
  body += textHtml(text.slice(start));
  const html = `<article><h1>${escapeHtml(title)}</h1>${body}</article>`;
  const document = parseArticle(html, url, items ? images : undefined);
  // Preserve existing text-only hashes. IDs alone cannot identify an image change.
  if (items) document.sourceHash = articleContentHash(document);
  return document;
}

// Only generated img elements can occur in this escaped X article markup.
function withoutImages(html: string): string {
  return html.replace(/<img [^>]*>/g, '');
}

function previewOf(article: StoredArticle, owner: string): ArticlePreview {
  return { url: article.canonicalUrl, title: article.document.title,
    html: bindArticleImages(article.document.originalHtml, article.id),
    articleId: article.id, sourceHash: article.sourceHash, format: 'captured-text', sourcePostXId: owner };
}

/** Lookup is by the captured post ID; never scrape X, submit client HTML or
 * combine a parent's card description with another post's article text.
 */
export function createXArticlePreviewService(options: ArticleStoreOptions & {
  hasRefreshedSource?: (postId:string,url:string)=>boolean; loadPost: (xPostId: string) => CapturedArticlePost | undefined;
}) {
  const store = new ArticleStore(options);
  function resolve(input: unknown, postId: unknown, supplied?: CapturedArticlePost): ArticlePreview {
      const url = articleUrl(input);
      if (typeof postId !== 'string' || !/^[1-9]\d{0,24}$/.test(postId)) throw new XArticlePreviewError(true);
      const post = supplied ?? options.loadPost(postId);
      if (!post || post.xPostId !== postId) throw new XArticlePreviewError();
      try {
        const source = new URL(post.sourceUrl ?? '');
        if (!['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(source.hostname)
          || source.protocol !== 'https:' || source.username || source.password
          || !source.pathname.endsWith(`/status/${postId}`)) throw new Error('Invalid capture identity');
        const body = JSON.parse(post.bodyRichJson);
        if (!body || !Array.isArray(body.links)) throw new Error('Missing article identity');
        const articles = body.links.flatMap((link: { url?: unknown; title?: unknown }) => {
          try { return [{ url: articleUrl(link?.url), title: link?.title }]; } catch { return []; }
        });
        // articleText has no per-link identity: reject ambiguous multi-article captures.
        if (new Set(articles.map((link: { url: string }) => link.url)).size !== 1) throw new Error('Ambiguous capture');
        const link = articles.find((link: { url: string }) => link.url === url);
        if (!link || typeof link.title !== 'string' || !link.title.trim() || link.title.length > 300) throw new Error('Article identity mismatch');
        const latest = supplied || options.hasRefreshedSource?.(postId, url)
          ? store.getLatestSource(url, X_ARTICLE_PARSER_VERSION) : undefined;
        if (!supplied && latest) {
          const incomplete = typeof body.articleText !== 'string' || !body.articleText.trim() || body.articleTruncated !== false;
          const storedAt = post.updatedAt ? Date.parse(post.updatedAt) : NaN;
          if (incomplete || latest.checkedAt >= storedAt) return previewOf(latest, postId);
        }
        if (!body || typeof body.articleText !== 'string' || !body.articleText.trim()
          || body.articleTruncated !== false || body.articleText.length > X_ARTICLE_MAX_CHARS
          || (typeof body.articleOriginalLength === 'number' && body.articleOriginalLength > body.articleText.length) || !Array.isArray(body.links)) throw new Error('Incomplete capture');
        const document = capturedDocument(link.title, body.articleText, body.articleImages, url);
        // Reading/favoriting changes posts.updated_at, even though the post may
        // still hold older images. Prefer an explicit refresh for the same text.
        if (latest?.document.images && latest.document.title === document.title &&
            (!document.images || (!supplied && Object.keys(latest.document.images).length >= Object.keys(document.images).length)) &&
            withoutImages(latest.document.originalHtml) === withoutImages(document.originalHtml)) {
          return previewOf(latest, postId);
        }
        const saved = store.storeSource(document, { parserVersion: X_ARTICLE_PARSER_VERSION, canonicalUrl: url, requestedUrl: typeof input === 'string' ? input : url, sourcePostXId: post.xPostId });
        return previewOf(saved, postId);
      } catch (error) {
        if (error instanceof XArticlePreviewError) throw error;
        throw new XArticlePreviewError();
      }
    }
  return {
    stored(id:number, input:unknown, owner:string): ArticlePreview | undefined {
      const article=store.getSourceById(id);
      if(article?.parserVersion!==X_ARTICLE_PARSER_VERSION||article.canonicalUrl!==articleUrl(input))return;
      return previewOf(article, owner);
    },
    preview(input: unknown, postId: unknown) { return resolve(input, postId); },
    capture(input: unknown, postId: unknown, captured: CapturedArticlePost) { return resolve(input, postId, captured); },
    close() { store.close(); },
  };
}
