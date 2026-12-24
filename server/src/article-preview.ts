import { articleRefreshRegression, type ArticleRefreshSnapshot } from './article-refresh-guard.js';
import { parseBoundedSrcset } from './article-srcset.js';
import { ArticleStore, articleContentHash, type ArticleStoreOptions } from './article-store.js';
import { parse, parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5';
import { selectArticleBody, articleText, isArticleExcluded, isArticleHidden, ArticleParseError, parseArticle, bindArticleImages, escapeHtml, type ArticleImages, type ArticleDocument } from './article-document.js';
import { ARTICLE_MAX_HTML_BYTES, ARTICLE_FETCH_TIMEOUT_MS, ArticleFetchError, recordArticleUrlRejection, fetchPublicArticle, fetchPublicGithubCommitPatch, githubCommitPatchUrl, validatePublicArticleUrl, type GithubCommitPatch } from './article-fetch.js';

export const ARTICLE_PREVIEW_MAX_URL_LENGTH = 8192;
export const ARTICLE_PREVIEW_MAX_CONCURRENT = 2;
export const ARTICLE_PREVIEW_CACHE_ENTRIES = 20;
export const ARTICLE_PREVIEW_CACHE_BYTES = 16 * 1024 * 1024;
export const ARTICLE_PREVIEW_CACHE_TTL_MS = 60_000;

export type ArticlePreview = Readonly<{ url: string; title: string; html: string; articleId?: number; sourceHash?: string; format?: 'captured-text'; sourcePostXId?: string }>;
type PreviewErrorKind = keyof typeof errorDetails;
const errorDetails = {
  REFRESH_ERROR_PAGE: { status: 422, message: '本次原站返回错误提示页，未替换原来可用的正文' },
  REFRESH_TRUNCATED: { status: 422, message: '本次正文与旧版开头一致，但响应在段落中途截断，未替换原来可用的正文' },
  REFRESH_BODY_LOSS: { status: 422, message: '本次提取遗漏了原站仍保留的正文段落，未替换原来可用的正文' },
  REFRESH_CODE_LOSS: { status: 422, message: '本次提取遗漏了原站仍保留的代码块，未替换原来可用的正文' },
  REFRESH_TABLE_LOSS: { status: 422, message: '本次提取遗漏了原站仍保留的表格，未替换原来可用的正文' },
  REFRESH_MEDIA_LOSS: { status: 422, message: '本次提取遗漏了原站仍保留的图片或视频引用，未替换原来可用的正文' },
  NO_BODY: { status: 422, message: '未识别到可读取的文章正文，请打开原站查看' },
  RATE_LIMITED: { status: 429, message: '原站限制了读取频率，请稍后重试或打开原站' },
  TIMEOUT: { status: 504, message: '读取原站超时，请稍后重试或打开原站' },
  AUTH_REQUIRED: { status: 422, message: '原站要求身份验证（HTTP 401），请打开原站查看' },
  FORBIDDEN: { status: 422, message: '原站拒绝公开读取（HTTP 403），请打开原站查看' },
  LOGIN_REQUIRED: { status: 422, message: '原站链接指向登录页面，已停止读取，请打开原站查看' },
  ACCESS_DENIED: { status: 422, message: '原站拒绝读取（具体原因未知），请打开原站查看' },
  CONTENT_TYPE: { status: 422, message: '原站返回的不是支持的 HTML 网页，请打开原站查看' },
  ENCODING: { status: 422, message: '原站响应编码暂不支持，请打开原站查看' },
  TOO_LARGE: { status: 422, message: '网页内容超过安全读取容量，请打开原站查看' },
  TOO_COMPLEX: { status: 422, message: '网页结构超出安全读取范围，请打开原站查看' },
  LONG_SEGMENT: { status: 422, message: '网页单段正文过长，暂无法安全读取，请打开原站查看' },
  REDIRECTS: { status: 422, message: '原站跳转次数过多，请打开原站查看' },
  INVALID_URL: { status: 400, message: '这个链接无法安全预览，请打开原站查看' },
  UNSUPPORTED: { status: 422, message: '暂时无法提取这篇文章正文，请打开原站查看' },
  FETCH_FAILED: { status: 502, message: '原站暂时无法读取，请稍后重试或打开原站' },
  BUSY: { status: 429, message: '文章预览正在忙，请稍后重试或打开原站' },
} as const;

export class ArticlePreviewError extends Error {
  readonly status: 400 | 422 | 502 | 504 | 429;
  readonly code: `ARTICLE_PREVIEW_${PreviewErrorKind}`;
  readonly requestId?: string;
  constructor(kind: PreviewErrorKind, requestId?: string) {
    super(errorDetails[kind].message);
    this.name = 'ArticlePreviewError';
    this.status = errorDetails[kind].status;
    this.code = `ARTICLE_PREVIEW_${kind}`;
    this.requestId = requestId;
  }
}

/** Only fixed public messages cross the HTTP boundary, never upstream errors or URLs. */
export function articlePreviewErrorResponse(error: unknown) {
  const safe = error instanceof ArticlePreviewError ? error : new ArticlePreviewError('FETCH_FAILED');
  return { status: safe.status, body: { error: safe.message, code: safe.code, ...(safe.requestId && /^[a-f0-9-]{36}$/.test(safe.requestId) ? { requestId: safe.requestId } : {}) } };
}

function fetchError(error: unknown): ArticlePreviewError {
  if (error instanceof ArticleFetchError) {
    if (error.code === 'unsafe_url') return new ArticlePreviewError('INVALID_URL', error.requestId);
    if (error.code === 'login_required') {
      const kind = error.accessReason === 'http_401' ? 'AUTH_REQUIRED' : error.accessReason === 'http_403' ? 'FORBIDDEN'
        : error.accessReason === 'login_path' ? 'LOGIN_REQUIRED' : 'ACCESS_DENIED';
      return new ArticlePreviewError(kind, error.requestId);
    }
    const kinds: Record<string, PreviewErrorKind> = { fetch_timeout:'TIMEOUT', rate_limited:'RATE_LIMITED', unsupported_content_type:'CONTENT_TYPE', unsupported_encoding:'ENCODING', unsupported_charset:'ENCODING', cross_origin_frame:'UNSUPPORTED', article_too_large:'TOO_LARGE', too_many_redirects:'REDIRECTS' };
    if (kinds[error.code]) return new ArticlePreviewError(kinds[error.code], error.requestId);
  }
  return new ArticlePreviewError('FETCH_FAILED', error instanceof ArticleFetchError ? error.requestId : undefined);
}

function previewUrl(input: unknown): URL {
  if (typeof input !== 'string' || input.length > ARTICLE_PREVIEW_MAX_URL_LENGTH) throw new ArticlePreviewError('INVALID_URL');
  let url: URL;
  try { url = validatePublicArticleUrl(input); } catch (error) {
    if (error instanceof ArticleFetchError && error.code === 'login_required') recordArticleUrlRejection(input, error);
    throw fetchError(error);
  }
  // X/Twitter pages usually need authenticated JavaScript. Their existing card
  // metadata remains in the client; do not scrape a login or app shell as text.
  if (/(?:^|\.)(?:x\.com|twitter\.com)$/i.test(url.hostname)) throw new ArticlePreviewError('UNSUPPORTED');
  return url;
}

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
const isElement = (node: Node): node is Element => 'tagName' in node;
function placeholder(node: Element, text: string) {
  node.tagName = 'span';
  node.nodeName = 'span';
  node.namespaceURI = 'http://www.w3.org/1999/xhtml' as Element['namespaceURI'];
  node.attrs = [];
  node.childNodes = [{ nodeName: '#text', value: text, parentNode: node }];
}

/** No reader-side requests to arbitrary image hosts, including redirect/rebinding targets. */
function prepareSource(html: string, baseUrl: string, images?: ArticleImages): { html: string; bodyPath: number[] } {
  if (Buffer.byteLength(html) > ARTICLE_MAX_HTML_BYTES) throw new ArticlePreviewError('TOO_LARGE');
  const root = parse(html);
  // Enforce the parser's structural bounds before traversal/serialization too.
  const scan: Array<{ node: Node; depth: number }> = [{ node: root, depth: 0 }];
  let count = 0;
  while (scan.length) {
    const { node, depth } = scan.pop()!;
    if (++count > 100_000 || depth > 128) throw new ArticlePreviewError('TOO_COMPLEX');
    if ('childNodes' in node) for (let i = node.childNodes.length - 1; i >= 0; i--) scan.push({ node: node.childNodes[i], depth: depth + 1 });
  }
  const body = selectArticleBody(root, baseUrl);
  if (!body) throw new ArticlePreviewError('NO_BODY');
  const bodyPath: number[] = [];
  for(let node: Node=body;node!==root;){
    const parent='parentNode' in node ? node.parentNode : null;
    if(!parent || !('childNodes' in parent))throw new ArticlePreviewError('NO_BODY');
    const index=parent.childNodes.findIndex(child=>child===node);
    if(index<0)throw new ArticlePreviewError('NO_BODY');
    bodyPath.unshift(index);node=parent;
  }
  const pending: Node[] = [body];
  const candidates: Array<{ node: Element; url: string; priority: number; order: number }> = [];
  const skipped = new Set(['script','style','form','input','select','textarea','noscript','template','footer']);
  const get = (node: Element, name: string) => node.attrs.find(a => a.name === name)?.value ?? '';
  const safeUrl = (raw: string) => {
    if (!raw.trim()) return '';
    try { return validatePublicArticleUrl(new URL(raw, baseUrl).href).href; } catch { return ''; }
  };
  // These source-specific adapters use explicit presentation bindings only.
  // They never execute scripts, fetch media or expand unrelated hidden UI.
  const page = new URL(baseUrl);
  const chrome = page.origin === 'https://chromewebstore.google.com' && page.pathname.startsWith('/detail/');
  const steamApp = page.origin === 'https://store.steampowered.com' && /^\/app\/([1-9]\d{0,9})(?:\/[A-Za-z0-9_-]{1,160})?\/$/.exec(page.pathname);
  if (chrome || steamApp) {
    const nodes: Element[] = [], all: Node[] = [root];
    const counts = new Map<string, number>();
    while (all.length) {
      const node = all.pop()!;
      if (isElement(node)) {
        nodes.push(node);
        for (const name of ['id', 'data-iid']) {
          const value = get(node, name);
          if (value) counts.set(name + ':' + value, (counts.get(name + ':' + value) ?? 0) + 1);
        }
      }
      if ('childNodes' in node) for (const child of node.childNodes) all.push(child);
    }
    const protectedScope = (node: Element) => node.attrs.some(a => /^(?:data-auth|data-private|data-paywall|data-requires-login)$/.test(a.name))
      || /(?:^|[\s_-])(?:account|auth|login|signin|private|paywall|restricted|members-only)(?:$|[\s_-])/i.test(get(node, 'id') + ' ' + get(node, 'class'));
    const visible = (node: Node, stop: Node = root): boolean => {
      for (let current: Node | null = node; current; current = 'parentNode' in current ? current.parentNode : null) {
        if (isElement(current) && (isArticleExcluded(current) || protectedScope(current))) return false;
        if (current === stop) return true;
      }
      return false;
    };
    const make = (tagName: string, parent: Element): Element => ({
      tagName, nodeName: tagName, namespaceURI: parent.namespaceURI, attrs: [], childNodes: [], parentNode: parent,
    });
    const bodyVisible = visible(body);
    if (chrome && bodyVisible) {
      // A bounded string decoder, not a JavaScript interpreter. Expressions,
      // unknown escapes and control characters cannot become image sources.
      const decode = (literal: string): string | undefined => {
        if (literal.length > 8194) return undefined;
        let result = '';
        for (let i = 1; i < literal.length - 1; i++) {
          let char = literal[i];
          if (char === '\\') {
            char = literal[++i];
            if (char === 'x' || char === 'u') {
              const length = char === 'x' ? 2 : 4, hex = literal.slice(i + 1, i + 1 + length);
              if (hex.length !== length || !/^[a-f0-9]+$/i.test(hex)) return undefined;
              char = String.fromCharCode(Number.parseInt(hex, 16)); i += length;
            } else if (!['/', '\\', '"', "'"].includes(char)) return undefined;
          }
          if (/[\u0000-\u0020\u007f]/.test(char)) return undefined;
          result += char;
        }
        return result;
      };
      const literal = String.raw`(?:'(?:[^'\\\r\n]|\\.){1,8192}'|"(?:[^"\\\r\n]|\\.){1,8192}")`;
      const call = new RegExp(String.raw`^\s*_setImgSrc\(\s*(${literal})\s*,\s*(${literal})\s*\)\s*;?\s*$`);
      const reference = new RegExp(String.raw`\b_setImgSrc\s*\(\s*(${literal})`, 'g');
      const mappings = new Map<string, string>(), seen = new Set<string>();
      for (const script of nodes.filter(node => node.tagName === 'script' && !get(node, 'src') && !get(node, 'type'))) {
        const publicScript = !isArticleHidden(script) && !protectedScope(script) && script.parentNode && visible(script.parentNode);
        const text = script.childNodes.filter(node => node.nodeName === '#text').map(node => (node as DefaultTreeAdapterMap['textNode']).value).join('');
        // A duplicate or non-literal call invalidates an earlier mapping too.
        const ids = [...text.matchAll(reference)].map(match => decode(match[1])).filter((id): id is string => !!id && /^i\d{1,3}$/.test(id));
        if (!ids.length) continue;
        const match = text.length <= 20_000 ? call.exec(text) : null;
        for (const id of ids) {
          const duplicate = seen.has(id); seen.add(id);
          const raw = match && decode(match[1]) === id ? decode(match[2]) : undefined;
          const href = raw ? safeUrl(raw) : '';
          if (duplicate || !publicScript || !href || !/^https:\/\/lh3\.googleusercontent\.com\//.test(href)) mappings.delete(id);
          else mappings.set(id, href);
        }
      }
      for (const node of nodes) {
        const id = get(node, 'data-iid'), href = mappings.get(id);
        if (!href || node.tagName !== 'img' || get(node, 'data-deferred') !== '1' || !visible(node, body)
          || !/^Item media \d{1,3} \(screenshot\) for \S/.test(get(node, 'alt'))
          || !/^data:image\/gif;base64,R0lGODlhAQABA/.test(get(node, 'src'))
          || counts.get('data-iid:' + id) !== 1) continue;
        node.attrs = node.attrs.filter(a => !['src', 'srcset', 'data-srcset', 'data-src', 'data-original', 'data-lazy-src'].includes(a.name));
        node.attrs.push({ name: 'src', value: href });
      }
    }
    if (steamApp && bodyVisible) {
      // The visible desktop carousel directly supplies these public assets.
      // No script execution, JSON-LD fallback, media requests or hidden panels.
      const restoreSteamGallery = () => {
        const publicNode = (node: Node, stop: Node = root): boolean => {
          for (let current: Node | null = node; current; current = 'parentNode' in current ? current.parentNode : null) {
            if (isElement(current) && (isArticleExcluded(current) || protectedScope(current)
              || current.attrs.some(a => ['hidden', 'inert', 'data-route'].includes(a.name))
              || get(current, 'aria-hidden').toLowerCase() === 'true'
              || ['menu', 'menubar', 'tabpanel'].includes(get(current, 'role'))
              || /(?:^|[\s_-])protected(?:$|[\s_-])/i.test(get(current, 'class') + ' ' + get(current, 'id'))
              || /(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))/i.test(get(current, 'style')))) return false;
            if (current === stop) return true;
          }
          return false;
        };
        const galleries = nodes.filter(node => get(node, 'class').split(/\s+/).includes('gamehighlight_desktopcarousel')
          || get(node, 'data-featuretarget') === 'gamehighlight-desktopcarousel');
        const gallery = galleries[0], title = nodes.find(node => get(node, 'id') === 'appHubAppName');
        const highlights = nodes.find(node => get(node, 'id') === 'game_highlights');
        const canonical = nodes.filter(node => node.tagName === 'link' && get(node, 'rel').toLowerCase() === 'canonical');
        if (galleries.length !== 1 || gallery.tagName !== 'div' || !get(gallery, 'class').split(/\s+/).includes('gamehighlight_desktopcarousel')
          || get(gallery, 'data-featuretarget') !== 'gamehighlight-desktopcarousel'
          || gallery.childNodes.some(node => node.nodeName !== '#text' || (node as DefaultTreeAdapterMap['textNode']).value.trim())
          || !title || counts.get('id:appHubAppName') !== 1 || !highlights || counts.get('id:game_highlights') !== 1
          || !publicNode(body) || !publicNode(title, body) || !publicNode(gallery, highlights) || !publicNode(highlights, body)
          || canonical.length !== 1 || safeUrl(get(canonical[0], 'href')) !== page.origin + page.pathname) return;
        const appId = steamApp[1], identities: string[] = [];
        let depth = 0;
        for (let ancestor: Node = gallery; ancestor !== root && 'parentNode' in ancestor && ancestor.parentNode; ancestor = ancestor.parentNode) {
          depth++;
          if (isElement(ancestor) && ancestor.attrs.some(a => a.name === 'data-miniprofile-appid')) identities.push(get(ancestor, 'data-miniprofile-appid'));
        }
        if (identities.length !== 1 || identities[0] !== appId || depth + 3 > 128) return;
        const raw = get(gallery, 'data-props');
        if (!raw || Buffer.byteLength(raw) > 65_536) return;
        let props: unknown;
        try {
          props = JSON.parse(raw);
          // JSON.parse alone silently accepts duplicate keys. Tokenize valid
          // JSON strings/brackets only to reject ambiguous objects, with bounds.
          const stack: Array<Set<string> | null> = [];
          let tokens = 0;
          for (const match of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]/g)) {
            if (++tokens > 4096) return;
            const token = match[0];
            if (token === '{' || token === '[') { stack.push(token === '{' ? new Set() : null); if (stack.length > 6) return; }
            else if (token === '}' || token === ']') stack.pop();
            else if (/^\s*:/.test(raw.slice(match.index! + token.length))) {
              const keys = stack.at(-1), key = JSON.parse(token) as string;
              if (!keys || keys.has(key)) return;
              keys.add(key);
            }
          }
        } catch { return; }
        const object = (value: unknown, keys: string[]): value is Record<string, unknown> => !!value && typeof value === 'object'
          && !Array.isArray(value) && Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));
        const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 300 && !/[\u0000-\u001f\u007f]/.test(value);
        // Exact, role-specific CDN aliases observed in public Steam gallery props.
        const imageHosts = ['shared.fastly.steamstatic.com', 'shared.akamai.steamstatic.com'];
        const videoHosts = ['video.fastly.steamstatic.com', 'video.akamai.steamstatic.com'];
        const asset = (value: unknown, hosts: string[], pattern: RegExp): URL | undefined => {
          if (typeof value !== 'string' || value.length > 2048 || value.includes('#') || !/^https:\/\//.test(value)) return;
          const href = safeUrl(value);
          if (!href) return;
          const url = new URL(href);
          return hosts.some(host => url.origin === 'https://' + host) && !url.hash && /^(?:\?t=\d{1,16})?$/.test(url.search) && pattern.test(url.pathname) ? url : undefined;
        };
        if (!object(props, ['appName', 'trailers', 'screenshots']) || !text(props.appName) || props.appName !== articleText(title).trim()
          || !Array.isArray(props.screenshots) || !props.screenshots.length || props.screenshots.length > 40
          || !Array.isArray(props.trailers) || props.trailers.length > 4) return;
        const figures: Element[] = [], seen = new Set<string>();
        const addImage = (url: string, alt: string) => {
          const figure = make('figure', gallery), img = make('img', figure);
          img.attrs = [{ name: 'src', value: url }, { name: 'alt', value: alt }]; figure.childNodes.push(img); figures.push(figure);
          return figure;
        };
        for (const trailer of props.trailers) {
          if (!object(trailer, ['id', 'featured', 'thumbnail', 'poster', 'statsURL', 'category', 'title', 'dashManifests', 'hlsManifest'])
            || !Number.isSafeInteger(trailer.id) || Number(trailer.id) < 1 || typeof trailer.featured !== 'boolean' || trailer.category !== 2
            || !text(trailer.title) || !trailer.title.startsWith(props.appName) || !Array.isArray(trailer.dashManifests) || trailer.dashManifests.length !== 2
            || seen.has('trailer:' + trailer.id)) return;
          seen.add('trailer:' + trailer.id);
          const stats = typeof trailer.statsURL === 'string' && new RegExp('^https://store\\.steampowered\\.com/app/trailerstats/' + appId + '/([1-9]\\d{0,11})$').exec(trailer.statsURL);
          if (!stats) return;
          const prefix = '/store_trailers/' + appId + '/' + stats[1] + '/';
          const video = (value: unknown, format: string) => asset(value, videoHosts, new RegExp('^' + prefix + '[a-f0-9]{40}/[1-9]\\d{0,15}/' + format + '$'));
          const hls = video(trailer.hlsManifest, 'hls_264_master\\.m3u8'), av1 = video(trailer.dashManifests[0], 'dash_av1\\.mpd'), h264 = video(trailer.dashManifests[1], 'dash_h264\\.mpd');
          const poster = asset(trailer.poster, imageHosts, /^\/store_item_assets\/steam\/apps\/[1-9]\d{0,11}\/[a-f0-9]{40}\/movie_600x337\.jpg$/);
          const thumb = asset(trailer.thumbnail, imageHosts, /^\/store_item_assets\/steam\/apps\/[1-9]\d{0,11}\/[a-f0-9]{40}\/movie_232x130\.jpg$/);
          if (!hls || !av1 || !h264 || !poster || !thumb || poster.href.replace('movie_600x337.jpg', 'movie_232x130.jpg') !== thumb.href
            || hls.href.replace('hls_264_master.m3u8', 'dash_av1.mpd') !== av1.href || hls.href.replace('hls_264_master.m3u8', 'dash_h264.mpd') !== h264.href
            || seen.has(hls.href) || seen.has(poster.href)) return;
          seen.add(hls.href); seen.add(poster.href);
          const figure = addImage(poster.href, trailer.title);
          for (const [url, label] of [[hls.href, 'HLS'], [av1.href, 'DASH AV1'], [h264.href, 'DASH H.264']]) {
            const link = make('a', figure); link.attrs = [{ name: 'href', value: url }];
            link.childNodes = [{ nodeName: '#text', value: trailer.title + ' (' + label + ')', parentNode: link }]; figure.childNodes.push(link);
          }
        }
        for (const [index, screenshot] of props.screenshots.entries()) {
          if (!object(screenshot, ['name', 'thumbnail', 'standard', 'full', 'altText']) || screenshot.altText !== 'Screenshot #' + index) return;
          const full = asset(screenshot.full, imageHosts, new RegExp('^/store_item_assets/steam/apps/' + appId + '/([a-f0-9]{40})/ss_\\1\\.1920x1080\\.jpg$'));
          if (!full || screenshot.name !== full.pathname.split('/').at(-2) + '_ss_' + full.pathname.split('/').at(-2) + '.jpg'
            || screenshot.thumbnail !== full.href.replace('.1920x1080.jpg', '.116x65.jpg')
            || screenshot.standard !== full.href.replace('.1920x1080.jpg', '.600x338.jpg') || seen.has(full.href)) return;
          seen.add(full.href); addImage(full.href, props.appName + ' — ' + screenshot.altText);
        }
        // Commit only after the whole explicit binding passes; retain the shared
        // image/serialization budgets and selected body path in both stages.
        gallery.childNodes = figures;
        gallery.attrs = gallery.attrs.filter(attr => attr.name !== 'data-props');
      };
      restoreSteamGallery();
    }
  }
  function publicMedia(node: Node): boolean {
    let insideBody = false;
    for (let current: Node | null = node; current; current = 'parentNode' in current ? current.parentNode : null) {
      if (isElement(current) && (isArticleExcluded(current) || current.attrs.some(a => ['hidden', 'inert', 'data-auth', 'data-private', 'data-paywall', 'data-requires-login'].includes(a.name))
        || get(current, 'aria-hidden').toLowerCase() === 'true' || ['menu', 'menubar'].includes(get(current, 'role'))
        || /(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))/i.test(get(current, 'style'))
        || /(?:^|[\s_-])(?:account|auth|login|signin|private|protected|paywall|restricted|members-only)(?:$|[\s_-])/i.test(get(current, 'id') + ' ' + get(current, 'class')))) return false;
      if (current === body) insideBody = true;
      // Selection is not a visibility exemption for the body's ancestors.
      if (current === root) return insideBody;
    }
    return false;
  }
  const pictureImageCounts = new WeakMap<Element, number>();
  const pictureUrl = (img: Element): string => {
    const picture = img.parentNode;
    if (!picture || !isElement(picture) || picture.tagName !== 'picture' || !publicMedia(img)) return '';
    // Later placeholder conversions must not make an ambiguous picture unique.
    if (!pictureImageCounts.has(picture)) pictureImageCounts.set(picture, picture.childNodes.filter(node => isElement(node) && node.tagName === 'img').length);
    if (pictureImageCounts.get(picture) !== 1) return '';
    // Only direct, preceding, viewport-independent alternatives. AVIF/SVG are
    // not supported by our existing image fetcher; never upgrade that policy.
    for (const node of picture.childNodes) {
      if (node === img) break;
      if (!isElement(node) || node.tagName !== 'source' || !publicMedia(node) || (get(node, 'media') && get(node, 'media').trim() !== 'all')
        || !['', 'image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(get(node, 'type').trim().toLowerCase())) continue;
      const set = get(node, 'srcset');
      if (!set) continue;
      const parsed = parseBoundedSrcset(set, 64);
      // Preserve picture's existing strict rejection of inline/active schemes.
      if (parsed.reason || parsed.rawUrls.some(raw => /^(?:data|javascript|blob):/i.test(raw))) continue;
      const urls = parsed.candidates.map(candidate => ({ url: safeUrl(candidate.url), size: candidate.size }))
        .filter(item => item.url && Number.isFinite(item.size) && item.size > 0).sort((a, b) => b.size - a.size);
      if (urls[0]) return urls[0].url;
    }
    return '';
  };
  function imageUrl(node: Element): string {
    const src = get(node, 'src');
    // Lazy-loading pages often use a 1px/data placeholder until JS runs.
    // Read only explicit image attributes; never evaluate scripts or CSS.
    const lazy = get(node, 'data-src') || get(node, 'data-original') || get(node, 'data-lazy-src');
    const set = get(node, 'data-srcset') || get(node, 'srcset');
    const fromSet = parseBoundedSrcset(set, 64).candidates.map(candidate => ({ url: safeUrl(candidate.url), size: candidate.size })).filter(c => c.url).sort((a, b) => b.size - a.size)[0]?.url ?? '';
    const placeholderSrc = !src || /^(?:data:|about:)/i.test(src) || /(?:^|[/_.-])(?:trans(?:parent)?|blank|spacer|1x1)(?:[/_.-]|$)/i.test(src);
    if (placeholderSrc) return fromSet || safeUrl(lazy) || pictureUrl(node) || safeUrl(src);
    return fromSet || safeUrl(src) || safeUrl(lazy) || pictureUrl(node);
  }
  function mediaLink(node: Element, raw: string, label: string) {
    const href = safeUrl(raw) || safeUrl(baseUrl);
    node.tagName = node.nodeName = 'a';
    node.attrs = href ? [{ name: 'href', value: href }] : [];
    node.childNodes = [{ nodeName: '#text', value: label, parentNode: node }];
  }
  while (pending.length) {
    const node = pending.pop()!;
    if (isElement(node) && (isArticleHidden(node) || skipped.has(node.tagName) || (isArticleExcluded(node) && node.tagName !== 'iframe'))) continue;
    if (isElement(node) && node.tagName === 'img') {
      const url = imageUrl(node);
      if (!images || !url) { placeholder(node, '图片请在原站查看'); continue; }
      const alt = get(node,'alt');
      // Keep the existing 100-image bound. Main figures precede repeated badges
      // and avatars in that budget, with document-order ties (not a LIFO walk).
      const badge = /(?:img\.shields\.io|badge\.fury\.io|badgen\.net|avatars\.githubusercontent\.com)/i.test(url) || /(?:badge|build status|stars? badge)/i.test(alt) || /^stars?$/i.test(alt);
      const figure = /(?:figure|diagram|architecture|chart|map|图|架构|流程)/i.test(alt) || ('tagName' in (node.parentNode ?? {}) && (node.parentNode as Element).tagName === 'figure');
      candidates.push({ node, url, priority: badge ? 0 : figure ? 2 : 1, order: candidates.length });
    } else if (isElement(node) && node.tagName === 'video') {
      const source = node.childNodes.find(n => isElement(n) && n.tagName === 'source') as Element | undefined;
      const href = get(node,'src') || (source ? get(source,'src') : '') || baseUrl;
      const poster = publicMedia(node) ? safeUrl(get(node, 'poster')) : '';
      let depth = 0;
      if (poster && images) for (let parent: Node = node; parent !== root && 'parentNode' in parent && parent.parentNode; parent = parent.parentNode) depth++;
      if (poster && images && depth + 2 <= 128) {
        // Preserve only the explicit visible poster; data-src/JSON-LD cannot
        // supply a video URL. The new image enters the same 100-image budget.
        const img: Element = { tagName: 'img', nodeName: 'img', namespaceURI: node.namespaceURI, attrs: [{ name: 'src', value: poster }, { name: 'alt', value: '视频封面' }], childNodes: [], parentNode: node };
        const link: Element = { tagName: 'a', nodeName: 'a', namespaceURI: node.namespaceURI, attrs: [], childNodes: [], parentNode: node };
        mediaLink(link, href, '视频请在原站查看');
        node.tagName = node.nodeName = 'figure'; node.attrs = []; node.childNodes = [img, link];
      } else mediaLink(node, href, '视频请在原站查看');
    } else if (isElement(node) && node.tagName === 'iframe') {
      mediaLink(node, get(node,'src'), '嵌入内容请在原站查看');
    } else if (isElement(node) && /^uni-youtube-player(?:-|$)/.test(node.tagName)) {
      const id = get(node,'video-id');
      mediaLink(node, /^[A-Za-z0-9_-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : baseUrl, '视频请在原站查看');
    }
    if (isElement(node) && node.tagName === 'a') {
      const href = node.attrs.find(attr => attr.name === 'href');
      if (href && !/^#[A-Za-z][\w:.-]{0,100}$/.test(href.value)) {
        try {
          const original = new URL(href.value, baseUrl);
          const validated = validatePublicArticleUrl(original.href);
          validated.hash = original.hash;
          href.value = validated.href;
        }
        catch { node.attrs = node.attrs.filter(attr => attr.name !== 'href'); }
      }
    }
    if ('childNodes' in node) for (let i=node.childNodes.length-1;i>=0;i--) pending.push(node.childNodes[i]);
  }
  const selected = new Set(candidates.slice().sort((a,b)=>b.priority-a.priority || a.order-b.order).slice(0,100).map(c=>c.node));
  for (const candidate of candidates) {
    if (!selected.has(candidate.node)) { placeholder(candidate.node, '图片请在原站查看'); continue; }
    const id = `i${Object.keys(images!).length}`;
    images![id] = { url: candidate.url };
    candidate.node.attrs = candidate.node.attrs.filter(a => ['alt','width','height'].includes(a.name));
    candidate.node.attrs.push({ name: 'data-silk-image', value: id });
  }
  // Recovered template children and generated media share the original limits.
  const preparedScan: Array<{ node: Node; depth: number }> = [{ node: root, depth: 0 }];
  count = 0;
  while (preparedScan.length) {
    const { node, depth } = preparedScan.pop()!;
    if (++count > 100_000 || depth > 128) throw new ArticlePreviewError('TOO_COMPLEX');
    if ('childNodes' in node) for (const child of node.childNodes) preparedScan.push({ node: child, depth: depth + 1 });
  }
  const preparedHtml = serialize(root);
  if (Buffer.byteLength(preparedHtml) > ARTICLE_MAX_HTML_BYTES) throw new ArticlePreviewError('TOO_LARGE');
  return { html: preparedHtml, bodyPath };
}

function safePreviewHtml(html: string, images?: ArticleImages): string {
  // Start from article-document's allowlisted output, not arbitrary source HTML.
  const root = parseFragment(html);
  const pending: Node[] = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (isElement(node) && node.tagName === 'img') {
      const src = node.attrs.find(attr => attr.name === 'src')?.value ?? '';
      // These data URLs can only have been generated by article-document's
      // static SVG allowlist; raw source <img> nodes were replaced above.
      const mediaSource = node.attrs.find(attr => attr.name === 'data-article-image-src')?.value ?? '';
      const mediaId = /^\/api\/articles\/__SILK_ARTICLE_ID__\/images\/(i\d{1,3})$/.exec(mediaSource)?.[1];
      if (!(mediaId && images && Object.hasOwn(images, mediaId)) && !/^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/.test(src)) placeholder(node, '图片请在原站查看');
    }
    if (isElement(node) && node.tagName === 'a') {
      const href = node.attrs.find(attr => attr.name === 'href');
      if (href && !/^#article-[A-Za-z][\w:.-]{0,100}$/.test(href.value)) {
        try {
          const validated = validatePublicArticleUrl(href.value);
          validated.hash = new URL(href.value).hash;
          href.value = validated.href;
          node.attrs.push({ name: 'referrerpolicy', value: 'no-referrer' });
        } catch {
          node.attrs = node.attrs.filter(attr => !['href', 'target', 'rel'].includes(attr.name));
        }
      }
    }
    if ('childNodes' in node) pending.push(...node.childNodes);
  }
  const result = serialize(root);
  if (Buffer.byteLength(result) > ARTICLE_MAX_HTML_BYTES) throw new ArticlePreviewError('TOO_LARGE');
  return result;
}

/** A single same-origin embedded document may hold the whole article. Never
 * follow arbitrary cross-origin embeds, credentials, scripts or nested frames. */
function embeddedBodyUrl(html: string, baseUrl: string): string | undefined {
  if (Buffer.byteLength(html)>ARTICLE_MAX_HTML_BYTES) throw new ArticlePreviewError('TOO_LARGE');
  const root=parse(html), scan:Array<{node:Node;depth:number}>=[{node:root,depth:0}];let count=0;
  while(scan.length){const {node,depth}=scan.pop()!;if(++count>100_000||depth>128)throw new ArticlePreviewError('TOO_COMPLEX');if('childNodes'in node)for(const child of node.childNodes)scan.push({node:child,depth:depth+1});}
  const body=selectArticleBody(root,baseUrl);if(!body || articleText(body,true).trim().length>=500)return undefined;
  const frames:Element[]=[];const pending:Node[]=[body];let substantive=false;
  while(pending.length){const node=pending.pop()!;if(isArticleHidden(node))continue;if(isElement(node)&&(node.tagName==='pre'||(node.tagName==='p'&&articleText(node,true).trim().length>=80)))substantive=true;if(isElement(node)&&node.tagName==='iframe'){frames.push(node);continue;}if(isArticleExcluded(node))continue;if('childNodes'in node)pending.push(...node.childNodes);}
  if(substantive || !frames.length)return undefined;
  if(frames.length!==1)throw new ArticlePreviewError('NO_BODY');
  const raw=frames[0].attrs.find(a=>a.name==='src')?.value;
  if(!raw)throw new ArticlePreviewError('NO_BODY');
  let url:URL;try{url=validatePublicArticleUrl(new URL(raw,baseUrl).href);}catch{throw new ArticlePreviewError('INVALID_URL');}
  if(url.origin!==new URL(baseUrl).origin || url.href===baseUrl)throw new ArticlePreviewError('UNSUPPORTED');
  return url.href;
}

/** Commit pages render only a first batch of diffs. Require the complete,
 * independently public patch to match the exact page's explicit file manifest. */
function completeGithubCommit(html: string, sourceUrl: string, source: GithubCommitPatch): string {
  const unsupported: () => never = () => { throw new ArticlePreviewError('UNSUPPORTED'); };
  if (Buffer.byteLength(html) > ARTICLE_MAX_HTML_BYTES || Buffer.byteLength(source.patch) > ARTICLE_MAX_HTML_BYTES) throw new ArticlePreviewError('TOO_LARGE');
  if (source.url !== githubCommitPatchUrl(sourceUrl)) unsupported();
  const url = new URL(sourceUrl), sha = url.pathname.split('/').at(-1)!.toLowerCase();
  const root = parse(html), pending: Array<{ node: Node; depth: number }> = [{ node: root, depth: 0 }];
  const scripts: Element[] = [];
  let count = 0;
  while (pending.length) {
    const { node, depth } = pending.pop()!;
    if (++count > 100_000 || depth > 128) throw new ArticlePreviewError('TOO_COMPLEX');
    if (isElement(node) && node.tagName === 'script' && node.attrs.some(a => a.name === 'type' && a.value === 'application/json')
      && node.attrs.some(a => a.name === 'data-target' && a.value === 'react-app.embeddedData')) scripts.push(node);
    if ('childNodes' in node) for (const child of node.childNodes) pending.push({ node: child, depth: depth + 1 });
  }
  if (scripts.length !== 1) unsupported();
  let route;
  try { route = JSON.parse(scripts[0].childNodes.map(node => node.nodeName === '#text' ? (node as DefaultTreeAdapterMap['textNode']).value : '').join('')).payload?.commitRoute; } catch { unsupported(); }
  const commit = route?.commit, header = route?.headerInfo, entries = route?.diffEntryData;
  const integer = (value: unknown, max = 1_000_000): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= max;
  if (!commit || commit.oid !== sha || commit.sha2 !== sha || commit.url !== url.pathname
    || !Array.isArray(commit.parents) || commit.parents.length !== 1
    || !integer(header?.filesChanged, 256) || !header.filesChanged || !integer(header.additions) || !integer(header.deletions)
    || !Array.isArray(entries) || entries.length !== header.filesChanged) unsupported();
  const pathPattern = /^[A-Za-z0-9_@+.-]+(?:\/[A-Za-z0-9_@+.-]+)*$/;
  const manifest = new Map<string, { status: string; added?: number; deleted?: number }>();
  for (const entry of entries) {
    if (typeof entry?.path !== 'string' || entry.path.length > 512 || !pathPattern.test(entry.path) || entry.path.split('/').some((part: string) => part === '.' || part === '..')
      || manifest.has(entry.path) || !['MODIFIED', 'ADDED', 'DELETED'].includes(entry.status) || entry.isBinary === true || entry.isSubmodule === true
      || (entry.newOid !== undefined && entry.newOid !== sha) || (entry.linesAdded !== undefined && !integer(entry.linesAdded))
      || (entry.linesDeleted !== undefined && !integer(entry.linesDeleted))) unsupported();
    manifest.set(entry.path, { status: entry.status, added: entry.linesAdded, deleted: entry.linesDeleted });
  }
  const patch = source.patch;
  if (!patch.startsWith(`From ${sha} Mon Sep 17 00:00:00 2001\n`) || !patch.endsWith('\n') || patch.includes('\0')) unsupported();
  const lines = patch.slice(0, -1).split('\n');
  const headerEnd = lines.indexOf('');
  const subjectLines = lines.slice(0, headerEnd).map((line, i) => line.startsWith('Subject: ') ? i : -1).filter(i => i >= 0);
  if (headerEnd < 0 || subjectLines.length !== 1 || !lines[subjectLines[0]].startsWith('Subject: [PATCH] ')) unsupported();
  let subject = lines[subjectLines[0]].slice('Subject: [PATCH] '.length);
  for (let i = subjectLines[0] + 1; i < headerEnd && /^[ \t]/.test(lines[i]); i++) subject += ' ' + lines[i].trim();
  if (!subject.trim() || subject.length > 300 || /[\u0000-\u001f\u007f]/.test(subject)) unsupported();
  const firstDiff = lines.findIndex(line => line.startsWith('diff --git '));
  if (firstDiff < 0) unsupported();
  const summaries = lines.slice(0, firstDiff).map(line => /^ (\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?$/.exec(line)).filter(Boolean);
  if (summaries.length !== 1 || Number(summaries[0]![1]) !== header.filesChanged || Number(summaries[0]![2] ?? 0) !== header.additions || Number(summaries[0]![3] ?? 0) !== header.deletions) unsupported();
  const sections: string[] = [], seen = new Set<string>();
  let index = firstDiff, additions = 0, deletions = 0;
  while (index < lines.length) {
    if (lines[index] === '-- ' && index === lines.length - 2 && /^\d+\.\d+(?:[.\w-]{0,70})$/.test(lines[index + 1])) { index += 2; break; }
    const start = index;
    const file = /^diff --git a\/([^ ]+) b\/\1$/.exec(lines[index++]);
    const name = file?.[1], expected = name ? manifest.get(name) : undefined;
    if (!name || !expected || seen.has(name)) unsupported();
    seen.add(name);
    let oldHeader = false, newHeader = false, hunks = 0, added = 0, deleted = 0, oldEnd = 0, newEnd = 0;
    while (index < lines.length && !lines[index].startsWith('@@ ')) {
      const line = lines[index++];
      if (/^index [a-f0-9]{7,40}\.\.[a-f0-9]{7,40}(?: [0-7]{6})?$/.test(line) || /^(?:new|deleted) file mode [0-7]{6}$/.test(line)) continue;
      if (!oldHeader && line === '--- ' + (expected.status === 'ADDED' ? '/dev/null' : 'a/' + name)) { oldHeader = true; continue; }
      if (oldHeader && !newHeader && line === '+++ ' + (expected.status === 'DELETED' ? '/dev/null' : 'b/' + name)) { newHeader = true; continue; }
      unsupported();
    }
    if (!oldHeader || !newHeader) unsupported();
    while (index < lines.length && lines[index].startsWith('@@ ')) {
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(lines[index++]);
      if (!hunk) unsupported();
      const oldStart = Number(hunk[1]), newStart = Number(hunk[3]);
      let oldLeft = Number(hunk[2] ?? 1), newLeft = Number(hunk[4] ?? 1);
      if (!integer(oldLeft) || !integer(newLeft) || !integer(oldStart) || !integer(newStart) || (!oldLeft && !newLeft)
        || (oldLeft && !oldStart) || (newLeft && !newStart) || oldStart < oldEnd || newStart < newEnd) unsupported();
      oldEnd = oldStart + oldLeft; newEnd = newStart + newLeft;
      hunks++;
      let previousLine = false;
      while (oldLeft || newLeft) {
        const line = lines[index++];
        if (line === '\\ No newline at end of file' && previousLine) { previousLine = false; continue; }
        if (typeof line !== 'string' || !/^[ +\-]/.test(line)) unsupported();
        if (line[0] !== '+') { if (!oldLeft--) unsupported(); }
        if (line[0] !== '-') { if (!newLeft--) unsupported(); }
        if (line[0] === '+') added++;
        if (line[0] === '-') deleted++;
        previousLine = true;
      }
      if (lines[index] === '\\ No newline at end of file' && previousLine) index++;
    }
    if (!hunks || (expected.added !== undefined && added !== expected.added) || (expected.deleted !== undefined && deleted !== expected.deleted)) unsupported();
    additions += added; deletions += deleted;
    sections.push(`<h2>${escapeHtml(name)}</h2><pre><code>${escapeHtml(lines.slice(start, index).join('\n') + '\n')}</code></pre>`);
  }
  if (seen.size !== manifest.size || additions !== header.additions || deletions !== header.deletions) unsupported();
  const complete = `<article><h1>${escapeHtml(subject)}</h1><p>${header.filesChanged} files changed, ${additions} insertions(+), ${deletions} deletions(-).</p><pre><code>${escapeHtml(lines.slice(0, firstDiff).join('\n') + '\n')}</code></pre>${sections.join('')}</article>`;
  if (Buffer.byteLength(complete) > ARTICLE_MAX_HTML_BYTES) throw new ArticlePreviewError('TOO_LARGE');
  return complete;
}

type Fetcher = typeof fetchPublicArticle;
type PatchFetcher = typeof fetchPublicGithubCommitPatch;
type CacheEntry = { value: ArticlePreview; snapshot: ArticleRefreshSnapshot; expiresAt: number; bytes: number };

function createService(fetcher: Fetcher, patchFetcher: PatchFetcher, now: () => number, store?: ArticleStore) {
  const cache = new Map<string, CacheEntry>();
  const running = new Map<string, Promise<ArticlePreview>>();
  let cacheBytes = 0;
  const remove = (key: string) => {
    const entry = cache.get(key);
    if (entry) { cacheBytes -= entry.bytes; cache.delete(key); }
  };
  const prune = () => {
    const time = now();
    for (const [key, entry] of cache) if (entry.expiresAt <= time) remove(key);
  };

  async function load(key: string, requestedUrl: string, previous?: ArticleRefreshSnapshot): Promise<ArticlePreview> {
    let fetched: Awaited<ReturnType<Fetcher>>;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),ARTICLE_FETCH_TIMEOUT_MS);
    let canonicalUrl:string;
    try {
      fetched = await fetcher(key,controller.signal);
      canonicalUrl=previewUrl(fetched.url).href;
      if (githubCommitPatchUrl(canonicalUrl)) {
        const patch = await patchFetcher(canonicalUrl, controller.signal);
        fetched = { url: canonicalUrl, html: completeGithubCommit(fetched.html, canonicalUrl, patch) };
      }
      const frame=embeddedBodyUrl(fetched.html,canonicalUrl);
      if(frame){
        const frameOrigin=new URL(canonicalUrl).origin;
        fetched=await fetcher(frame,controller.signal,frameOrigin);
        if(previewUrl(fetched.url).origin!==frameOrigin)throw new ArticlePreviewError('UNSUPPORTED');
        if(embeddedBodyUrl(fetched.html,fetched.url))throw new ArticlePreviewError('NO_BODY');
      }
    } catch (error) { if(error instanceof ArticlePreviewError)throw error;throw fetchError(error); }
    finally { clearTimeout(timer); }
    // Recheck the final URL as well: a public URL may redirect to an unsupported
    // platform. The fetcher already validates and DNS-pins every redirect hop.
    const finalUrl = previewUrl(fetched.url).href;
    let value: ArticlePreview;
    let document: ArticleDocument;
    try {
      const images: ArticleImages | undefined = store ? {} : undefined;
      const prepared = prepareSource(fetched.html, finalUrl, images);
      document = parseArticle(prepared.html, finalUrl, images, prepared.bodyPath);
      document.originalHtml = safePreviewHtml(document.originalHtml, document.images);
      // Do not expose resources from dropped nodes or other non-rendered content.
      if (document.images) {
        const used = new Set([...document.originalHtml.matchAll(/data-article-image-src="\/api\/articles\/__SILK_ARTICLE_ID__\/images\/(i\d{1,3})"/g)].map(match => match[1]));
        for (const id of Object.keys(document.images)) if (!used.has(id)) delete document.images[id];
      }
      document.sourceHash = articleContentHash(document);
      value = Object.freeze({ url: canonicalUrl, title: document.title.slice(0, 300), html: document.originalHtml });
    } catch (error) {
      if (error instanceof ArticlePreviewError) throw error;
      if (error instanceof ArticleParseError) throw new ArticlePreviewError(error.code);
      throw new ArticlePreviewError('UNSUPPORTED');
    }
    // Compare before persisting or replacing the memory preview. A failed check
    // cannot become the latest stored source or invalidate existing translations.
    // Canonical lookup also protects reopened readers after the memory TTL expires.
    let prior = previous;
    try { prior = store?.getLatestSource(canonicalUrl, 'article-preview-v2-images')?.document ?? prior
      ?? store?.getLatestSource(key, 'article-preview-v2-images')?.document; }
    catch { throw new ArticlePreviewError('FETCH_FAILED'); }
    if (prior) {
      let regression: ReturnType<typeof articleRefreshRegression>;
      try { regression = articleRefreshRegression(prior, document, fetched.html, finalUrl); }
      catch { throw new ArticlePreviewError('UNSUPPORTED'); }
      if (regression) throw new ArticlePreviewError(regression);
    }
    // Storage errors are not article-parser errors and never expose SQL details.
    try {
      const stored = store?.storeSource(document, { parserVersion: 'article-preview-v2-images', canonicalUrl, requestedUrl, reuseEquivalentContent: true });
      if (stored) value = Object.freeze({ ...value, html: bindArticleImages(stored.document.originalHtml, stored.id), articleId: stored.id, sourceHash: stored.sourceHash });
    }
    catch { throw new ArticlePreviewError('FETCH_FAILED'); }
    // A conservative estimate covers UTF-16 strings, the key, and entry overhead.
    // Only the small final preview is cached; source HTML and parse trees are not.
    const snapshot: ArticleRefreshSnapshot = { title: document.title, sourceUrl: document.sourceUrl, originalHtml: document.originalHtml, images: document.images };
    const bytes = 2 * Buffer.byteLength(JSON.stringify({ value, snapshot })) + key.length * 2 + 512;
    remove(key); // Replace accounting only after a successful refresh.
    prune();
    while (cache.size && (cache.size >= ARTICLE_PREVIEW_CACHE_ENTRIES || cacheBytes + bytes > ARTICLE_PREVIEW_CACHE_BYTES)) {
      remove(cache.keys().next().value!);
    }
    if (bytes <= ARTICLE_PREVIEW_CACHE_BYTES) {
      cache.set(key, { value, snapshot, bytes, expiresAt: now() + ARTICLE_PREVIEW_CACHE_TTL_MS });
      cacheBytes += bytes;
    }
    return value;
  }

  return {
    stored(id: number): ArticlePreview | undefined {
      const article=store?.getSourceById(id);
      if(article?.parserVersion!=='article-preview-v2-images')return;
      return {url:article.canonicalUrl,title:article.document.title,html:bindArticleImages(article.document.originalHtml,id),articleId:id,sourceHash:article.sourceHash};
    },
    async preview(input: unknown, refresh = false): Promise<ArticlePreview> {
      const key = previewUrl(input).href;
      const previous = cache.get(key)?.snapshot;
      prune();
      const cached = cache.get(key);
      if (cached && !refresh) {
        cache.delete(key);
        cache.set(key, cached); // LRU without extending its original expiry.
        return cached.value;
      }
      const existing = running.get(key);
      if (existing) return existing;
      if (running.size >= ARTICLE_PREVIEW_MAX_CONCURRENT) throw new ArticlePreviewError('BUSY');
      // Register before starting any work. Distinct requests have no unbounded
      // queue, and same-URL callers share both successful and failed work.
      const work = Promise.resolve().then(() => load(key, typeof input === 'string' ? input : key, previous)).finally(() => { running.delete(key); });
      running.set(key, work);
      return work;
    },
  };
}

/** Production has no caller-controlled network dependencies or safety overrides. */
export function createArticlePreviewService(options?: ArticleStoreOptions) {
  return createService(fetchPublicArticle, fetchPublicGithubCommitPatch, Date.now, options ? new ArticleStore(options) : undefined);
}

/** Isolated offline-test seam; never mutates the production service or fetcher. */
export function createArticlePreviewServiceForTesting(dependencies: { fetcher: Fetcher; patchFetcher?: PatchFetcher; now?: () => number; store?: ArticleStore }) {
  const unavailable: PatchFetcher = async () => { throw new ArticlePreviewError('UNSUPPORTED'); };
  return createService(dependencies.fetcher, dependencies.patchFetcher ?? unavailable, dependencies.now ?? Date.now, dependencies.store);
}
