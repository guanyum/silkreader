import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { Agent as HttpAgent, request as httpRequest } from 'node:http';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import type { RequestOptions } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { createGunzip, createInflate, createBrotliDecompress } from 'node:zlib';
import type { Transform } from 'node:stream';
import type { LookupFunction } from 'node:net';

export const ARTICLE_FETCH_TIMEOUT_MS = 15_000;
export const ARTICLE_MAX_HTML_BYTES = 2 * 1024 * 1024;
export const ARTICLE_MAX_REDIRECTS = 4;

export type ArticleAccessReason = 'http_401' | 'http_403' | 'login_path' | 'unknown';
export class ArticleFetchError extends Error {
  code: string;
  requestId?: string;
  readonly accessReason: ArticleAccessReason;
  constructor(code: string, message: string, accessReason: ArticleAccessReason = 'unknown') {
    super(message);
    this.name = 'ArticleFetchError';
    this.code = code;
    this.accessReason = accessReason;
  }
}

const failure = (code: string, message: string, reason?: ArticleAccessReason) => new ArticleFetchError(code, message, reason);
const unsafe = () => failure('unsafe_url', 'Only public HTTP(S) article URLs are allowed.');

// Deliberately conservative special-use policy. Do not exempt anycast addresses
// within these ranges. Review when IANA changes its special-purpose registries:
// https://www.iana.org/assignments/iana-ipv4-special-registry/
// https://www.iana.org/assignments/iana-ipv6-special-registry/
const blockedV4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['192.175.48.0', 24], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blockedV4.addSubnet(address, prefix, 'ipv4');
// Azure's platform virtual IP is not a normal public article destination.
blockedV4.addAddress('168.63.129.16', 'ipv4');
const globalV6 = new BlockList();
// 2000::/3 also contains large IANA-reserved ranges. Permit only allocated
// RIR prefixes, then subtract special-purpose space below (registry 2025-10-10).
// https://www.iana.org/assignments/ipv6-unicast-address-assignments/
for (const [address, prefix] of [
  ['2001:200::', 23], ['2001:400::', 23], ['2001:600::', 23], ['2001:800::', 22],
  ['2001:c00::', 23], ['2001:e00::', 23], ['2001:1200::', 23], ['2001:1400::', 22],
  ['2001:1800::', 23], ['2001:1a00::', 23], ['2001:1c00::', 22], ['2001:2000::', 19],
  ['2001:4000::', 23], ['2001:4200::', 23], ['2001:4400::', 23], ['2001:4600::', 23],
  ['2001:4800::', 23], ['2001:4a00::', 23], ['2001:4c00::', 23], ['2001:5000::', 20],
  ['2001:8000::', 19], ['2001:a000::', 20], ['2001:b000::', 20], ['2003::', 18],
  ['2400::', 12], ['2410::', 12], ['2600::', 12], ['2610::', 23], ['2620::', 23],
  ['2630::', 12], ['2800::', 12], ['2a00::', 12], ['2a10::', 12], ['2c00::', 12],
] as const) globalV6.addSubnet(address, prefix, 'ipv6');
const blockedV6 = new BlockList();
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16],
  ['2620:4f:8000::', 48], ['3fff::', 20],
] as const) blockedV6.addSubnet(address, prefix, 'ipv6');

/** Native public unicast only; mapped IPv4, translation/tunnel and scoped IPv6 fail closed. */
export function isPublicIp(address: string): boolean {
  if (typeof address !== 'string' || address.includes('%')) return false;
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address, 'ipv4');
  return family === 6 && globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
}

const bareHostname = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');
const privateName = /(?:^|\.)(?:localhost|local|internal|intranet|home|lan|test|invalid|onion|arpa)$/i;
const loginPath = /(?:^|\/)(?:auth|login|log[-_]?in|signin|sign[-_]?in|sign[-_]?on|oauth2?|authorize|authenticate|authentication|sso|wp-login)(?:[./;]|$)/i;

