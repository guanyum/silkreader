import { link, lstat, mkdir, open, readFile, rename, rmdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const accounts = 'https://accounts.xiaoyuzhoufm.com';
const cookieNames = ['x-jike-access-token', 'x-jike-refresh-token'];
const refreshUrl = 'https://web-api.xiaoyuzhoufm.com/app_auth_tokens.refresh';
const tokenValue = (v) => typeof v === 'string' && !!v && v.length <= 16000 && !/[\s;\r\n]/.test(v);
const validSession = (data) => cookieNames.every((k) => tokenValue(data?.[k]));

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
    const next = { ...prior };
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';'),
        i = pair.indexOf('='),
        k = pair.slice(0, i);
      if (cookieNames.includes(k)) next[k] = pair.slice(i + 1);
    }
    if (next[cookieNames[0]] === prior[cookieNames[0]]) throw Error('reauth');
    return save(next, prior[cookieNames[0]]);
  }
  async function query(path, body) {
    if (!['subscription/list', 'episode/list'].includes(path)) throw Error('unknown query');
    let data = await read();
    if (!data) throw Error('reauth');
    const send = () =>
      fetcher('https://api.xiaoyuzhoufm.com/v1/' + path, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          'x-jike-access-token': decodeURIComponent(data[cookieNames[0]]),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(18000),
      });
    let res = await send();
    if (res.status === 401) {
      refreshFlight ??= renew(data).finally(() => {
        refreshFlight = null;
      });
      data = await refreshFlight;
      res = await send();
    }
    if (res.status === 401) throw Error('reauth');
    if (!res.ok) throw Error('unavailable');
    const page = await res.json();
    if (!Array.isArray(page.data)) throw Error('unavailable');
    return page;
  }
  // A fresh, isolated browser context is used only for an explicitly requested scan.
  // Only the QR pixels are relayed to Silk. Session cookies stay on the Collector.
  async function login(publish, shouldContinue) {
    const { chromium } = await import('playwright');
    const executablePath = process.env.COLLECTOR_XYZ_CHROMIUM_PATH ?? process.env.PODCAST_CHROMIUM_PATH;
    const browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    try {
      const context = await browser.newContext(),
        page = await context.newPage();
      await page.goto(accounts + '/login', { waitUntil: 'domcontentloaded', timeout: 20000 });
      const canvas = page.locator('canvas:visible').first();
      if (!(await canvas.isVisible())) {
        const switcher = page.getByText('扫码登录', { exact: true }).first();
        await switcher.click({ timeout: 10000 });
      }
      await canvas.waitFor({ timeout: 10000 });
      const pixels = await canvas.screenshot();
      await publish('ready', 'data:image/png;base64,' + pixels.toString('base64'));
      const deadline = Date.now() + 100000;
      while (Date.now() < deadline && (await shouldContinue())) {
        const cookies = await context.cookies([accounts, refreshUrl]);
        const data = Object.fromEntries(
          cookies.filter((c) => cookieNames.includes(c.name)).map((c) => [c.name, c.value]),
        );
        if (validSession(data)) {
          await save(data);
          await publish('success');
          return true;
        }
        await new Promise((r) => setTimeout(r, 1200));
      }
      throw Error('login expired');
    } finally {
      await browser.close();
    }
  }
  return { read, save, query, login };
}
