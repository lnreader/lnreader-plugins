// Run offline with: node --test scripts/fucknovelpia.test.js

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

const CHAPTER_WEBVIEW_HINT =
  'Cloudflare check required: open the chapter in WebView, complete the check, then retry.';
const PLUGIN_CLOUDFLARE = 'Cloudflare is blocking requests. Try again later.';
const PLUGIN_CAPTCHA = 'Captcha error, please open in webview';
const PLUGIN_EMPTY = 'No readable content was found.';

const NORMAL_CHAPTER = `<!doctype html><html><head><title>Chapter 1</title></head>
<body>
<div class="reader">
  <div class="reader-nav">Next</div>
  <script>ignored()</script>
  <p>Once upon a time the sect expanded.</p>
</div>
</body></html>`;

const CHALLENGE_BODY = `<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title></head>
<body>Enable JavaScript and cookies to continue</body></html>`;

const IMAGE_ONLY_CHAPTER = `<!doctype html><html><head><title>Chapter 2</title></head>
<body>
<div class="reader">
  <img src="https://example.com/page-1.png" alt="page">
</div>
</body></html>`;

const EMPTY_READER = `<!doctype html><html><head><title>Chapter 3</title></head>
<body><div class="reader">   </div></body></html>`;

function mockResponse({
  status = 200,
  body = '',
  headers = {},
  url = 'https://fucknovelpia.com/chapter.php',
} = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: new Headers(headers),
    text: async () => body,
  };
}