function rejectAuthenticationParameters(url: URL) {
  const credentialName = /(?:token|auth|authorization|authentication|apikey|password|passwd|signature|credential|secret|sessionid|session|jwt|ticket)$/i;
  const decode = (value: string) => {
    for (let pass = 0; pass < 2 && /%[0-9a-f]{2}/i.test(value); pass++) {
      try { value = decodeURIComponent(value); } catch { break; }
    }
    return value;
  };
  const hasCredentials = (parameters: URLSearchParams) => [...parameters.keys()].some(key => {
    const normalized = decode(key).replace(/[^a-z0-9]/gi, '');
    return credentialName.test(normalized) || ['key', 'code', 'sig'].includes(normalized.toLowerCase());
  });
  const fragment = decode(url.hash.slice(1));
  const fragmentParameters = fragment.includes('?') ? fragment.slice(fragment.indexOf('?') + 1) : fragment;
  if (hasCredentials(new URLSearchParams(url.search.slice(1).replaceAll(';', '&'))) ||
    (fragmentParameters.includes('=') && hasCredentials(new URLSearchParams(fragmentParameters.replaceAll(';', '&'))))) {
    throw unsafe();
  }
}

/** Syntactic validation only. DNS is checked separately on every fetch/redirect. */
export function validatePublicArticleUrl(input: string): URL {
  if (typeof input !== 'string' || !input || input.length > 8192 || /[\u0000-\u0020\u007f\\]/.test(input)) throw unsafe();
  let url: URL;
  try { url = new URL(input); } catch { throw unsafe(); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) throw unsafe();
  // Reject even an empty user-info authority (e.g. https://@example.com).
  if (/^[a-z]+:\/\/[^/?#]*@/i.test(input)) throw unsafe();
  // Public previews must not forward URL credentials. Check before removing
  // fragments, and on every redirect through this same validator.
  rejectAuthenticationParameters(url);
  let host = bareHostname(url).toLowerCase();
  if (host.endsWith('.')) {
    host = host.slice(0, -1);
    url.hostname = host;
  }
  if (isIP(host)) {
    if (!isPublicIp(host)) throw unsafe();
  } else if (!host.includes('.') || privateName.test(host) ||
    !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
    throw unsafe();
  }
  let pathname = url.pathname;
  try {
    // Also catch encoded login segments, without inspecting or guessing at body content.
    for (let pass = 0; pass < 2 && /%[0-9a-f]{2}/i.test(pathname); pass++) pathname = decodeURIComponent(pathname);
  } catch { throw unsafe(); }
  if (loginPath.test(pathname)) throw failure('login_required', 'Login pages cannot be fetched as public articles.', 'login_path');
  url.hash = '';
  return url;
}

type Article = { url: string; html: string };
export type GithubCommitPatch = { url: string; patch: string };
/** A fixed public representation, never a URL discovered in source markup. */
export function githubCommitPatchUrl(input: string): string | undefined {
  const url = validatePublicArticleUrl(input);
  if (url.origin !== 'https://github.com' || !/^\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/commit\/[a-f0-9]{40}$/i.test(url.pathname)) return undefined;
  return url.origin + url.pathname + '.patch';
}
export type ArticleImage = { url: string; body: Buffer; contentType: string };
export const ARTICLE_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
function imageSignature(body: Buffer, type: string): boolean {
  return type === 'image/png' ? body.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    : type === 'image/jpeg' ? body.length >= 3 && body[0] === 255 && body[1] === 216 && body[2] === 255
    : type === 'image/gif' ? /^GIF8[79]a$/.test(body.subarray(0,6).toString())
    : type === 'image/webp' ? body.subarray(0,4).toString() === 'RIFF' && body.subarray(8,12).toString() === 'WEBP' : false;
}
type Resolver = (hostname: string) => Promise<LookupAddress[]>;
type Requester = (url: URL, options: RequestOptions, onResponse: (response: IncomingMessage) => void) => ClientRequest;
type Hop = { html: string } | { body: Buffer; contentType: string } | { location: string };

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    if (signal.aborted) onAbort();
  });
}

