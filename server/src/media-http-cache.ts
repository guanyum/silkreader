import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';

export const mediaCacheControl = 'public, max-age=432000, stale-while-revalidate=604800';

export function mediaEtag(body: Uint8Array) {
  return `"sha256-${createHash('sha256').update(body).digest('hex')}"`;
}

// If-None-Match uses weak comparison for GET/HEAD. Commas can occur inside an
// opaque tag, so splitting the header on commas would parse valid tags wrongly.
export function matchesMediaEtag(value: string | null, etag: string) {
  if (!value) return false;
  let remaining = value.trim();
  if (remaining === '*') return true;
  let matched = false;
  while (remaining) {
    remaining = remaining.replace(/^[\t ,]+/, '');
    if (!remaining) break;
    const tag = /^(?:W\/)?("[\x21\x23-\x7e\x80-\xff]*")/.exec(remaining);
    if (!tag) return false;
    matched ||= tag[1] === etag;
    remaining = remaining.slice(tag[0].length).replace(/^[\t ]+/, '');
    if (remaining && !remaining.startsWith(',')) return false;
  }
  return matched;
}

function isNotModified(request: Request | undefined, etag: string) {
  return Boolean(request && (request.method === 'GET' || request.method === 'HEAD') &&
    matchesMediaEtag(request.headers.get('if-none-match'), etag));
}

function response(body: Uint8Array | null, contentType: string, bytes: number, etag: string, request?: Request) {
  const headers = new Headers({
    'content-type': contentType,
    'cache-control': mediaCacheControl,
    etag,
    'x-content-type-options': 'nosniff',
  });
  if (isNotModified(request, etag)) return new Response(null, { status: 304, headers });
  headers.set('content-length', String(bytes));
  const payload = request?.method === 'HEAD' || body === null ? null :
    body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
  return new Response(payload, { headers });
}

export function mediaResponse(body: Uint8Array, contentType: string, request?: Request) {
  return response(body, contentType, body.byteLength, mediaEtag(body), request);
}

type Validator = { signature: string; etag: string };
// Store only small validators, never image bodies. Eviction/restart costs one
// read+hash, while subsequent conditional requests need just open+stat.
const validators = new Map<string, Validator>();
const maxValidators = 4096;
const signature = (stat: BigIntStats) =>
  `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;

function remember(filePath: string, validator: Validator) {
  validators.delete(filePath);
  validators.set(filePath, validator);
  if (validators.size > maxValidators) validators.delete(validators.keys().next().value!);
}

export async function mediaFileResponse(filePath: string, contentType: string, request?: Request) {
  // Reading and checking the same open handle also handles atomic replacement
  // without accidentally associating old bytes with the replacement's metadata.
  const file = await open(filePath, 'r');
  try {
    const before = await file.stat({ bigint: true });
    const stamp = signature(before);
    const known = validators.get(filePath);
    const cached = known?.signature === stamp ? known : undefined;
    if (cached) {
      remember(filePath, cached);
      if (request?.method === 'HEAD' || isNotModified(request, cached.etag)) {
        return response(null, contentType, Number(before.size), cached.etag, request);
      }
    }
    const body = await file.readFile();
    const unchanged = stamp === signature(await file.stat({ bigint: true }));
    const etag = unchanged && cached ? cached.etag : mediaEtag(body);
    if (unchanged) remember(filePath, { signature: stamp, etag });
    else validators.delete(filePath);
    return response(body, contentType, body.byteLength, etag, request);
  } finally {
    await file.close();
  }
}
