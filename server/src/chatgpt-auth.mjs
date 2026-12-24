import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

const AUTH = 'https://auth.openai.com';
const API = 'https://api.openai.com/v1';
const CLIENT = 'dynamic_agent_client';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const OAUTH_TIMEOUT_MS = 15_000;

export class ChatGPTAuthError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const denied = () => new ChatGPTAuthError('MODEL_AUTH', 'ChatGPT 授权不可用，请在此运行环境重新绑定');
const opaque = () => randomBytes(32).toString('base64url');
function equal(a, b) {
  return typeof a === 'string' && typeof b === 'string'
    && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function privateFile(file) {
  const status = lstatSync(file);
  if (!status.isFile() || (status.mode & 0o077) || status.uid !== process.getuid?.()) throw denied();
}

export function readCredential(file) {
  try {
    if (!file) throw denied();
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let value;
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || (info.mode & 0o077) || info.uid !== process.getuid?.() || info.size > 65_536) throw denied();
      value = JSON.parse(readFileSync(fd, 'utf8'));
    } finally { closeSync(fd); }
    if (!value || typeof value.accessToken !== 'string' || !value.accessToken
      || typeof value.refreshToken !== 'string' || !value.refreshToken
      || typeof value.clientId !== 'string' || value.clientId === CLIENT || !value.clientId
      || typeof value.subject !== 'string' || !value.subject
      || typeof value.hostId !== 'string' || !value.hostId || !Number.isFinite(value.expiresAt)) throw denied();
    if (!hasPlanScopes(value.scope)) throw denied();
    return value;
  } catch { throw denied(); }
}

export function credentialAvailable(file) {
  try { readCredential(file); return true; } catch { return false; }
}

function hasPlanScopes(value) {
  const scopes = typeof value === 'string' ? value.split(/\s+/) : [];
  return scopes.includes('chatgpt.tokens.use.direct') && scopes.includes('resource.invoke');
}

async function prepareDirectory(file) {
  const dir = dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) {
    throw new ChatGPTAuthError('MODEL_AUTH', 'ChatGPT 凭据目录须归运行用户所有且权限为 0700');
  }
}

async function atomicCredential(file, value) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temporary, file);
  } finally { await unlink(temporary).catch(() => {}); }
}

// An OS-backed SQLite write lock releases automatically if a refreshing process exits.
async function withCredentialLock(file, task) {
  await prepareDirectory(file);
  const lock = file + '.lock.sqlite';
  const handle = await open(lock, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  try { privateFile(lock); } finally { await handle.close(); }
  const db = new DatabaseSync(lock);
  try {
    const deadline = Date.now() + OAUTH_TIMEOUT_MS + 2_000;
    while (true) {
      try { db.exec('BEGIN IMMEDIATE'); break; }
      catch (error) {
        if (error?.errcode !== 5 || Date.now() >= deadline) throw new ChatGPTAuthError('MODEL_UPSTREAM', 'ChatGPT 授权正在更新，请稍后重试');
        await delay(100);
      }
    }
    try { return await task(); } finally { db.exec('ROLLBACK'); }
  } finally { db.close(); }
}

function nextCredentials(tokens, previous, now) {
  const scope = tokens.scope ?? previous.scope;
  if (!hasPlanScopes(scope) || !tokens.access_token || !tokens.refresh_token
    || String(tokens.token_type).toLowerCase() !== 'bearer'
    || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) throw denied();
  return { ...previous, accessToken: tokens.access_token, refreshToken: tokens.refresh_token,
    scope, expiresAt: now + tokens.expires_in * 1_000,
    earliestRefreshAt: Number.isFinite(tokens.earliest_refresh_at) ? tokens.earliest_refresh_at * 1_000 : null };
}

async function tokenExchange(fields, request) {
  let response;
  try {
    response = await request(AUTH + '/api/accounts/oauth/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...fields, resource: API }), redirect: 'error',
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
    });
  } catch { throw new ChatGPTAuthError('MODEL_UPSTREAM', 'ChatGPT 授权服务暂时不可用'); }
  if (response.ok) {
    try { return await response.json(); }
    catch { throw new ChatGPTAuthError('MODEL_UPSTREAM', 'ChatGPT 授权服务返回了无效响应'); }
  }
  await response.body?.cancel().catch(() => {});
  if ([400, 401, 403].includes(response.status)) throw denied();
  throw new ChatGPTAuthError('MODEL_UPSTREAM', 'ChatGPT 授权服务暂时不可用');
}

