import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { accountFile, createAccount } from '../../collector-xyz/account.mjs';
import { runRound } from '../../collector-xyz/service.mjs';

const qr = 'https://web-api.xiaoyuzhoufm.com/v1/auth/qrcode/';
const api = 'https://api.xiaoyuzhoufm.com/v1/subscription/list';
const id = 'a'.repeat(24);
const url = 'https://h5.xiaoyuzhoufm.com/oauth?qrcode_id=' + id;
const access = 'x-jike-access-token';
const refresh = 'x-jike-refresh-token';
const instance = 'test-podcast-instance';
const old = { [access]: 'original', [refresh]: 'previous' };
const png = Buffer.from('mocked QR pixels');
const options = {
  render(link) { assert.equal(link, url); return png; },
  pause(ms) { assert.ok(ms >= 1000); },
};

async function fixture(t, respond) {
  const dir = await mkdtemp(join(tmpdir(), 'silk-qr-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const events = [];
  const publish = (...args) => { events.push(args); };
  const fetcher = async (endpoint, init) => {
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    if (endpoint.startsWith(qr)) {
      assert.equal(init.method, 'POST');
      assert.equal(init.headers['x-jike-allow-app-token-in-cookie'], 'true');
      assert.ok(!init.headers.cookie && !init.headers[access] && !init.headers[refresh]);
      if (endpoint === qr + 'create') {
        assert.ok(init.headers['x-midway-app-id']);
        assert.deepEqual(JSON.parse(init.body), { clientId: 'xyz-web' });
        return Response.json({ id, url });
      }
      assert.equal(endpoint, qr + 'login');
      assert.deepEqual(JSON.parse(init.body), { id });
    }
    return respond(endpoint, init);
  };
  const account = createAccount(dir, instance, fetcher);
  await account.save(old);
  return { account, dir, events, publish, fetcher };
}

test('扫码凭据仅留在采集器。试读不回传截断名单，重启后完整同步所有订阅', async t => {
  const statuses = ['WAITTING', 'SCANNED', 'CONFIRMED'];
  const headers = [
    ['set-cookie', access + '=new%2Bvalue%3D; Secure; HttpOnly'],
    ['set-cookie', refresh + '=rotate%3D; Secure; HttpOnly'],
    ['set-cookie', 'irrelevant=ignored; Secure'],
  ];
  let reads = 0;
  const { account, dir, events, publish, fetcher } = await fixture(t, async (endpoint, init) => {
    if (endpoint === qr + 'login') {
      const status = statuses.shift();
      return Response.json({ status }, { headers: status === 'CONFIRMED' ? headers : [] });
    }
    assert.equal(endpoint, api);
    assert.equal(init.headers[access], 'new+value=');
    assert.ok(!init.headers[refresh] && !init.headers.cookie);
    const { loadMoreKey } = JSON.parse(init.body);
    reads++;
    if (reads === 1) assert.deepEqual(await account.read(), old);
    return Response.json(loadMoreKey
      ? { data: [{ pid: 'c'.repeat(24), title: 'Second' }] }
      : { data: [{ pid: 'b'.repeat(24), title: 'First' }], loadMoreKey: 'next' });
  });
  assert.equal(await account.login(publish, () => true, options), true);
  assert.deepEqual(statuses, []);
  assert.deepEqual(events, [['ready', 'data:image/png;base64,' + png.toString('base64')], ['success']]);
  assert.equal(reads, 1);
  const reopened = createAccount(dir, instance, fetcher);
  assert.deepEqual(await reopened.read(), { [access]: 'new%2Bvalue%3D', [refresh]: 'rotate%3D' });
  assert.equal((await stat(accountFile(dir, instance))).mode & 0o777, 0o600);
  assert.equal(await createAccount(dir, 'other').read(), null);
  const reports = [];
  await runRound({ account: reopened, accountOnly: true, send: payload => reports.push(payload) });
  assert.deepEqual(reports.map(report => report.shows.map(show => show.name)), [['First', 'Second']]);
  assert.equal(reads, 3);
});

test('响应头凭据支持空订阅、按 Cookie 格式落盘，过期后可轮换续期', async t => {
  let reads = 0;
  const { account, publish } = await fixture(t, (endpoint, init) => {
    if (endpoint === qr + 'login') return Response.json({ status: 'USED' }, {
      headers: { [access]: 'head+value=', [refresh]: 'refresh+value=' },
    });
    if (endpoint === 'https://web-api.xiaoyuzhoufm.com/app_auth_tokens.refresh') {
      assert.equal(init.headers.cookie, access + '=head%2Bvalue%3D; ' + refresh + '=refresh%2Bvalue%3D');
      return new Response(null, { headers: { 'set-cookie': access + '=updated; Secure' } });
    }
    assert.equal(endpoint, api);
    assert.equal(init.headers[access], ++reads === 3 ? 'updated' : 'head+value=');
    return reads === 2 ? new Response(null, { status: 401 }) : Response.json({ data: [] });
  });
  await account.login(publish, () => true, options);
  assert.deepEqual(await account.query('subscription/list', {}), { data: [] });
  assert.deepEqual(await account.read(), { [access]: 'updated', [refresh]: 'refresh%2Bvalue%3D' });
});

for (const [reason, terminal, probe] of [
  ['二维码过期', () => Response.json({ code: 21 }, { status: 401 })],
  ['未知扫码状态', () => Response.json({ status: 'unknown' })],
  ['已用但没有凭据', () => Response.json({ status: 'USED' })],
  ['两种渠道的残缺凭据不可拼接', () => Response.json({ status: 'CONFIRMED' }, {
    headers: { 'set-cookie': access + '=partial', [refresh]: 'incomplete' },
  })],
  ['订阅拒绝授权', null, () => new Response(null, { status: 401 })],
  ['订阅暂时不可用', null, () => new Response(null, { status: 503 })],
  ['订阅行格式错误', null, () => Response.json({ data: [{}] })],
  ['试读期间停用实例', null, () => Response.json({ data: [] })],
]) {
  test(reason + '不替换旧会话', async t => {
    let active = true;
    const { account, publish, events } = await fixture(t, endpoint => {
      if (endpoint === qr + 'login') return terminal ? terminal() :
        Response.json({ status: 'CONFIRMED' }, { headers: { [access]: 'candidate', [refresh]: 'candidate-2' } });
      assert.equal(endpoint, api);
      if (reason === '试读期间停用实例') active = false;
      return probe();
    });
    await assert.rejects(account.login(publish, () => active, options), /login expired|incomplete session|unavailable|invalid subscription/);
    assert.deepEqual(await account.read(), old);
    assert.deepEqual(events.map(([state]) => state), ['ready']);
  });
}

test('拒绝错误域名、任务错配和重定向参数，二维码不发布', async () => {
  for (const link of [url.replace('.com/', '.com.example/'), url + 'b', url + '&redirect=other']) {
    const account = createAccount('.', instance, () => Response.json({ id, url: link }));
    await assert.rejects(account.login(assert.fail, () => true, options), /invalid login QR/);
  }
});

test('已失效的扫码任务停止轮询，保留原会话', async t => {
  const { account, publish } = await fixture(t, assert.fail);
  await assert.rejects(account.login(publish, () => false, options), /login expired/);
  await assert.rejects(account.login(() => ({ stale: true }), () => true, options), /login expired/);
  t.mock.timers.enable({ apis: ['Date'] });
  await assert.rejects(account.login(publish, () => true, { ...options, pause: () => t.mock.timers.tick(100000) }), /login expired/);
  assert.deepEqual(await account.read(), old);
});