async function approvedAddress(url: URL, resolver: Resolver, signal: AbortSignal): Promise<LookupAddress> {
  signal.throwIfAborted();
  const host = bareHostname(url);
  const literalFamily = isIP(host);
  const addresses = literalFamily ? [{ address: host, family: literalFamily }] : await abortable(resolver(host), signal);
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(({ address, family }) =>
    !isPublicIp(address) || isIP(address) !== family)) throw unsafe();
  // Copy the approved value: neither later DNS responses nor a mutable resolver
  // result can change the IP handed to the actual socket's lookup function.
  return { address: addresses[0].address, family: addresses[0].family };
}

function pinnedLookup(hostname: string, approved: LookupAddress): LookupFunction {
  return (host, options, callback) => {
    if (host.toLowerCase() !== hostname.toLowerCase()) {
      callback(unsafe(), '', 0);
      return;
    }
    if (options.all) callback(null, [{ ...approved }]);
    else callback(null, approved.address, approved.family);
  };
}

type FetchMode = 'html' | 'image' | 'github-patch' | 'short-link';
type DiagnosticHop = { time: string; url: string; status: number | 'unknown'; redirectUrl?: string };
export type ArticleFetchDiagnostic = {
  kind: 'silk_article_fetch'; requestId: string; time: string; mode: FetchMode;
  reason: string; url: string; status: number | 'unknown'; hops: DiagnosticHop[];
};
type DiagnosticSink = (event: ArticleFetchDiagnostic) => void;
const diagnosticKey = randomBytes(32);
const diagnosticReasons = new Set(['success', 'http_401', 'http_403', 'login_path', 'unsafe_url', 'fetch_timeout',
  'rate_limited', 'fetch_failed', 'unsupported_content_type', 'unsupported_encoding', 'unsupported_charset',
  'cross_origin_frame', 'article_too_large', 'too_many_redirects']);
function diagnosticReason(error: unknown): string {
  if (!(error instanceof ArticleFetchError)) return 'unknown';
  const reason = error.code === 'login_required' ? error.accessReason : error.code;
  return diagnosticReasons.has(reason) ? reason : 'unknown';
}
/** Never retain user-info, query, fragment, path text, private hosts or IPs.
 * A process-local keyed digest allows path correlation without storing path credentials.
 */