function refreshDue(value, now) {
  return now >= Math.max(value.earliestRefreshAt ?? 0, value.expiresAt - 300_000);
}

export async function chatGPTCredential(file, {request = fetch, now = Date.now} = {}) {
  const existing = readCredential(file);
  if (!refreshDue(existing, now())) {
    if (existing.expiresAt <= now()) throw denied();
    return existing;
  }
  return withCredentialLock(file, async () => {
    const current = readCredential(file);
    if (!refreshDue(current, now())) {
      if (current.expiresAt <= now()) throw denied();
      return current;
    }
    let tokens;
    try {
      tokens = await tokenExchange({grant_type:'refresh_token', client_id:current.clientId, refresh_token:current.refreshToken}, request);
    } catch (error) {
      if (error?.code === 'MODEL_UPSTREAM' && current.expiresAt > now() + 15_000) return current;
      throw error;
    }
    const updated = nextCredentials(tokens, current, now());
    await atomicCredential(file, updated);
    return updated;
  });
}

export function validateIdentity(token, jwks, clientId, nonce, now = Math.floor(Date.now() / 1_000)) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) throw denied();
    const header = JSON.parse(Buffer.from(parts[0], 'base64url'));
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
    if (header.alg !== 'RS256' || !header.kid || header.crit) throw denied();
    const keys = jwks.keys.filter(k => k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig'));
    if (keys.length !== 1 || !verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]),
      createPublicKey({key:keys[0], format:'jwk'}), Buffer.from(parts[2], 'base64url'))) throw denied();
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.iss !== AUTH || !audience.includes(clientId) || (audience.length > 1 && claims.azp !== clientId)
      || (claims.azp && claims.azp !== clientId) || !equal(claims.nonce, nonce)
      || !Number.isFinite(claims.exp) || claims.exp <= now || !Number.isFinite(claims.iat) || claims.iat > now + 5
      || (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now + 5))
      || typeof claims.sub !== 'string' || !claims.sub) throw denied();
    return claims.sub;
  } catch { throw denied(); }
}

export async function prepareChatGPTBinding(file, port = 1455) {
  await prepareDirectory(file);
  let previous;
  try { lstatSync(file); previous = readCredential(file); }
  catch (error) { if (error?.code !== 'ENOENT') throw error; }
  const hostId = previous?.hostId ?? 'urn:uuid:' + randomUUID();
  const state = opaque(), nonce = opaque(), verifier = opaque();
  const origin = 'http://127.0.0.1:' + port;
  const redirect = origin + '/auth/callback';
  const auth = new URL(AUTH + '/api/accounts/authorize');
  const params = {
    client_id: previous?.clientId ?? CLIENT, ext_agent_host_id: hostId, response_type: 'code',
    redirect_uri: redirect, scope:SCOPES, resource:API, state, nonce, code_challenge_method:'S256',
    code_challenge:createHash('sha256').update(verifier).digest('base64url'),
  };
  if (!previous) params.agent_name_hint = 'Silk Reader Server';
  auth.search = new URLSearchParams(params).toString();
  let consumed = false;
  const expiresAt = Date.now() + 600_000;
  function accepts(url) {
    return !consumed && Date.now() < expiresAt && url.origin === origin && !url.username && !url.password
      && url.pathname === '/auth/callback' && !url.hash && equal(state, url.searchParams.get('state'));
  }
  async function finish(url, verify) {
    if (!accepts(url)) throw denied();
    consumed = true;
    if (['state','code','client_id','error'].some(key => url.searchParams.getAll(key).length > 1)
        || url.searchParams.has('error')) throw denied();
    const supplied = url.searchParams.get('client_id');
    const clientId = previous?.clientId ?? supplied;
    const code = url.searchParams.get('code');
    if (!code || !clientId || clientId === CLIENT || (supplied && supplied !== clientId)) throw denied();
    const tokens = await tokenExchange({grant_type:'authorization_code', client_id:clientId, code, code_verifier:verifier, redirect_uri:redirect}, fetch);
    const keysResponse = await fetch(AUTH + '/.well-known/jwks.json', {redirect:'error', signal:AbortSignal.timeout(OAUTH_TIMEOUT_MS)});
    if (!keysResponse.ok) throw denied();
    const subject = validateIdentity(tokens.id_token, await keysResponse.json(), clientId, nonce);
    if (previous && !equal(subject, previous.subject)) throw denied();
    const updated = nextCredentials(tokens, {clientId, hostId, subject}, Date.now());
    // A failed model probe must not replace an existing working subscription.
    if (verify) await verify(updated.accessToken);
    await withCredentialLock(file, async () => {
      const current = credentialAvailable(file) ? readCredential(file) : null;
      if ((current?.clientId ?? null) !== (previous?.clientId ?? null)) throw denied();
      if (current && current.refreshToken !== previous?.refreshToken) {
        throw new ChatGPTAuthError('MODEL_UPSTREAM', '授权在绑定期间已更新，请重新运行绑定命令');
      }
      await atomicCredential(file, updated);
    });
  }
  return { origin, authorizeUrl:auth.href, accepts, finish };
}

