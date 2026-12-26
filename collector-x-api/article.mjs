// X API v2 projections only. All IDs stay strings, including media keys.
export function articleId(url) {
  return /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/i\/article\/([1-9]\d{0,24})\/?(?:[?#].*)?$/.exec(url)?.[1]
}

function key(ref) {
  const value = typeof ref === 'string' ? ref : ref?.media_key ?? ref?.media_id_str ?? ref?.media_id ?? ref?.id
  return typeof value === 'string' && /^(?:\d+_)?\d+$/.test(value) ? value : undefined
}

function photo(ref, media) {
  const id = key(ref)
  if (!id) return
  const matches = media.filter((item) => key(item) === id || (!id.includes('_') && key(item)?.endsWith('_' + id)))
  const image = matches[0] ?? ref
  if (matches.some(item => item.url !== image.url || item.type !== image.type)) return
  if (image?.type !== 'photo' || typeof image.url !== 'string' || image.url.length > 512) return
  if (/^https:\/\/pbs\.twimg\.com\/media\/[\w-]+(?:\.(?:jpe?g|png|webp|gif)|\?format=(?:jpe?g|png|webp|gif)(?:&name=(?:orig|large|medium|small))?)$/.test(image.url))
    return image.url
}

function images(article, media, text, cover) {
  const refs = Array.isArray(article.media_entities) ? article.media_entities : []
  const result = []
  const seen = new Set()
  for (const ref of refs) {
    const url = photo(ref, media)
    if (!url || url === cover || seen.has(url)) continue
    seen.add(url)
    // An expansion lists media, not their positions. Never infer a paragraph
    // from array order. Only use explicit offsets at verified block breaks.
    const pos = ref.offset ?? ref.start
    const anchored = Number.isSafeInteger(pos) && pos >= 0 && pos <= text.length &&
      (pos === 0 || text.startsWith('\n\n', pos))
    result.push({ url, offset: anchored ? pos : text.length })
    if (result.length === 100) break
  }
  return result.sort((a, b) => a.offset - b.offset)
}

export function parseArticle(article, media, links) {
  if (!article) return {}
  const ids = new Set(links.map(l => articleId(l.url)).filter(Boolean))
  if (article.id != null) {
    if (typeof article.id !== 'string' || !/^[1-9]\d{0,24}$/.test(article.id)) return {}
    ids.add(article.id)
  }
  if (ids.size !== 1) return {}
  const [id] = ids
  const previous = links.find(l => articleId(l.url) === id)
  for (let i = links.length - 1; i >= 0; --i) if (articleId(links[i].url) === id) links.splice(i, 1)
  const cover = photo(article.cover_media, media) || previous?.imageUrl
  links.unshift({
    ...previous,
    url: 'https://x.com/i/article/' + id,
    title: article.title || previous?.title,
    description: article.preview_text || previous?.description,
    imageUrl: cover,
    cardType: 'x_article',
  })
  if (typeof article.plain_text !== 'string' || !article.plain_text.trim()) return {}
  const text = article.plain_text.replace(/\r\n?/g, '\n')
  const truncated = text.length > 100000 || article.truncated === true
  const articleImages = truncated ? [] : images(article, media, text, cover)
  return {
    articleText: truncated ? text.slice(0, 100000).replace(/[\uD800-\uDBFF]$/, '') : text,
    articleTruncated: truncated,
    // Server decodes HTML entities before measuring complete text.
    ...(truncated ? { articleOriginalLength: text.length } : {}),
    ...(articleImages.length ? { articleImages } : {}),
  }
}

// Keyword ingestion has a per-hit byte budget. Keep the card and its
// identity even when inline article text would discard the whole capture.
export function searchCapture(capture) {
  if (Buffer.byteLength(JSON.stringify(capture)) <= 48000) return capture
  function compact(item) {
    if (!item) return item
    const { articleText, articleImages, articleTruncated, articleOriginalLength, ...remaining } = item
    return { ...remaining, quotePost: compact(item.quotePost), repostPost: compact(item.repostPost) }
  }
  const small = compact(capture)
  if (Buffer.byteLength(JSON.stringify(small)) <= 48000) return small
  return { ...(capture.authorId ? {authorId:capture.authorId,authorAvatarUrl:capture.authorAvatarUrl} : {}), links: capture.links.filter(l => l.cardType === 'x_article') }
}