function diagnosticUrl(input: string): string {
  if (typeof input !== 'string' || input.length > 8192) return 'unknown';
  try {
    const url = new URL(input), host = bareHostname(url);
    if (!['http:', 'https:'].includes(url.protocol) || isIP(host) || privateName.test(host) || !host.includes('.') ||
      !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return 'unknown';
    const pathname = createHmac('sha256', diagnosticKey).update(url.pathname).digest('hex').slice(0, 16);
    return `${url.protocol}//${host}/[path:${pathname}]`;
  } catch { return 'unknown'; }
}
// One bounded record per fetch (at most five hops), at most 60 records/minute.
// The log sink never receives headers, bodies, raw Locations or exception text.
let diagnosticMinute = -1, diagnosticCount = 0, diagnosticDropped = 0;
function emitDiagnostic(event: ArticleFetchDiagnostic): void {
  const minute = Math.floor(Date.now() / 60_000);
  if (minute !== diagnosticMinute) { diagnosticMinute = minute; diagnosticCount = 0; }
  if (diagnosticCount++ >= 60) { diagnosticDropped++; return; }
  try { console.info(JSON.stringify({ ...event, ...(diagnosticDropped ? { dropped: diagnosticDropped } : {}) })); diagnosticDropped = 0; } catch { /* Logging cannot change fetching outcomes. */ }
}
/** Preview validation can reject a login URL before opening a fetch. */
export function recordArticleUrlRejection(input: string, error: ArticleFetchError): void {
  if (error.requestId) return;
  error.requestId = randomUUID();
  emitDiagnostic({ kind: 'silk_article_fetch', requestId: error.requestId, time: new Date().toISOString(),
    mode: 'html', reason: diagnosticReason(error), url: diagnosticUrl(input), status: 'unknown', hops: [] });
}

function fetchHop(url: URL, approved: LookupAddress, requester: Requester, signal: AbortSignal, mode: FetchMode, observe: (status: number, location?: string) => void): Promise<Hop> {
  const image = mode === 'image';
  const maxBytes = image ? ARTICLE_MAX_IMAGE_BYTES : ARTICLE_MAX_HTML_BYTES;
  return new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:';
    // A fresh native Agent bypasses global/custom proxy agents and connection pools.
    // Core http/https requests do not follow redirects or keep a cookie jar.
    const agent = secure ? new HttpsAgent({ keepAlive: false, rejectUnauthorized: true }) : new HttpAgent({ keepAlive: false });
    let request: ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    let settled = false;
    let decompressor: Transform | undefined;
    let wireEnded = false;
    const finish = (error?: Error, result?: Hop) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      decompressor?.destroy();
      response?.destroy();
      request?.destroy();
      agent.destroy();
      if (error) reject(error);
      else resolve(result!);
    };
    const onAbort = () => finish(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) { onAbort(); return; }
    try {
      request = requester(url, {
        method: 'GET', agent, family: approved.family,
        lookup: pinnedLookup(bareHostname(url), approved),
        rejectUnauthorized: true,
        servername: secure && !isIP(bareHostname(url)) ? bareHostname(url) : '',
        maxHeaderSize: 16 * 1024, insecureHTTPParser: false,
        headers: {
          accept: image ? 'image/png,image/jpeg,image/gif,image/webp' : mode === 'github-patch' ? 'text/plain' : 'text/html', 'accept-encoding': 'identity',
          'user-agent': 'SilkReader/0.4 (public article fetch)', connection: 'close',
        },
      }, incoming => {
        response = incoming;
        response.on('error', () => finish(failure('fetch_failed', 'The article response was interrupted.')));
        response.on('aborted', () => finish(failure('fetch_failed', 'The article response was interrupted.')));
        response.on('close', () => {
          if (!settled && !wireEnded) finish(failure('fetch_failed', 'The article response was interrupted.'));
        });
        if (settled) { response.destroy(); return; }
        const status = response.statusCode ?? 0;
        observe(status, response.headers.location);
        if (status === 401 || status === 403) {
          finish(failure('login_required', 'The page requires authentication or refuses public access.', status === 401 ? 'http_401' : 'http_403'));
          return;
        }
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = response.headers.location;
          if (!location) finish(failure('fetch_failed', 'The article redirect has no destination.'));
          else finish(undefined, { location });
          return;
        }
        if (status === 429) {
          finish(failure('rate_limited', 'The article server rate limited this request.'));
          return;
        }
        if (status < 200 || status >= 300) {
          finish(failure('fetch_failed', 'The article server returned an unsuccessful response.'));
          return;
        }
        if (mode === 'short-link') { finish(failure('fetch_failed', 'The short link did not return a redirect.')); return; }
        const type = response.headers['content-type'] ?? '';
        const contentType = type.split(';', 1)[0].trim().toLowerCase();
        if (image ? !['image/png','image/jpeg','image/gif','image/webp'].includes(contentType) : contentType !== (mode === 'github-patch' ? 'text/plain' : 'text/html')) {
          finish(failure('unsupported_content_type', 'Only text/html articles are supported.'));
          return;
        }
        const encoding = response.headers['content-encoding']?.trim().toLowerCase() ?? 'identity';
        if (encoding !== 'identity' && (image || !['gzip','br','deflate'].includes(encoding))) {
          finish(failure('unsupported_encoding', 'Compressed article responses are not supported.'));
          return;
        }
        const declaredLength = response.headers['content-length'];
        if (declaredLength !== undefined && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maxBytes)) {
          finish(failure('article_too_large', 'The article exceeds the 2 MiB HTML limit.'));
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0, wireBytes = 0;
        // Both compressed input and expanded output keep the existing byte cap.
        // The shared request deadline also owns and destroys the decoder.
        const collect = (chunk: Buffer) => {
          if (settled) return;
          bytes += chunk.byteLength;
          if (bytes > maxBytes) { finish(failure('article_too_large', 'The article exceeds the HTML limit.')); return; }
          chunks.push(chunk);
        };
        const decodedEnd = () => {
          if (settled) return;
          if (image) {
            const body = Buffer.concat(chunks, bytes);
            if (!imageSignature(body, contentType)) finish(failure('unsupported_content_type', 'Invalid image signature.'));
            else finish(undefined, { body, contentType });
            return;
          }
          const charset = /(?:^|;)\s*charset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s]+))/i.exec(type);
          try {
            const decoder = new TextDecoder(charset?.[1] ?? charset?.[2] ?? charset?.[3] ?? 'utf-8', { fatal: mode === 'github-patch' });
            finish(undefined, { html: decoder.decode(Buffer.concat(chunks, bytes)) });
          } catch {
            finish(failure('unsupported_charset', 'The article character encoding is not supported.'));
          }
        };
        if (encoding !== 'identity') {
          decompressor = encoding === 'gzip' ? createGunzip() : encoding === 'br' ? createBrotliDecompress() : createInflate();
          decompressor.on('data', collect);
          decompressor.on('error', () => finish(failure('unsupported_encoding', 'Invalid compressed HTML response.')));
          decompressor.on('end', decodedEnd);
        }
        response.on('data', (chunk: Buffer) => {
          if (settled) return;
          wireBytes += chunk.byteLength;
          if (wireBytes > maxBytes) { finish(failure('article_too_large', 'The article exceeds the HTML limit.')); return; }
          if (decompressor) {
            if (!decompressor.write(chunk)) { response?.pause(); decompressor.once('drain', () => { if (!settled) response?.resume(); }); }
          } else collect(chunk);
        });
        response.on('end', () => {
          wireEnded = true;
          if (settled) return;
          if (!response?.complete || (declaredLength !== undefined && wireBytes !== Number(declaredLength))) {
            finish(failure('fetch_failed', 'The article response was interrupted.')); return;
          }
          if (decompressor) decompressor.end(); else decodedEnd();
        });
      });
      request.on('error', () => finish(signal.aborted ? signal.reason : failure('fetch_failed', 'Could not fetch the public article.')));
      request.on('upgrade', (_response, socket) => {
        socket.destroy();
        finish(failure('fetch_failed', 'Protocol upgrades are not supported.'));
      });
      // Include queueing, DNS, connection, TLS, headers and body in ONE deadline.
      if (signal.aborted) onAbort();
      else request.end();
    } catch {
      finish(signal.aborted ? signal.reason : failure('fetch_failed', 'Could not fetch the public article.'));
    }
  });
}