async function bind(file, port) {
  const { origin, authorizeUrl, accepts, finish } = await prepareChatGPTBinding(file, port);
  const entry = '/connect/' + opaque();
  await new Promise((resolve, reject) => {
    let used = false;
    let timer;
    const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Type':'text/plain; charset=utf-8'};
    const server = createServer(async (request, response) => {
      if (request.method !== 'GET' || request.headers.host !== '127.0.0.1:' + port) {
        response.writeHead(404, headers).end(); return;
      }
      let url;
      try { url = new URL(request.url ?? '/', origin); }
      catch { response.writeHead(400, headers).end(); return; }
      if (url.pathname === entry && !used) {
        response.writeHead(302, {...headers, Location:authorizeUrl}).end(); return;
      }
      if (used || !accepts(url)) {
        response.writeHead(404, headers).end(); return;
      }
      used = true;
      try {
        await finish(url);
        response.writeHead(200, headers).end('Silk 已连接 ChatGPT 订阅。可以关闭这个页面。');
        resolve();
      } catch (error) {
        response.writeHead(400, headers).end('ChatGPT 绑定未完成，请重新运行绑定命令。');
        reject(error);
      } finally {
        clearTimeout(timer);
        server.close();
      }
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      console.log(origin + entry);
      timer = setTimeout(() => { if (!used) { server.close(); reject(denied()); } }, 600_000);
      timer.unref();
    });
  });
}

async function cli() {
  const [command, fileArg, role, rawPort] = process.argv.slice(2);
  if (!fileArg || !['bind','refresh','status'].includes(command)) {
    throw new ChatGPTAuthError('MODEL_AUTH', '用法：node chatgpt-auth.mjs bind <凭据文件> server [端口]，或 status <凭据文件>');
  }
  const file = resolve(fileArg);
  if (command === 'refresh') { await chatGPTCredential(file); return; }
  if (command === 'status') {
    const value = readCredential(file);
    console.log(value.expiresAt > Date.now() ? 'ChatGPT 已连接' : 'ChatGPT 授权等待续签');
    return;
  }
  const port = rawPort === undefined ? 1455 : Number(rawPort);
  if (role !== 'server' || !Number.isInteger(port) || port < 1024 || port > 65535) throw denied();
  await bind(file, port);
}

if (process.argv[1] && basename(process.argv[1]) === 'chatgpt-auth.mjs' && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  cli().catch(error => {
    console.error(error instanceof ChatGPTAuthError ? error.message : 'ChatGPT 授权操作失败，请检查凭据路径和环回端口');
    process.exitCode = error?.code === 'MODEL_UPSTREAM' ? 3 : 2;
  });
}
