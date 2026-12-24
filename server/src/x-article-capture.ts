// UTF-16 code units, shared with the reader's capture validation. This bounds
// persisted article text separately from ordinary 4,096-character posts.
export const X_ARTICLE_MAX_CHARS = 100_000;
export const X_ARTICLE_PARSER_VERSION = 'x-article-capture-v1';
export type CapturedArticleImage = { offset: number; url: string };

export function isXArticleImageUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 512 &&
    /^https:\/\/pbs\.twimg\.com\/media\/[\w-]+(?:\.(?:jpe?g|png|webp|gif)|\?format=(?:jpe?g|png|webp|gif)(?:&name=(?:orig|large|medium|small))?)$/.test(value);
}

// Offsets count UTF-16 units up to the preceding block, before its separator.
// Rebase after decoding HTML entities, without searching for repeated paragraphs.
export function normalizeArticleImages(value: unknown, text: string, decode?: (s: string) => string): CapturedArticleImage[] | undefined {
  if (typeof text !== 'string' || !text || !Array.isArray(value) || !value.length || text.length > X_ARTICLE_MAX_CHARS) return;
  const images: CapturedArticleImage[] = [];
  let previous = 0, decoded = 0;
  for (const entry of value.slice(0, 100)) {
    const offset = entry?.offset;
    if (!Number.isSafeInteger(offset) || offset < previous || offset > text.length ||
        (offset !== 0 && offset !== text.length && !text.startsWith('\n\n', offset)) ||
        !isXArticleImageUrl(entry.url)) continue;
    decoded += decode ? decode(text.slice(previous, offset)).length : offset - previous;
    previous = offset;
    images.push({ offset: decoded, url: entry.url });
  }
  return images.length ? images : undefined;
}

type CapturedText = { articleText?: string; articleImages?: CapturedArticleImage[] };
export function mergeArticleImages(existing: CapturedText, incoming: CapturedText, replaceArticle: boolean) {
  if (replaceArticle) return incoming.articleImages;
  if (existing.articleText === incoming.articleText &&
      (incoming.articleImages?.length ?? 0) > (existing.articleImages?.length ?? 0)) return incoming.articleImages;
  return existing.articleImages;
}

export function normalizeCapturedArticle(text: string, metadata: {
  articleTruncated?: boolean; articleOriginalLength?: number;
} = {}) {
  const reported = metadata.articleOriginalLength;
  const originalLength = typeof reported === 'number' && Number.isSafeInteger(reported)
    && reported >= text.length ? reported : text.length;
  let value = text.slice(0, X_ARTICLE_MAX_CHARS);
  // Never leave a split surrogate pair at the storage boundary.
  if (value.length < text.length && /[\uD800-\uDBFF]$/.test(value)) value = value.slice(0, -1);
  return { value, originalLength,
    truncated: metadata.articleTruncated === true || originalLength > value.length };
}