function createFetcher(resolver: Resolver, requester: Requester, timeoutMs: number, mode: FetchMode, diagnostic: DiagnosticSink = emitDiagnostic): (input: string, parentSignal?: AbortSignal, requiredOrigin?: string) => Promise<Article | ArticleImage> {
  return async (input: string, parentSignal?: AbortSignal, requiredOrigin?: string): Promise<Article | ArticleImage> => {
    const requestId = randomUUID(), hops: DiagnosticHop[] = [];
    let reason = 'unknown', finalUrl = diagnosticUrl(input);
    const inheritedSignal = parentSignal instanceof AbortSignal ? parentSignal : undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(failure('fetch_timeout', 'The article fetch timed out.')), timeoutMs);
    const cancel = () => controller.abort(failure('fetch_timeout', 'The article fetch timed out.'));
    inheritedSignal?.addEventListener('abort', cancel, { once: true });
    if(inheritedSignal?.aborted)cancel();
    try {
      if(mode==='short-link'&&!isPublicShortLink(input))throw unsafe();
      let url = validatePublicArticleUrl(input);
      let patchUrl: string | undefined;
      if (mode === 'github-patch') {
        patchUrl = githubCommitPatchUrl(input);
        if (!patchUrl) throw unsafe();
        url = new URL(patchUrl);
      }
      finalUrl = diagnosticUrl(url.href);
      for (let redirects = 0; ; redirects++) {
        // Even public cross-origin or different-commit redirects cannot change
        // the identity of this one narrowly permitted text/plain request.
        if (patchUrl !== undefined && url.href !== patchUrl) throw unsafe();
        if(requiredOrigin !== undefined && url.origin !== requiredOrigin)throw failure('cross_origin_frame','Embedded article redirects must remain same-origin.');
        if(mode==='short-link'&&url.hostname==='t.co'&&!isPublicShortLink(url.href))throw unsafe();
        const approved = await approvedAddress(url, resolver, controller.signal);
        // Resolve only the shortener. Validate the destination DNS but do not
        // fetch a third-party page or carry any account headers/cookies to it.
        if(mode==='short-link'&&url.hostname!=='t.co'){ reason = 'success'; return {url:url.href,html:''}; }
        const hop: DiagnosticHop = { time: new Date().toISOString(), url: diagnosticUrl(url.href), status: 'unknown' };
        hops.push(hop);
        const result = await fetchHop(url, approved, requester, controller.signal, mode, (status, location) => {
          hop.time = new Date().toISOString(); hop.status = status || 'unknown';
          if (location) { try { hop.redirectUrl = diagnosticUrl(new URL(location, url).href); } catch { hop.redirectUrl = 'unknown'; } }
        });
        reason = 'success';
        if ('html' in result) return { url: url.href, html: result.html };
        if ('body' in result) return { url: url.href, body: result.body, contentType: result.contentType };
        reason = 'unknown';
        if (redirects >= ARTICLE_MAX_REDIRECTS) throw failure('too_many_redirects', 'The article redirects too many times.');
        let next: URL;
        try { next = new URL(result.location, url); } catch { throw unsafe(); }
        if(mode==='short-link'&&next.hostname==='t.co'&&!isPublicShortLink(next.href))throw unsafe();
        finalUrl = diagnosticUrl(next.href);
        url = validatePublicArticleUrl(next.href);
      }
    } catch (error) {
      const rejected = error instanceof ArticleFetchError ? error : failure('fetch_failed', 'Could not resolve or fetch the public article.');
      reason = diagnosticReason(rejected);
      rejected.requestId = requestId;
      throw rejected;
    } finally {
      try { diagnostic({ kind: 'silk_article_fetch', requestId, time: new Date().toISOString(), mode,
        reason, url: finalUrl, status: hops.at(-1)?.url === finalUrl ? hops.at(-1)!.status : 'unknown', hops }); } catch { /* Diagnostics cannot affect the result. */ }
      clearTimeout(timer);
      inheritedSignal?.removeEventListener('abort', cancel);
    }
  };
}