async function loadPlugin() {
  const entry = path.join(REPO_ROOT, 'plugins/english/fucknovelpia.ts');
  const result = await esbuild.build({
    entryPoints: [entry],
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
    `fucknovelpia-test-${Date.now()}-${Math.random().toString(36).slice(2)}.cjs`,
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

describe('FuckNovelpia parseChapter', () => {
  let plugin;
  let fetchImpl;
  let originalFetch;

  beforeEach(async () => {
    originalFetch = globalThis.fetch;
    fetchImpl = async () => mockResponse({ body: NORMAL_CHAPTER });
    globalThis.fetch = (...args) => fetchImpl(...args);
    plugin = await loadPlugin();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('parses a normal chapter and strips nav and scripts', async () => {
    const html = await plugin.parseChapter('chapter.php?hash=abc&ch=0001');
    assert.match(html, /sect expanded/);
    assert.equal(/reader-nav/.test(html), false);
    assert.equal(/ignored/.test(html), false);
  });

  it('throws Cloudflare PluginError on a 403 challenge with cf-mitigated', async () => {
    fetchImpl = async () =>
      mockResponse({
        status: 403,
        headers: { 'cf-mitigated': 'challenge' },
        body: CHALLENGE_BODY,
      });

    await assert.rejects(
      () => plugin.parseChapter('chapter.php?hash=abc&ch=0001'),
      err => {
        assert.equal(err.code, PLUGIN_CLOUDFLARE);
        assert.equal(err.status, 403);
        assert.equal(err.message, CHAPTER_WEBVIEW_HINT);
        return true;
      },
    );
  });

  it('throws on a 200 Just a moment challenge page', async () => {
    fetchImpl = async () =>
      mockResponse({
        status: 200,
        body: CHALLENGE_BODY,
      });

    await assert.rejects(
      () => plugin.parseChapter('chapter.php?hash=abc&ch=0001'),
      err => {
        assert.equal(err.code, PLUGIN_CAPTCHA);
        assert.equal(err.status, 403);
        assert.equal(err.message, CHAPTER_WEBVIEW_HINT);
        return true;
      },
    );
  });

  it('throws EmptyContent with a WebView hint when reader markup is missing', async () => {
    fetchImpl = async () =>
      mockResponse({
        status: 200,
        body: '<!doctype html><html><head><title>Blocked</title></head><body><p>Blocked</p></body></html>',
      });

    await assert.rejects(
      () => plugin.parseChapter('chapter.php?hash=abc&ch=0001'),
      err => {
        assert.equal(err.code, PLUGIN_EMPTY);
        assert.equal(err.message, CHAPTER_WEBVIEW_HINT);
        return true;
      },
    );
  });

  it('throws EmptyContent when the reader container is empty', async () => {
    fetchImpl = async () => mockResponse({ body: EMPTY_READER });

    await assert.rejects(
      () => plugin.parseChapter('chapter.php?hash=abc&ch=0002'),
      err => {
        assert.equal(err.code, PLUGIN_EMPTY);
        assert.equal(err.message, CHAPTER_WEBVIEW_HINT);
        return true;
      },
    );
  });

  it('keeps image-only chapters', async () => {
    fetchImpl = async () => mockResponse({ body: IMAGE_ONLY_CHAPTER });
    const html = await plugin.parseChapter('chapter.php?hash=abc&ch=0003');
    assert.match(html, /page-1\.png/);
  });

  it('waits before a second chapter fetch that arrives within the gap', async () => {
    const waits = [];
    plugin.sleep = async ms => {
      waits.push(ms);
    };
    plugin.lastChapterFetchAt = Date.now();

    await plugin.parseChapter('chapter.php?hash=abc&ch=0001');

    assert.equal(waits.length, 1);
    assert.ok(waits[0] > 0 && waits[0] <= 1000);
  });
});

const NOVEL_PAGE = `<!doctype html><html><head><title>Sample Novel</title>
<script type="application/ld+json">{"@type":"Book","name":"Sample Novel","image":"https://example.com/c.jpg","description":"A summary.","author":{"name":"Someone"},"genre":["Action","Fantasy"]}</script></head>
<body><h1>Sample Novel</h1><span class="status-badge">Ongoing</span>
<ul id="chapter-list">
<li data-ch="1"><a href="/chapter.php?hash=abc&ch=0001"><span class="chapter-item-main">Chapter 1</span></a></li>
<li data-ch="2"><a href="/chapter.php?hash=abc&ch=0002"><span class="chapter-item-main">Chapter 2</span><span class="chapter-item-flag">IMG</span></a></li>
</ul></body></html>`;

// Invented wording: the site's real limit page has not been seen.
const LIMIT_NOTICE = `<!doctype html><html><head><title>FuckNovelpia</title><script>ignored()</script></head>
<body><nav><a href="/">Home</a></nav><main><h1>Daily limit reached</h1><p>LNReader users can open more novels tomorrow.</p></main><footer>Contact</footer></body></html>`;
const LIMIT_MESSAGE =
  'Site says: "Daily limit reached LNReader users can open more novels tomorrow." Logging in through WebView may raise the limit.';

// Answer the site gave to a listing request on 2026-12-23, script shortened.
const NGINX_403 = `<html>
<head><title>403 Forbidden</title></head>
<body>
<center><h1>403 Forbidden</h1></center>
<hr><center>nginx</center>
<script>(function(){var u='/cdn-cgi/challenge-platform/scripts/jsd/main.js';})();</script></body>
</html>`;

const CLOUDFLARE_1015 = `<!doctype html><html><head><title>Access denied | fucknovelpia.com used Cloudflare to restrict access</title></head>
<body><h1>Error 1015</h1><h2>You are being rate limited</h2></body></html>`;

describe('FuckNovelpia refused and limited pages', () => {
  let plugin;
  let answers;
  let calls;
  let originalFetch;

  beforeEach(async () => {
    originalFetch = globalThis.fetch;
    calls = 0;
    globalThis.fetch = async () =>
      mockResponse(answers[Math.min(calls++, answers.length - 1)]);
    plugin = await loadPlugin();
    plugin.sleep = async () => undefined;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const novelError = async answer => {
    answers = [answer];
    let error;
    await assert.rejects(
      () => plugin.parseNovel('novel/sample'),
      err => {
        error = err;
        return true;
      },
    );
    assert.equal(calls, 1, 'a novel page must be requested only once');
    return error;
  };

  it('parses a normal novel page', async () => {
    answers = [{ body: NOVEL_PAGE }];
    assert.deepEqual(await plugin.parseNovel('novel/sample'), {
      path: 'novel/sample',
      name: 'Sample Novel',
      cover: 'https://example.com/c.jpg',
      summary: 'A summary.',
      author: 'Someone',
      genres: 'Action,Fantasy',
      status: 'Ongoing',
      chapters: [
        {
          name: 'Chapter 1',
          path: 'chapter.php?hash=abc&ch=0001',
          chapterNumber: 1,
        },
        {
          name: 'Chapter 2 [IMG]',
          path: 'chapter.php?hash=abc&ch=0002',
          chapterNumber: 2,
        },
      ],
    });
  });

  it('keeps a novel page that has markup but no JSON-LD', async () => {
    answers = [{ body: NOVEL_PAGE.replace(/<script[\s\S]*?<\/script>/, '') }];
    const novel = await plugin.parseNovel('novel/sample');
    assert.equal(novel.name, 'Sample Novel');
    assert.equal(novel.chapters.length, 2);
  });

  for (const status of [200, 403, 429, 503]) {
    it(`passes on a limit notice answered with ${status}`, async () => {
      const err = await novelError({ status, body: LIMIT_NOTICE });
      assert.equal(err.message, LIMIT_MESSAGE);
      assert.equal(err.status, status);
    });
  }

  it('does not mention logging in when the notice does not', async () => {
    const err = await novelError({
      body: '<html><body><p>Down for maintenance.</p></body></html>',
    });
    assert.equal(err.message, 'Site says: "Down for maintenance."');
  });

  it('shortens a long notice', async () => {
    const err = await novelError({
      body: `<html><body><p>${'word '.repeat(400)}</p></body></html>`,
    });
    assert.ok(err.message.length < 330);
    assert.match(err.message, /word…"$/);
  });

  it('does not call a bare nginx 403 a Cloudflare check', async () => {
    const err = await novelError({ status: 403, body: NGINX_403 });
    assert.equal(
      err.message,
      'FuckNovelpia refused the request (403) without giving a reason. Try again later.',
    );
  });

  it('keeps the Cloudflare message for a real check', async () => {
    const hint =
      'Cloudflare check required: open the source in WebView, complete the check, then retry.';
    for (const answer of [
      { status: 403, body: CHALLENGE_BODY },
      { status: 429, body: CHALLENGE_BODY },
      { status: 403, headers: { 'cf-mitigated': 'challenge' } },
    ]) {
      calls = 0;
      const err = await novelError(answer);
      assert.equal(err.code, PLUGIN_CLOUDFLARE);
      assert.equal(err.message, hint);
    }
  });

  it('tells the reader to wait after an ordinary 429', async () => {
    const plain = await novelError({ status: 429 });
    assert.match(plain.message, /Wait a few minutes/);
    calls = 0;
    const cloudflare = await novelError({ status: 429, body: CLOUDFLARE_1015 });
    assert.equal(
      cloudflare.message,
      'Site says: "Error 1015 You are being rate limited"',
    );
  });

  it('still retries a 429 once for lists and chapters', async () => {
    answers = [
      { status: 429 },
      { body: '<div class="card-book"><a href="/novel/a">x</a></div>' },
    ];
    assert.equal((await plugin.searchNovels('a', 1)).length, 1);
    assert.equal(calls, 2);
    calls = 0;
    answers = [{ status: 429 }, { body: NORMAL_CHAPTER }];
    assert.match(await plugin.parseChapter('chapter.php?ch=1'), /sect/);
    assert.equal(calls, 2);
  });
});
