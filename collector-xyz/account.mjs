import { link, lstat, mkdir, open, readFile, rename, rmdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { subscriptionPage } from './source.mjs';

// Public client identifier used by the Xiaoyuzhou web login page.
const webAppId = 'v6worU4NnWyL';
const qrBase = 'https://web-api.xiaoyuzhoufm.com/v1/auth/qrcode/';
const cookieNames = ['x-jike-access-token', 'x-jike-refresh-token'];
const refreshUrl = 'https://web-api.xiaoyuzhoufm.com/app_auth_tokens.refresh';
const tokenValue = (v) => typeof v === 'string' && !!v && v.length <= 16000 && !/[\s;\r\n]/.test(v);
const validSession = (data) => cookieNames.every((k) => tokenValue(data?.[k]));

// The on-disk format stores cookie values. API headers use the decoded values.
function sessionCookies(headers) {
  const cookies = {};
  for (const line of headers.getSetCookie()) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i);
    if (i > 0 && cookieNames.includes(name)) cookies[name] = pair.slice(i + 1);
  }
  return cookies;
}

function loginSession(headers) {
  const cookies = sessionCookies(headers);
  if (validSession(cookies)) return cookies;
  // Some web clients receive the complete pair as response headers instead.
  // Never combine a partial login with a different session.
  const raw = Object.fromEntries(cookieNames.map((name) => [name, headers.get(name)]));
  if (!validSession(raw)) throw Error('incomplete session');
  return Object.fromEntries(cookieNames.map((name) => [name, encodeURIComponent(raw[name])]));
}

async function qrPng(url) {
  const { default: qr } = await import('qr-image');
  return qr.imageSync(url, { type: 'png', size: 6, margin: 4 });
}

// A connected instance keeps its token across restarts and port changes.
// A replacement receives a new token, even when the state directory is reused.
export function accountFile(stateDir, token) {
  if (typeof token !== 'string' || !token.trim()) throw Error('缺少采集令牌');
  const instance = createHash('sha256').update('silk/collector-xyz/account/v1:').update(token).digest('hex');
  return join(stateDir, 'accounts', instance, 'account.json');
}

// Offline opt-in only. An old account.json contains no proof of instance ownership.
export async function importLegacyAccount(stateDir, token) {
  const source = join(stateDir, 'account.json');
  const file = accountFile(stateDir, token);
  const lock = join(stateDir, '.import-legacy-account');
  await mkdir(lock, { mode: 0o700 });
  let linked = false;
  try {
    const info = await lstat(source);
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077) || !validSession(JSON.parse(await readFile(source, 'utf8'))))
      throw Error('旧会话无效或文件权限错误');
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    // Unlike rename, link never replaces a newer login. Keep the lock on an
    // interrupted move so a second instance cannot claim the same source.
    await link(source, file);
    linked = true;
    await unlink(source);
    linked = false;
  } finally {
    if (!linked) await rmdir(lock);
  }
}

export function createAccount(stateDir, token, fetcher = fetch) {
  const file = accountFile(stateDir, token);
  const directory = dirname(file);
  let refreshFlight = null;
  async function read() {
    try {
      const data = JSON.parse(await readFile(file, 'utf8'));
      return validSession(data) ? data : null;
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  let pendingWrite = Promise.resolve();
  function save(data, expectedAccess) {
    const write = pendingWrite.then(async () => {
      if (expectedAccess !== undefined) {
        const current = await read();
        if (current && current[cookieNames[0]] !== expectedAccess) return current;
      }
      await writeSession(data);
      return data;
    });
    pendingWrite = write.catch(() => {});
    return write;
  }
  async function writeSession(data) {
    if (!validSession(data)) throw Error('incomplete session');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temp = join(directory, 'session-' + randomUUID());
    const fd = await open(temp, 'wx', 0o600);
    try {
      await fd.writeFile(JSON.stringify(data));
      await fd.sync();
      await fd.close();
      await rename(temp, file);
    } finally {
      await fd.close().catch(() => {});
      await unlink(temp).catch(() => {});
    }
  }
  async function renew(prior) {
    const latest = await read();
    if (latest && latest[cookieNames[0]] !== prior[cookieNames[0]]) return latest;
    const res = await fetcher(refreshUrl, {
      redirect: 'error',
      headers: {
        cookie: cookieNames.map((k) => k + '=' + prior[k]).join('; '),
        'x-jike-allow-app-token-in-cookie': 'true',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 401 || res.status === 403) throw Error('reauth');
    if (!res.ok) throw Error('unavailable');
    const next = { ...prior, ...sessionCookies(res.headers) };
    if (next[cookieNames[0]] === prior[cookieNames[0]]) throw Error('reauth');
    return save(next, prior[cookieNames[0]]);
  }
  async function requestPage(data, path, body) {
    const res = await fetcher('https://api.xiaoyuzhoufm.com/v1/' + path, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        'x-jike-access-token': decodeURIComponent(data[cookieNames[0]]),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(18000),
    });
    if (res.status === 401) return null;
    if (!res.ok) throw Error('unavailable');
    const page = await res.json();
    if (!Array.isArray(page?.data)) throw Error('unavailable');
    return page;
  }
  async function query(path, body) {
    if (!['subscription/list', 'episode/list'].includes(path)) throw Error('unknown query');
    const data = await read();
    if (!data) throw Error('reauth');
    const page = await requestPage(data, path, body);
    if (page) return page;
    refreshFlight ??= renew(data).finally(() => {
      refreshFlight = null;
    });
    const retry = await requestPage(await refreshFlight, path, body);
    if (!retry) throw Error('reauth');
    return retry;
  }

  async function qrRequest(action, body) {
    const res = await fetcher(qrBase + action, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        'x-jike-allow-app-token-in-cookie': 'true',
        ...(action === 'create' ? { 'x-midway-app-id': webAppId } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    if (res.status === 401 && action === 'login') throw Error('login expired');
    if (!res.ok) throw Error('login unavailable');
    return { body: await res.json(), headers: res.headers };
  }

  // Relay only a PNG. No prior account data is used during QR authorization.
  async function login(publish, shouldContinue, { render = qrPng, pause = sleep } = {}) {
    const deadline = Date.now() + 100000;
    async function checkActive() {
      if (!(await shouldContinue()) || Date.now() >= deadline) throw Error('login expired');
    }
    const { body } = await qrRequest('create', { clientId: 'xyz-web' });
    const { id, url } = body;
    if (
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
      url !== 'https://h5.xiaoyuzhoufm.com/oauth?qrcode_id=' + id
    ) throw Error('invalid login QR');
    const pixels = await render(url);
    await checkActive();
    const ready = await publish('ready', 'data:image/png;base64,' + pixels.toString('base64'));
    if (ready?.stale) throw Error('login expired');
    for (;;) {
      await pause(1200);
      await checkActive();
      const { body: { status }, headers } = await qrRequest('login', { id });
      if (['WAITTING', 'WAITING', 'SCANNED'].includes(status)) continue;
      if (!['CONFIRMED', 'USED'].includes(status)) throw Error('login expired');
      const candidate = loginSession(headers);
      // Verify only the first page locally. The normal round will sync all pages.
      // A stale task or a failed probe must not replace the existing account.
      await checkActive();
      await subscriptionPage((path, params) => requestPage(candidate, path, params));
      await checkActive();
      await save(candidate);
      await publish('success');
      return true;
    }
  }
  return { read, save, query, login };
}
