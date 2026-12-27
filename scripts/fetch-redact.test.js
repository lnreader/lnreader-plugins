// Run offline with: node --test scripts/fetch-redact.test.js

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.join(__dirname, '..');
const require = createRequire(import.meta.url);

async function loadFetchModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, 'src/lib/fetch.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    write: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'stub-protobufjs',
        setup(build) {
          build.onResolve({ filter: /^protobufjs$/ }, () => ({
            path: 'protobufjs',
            namespace: 'stub',
          }));
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'export const parse = () => ({ root: {} });',
            loader: 'js',
          }));
        },
      },
    ],
  });
  const tmpFile = path.join(
    os.tmpdir(),
    `fetch-redact-test-${Date.now()}-${Math.random().toString(36).slice(2)}.cjs`,
  );
  await fs.writeFile(tmpFile, result.outputFiles[0].text, 'utf8');
  try {
    return require(tmpFile);
  } finally {
    delete require.cache[require.resolve(tmpFile)];
    await fs.unlink(tmpFile).catch(() => undefined);
  }
}

describe('src/lib/fetch log redaction', () => {
  let fetchMod;
  let originalFetch;
  let originalLog;
  let originalQuiet;
  let logged;
  let seenFetchInit;

  beforeEach(async () => {
    originalFetch = globalThis.fetch;
    originalLog = console.log;
    originalQuiet = process.env.LNREADER_QUIET_FETCH;
    delete process.env.LNREADER_QUIET_FETCH;
    logged = [];
    seenFetchInit = null;
    console.log = (...args) => {
      logged.push(args);
    };
    globalThis.fetch = async (_url, init) => {
      seenFetchInit = init;
      return new Response('ok', { status: 200 });
    };
    fetchMod = await loadFetchModule();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
    if (originalQuiet === undefined) {
      delete process.env.LNREADER_QUIET_FETCH;
    } else {
      process.env.LNREADER_QUIET_FETCH = originalQuiet;
    }
  });

  it('redacts sensitive plain-object headers in logs without mutating fetch()', async () => {
    await fetchMod.fetchApi('https://example.com/', {
      headers: {
        Cookie: 'session=secret-cookie',
        Authorization: 'Bearer secret-token',
        'X-API-Key': 'secret-key',
        Accept: 'application/json',
      },
    });

    assert.equal(seenFetchInit.headers.Cookie, 'session=secret-cookie');
    assert.equal(seenFetchInit.headers.Authorization, 'Bearer secret-token');
    assert.equal(seenFetchInit.headers['X-API-Key'], 'secret-key');
    assert.equal(seenFetchInit.headers.Accept, 'application/json');

    assert.equal(logged.length, 1);
    const loggedInit = logged[0][1];
    assert.equal(loggedInit.headers.Cookie, '[REDACTED]');
    assert.equal(loggedInit.headers.Authorization, '[REDACTED]');
    assert.equal(loggedInit.headers['X-API-Key'], '[REDACTED]');
    assert.equal(loggedInit.headers.Accept, 'application/json');
  });

  it('redacts sensitive Headers instances in logs without mutating fetch()', async () => {
    const headers = new Headers({
      cookie: 'sid=secret',
      'proxy-authorization': 'Basic secret',
      accept: 'text/html',
    });

    await fetchMod.fetchText('https://example.com/page', { headers });

    assert.equal(seenFetchInit.headers.get('cookie'), 'sid=secret');
    assert.equal(
      seenFetchInit.headers.get('proxy-authorization'),
      'Basic secret',
    );
    assert.equal(seenFetchInit.headers.get('accept'), 'text/html');

    assert.equal(logged.length, 1);
    const loggedInit = logged[0][1];
    assert.equal(loggedInit.headers.cookie, '[REDACTED]');
    assert.equal(loggedInit.headers['proxy-authorization'], '[REDACTED]');
    assert.equal(loggedInit.headers.accept, 'text/html');
  });

  it('suppresses request logs when LNREADER_QUIET_FETCH=1', async () => {
    process.env.LNREADER_QUIET_FETCH = '1';
    await fetchMod.fetchApi('https://example.com/quiet', {
      headers: { Cookie: 'sid=secret' },
    });
    assert.equal(logged.length, 0);
    assert.equal(seenFetchInit.headers.Cookie, 'sid=secret');
  });
});
