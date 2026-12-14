// Run offline with: node --test scripts/wtrlab.test.js

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.join(__dirname, '..');
const require = createRequire(import.meta.url);

const PLUGIN_CLOUDFLARE = 'Cloudflare is blocking requests. Try again later.';
const PLUGIN_RATE_LIMITED = 'Too many requests (429). Please try again later.';
const PLUGIN_EMPTY = 'No readable content was found.';

const CHAPTER_PATH = 'en/serie-1/some-novel/chapter-1';
const CHAPTER_PATH_2 = 'en/serie-1/some-novel/chapter-2';

function mockResponse({
  status = 200,
  body = '',
  headers = {},
  url = 'https://wtr-lab.com/',
} = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: new Headers(headers),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  };
}

const json = (body, init = {}) =>
  mockResponse({
    ...init,
    body,
    headers: { 'content-type': 'application/json', ...(init.headers || {}) },
  });

function encrypt(lines, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key), iv);
  const ct = Buffer.concat([
    cipher.update(JSON.stringify(lines), 'utf8'),
    cipher.final(),
  ]);
  const b64 = buf => buf.toString('base64');
  return `arr:${b64(iv)}:${b64(cipher.getAuthTag())}:${b64(ct)}`;
}

async function loadPlugin() {
  const result = await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, 'plugins/english/wtrlab.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    write: false,
    logLevel: 'silent',
    alias: {
      '@libs': path.join(REPO_ROOT, 'src/libs'),
      '@': path.join(REPO_ROOT, 'src'),
    },
  });
  const tmpFile = path.join(
    os.tmpdir(),
    `wtrlab-test-${Date.now()}-${Math.random().toString(36).slice(2)}.cjs`,
  );
  await fs.writeFile(tmpFile, result.outputFiles[0].text, 'utf8');
  try {
    const mod = require(tmpFile);
    return mod.default ?? mod;
  } finally {
    delete require.cache[require.resolve(tmpFile)];
    await fs.unlink(tmpFile).catch(() => undefined);
  }
}

const inline = body => ({
  success: true,
  chapter: { title: 'Chapter 1' },
  data: { data: { title: 'Chapter 1', body } },
});

