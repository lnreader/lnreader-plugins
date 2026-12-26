// Run offline with: node --test scripts/wtrlab.test.js

import { describe, it, beforeEach, afterEach, after } from 'node:test';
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
const PLUGIN_CAPTCHA = 'Captcha error, please open in webview';
const PLUGIN_RATE_LIMITED = 'Too many requests (429). Please try again later.';
const PLUGIN_NETWORK_ERROR =
  'Could not reach site, please try to open in webview.';
const PLUGIN_INVALID_RESPONSE = 'Invalid response from source.';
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

const hoistedKeyBundle = key =>
  `let D=new TextEncoder;let e=D.encode("${key}".slice(0,32));crypto.subtle.importKey("raw",e,{name:"AES-GCM"},!1,["decrypt"]);`;

function encrypt(payload, key) {
  const isString = typeof payload === 'string';
  const plaintext = isString ? payload : JSON.stringify(payload);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const b64 = buf => buf.toString('base64');
  return `${isString ? 'str' : 'arr'}:${b64(iv)}:${b64(cipher.getAuthTag())}:${b64(ct)}`;
}

let compiledBundlePromise;
let compiledBundlePath;

async function getCompiledBundlePath() {
  if (!compiledBundlePromise) {
    compiledBundlePromise = (async () => {
      const result = await esbuild.build({
        // The plugin's settings live in a storage singleton inside the bundle, so
        // export it too for tests that need to set them.
        stdin: {
          contents: `import plugin from './plugins/english/wtrlab';
import { storage } from '@libs/storage';
export default plugin;
export { storage };`,
          resolveDir: REPO_ROOT,
          loader: 'ts',
        },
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
        `wtrlab-test-${process.pid}-${Date.now()}.cjs`,
      );
      await fs.writeFile(tmpFile, result.outputFiles[0].text, 'utf8');
      compiledBundlePath = tmpFile;
      return tmpFile;
    })();
  }
  return compiledBundlePromise;
}

after(async () => {
  if (compiledBundlePath) {
    delete require.cache[require.resolve(compiledBundlePath)];
    await fs.unlink(compiledBundlePath).catch(() => undefined);
    compiledBundlePath = undefined;
  }
});

async function loadPlugin() {
  const tmpFile = await getCompiledBundlePath();
  delete require.cache[require.resolve(tmpFile)];
  return require(tmpFile);
}

const inline = body => ({
  success: true,
  chapter: { title: 'Chapter 1' },
  data: { data: { title: 'Chapter 1', body } },
});

describe('WTR-LAB chapter loading', () => {
  let plugin;
  let storage;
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
    ({ default: plugin, storage } = await loadPlugin());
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

  it('reads Retry-After as an HTTP date and keeps a long delay uncapped', async () => {
    const date = new Date(Date.now() + 120_000).toUTCString();
    handler = () =>
      mockResponse({ status: 429, headers: { 'retry-after': date } });
    await assert.rejects(
      () => plugin.parseChapter(CHAPTER_PATH),
      err => /\b1(19|20)s\b/.test(err.message),
    );

    plugin.blockedError = null;
    handler = () =>
      mockResponse({ status: 429, headers: { 'retry-after': '3600' } });
    await assert.rejects(
      () => plugin.parseChapter(CHAPTER_PATH),
      err => /\b3600s\b/.test(err.message),
    );
  });

  it('falls back to 60s when Retry-After is missing or invalid', async () => {
    for (const headers of [{}, { 'retry-after': 'soon' }]) {
      plugin.blockedError = null;
      handler = () => mockResponse({ status: 429, headers });
      await assert.rejects(
        () => plugin.parseChapter(CHAPTER_PATH),
        err => /\b60s\b/.test(err.message),
      );
    }
  });

  it('does not send the reader request when sign-in is blocked', async () => {
    storage.set('signInUrl', 'https://wtr-lab.com/x?token=abcdefghijklmnop');
    handler = url =>
      url.includes('/api/auth/magic-link/verify')
        ? mockResponse({ status: 429, headers: { 'retry-after': '30' } })
        : json(inline(['Line.']));
    await assert.rejects(
      () => plugin.parseChapter(CHAPTER_PATH),
      err => err.code === PLUGIN_RATE_LIMITED,
    );
    assert.equal(count('/api/reader/get'), 0);
  });

  it('stops a call that was waiting when a block landed', async () => {
    handler = () => json(inline(['Line.']));
    plugin.nextChapterFetchAt = Date.now() + 1000;
    plugin.sleep = async () => {
      plugin.blockedError = Object.assign(new Error('blocked'), {
        code: PLUGIN_RATE_LIMITED,
      });
      plugin.blockedUntil = Date.now() + 60_000;
    };
    await assert.rejects(
      () => plugin.parseChapter(CHAPTER_PATH),
      err => err.code === PLUGIN_RATE_LIMITED,
    );
    assert.equal(calls.length, 0);
  });

  it('reserves a start slot per overlapping call', async () => {
    const waits = [];
    plugin.sleep = async ms => {
      waits.push(ms);
    };
    await Promise.all([
      plugin.paceChapterFetch(),
      plugin.paceChapterFetch(),
      plugin.paceChapterFetch(),
    ]);
    assert.equal(waits.length, 2);
    assert.ok(waits[0] > 900 && waits[0] <= 1000);
    assert.ok(waits[1] > 1900 && waits[1] <= 2000);
  });

  it('rejects chapters whose text is blank, not just missing', async () => {
    for (const body of ['', ['', '   ', '<br>']]) {
      handler = url =>
        url.includes('/api/reader/get')
          ? json(inline(body))
          : json({}, { status: 404 });
      await assert.rejects(
        () => plugin.parseChapter(CHAPTER_PATH),
        err => err.code === PLUGIN_EMPTY,
      );
    }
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
    storage.set('showModeNotice', true);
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
    plugin.nextChapterFetchAt = Date.now() + 1000;
    handler = () => json(inline(['Line.']));
    await plugin.parseChapter(CHAPTER_PATH);
    assert.equal(waits.length, 1);
    assert.ok(waits[0] > 0 && waits[0] <= 1000);
  });

  describe('translation details notice', () => {
    beforeEach(() => {
      // AI refuses a signed-out reader, so the chapter falls back to Web.
      handler = (url, init) => {
        if (!url.includes('/api/reader/get')) return json({ user: null });
        return JSON.parse(init.body).translate === 'ai'
          ? json({ success: false, error: 'You are not logged in!' })
          : json(inline(['Web text.']));
      };
    });

    const CHAPTER_ONLY = '<h3>Chapter 1</h3><p>Web text.</p>';

    it('is off by default, leaving only the chapter', async () => {
      assert.equal(plugin.pluginSettings.showModeNotice.value, false);
      assert.equal(await plugin.parseChapter(CHAPTER_PATH), CHAPTER_ONLY);
      assert.equal(count('/api/auth/get-session'), 0);
    });

    it('shows the translation used and the skipped one when on', async () => {
      storage.set('showModeNotice', true);
      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.match(html, /Translation: web — NOT signed in/);
      assert.match(html, /Skipped: "ai": You are not logged in!/);
      assert.match(html, /<p>Web text\.<\/p>/);
    });

    it('shows only the chapter when turned off', async () => {
      storage.set('showModeNotice', false);
      assert.equal(await plugin.parseChapter(CHAPTER_PATH), CHAPTER_ONLY);
    });

    it('still explains a chapter no translation could load', async () => {
      storage.set('fallbackToWeb', false);
      await assert.rejects(
        () => plugin.parseChapter(CHAPTER_PATH),
        err =>
          /could be loaded \[NOT signed in/.test(err.message) &&
          err.message.includes('"ai": You are not logged in!'),
      );
    });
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

    it('extracts the key from hoisted TextEncoder + AES-GCM bundles', async () => {
      const inner = handler;
      handler = (url, init) => {
        if (url.endsWith('_next/a.js')) {
          return mockResponse({
            body: 'function q(e){return new TextEncoder().encode(e)}',
          });
        }
        if (url.endsWith('_next/b.js')) {
          return mockResponse({
            body: `let D=new TextEncoder,G=new TextDecoder,K=null;async function q(){if(!K){let e=D.encode("${key}".slice(0,32));K=crypto.subtle.importKey("raw",e,{name:"AES-GCM"},!1,["decrypt"])}}`,
          });
        }
        return inner(url, init);
      };
      assert.match(await plugin.parseChapter(CHAPTER_PATH), /Secret line/);
    });

    it('normalizes leading-slash script src URLs to avoid double slashes', async () => {
      const inner = handler;
      handler = (url, init) => {
        if (url.endsWith(CHAPTER_PATH)) {
          return mockResponse({
            body: '<html><head><script src="/_next/static/chunks/b.js?dpl=1"></script></head></html>',
          });
        }
        if (url.endsWith('/_next/static/chunks/b.js?dpl=1')) {
          return mockResponse({
            body: hoistedKeyBundle(key),
          });
        }
        return inner(url, init);
      };
      assert.match(await plugin.parseChapter(CHAPTER_PATH), /Secret line/);
      assert.ok(
        calls.includes('https://wtr-lab.com/_next/static/chunks/b.js?dpl=1'),
        'expected normalized script URL',
      );
      assert.equal(
        calls.some(u => u.includes('//_next/')),
        false,
        'must not contain double slash before _next/',
      );
    });

    it('uses the last .encode(...) call immediately before AES-GCM', async () => {
      const inner = handler;
      handler = (url, init) => {
        if (url.endsWith('_next/b.js')) {
          return mockResponse({
            body: `let D=new TextEncoder;D.encode("01234567890123456789012345678901");let e=D.encode("${key}".slice(0,32));crypto.subtle.importKey("raw",e,{name:"AES-GCM"},!1,["decrypt"]);`,
          });
        }
        return inner(url, init);
      };
      assert.match(await plugin.parseChapter(CHAPTER_PATH), /Secret line/);
    });

    it('scans app chunks in reverse order before vendors and manifests', async () => {
      const inner = handler;
      handler = (url, init) => {
        if (url.endsWith(CHAPTER_PATH)) {
          return mockResponse({
            body: [
              '<html><head>',
              '<script src="/_next/static/chunks/vendor1.js"></script>',
              '<script src="/_next/static/chunks/vendor2.js"></script>',
              '<script src="/_next/static/chunks/reader.js"></script>',
              '<script src="/_next/static/chunks/turbopack-123.js"></script>',
              '<script src="/_next/static/build/_ssgManifest.js"></script>',
              '<script src="/_next/static/build/_buildManifest.js"></script>',
              '</head></html>',
            ].join(''),
          });
        }
        if (url.endsWith('/_next/static/chunks/reader.js')) {
          return mockResponse({
            body: hoistedKeyBundle(key),
          });
        }
        if (url.includes('/_next/static/')) {
          return mockResponse({ body: 'noop()' });
        }
        return inner(url, init);
      };
      assert.match(await plugin.parseChapter(CHAPTER_PATH), /Secret line/);
      assert.equal(count('/_next/static/'), 1);
      assert.equal(count('/_next/static/chunks/reader.js'), 1);
    });

    it('reuses a persisted encryption key from storage without fetching scripts', async () => {
      storage.set('wtrlab_enc_key', KEY_A);
      assert.equal(plugin.encKey, null);
      assert.match(await plugin.parseChapter(CHAPTER_PATH), /Secret line/);
      assert.equal(count('/chapter-1'), 0);
      assert.equal(count('_next/'), 0);
    });

    it('clears a stale persisted encryption key and saves the rotated key', async () => {
      storage.set('wtrlab_enc_key', KEY_A);
      key = KEY_B;
      assert.match(await plugin.parseChapter(CHAPTER_PATH), /Secret line/);
      assert.equal(count('_next/b.js'), 1);
      assert.equal(storage.get('wtrlab_enc_key'), KEY_B);
    });
  });

  describe('novel-finder buildId caching', () => {
    it('caches buildId across calls and refreshes once on 404', async () => {
      let currentBuild = 'build-1';
      const novelPayload = {
        pageProps: {
          series: [
            {
              raw_id: 1,
              slug: 'test-novel',
              data: { title: 'Test Novel', image: 'https://example.com/1.jpg' },
            },
          ],
        },
      };
      handler = url => {
        if (url.endsWith('/en/novel-finder')) {
          return mockResponse({
            body: `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ buildId: currentBuild })}</script></html>`,
          });
        }
        if (url.includes(`/_next/data/${currentBuild}/en/novel-finder.json`)) {
          return json(novelPayload);
        }
        if (url.includes('/_next/data/')) {
          return mockResponse({ status: 404, body: 'Not found' });
        }
        return json({}, { status: 404 });
      };

      const countFinderPage = () =>
        calls.filter(u => u.endsWith('/en/novel-finder')).length;

      const first = await plugin.popularNovels(1, {
        showLatestNovels: false,
        filters: plugin.filters,
      });
      assert.equal(first.length, 1);
      assert.equal(countFinderPage(), 1);

      const second = await plugin.searchNovels('test', 1);
      assert.equal(second.length, 1);
      assert.equal(
        countFinderPage(),
        1,
        'cached buildId avoids re-fetching novel-finder page',
      );

      currentBuild = 'build-2';
      const third = await plugin.searchNovels('test2', 1);
      assert.equal(third.length, 1);
      assert.equal(
        countFinderPage(),
        2,
        '404 triggers a single buildId refresh',
      );
      assert.equal(count('/_next/data/build-2/en/novel-finder.json'), 1);
    });

    it('does not double-fetch novel-finder on a cold-start 404', async () => {
      handler = url => {
        if (url.endsWith('/en/novel-finder')) {
          return mockResponse({
            body: `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ buildId: 'build-1' })}</script></html>`,
          });
        }
        return mockResponse({ status: 404, body: 'Not found' });
      };

      await assert.rejects(
        () =>
          plugin.popularNovels(1, {
            showLatestNovels: false,
            filters: plugin.filters,
          }),
        err => err.status === 404,
      );
      assert.equal(
        calls.filter(u => u.endsWith('/en/novel-finder')).length,
        1,
        'cold-start 404 must not immediately re-fetch novel-finder',
      );
    });

    it('clears stale cached buildId when a 404 refresh fails', async () => {
      plugin.buildId = 'stale-build';
      handler = url => {
        if (url.includes('/_next/data/stale-build/')) {
          return mockResponse({ status: 404, body: 'Not found' });
        }
        return mockResponse({ status: 500, body: 'Server error' });
      };

      await assert.rejects(() =>
        plugin.popularNovels(1, {
          showLatestNovels: false,
          filters: plugin.filters,
        }),
      );
      assert.equal(plugin.buildId, null);
    });
  });

  describe('review regressions', () => {
    it('reports Google Translate HTTP errors without triggering Cloudflare cooldown', async () => {
      handler = url =>
        url.includes('translate-pa.googleapis.com')
          ? mockResponse({ status: 403, body: 'Forbidden' })
          : json(inline(['Line.']));

      await assert.rejects(
        () => plugin.translate(['Line.']),
        err => {
          assert.match(err.message, /Google Translate.*HTTP 403/i);
          assert.notEqual(err.code, PLUGIN_CLOUDFLARE);
          return true;
        },
      );
      assert.equal(plugin.blockedError, null);
    });

    it('skips third-party script URLs during getKey scan', async () => {
      const KEY = 'c'.repeat(32);
      handler = url => {
        if (url.includes('/api/reader/get')) {
          return json(inline(encrypt(['Secret line.'], KEY)));
        }
        if (url.includes('translate-pa.googleapis.com')) {
          return json([['<a i=0>Secret line.</a>']]);
        }
        if (url.endsWith(CHAPTER_PATH)) {
          return mockResponse({
            body: [
              '<html><head>',
              '<script src="https://cdn.thirdparty.example/analytics.js"></script>',
              '<script src="//static.other.example/widget.js"></script>',
              '<script src="/_next/static/chunks/app.js"></script>',
              '</head></html>',
            ].join(''),
          });
        }
        if (
          url.includes('thirdparty.example') ||
          url.includes('other.example')
        ) {
          return mockResponse({
            status: 429,
            headers: { 'retry-after': '60' },
          });
        }
        if (url.endsWith('/_next/static/chunks/app.js')) {
          return mockResponse({
            body: hoistedKeyBundle(KEY),
          });
        }
        return json({ user: null });
      };

      assert.match(await plugin.parseChapter(CHAPTER_PATH), /Secret line/);
      assert.equal(count('thirdparty.example'), 0);
      assert.equal(count('other.example'), 0);
    });

    it('decrypts and translates str: encrypted chapter payloads', async () => {
      const KEY = 'd'.repeat(32);
      const payload = encrypt('Line one.\nLine two.', KEY);

      handler = url => {
        if (url.includes('/api/reader/get')) return json(inline(payload));
        if (url.includes('translate-pa.googleapis.com')) {
          return json([['<a i=0>Line one.</a>', '<a i=1>Line two.</a>']]);
        }
        if (url.endsWith(CHAPTER_PATH)) {
          return mockResponse({
            body: '<html><head><script src="/_next/static/chunks/app.js"></script></head></html>',
          });
        }
        if (url.endsWith('/_next/static/chunks/app.js')) {
          return mockResponse({
            body: hoistedKeyBundle(KEY),
          });
        }
        return json({ user: null });
      };

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.match(html, /Line one/);
      assert.match(html, /Line two/);
    });

    it('does not persist an unverified key that fails decrypt on cold start', async () => {
      const REAL_KEY = 'r'.repeat(32);
      const BAD_KEY = 'x'.repeat(32);
      handler = url => {
        if (url.includes('/api/reader/get')) {
          return json(inline(encrypt(['Secret line.'], REAL_KEY)));
        }
        if (url.endsWith(CHAPTER_PATH)) {
          return mockResponse({
            body: '<html><head><script src="/_next/static/chunks/app.js"></script></head></html>',
          });
        }
        if (url.endsWith('/_next/static/chunks/app.js')) {
          return mockResponse({
            body: hoistedKeyBundle(BAD_KEY),
          });
        }
        return json({ user: null });
      };

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.match(html, /decryption error/i);
      assert.equal(storage.get('wtrlab_enc_key'), undefined);
      assert.equal(plugin.encKey, null);
    });
  });

  describe('glossary replacement and spacing (#2228)', () => {
    const withGlossary = (body, glossaryData, extra = {}) => ({
      success: true,
      chapter: { title: extra.title || 'Chapter 1' },
      data: {
        data: {
          title: extra.title || 'Chapter 1',
          body,
          glossary_data: glossaryData,
          ...(extra.patch ? { patch: extra.patch } : {}),
        },
      },
    });

    it('replaces raw Chinese terms in English text with proper spacing', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json(
              withGlossary(
                [
                  'sealing dragonfly-type异兽.',
                  'thanks to these异兽.',
                  'His冥眼 spun',
                ],
                {
                  terms: [
                    ['Strange Beast', '异兽'],
                    ['Dark Eye', '冥眼'],
                  ],
                },
              ),
            )
          : json({}, { status: 404 });

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.equal(
        html,
        '<h3>Chapter 1</h3><p>sealing dragonfly-type Strange Beast.</p><p>thanks to these Strange Beast.</p><p>His Dark Eye spun</p>',
      );
    });

    it('spaces adjacent replacements without adding spurious spaces around punctuation or suffixes', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json(
              withGlossary(
                [
                  '※0⛬※1⛬',
                  '冥眼异兽',
                  '"※0⛬?"',
                  'the ※0⛬,',
                  "※0⛬'s power",
                  'these异兽s',
                ],
                {
                  terms: [
                    ['Dark Eye', '冥眼'],
                    ['Strange Beast', '异兽'],
                  ],
                },
              ),
            )
          : json({}, { status: 404 });

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.equal(
        html,
        `<h3>Chapter 1</h3><p>Dark Eye Strange Beast</p><p>Dark Eye Strange Beast</p><p>"Dark Eye?"</p><p>the Dark Eye,</p><p>Dark Eye's power</p><p>these Strange Beasts</p>`,
      );
    });

    it('matches longest term first in a single pass without re-matching replaced English', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json(
              withGlossary(['these蜻蜓异兽.'], {
                terms: [
                  ['Strange Beast', '异兽'],
                  ['Dragonfly Strange Beast', '蜻蜓异兽'],
                ],
              }),
            )
          : json({}, { status: 404 });

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.equal(
        html,
        '<h3>Chapter 1</h3><p>these Dragonfly Strange Beast.</p>',
      );
    });

    it('supports pipe-separated aliases, underscores/wildcard punctuation, and patch entries', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json(
              withGlossary(
                ['Using 玄眼 and 冥·眼 with 铁剑.'],
                { terms: [['Dark Eye', '_冥_眼_|玄眼']] },
                { patch: [{ en: 'Iron Sword', zh: '铁剑' }] },
              ),
            )
          : json({}, { status: 404 });

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.equal(
        html,
        '<h3>Chapter 1</h3><p>Using Dark Eye and Dark Eye with Iron Sword.</p>',
      );
    });

    it('resolves spaced/legacy tokens, escapes glossary HTML, and skips matches inside HTML tags', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json(
              withGlossary(
                ['wtr-lab ※0⛬ and ※ 0 ⛬', '<a title="foo">foo</a>'],
                {
                  terms: [
                    ['A & B <C>', '甲'],
                    ['BAR', 'foo'],
                  ],
                },
              ),
            )
          : json({}, { status: 404 });

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.equal(
        html,
        '<h3>Chapter 1</h3><p>A &amp; B &lt;C&gt; and A &amp; B &lt;C&gt;</p><p><a title="foo">BAR</a></p>',
      );
    });

    it('applies raw Chinese glossary replacement to chapterTitle as well as body', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json(
              withGlossary(
                ['The 异兽 roared.'],
                { terms: [['Strange Beast', '异兽']] },
                { title: 'Chapter 1: Attack of the异兽' },
              ),
            )
          : json({}, { status: 404 });

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.equal(
        html,
        '<h3>Chapter 1: Attack of the Strange Beast</h3><p>The Strange Beast roared.</p>',
      );
    });
  });

  describe('chapter number formatting (#2227)', () => {
    it('prefixes unnumbered chapter titles with Chapter N: and preserves already-numbered titles', async () => {
      handler = url => {
        if (url.includes('/api/chapters/7675')) {
          return json({
            chapters: [
              {
                order: 1,
                title: 'Awakening Ceremony',
                updated_at: '2024-07-12',
              },
              {
                order: 2,
                title: 'Choose a pet (Part 1)',
                updated_at: '2024-07-12',
              },
              { order: 5, title: '100 Years Later', updated_at: '2024-07-12' },
              {
                order: 10,
                title: 'Chapter 1 The People of Chongyang',
                updated_at: '2024-07-12',
              },
              {
                order: 11,
                title: 'Chapter 4: Saving the Day',
                updated_at: '2024-07-12',
              },
              {
                order: 12,
                title: '#157 New evolutionary route',
                updated_at: '2024-07-12',
              },
              {
                order: 13,
                title: 'Ch. 12 Awakening',
                updated_at: '2024-07-12',
              },
              { order: 14, title: '12. Awakening', updated_at: '2024-07-12' },
              { order: 15, title: '第155章 蚊灾', updated_at: '2024-07-12' },
              { order: 16, title: '', name: '', updated_at: '2024-07-12' },
            ],
          });
        }
        return json({}, { status: 404 });
      };

      const chapters = await plugin.fetchAllChapters(
        7675,
        'beastmaster-my-information-is-updated-daily',
      );
      assert.deepEqual(
        chapters.map(c => c.name),
        [
          'Chapter 1: Awakening Ceremony',
          'Chapter 2: Choose a pet (Part 1)',
          'Chapter 5: 100 Years Later',
          'Chapter 1 The People of Chongyang',
          'Chapter 4: Saving the Day',
          '#157 New evolutionary route',
          'Ch. 12 Awakening',
          '12. Awakening',
          '第155章 蚊灾',
          'Chapter 16',
        ],
      );
    });
  });

  describe('JSON Turnstile/captcha and rate-limit handling (#2188)', () => {
    it('throws Captcha immediately and enters cooldown for JSON Turnstile error', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json({ success: false, error: 'Turnstile challenge required' })
          : json({ user: null });

      await assert.rejects(
        () => plugin.parseChapter(CHAPTER_PATH),
        err => {
          assert.equal(err.code, PLUGIN_CAPTCHA);
          assert.match(err.message, /WebView/);
          return true;
        },
      );
      assert.equal(count('/api/reader/get'), 1);
      assert.equal(count('/api/auth/get-session'), 0);

      await assert.rejects(
        () => plugin.parseChapter(CHAPTER_PATH_2),
        err => err.code === PLUGIN_CAPTCHA,
      );
      assert.equal(count('/api/reader/get'), 1);
    });

    it('throws Captcha for require_turnstile or captcha flags in JSON response', async () => {
      for (const payload of [
        { success: false, require_turnstile: true },
        { success: false, captcha: true },
      ]) {
        plugin.blockedError = null;
        handler = url =>
          url.includes('/api/reader/get') ? json(payload) : json({});
        await assert.rejects(
          () => plugin.parseChapter(CHAPTER_PATH),
          err => err.code === PLUGIN_CAPTCHA,
        );
      }
    });

    it('throws RateLimited with status 429 and enters cooldown for JSON rate-limit errors', async () => {
      for (const error of ['Too many requests', 'Rate limit exceeded']) {
        plugin.blockedError = null;
        const before = calls.length;
        handler = url =>
          url.includes('/api/reader/get')
            ? json(
                { success: false, error },
                { headers: { 'retry-after': '45' } },
              )
            : json({});
        await assert.rejects(
          () => plugin.parseChapter(CHAPTER_PATH),
          err => {
            assert.equal(err.code, PLUGIN_RATE_LIMITED);
            assert.equal(err.status, 429);
            assert.match(err.message, /45s/);
            return true;
          },
        );
        assert.equal(calls.length - before, 1);

        await assert.rejects(
          () => plugin.parseChapter(CHAPTER_PATH_2),
          err => err.code === PLUGIN_RATE_LIMITED,
        );
        assert.equal(calls.length - before, 1);
      }
    });
  });

  describe('search pagination and defensive array guards (#2075)', () => {
    it('passes page numbers and query text and handles missing series array safely', async () => {
      plugin.buildId = 'build-1';
      handler = url => {
        if (url.includes('page=1')) {
          return json({
            pageProps: {
              series: [
                {
                  raw_id: 10,
                  slug: 'naruto-1',
                  data: {
                    title: 'Naruto 1',
                    image: 'https://example.com/1.jpg',
                  },
                },
              ],
            },
          });
        }
        if (url.includes('page=2')) {
          return json({
            pageProps: {
              series: [
                {
                  raw_id: 20,
                  slug: 'naruto-2',
                  data: {
                    title: 'Naruto 2',
                    image: 'https://example.com/2.jpg',
                  },
                },
              ],
            },
          });
        }
        if (url.includes('page=99')) {
          return json({ pageProps: {} });
        }
        return json({}, { status: 404 });
      };

      const p1 = await plugin.searchNovels('Naruto', 1);
      const p2 = await plugin.searchNovels('Naruto', 2);
      const p99 = await plugin.searchNovels('Naruto', 99);

      assert.deepEqual(
        p1.map(n => n.name),
        ['Naruto 1'],
      );
      assert.deepEqual(
        p2.map(n => n.name),
        ['Naruto 2'],
      );
      assert.deepEqual(p99, []);
      assert.ok(
        calls.some(u => u.includes('page=1') && u.includes('text=Naruto')),
      );
      assert.ok(
        calls.some(u => u.includes('page=2') && u.includes('text=Naruto')),
      );
    });
  });

  describe('code review regressions (standards & spec)', () => {
    it('translate() throws PluginError.NetworkError with status without setting Cloudflare cooldown', async () => {
      handler = url =>
        url.includes('translate-pa.googleapis.com')
          ? mockResponse({ status: 403, body: 'Forbidden' })
          : json(inline(['Line.']));

      await assert.rejects(
        () => plugin.translate(['Line.']),
        err => {
          assert.equal(err.code, PLUGIN_NETWORK_ERROR);
          assert.equal(err.status, 403);
          assert.match(err.message, /Google Translate.*HTTP 403/i);
          return true;
        },
      );
      assert.equal(plugin.blockedError, null);
    });

    it('popularNovels() throws InvalidResponse when outer AJAX envelope is invalid', async () => {
      plugin.buildId = 'build-1';

      for (const recentBody of [{ success: false }, { success: true }]) {
        handler = url =>
          url.includes('/api/home/recent')
            ? json(recentBody)
            : json({}, { status: 404 });
        await assert.rejects(
          () =>
            plugin.popularNovels(1, {
              showLatestNovels: true,
              filters: plugin.filters,
            }),
          err => err.code === PLUGIN_INVALID_RESPONSE,
        );
      }

      handler = url =>
        url.includes('/_next/data/build-1/en/novel-finder.json')
          ? json({ error: 'unexpected' })
          : json({}, { status: 404 });
      await assert.rejects(
        () =>
          plugin.popularNovels(1, {
            showLatestNovels: false,
            filters: plugin.filters,
          }),
        err => err.code === PLUGIN_INVALID_RESPONSE,
      );
    });

    it('detects SNAKE_CASE captcha/rate-limit codes and prose "rate limited" / "rate-limited"', async () => {
      for (const payload of [
        { success: false, code: 'TURNSTILE_REQUIRED' },
        { success: false, code: 'CAPTCHA_REQUIRED' },
      ]) {
        plugin.blockedError = null;
        handler = () => json(payload);
        await assert.rejects(
          () => plugin.parseChapter(CHAPTER_PATH),
          err => err.code === PLUGIN_CAPTCHA,
        );
      }

      for (const payload of [
        { success: false, code: 'RATE_LIMITED' },
        { success: false, code: 'TOO_MANY_REQUESTS' },
        { success: false, error: 'Rate limited' },
        { success: false, message: 'You are being rate-limited' },
      ]) {
        plugin.blockedError = null;
        handler = () => json(payload);
        await assert.rejects(
          () => plugin.parseChapter(CHAPTER_PATH),
          err => err.code === PLUGIN_RATE_LIMITED && err.status === 429,
        );
      }
    });

    it('does not false-positive as Captcha on healthy responses with turnstile metadata', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json({
              success: true,
              turnstile: { required: false },
              chapter: { title: 'Ch 1' },
              data: { data: { title: 'Ch 1', body: ['OK'] } },
            })
          : json({});

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.match(html, /<p>OK<\/p>/);
      assert.equal(plugin.blockedError, null);
    });

    it('detects JSON Turnstile error returned from content_url', async () => {
      handler = url => {
        if (url.includes('/api/reader/get')) {
          return json({
            success: true,
            chapter: { title: 'Chapter 1' },
            content_url: '/api/content/1',
          });
        }
        if (url.includes('/api/content/1')) {
          return json({
            success: false,
            error: 'Please complete the Turnstile challenge',
          });
        }
        return json({});
      };

      await assert.rejects(
        () => plugin.parseChapter(CHAPTER_PATH),
        err => err.code === PLUGIN_CAPTCHA,
      );
      assert.equal(count('/api/content/1'), 1);
    });

    it('skips pure-punctuation glossary aliases and preserves commas/spaces for trailing punctuation', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json({
              success: true,
              chapter: { title: 'Chapter 1' },
              data: {
                data: {
                  title: 'Chapter 1',
                  body: ['the 异兽, which', 'His 冥眼 spun'],
                  glossary_data: {
                    terms: [
                      ['BAD', '.|-|_|_._|？'],
                      ['Strange Beast', '异兽。'],
                      ['Dark Eye', '冥眼。'],
                    ],
                  },
                },
              },
            })
          : json({});

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.equal(
        html,
        '<h3>Chapter 1</h3><p>the Strange Beast, which</p><p>His Dark Eye spun</p>',
      );
    });

    it('preserves [image] placeholders, literal < prose, and HTML entities during glossary replacement', async () => {
      handler = url =>
        url.includes('/api/reader/get')
          ? json({
              success: true,
              chapter: { title: 'Chapter 1' },
              data: {
                data: {
                  title: 'Chapter 1',
                  body: [
                    '[image] look here',
                    'Level < 10, foo appeared',
                    '<a title="foo">foo</a>',
                    'A &amp; B and amp',
                  ],
                  images: ['/img/1.png'],
                  glossary_data: {
                    terms: [
                      ['Photo', 'image'],
                      ['BAR', 'foo'],
                      ['AMP', 'amp'],
                    ],
                  },
                },
              },
            })
          : json({});

      const html = await plugin.parseChapter(CHAPTER_PATH);
      assert.equal(
        html,
        '<h3>Chapter 1</h3><p><img src="https://wtr-lab.com/img/1.png" /> look here</p><p>Level < 10, BAR appeared</p><p><a title="foo">BAR</a></p><p>A &amp; B and AMP</p>',
      );
    });

    it('preserves #157Title and CJK-punctuated chapter titles without double-prefixing', async () => {
      handler = url =>
        url.includes('/api/chapters/7675')
          ? json({
              chapters: [
                { order: 157, title: '#157New evolutionary route' },
                { order: 12, title: '12：Awakening' },
                { order: 13, title: '13、Awakening' },
              ],
            })
          : json({});

      const chapters = await plugin.fetchAllChapters(7675, 'novel');
      assert.deepEqual(
        chapters.map(c => c.name),
        ['12：Awakening', '13、Awakening', '#157New evolutionary route'],
      );
    });

    it('avoids redundant storage.set writes when a persisted encryption key is unchanged', async () => {
      const KEY = 'e'.repeat(32);
      storage.set('wtrlab_enc_key', KEY);
      let setCalls = 0;
      const origSet = storage.set.bind(storage);
      storage.set = (k, v) => {
        if (k === 'wtrlab_enc_key') setCalls++;
        return origSet(k, v);
      };

      handler = url => {
        if (url.includes('/api/reader/get')) {
          return json(inline(encrypt(['Secret line.'], KEY)));
        }
        if (url.includes('translate-pa.googleapis.com')) {
          return json([['<a i=0>Secret line.</a>']]);
        }
        return json({});
      };

      try {
        assert.match(await plugin.parseChapter(CHAPTER_PATH), /Secret line/);
        assert.equal(setCalls, 0);
      } finally {
        storage.set = origSet;
      }
    });

    it('does not throw TypeError when arr: decrypts to JSON null', async () => {
      const KEY = 'f'.repeat(32);
      storage.set('wtrlab_enc_key', KEY);
      handler = url => {
        if (url.includes('/api/reader/get')) {
          return json(inline(encrypt(null, KEY)));
        }
        if (url.includes('translate-pa.googleapis.com')) {
          return json([[]]);
        }
        return json({});
      };

      await assert.rejects(
        () => plugin.parseChapter(CHAPTER_PATH),
        err => err.code === PLUGIN_EMPTY,
      );
    });
  });
});