const productionFetcher = createFetcher(
  hostname => dnsLookup(hostname, { all: true, order: 'verbatim' }),
  (url, options, onResponse) => (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, options, onResponse),
  ARTICLE_FETCH_TIMEOUT_MS, 'html',
);

/** No caller-controlled headers, agents, resolvers, proxy settings or safety overrides. */
export function fetchPublicArticle(url: string, signal?: AbortSignal, requiredOrigin?: string): Promise<Article> {
  return productionFetcher(url, signal, requiredOrigin) as Promise<Article>;
}

/** Isolated dependency seam for offline tests; never changes the production fetcher. */
export function createPublicArticleFetcherForTesting(dependencies: {
  resolver: Resolver; requester: Requester; timeoutMs?: number; diagnostic?: DiagnosticSink;
}): (url: string, signal?: AbortSignal, requiredOrigin?: string) => Promise<Article> {
  const timeoutMs = dependencies.timeoutMs ?? ARTICLE_FETCH_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > ARTICLE_FETCH_TIMEOUT_MS) throw new Error('Invalid test timeout.');
  return createFetcher(dependencies.resolver, dependencies.requester, timeoutMs, 'html', dependencies.diagnostic ?? (() => {})) as (url: string, signal?: AbortSignal, requiredOrigin?: string) => Promise<Article>;
}