describe('WTR-LAB chapter loading', () => {
  let plugin;
  let calls;
  let handler;
  let originalFetch;
  let originalLog;
  let originalError;

  const count = fragment => calls.filter(u => u.includes(fragment)).length;

  beforeEach(async () => {
    originalFetch = globalThis.fetch;
    originalLog = console.log;
    originalError = console.error;
    console.log = () => undefined;
    console.error = () => undefined;
    calls = [];
    handler = () =>
      json({ success: false, error: 'unhandled' }, { status: 500 });
    globalThis.fetch = async (url, init) => {
      calls.push(String(url));
      return handler(String(url), init);
    };
    plugin = await loadPlugin();
    plugin.sleep = async () => undefined;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
    console.error = originalError;
  });

  it('reads a plain chapter in one reader call', async () => {
    handler = url =>
      url.includes('/api/reader/get')
        ? json(inline(['First line.', 'Second line.']))
        : json({}, { status: 404 });
    const html = await plugin.parseChapter(CHAPTER_PATH);
    assert.match(html, /First line/);
    assert.equal(count('/api/reader/get'), 1);
  });

  it('stops on 429, reports the wait, and sends nothing until it passes', async () => {
    handler = () =>
      mockResponse({ status: 429, headers: { 'retry-after': '90' } });
    await assert.rejects(
      () => plugin.parseChapter(CHAPTER_PATH),
      err => {
        assert.equal(err.code, PLUGIN_RATE_LIMITED);
        assert.equal(err.status, 429);
        assert.match(err.message, /90s/);
        return true;
      },
    );
    const sent = calls.length;
    assert.equal(sent, 1, 'no fallback mode after a 429');

    await assert.rejects(
      () => plugin.parseChapter(CHAPTER_PATH_2),
      err => err.code === PLUGIN_RATE_LIMITED,
    );
    assert.equal(calls.length, sent, 'cool-down sends no request');

    plugin.blockedUntil = Date.now() - 1;
    handler = () => json(inline(['Back again.']));
    assert.match(await plugin.parseChapter(CHAPTER_PATH_2), /Back again/);
  });

  it('reports a challenge once and does not retry the next chapter at once', async () => {
    handler = () =>
      mockResponse({
        status: 403,
        headers: { 'cf-mitigated': 'challenge' },
        body: '<html><title>Just a moment...</title></html>',
      });
    await assert.rejects(
      () => plugin.parseChapter(CHAPTER_PATH),
      err => {
        assert.equal(err.code, PLUGIN_CLOUDFLARE);
        assert.match(err.message, /WebView/);
        return true;
      },
    );
    assert.equal(calls.length, 1);
    await assert.rejects(() => plugin.parseChapter(CHAPTER_PATH_2));
    assert.equal(calls.length, 1);
  });

  it('treats an HTML 403 as Cloudflare and does not try the next mode', async () => {
    handler = () =>
      mockResponse({
        status: 403,
        headers: { 'content-type': 'text/html' },
        body: '<html>Sorry, you have been blocked</html>',
      });
    await assert.rejects(
      () => plugin.parseChapter(CHAPTER_PATH),
      err => err.code === PLUGIN_CLOUDFLARE && err.status === 403,
    );
    assert.equal(count('/api/reader/get'), 1);
  });

  it('keeps falling back to Web when the origin answers 403 with JSON', async () => {
    handler = (url, init) => {
      if (!url.includes('/api/reader/get')) return json({}, { status: 404 });
      const mode = JSON.parse(init.body).translate;
      return mode === 'ai'
        ? json({ success: false, error: 'login required' }, { status: 403 })
        : json(inline(['Web text.']));
    };
    assert.match(await plugin.parseChapter(CHAPTER_PATH), /Web text/);
    assert.equal(count('/api/reader/get'), 2);
  });

  it('throws EmptyContent instead of saving a title-only chapter', async () => {
    handler = url =>
      url.includes('/api/reader/get')
        ? json(inline([]))
        : json({}, { status: 404 });
    await assert.rejects(
      () => plugin.parseChapter(CHAPTER_PATH),
      err => err.code === PLUGIN_EMPTY,
    );
  });

  it('asks who is signed in once, not before every chapter', async () => {
    handler = url =>
      url.includes('/api/reader/get')
        ? json(inline(['Line.']))
        : json({ user: { name: 'reader' } });
    await plugin.parseChapter(CHAPTER_PATH);
    await plugin.parseChapter(CHAPTER_PATH_2);
    assert.equal(count('/api/auth/get-session'), 1);
  });

  it('spaces chapter loads at least a second apart', async () => {
    const waits = [];
    plugin.sleep = async ms => {
      waits.push(ms);
    };
    plugin.lastChapterFetchAt = Date.now();
    handler = () => json(inline(['Line.']));
    await plugin.parseChapter(CHAPTER_PATH);
    assert.equal(waits.length, 1);
    assert.ok(waits[0] > 0 && waits[0] <= 1000);
  });

  describe('encrypted chapters', () => {
    const KEY_A = 'a'.repeat(32);
    const KEY_B = 'b'.repeat(32);
    let key;

    beforeEach(() => {
      key = KEY_A;
      handler = url => {
        if (url.includes('/api/reader/get')) {
          return json(inline(encrypt(['Secret line.'], key)));
        }
        if (url.includes('translate-pa.googleapis.com')) {
          return json([['<a i=0>Secret line.</a>']]);
        }
        if (url.endsWith(CHAPTER_PATH) || url.endsWith(CHAPTER_PATH_2)) {
          return mockResponse({
            body: '<html><head><script src="_next/a.js"></script><script src="_next/b.js"></script></head></html>',
          });
        }
        if (url.endsWith('_next/a.js')) return mockResponse({ body: 'noop()' });
        if (url.endsWith('_next/b.js')) {
          return mockResponse({
            body: `x=new TextEncoder().encode("${key}");`,
          });
        }
        return json({ user: null });
      };
    });

    it('finds the key once and reuses it for later chapters', async () => {
      assert.match(await plugin.parseChapter(CHAPTER_PATH), /Secret line/);
      const scriptsAfterFirst = count('_next/');
      assert.equal(scriptsAfterFirst, 2);
      assert.match(await plugin.parseChapter(CHAPTER_PATH_2), /Secret line/);
      assert.equal(count('_next/'), scriptsAfterFirst);
      assert.equal(count('/chapter-2'), 0, 'no page fetch for chapter 2');
    });

    it('looks the key up again after the site rotates it', async () => {
      await plugin.parseChapter(CHAPTER_PATH);
      key = KEY_B;
      assert.match(await plugin.parseChapter(CHAPTER_PATH_2), /Secret line/);
      assert.equal(count('_next/b.js'), 2);
    });

    it('stops scanning scripts when one is rate limited', async () => {
      const inner = handler;
      handler = (url, init) =>
        url.endsWith('_next/a.js')
          ? mockResponse({ status: 429, headers: { 'retry-after': '30' } })
          : inner(url, init);
      await assert.rejects(
        () => plugin.parseChapter(CHAPTER_PATH),
        err => err.code === PLUGIN_RATE_LIMITED,
      );
      assert.equal(count('_next/b.js'), 0);
    });
  });
});
