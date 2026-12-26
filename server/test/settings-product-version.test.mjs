import * as i18n from '../web/src/i18n.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as runtime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

const panel = readFileSync(new URL('../web/src/components/settings-panel.tsx', import.meta.url), 'utf8');
const { code } = transformSync(panel + '\nexport { SystemVersion };', { loader: 'tsx', format: 'cjs', jsx: 'automatic' });
const commit = '0123456789abcdef'.repeat(2) + '01234567';

function harness(fetch) {
  const module = { exports: {} };
  let state, mount;
  const hooks = {
    useState(initial) { return [state ?? initial, next => { state = next; }]; },
    useEffect(effect, deps) { assert.equal(deps.length, 0); mount = effect; },
  };
  runInNewContext(code, {
    module, fetch, AbortController, AbortSignal, queueMicrotask,
    require: name => name === '../i18n.ts' ? i18n : name === 'react' ? hooks : name === 'react/jsx-runtime' ? runtime : {},
  });
  const html = () => renderToStaticMarkup(module.exports.SystemVersion());
  assert.match(html(), /当前版本.*读取中/);
  return { html, mount };
}

test('the System tab reads the running product and build independently, once per visit', async () => {
  assert.match(panel, /page === 'system' && <div[^}]+[\s\S]*?<SystemVersion \/>/);
  const calls = [];
  const view = harness(async (url, options) => {
    calls.push([url, options.cache]);
    return Response.json({ productVersion: '0.9.0', commit, tagVersion: 'v0.5', releaseId: 'fixture-release' });
  });
  view.mount()(); // Strict Mode probe
  const close = view.mount();
  await setImmediate();
  assert.match(view.html(), /当前版本.*>v0\.9\.0<.*构建提交.*>0123456789ab</);
  assert.doesNotMatch(view.html(), /v0\.5|fixture-release/);
  assert.deepEqual(calls, [['/api/version', 'no-store']]);
  close();
});

test('old manifests never substitute the deployment tag, missing build IDs stay hidden', async () => {
  for (const [data, expected, hidden] of [
    [{ tagVersion: 'v0.5', commit }, /未提供.*构建提交/, /v0\.5/],
    [{ productVersion: '0.10.0', commit: null }, /v0\.10\.0/, /构建提交/],
    [{ productVersion: 'untrusted', commit: 'untrusted' }, /未提供/, /untrusted|构建提交/],
  ]) {
    const view = harness(async () => Response.json(data));
    const close = view.mount();
    await setImmediate();
    assert.match(view.html(), expected);
    assert.doesNotMatch(view.html(), hidden);
    close();
  }
});

test('failed version requests stay local, and closing the tab discards a late response', async () => {
  for (const fetch of [async () => new Response(null, { status: 503 }), async () => { throw new Error('offline'); }]) {
    const view = harness(fetch);
    const close = view.mount();
    await setImmediate();
    assert.match(view.html(), /暂时无法读取/);
    close();
  }
  const pending = Promise.withResolvers();
  let signal;
  const view = harness((url, options) => { signal = options.signal; return pending.promise; });
  const close = view.mount();
  await setImmediate();
  close();
  assert.equal(signal.aborted, true);
  pending.resolve(Response.json({ productVersion: '0.9.0' }));
  await setImmediate();
  assert.doesNotMatch(view.html(), /v0\.9\.0/);
});