const productionGithubPatchFetcher = createFetcher(
  hostname => dnsLookup(hostname, { all: true, order: 'verbatim' }),
  (url, options, onResponse) => httpsRequest(url, options, onResponse),
  ARTICLE_FETCH_TIMEOUT_MS, 'github-patch',
);
export async function fetchPublicGithubCommitPatch(commitUrl: string, signal?: AbortSignal): Promise<GithubCommitPatch> {
  const result = await productionGithubPatchFetcher(commitUrl, signal) as Article;
  return { url: result.url, patch: result.html };
}
export function createPublicGithubCommitPatchFetcherForTesting(dependencies: {
  resolver: Resolver; requester: Requester; timeoutMs?: number;
}): (url: string, signal?: AbortSignal) => Promise<GithubCommitPatch> {
  const timeoutMs = dependencies.timeoutMs ?? ARTICLE_FETCH_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > ARTICLE_FETCH_TIMEOUT_MS) throw new Error('Invalid test timeout.');
  const fetch = createFetcher(dependencies.resolver, dependencies.requester, timeoutMs, 'github-patch');
  return async (url, signal) => { const result = await fetch(url, signal) as Article; return { url: result.url, patch: result.html }; };
}

const productionImageFetcher = createFetcher(
  hostname => dnsLookup(hostname, { all: true, order: 'verbatim' }),
  (url, options, onResponse) => (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, options, onResponse),
  ARTICLE_FETCH_TIMEOUT_MS, 'image',
);
export function fetchPublicArticleImage(url: string): Promise<ArticleImage> {
  return productionImageFetcher(url) as Promise<ArticleImage>;
}
export function createPublicArticleImageFetcherForTesting(dependencies: { resolver: Resolver; requester: Requester; timeoutMs?: number }): (url: string) => Promise<ArticleImage> {
  const timeoutMs = dependencies.timeoutMs ?? ARTICLE_FETCH_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > ARTICLE_FETCH_TIMEOUT_MS) throw new Error('Invalid test timeout.');
  return createFetcher(dependencies.resolver, dependencies.requester, timeoutMs, 'image') as (url: string) => Promise<ArticleImage>;
}


export function isPublicShortLink(input:string):boolean {
  try { const url=new URL(input);validatePublicArticleUrl(input); return url.protocol==='https:'&&url.hostname==='t.co'&&!url.port&&!url.search&&!url.hash&&/^\/[A-Za-z0-9]{1,128}$/.test(url.pathname); } catch { return false; }
}
const productionShortLinkResolver=createFetcher(hostname=>dnsLookup(hostname,{all:true,order:'verbatim'}),(url,options,onResponse)=>(url.protocol==='https:'?httpsRequest:httpRequest)(url,options,onResponse),ARTICLE_FETCH_TIMEOUT_MS,'short-link');
export async function resolvePublicShortLink(url:string):Promise<string>{return (await productionShortLinkResolver(url) as Article).url;}
export function createPublicShortLinkResolverForTesting(dependencies:{resolver:Resolver;requester:Requester;timeoutMs?:number}) {
  const timeout=dependencies.timeoutMs??ARTICLE_FETCH_TIMEOUT_MS;
  if(!Number.isFinite(timeout)||timeout<=0||timeout>ARTICLE_FETCH_TIMEOUT_MS)throw Error('Invalid test timeout.');
  const resolve=createFetcher(dependencies.resolver,dependencies.requester,timeout,'short-link');
  return async(url:string)=>(await resolve(url) as Article).url;
}
