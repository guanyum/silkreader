import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readVersion } from '../../version.mjs';
import { releaseVersion } from '../src/release-version.ts';

const { version: productVersion } = readVersion();
const empty = { productVersion, releaseId: null, commit: null, tagVersion: null, artifactFileName: null };

test('product versions are numeric triples with explicit, unique, older direct upgrade paths', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'silk-version-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'version.json');
  function read(data) {
    writeFileSync(path, JSON.stringify(data));
    return readVersion(path);
  }
  const valid = { version: '0.10.0', upgradeFrom: ['0.9.12', '0.9.1'] };
  assert.deepEqual(read(valid), valid);
  assert.throws(() => read({ ...valid, privateMetadata: 'do not export' }));
  for (const version of [null, 1, 'v1.0.0', '1.0', '1.0.0.1', '1.00.0', '1.0.0-beta', '0.0.1 ', '1.2.3\n']) {
    assert.throws(() => read({ version, upgradeFrom: [] }));
  }
  for (const upgradeFrom of [undefined, null, '0.9.1', ['0.9.1', '0.9.1'], ['0.10.0'], ['0.11.0'], ['v0.9.1']]) {
    assert.throws(() => read({ ...valid, upgradeFrom }));
  }
});

test('the bundle carries its own baseline and only accepts matching public release metadata', () => {
  const tag = 'v' + productVersion;
  const release = {
    productVersion, releaseId: tag, tagVersion: tag, commit: 'a'.repeat(40),
    artifactFileName: `silkreader-${productVersion}.tar.gz`,
  };
  assert.deepEqual(releaseVersion(undefined), empty);
  assert.deepEqual(releaseVersion({ ...release, extra: 'omit' }), release);
  for (const mismatch of [
    { productVersion: undefined }, { productVersion: productVersion + '.1' },
    { releaseId: tag + '0' }, { tagVersion: tag + '0' }, { commit: null },
    { commit: 'a'.repeat(12) }, { commit: 'X'.repeat(40) },
    { artifactFileName: '../' + release.artifactFileName },
    { artifactFileName: `silkreader-${tag}.tar.gz` },
    { artifactFileName: `silkreader-${productVersion}0.tar.gz` },
  ]) assert.deepEqual(releaseVersion({ ...release, ...mismatch }), empty);
});

if (process.env.SILK_TEST_BUILD === '1') {
  test('standalone /api/version exposes the compiled baseline and the packaged public commit before setup', (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'silk-dist-version-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    cpSync(join(import.meta.dirname, '../dist'), join(cwd, 'dist'), { recursive: true });
    const tag = 'v' + productVersion;
    const release = {
      productVersion, releaseId: tag, tagVersion: tag, commit: '3'.repeat(40),
      artifactFileName: `silkreader-${productVersion}.tar.gz`,
    };
    writeFileSync(join(cwd, 'dist/release.json'), JSON.stringify(release));
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { app } from './dist/server.mjs';
      const response = await app.request('/api/version');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), JSON.parse(process.env.EXPECTED_VERSION));
      process.exit(0);
    `], {
      cwd, timeout: 15000,
      env: {
        PATH: process.env.PATH, HOME: cwd, SERVER_HOST: '127.0.0.1', SERVER_PORT: '0',
        SILK_READER_DB_PATH: join(cwd, 'test.sqlite'), EXPECTED_VERSION: JSON.stringify(release),
      },
    });
  });
}
