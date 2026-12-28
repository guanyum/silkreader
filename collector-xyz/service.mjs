import { setTimeout as sleep } from 'node:timers/promises';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAccount, importLegacyAccount } from './account.mjs';
import { subscriptions, collectShow, collectPendingNotes, historyReader } from './source.mjs';

export function collectorEndpoint(value) {
  const u = new URL(value);
  if (
    u.username ||
    u.password ||
    !(
      u.protocol === 'https:' ||
      (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    )
  )
    throw Error('Silk 服务器地址无效');
  return new URL('/api/v1/collector', u);
}
export async function runRound({ account, send, accountOnly = false, manualOnly = false, pause = (ms) => sleep(ms) }) {
  let query = (await account.read()) ? account.query : null;
  if (!manualOnly) {
    if (query) {
      try {
        await send({ action: 'account', status: 'success', shows: await subscriptions(query) });
      } catch (e) {
        await send({ action: 'account', status: e.message === 'reauth' ? 'reauth' : 'unavailable' });
        query = null;
      }
    } else await send({ action: 'account', status: 'disconnected' });
  }
  if (accountOnly) return;
  const { sources } = await send({ action: 'plan', manualOnly });
  for (const source of sources) {
    if (manualOnly && source.refreshStatus !== 'queued') continue;
    try {
      await collectShow(source, { query, send });
    } catch (e) {
      const error = ['reauth', 'limit', 'auth'].includes(e.message) ? e.message : 'unavailable';
      await send({
        action: 'episodes',
        pid: source.pid,
        previous: source.watermark,
        revision: source.revision,
        refreshId: source.refreshStatus === 'queued' ? source.refreshId : null,
        error,
      });
    }
    await pause(600);
  }
  if (!manualOnly || sources.some(source => source.refreshStatus === 'queued')) {
    try {
      await collectPendingNotes(send);
    } catch {
      console.error('小宇宙单集配图待下次同步');
    }
  }
}
export async function submitHistory(job, read, send) {
  let result;
  try {
    result = await read(job);
  } catch (error) {
    result = { error: ['reauth', 'limit'].includes(error.message) ? error.message : 'unavailable' };
  }
  return send({ action: 'episodeHistory', historyId: job.id, pid: job.pid, revision: job.revision, ...result });
}
async function main() {
  process.title = 'collector-xyz';
  const token = process.env.COLLECTOR_XYZ_TOKEN ?? process.env.PODCAST_COLLECTOR_TOKEN;
  const stateDir = process.env.COLLECTOR_XYZ_STATE_DIR ?? process.env.PODCAST_STATE_DIR;
  if (!token || !stateDir) throw Error('请配置采集令牌与状态目录');
  if (process.argv[2] === '--import-legacy-account') {
    await importLegacyAccount(stateDir, token);
    console.log('旧小宇宙会话已移动到当前实例目录');
    return;
  }
  const endpoint = collectorEndpoint(process.env.SILK_SERVER_URL);
  const account = createAccount(stateDir, token);
  async function send(input) {
    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + token,
        'x-silk-collector-kind': 'xiaoyuzhou',
        ...(process.env.SILK_COLLECTOR_RUN ? { 'x-silk-collector-run': process.env.SILK_COLLECTOR_RUN } : {}),
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw Error('Silk 请求失败 ' + response.status);
    return response.json();
  }
  const readHistory = historyReader(account.query);
  let accountDue = 0;
  let next = 0,
    loginBusy = false;
  async function pollLogin() {
    if (loginBusy) return;
    loginBusy = true;
    try {
      const { id, history } = await send({ action: 'loginPlan', historyV1: !!(await account.read()) });
      if (history) await submitHistory(history, readHistory, send);
      if (id) {
        const publish = (status, image) => send({ action: 'loginUpdate', id, status, image });
        try {
          await account.login(publish, async () => (await send({ action: 'loginPlan' })).id === id);
          accountDue = next = 0;
        } catch {
          await publish('failed');
        }
      }
    } catch {
      /* Network errors are retried at the next poll. */
    } finally {
      loginBusy = false;
    }
  }
  setInterval(() => void pollLogin(), 4000);
  for (;;) {
    const manualOnly = Date.now() < next;
    if (!manualOnly) next = Date.now() + 15 * 60000;
    try {
      if (manualOnly) {
        await runRound({ account, send, manualOnly });
      } else {
        const { roundLease, setup, initialCapture, retryRound } = await send({ action: 'beginRound' });
        if (setup || initialCapture || retryRound) next = 0;
        if (setup && Date.now() >= accountDue) {
          accountDue = Date.now() + 15 * 60000;
          await runRound({account,send,accountOnly:true});
        }
        if (roundLease) {
          const submit = (input) => send({ ...input, roundLease });
          const renew = setInterval(() => void submit({ action: 'renewRound' }).catch(() => {}), 60000);
          try {
            await runRound({ account, send: submit });
          } finally {
            clearInterval(renew);
            const receipt = await submit({ action: 'endRound' });
            if (initialCapture && (!receipt.setup || receipt.initialChecked)) next = Date.now() + 15 * 60000;
          }
        }
      }
    } catch {
      console.error('小宇宙本轮未完成，保留上次同步和追更进度');
    }
    await sleep(10000);
  }
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)))
  main().catch(() => {
    if (process.argv[2] === '--import-legacy-account')
      console.error('小宇宙旧会话迁移失败，请核对实例配置、旧文件、权限、目标是否已存在及迁移锁');
    else console.error('小宇宙 Collector 启动失败，请检查配置');
    process.exitCode = 1;
  });
