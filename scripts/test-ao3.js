// Run offline with: node --test scripts/test-ao3.js
//
// The fixtures under scripts/fixtures/ao3/ are real AO3 pages captured on
// 2026-12-02 as a guest with ?view_adult=true — the same request shape the
// plugin sends. They let the parsers and the response classifier be tested
// without the network, which `pnpm check:plugin` cannot do from here:
// Cloudflare rejects Node's TLS fingerprint with a 429 before any HTML.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://archiveofourown.org/';
const fixture = name =>
  readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'ao3', name), 'utf8');

let pluginPromise;
function loadPlugin() {
  pluginPromise ??= (async () => {
    const result = await esbuild.build({
      entryPoints: [path.join(ROOT, 'plugins', 'english', 'ao3.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      write: false,
      logLevel: 'silent',
      plugins: [
        {
          // `@libs/fetch` is replaced by a stub the tests drive; everything
          // else (including @libs/pluginError) is compiled for real so the
          // error codes under test are the production ones.
          name: 'ao3-fetch-stub',
          setup(build) {
            build.onResolve({ filter: /^@libs\/fetch$/ }, () => ({
              path: 'fetch-stub',
              namespace: 'stub',
            }));
            build.onResolve({ filter: /^@libs\// }, args => ({
              path: path.join(
                ROOT,
                'src',
                'libs',
                `${args.path.slice('@libs/'.length)}.ts`,
              ),
            }));
            build.onResolve({ filter: /^@\// }, args => ({
              path: path.join(ROOT, 'src', `${args.path.slice(2)}.ts`),
            }));
            build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
              contents:
                'exports.fetchApi = (url, init) => globalThis.__ao3Fetch(url, init);',
              loader: 'js',
            }));
          },
        },
      ],
    });

    const mod = { exports: {} };
    // esbuild output is plain CJS; evaluating it avoids a temp file.
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(
      mod,
      mod.exports,
      require,
    );
    return mod.exports.default ?? mod.exports;
  })();

  return pluginPromise;
}

const response = (body, { status = 200, url = SITE } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  url,
  text: async () => body,
});

/** Routes requests by pathname and records what the plugin asked for. */
function serve(routes) {
  const calls = [];
  globalThis.__ao3Fetch = async (url, init) => {
    calls.push({ url, init });
    const { pathname } = new URL(url);
    const route = routes[pathname];
    if (!route) {
      throw new Error(`Unexpected request: ${url}`);
    }
    return route;
  };
  return calls;
}

/** A `/navigate` body with no chapter list, for single-chapter works. */
const emptyIndex = response('<div id="main"></div>');

test('author is scoped to the byline, not the translations list', async () => {
  const plugin = await loadPlugin();
  serve({
    '/works/10057010': response(fixture('chapter-10057010.html')),
    '/works/10057010/navigate': response(fixture('navigate-10057010.html')),
  });

  const novel = await plugin.parseNovel('works/10057010');

  // The page carries 58 `a[rel="author"]` links: one byline plus a list of
  // translations in the notes.
  assert.equal(novel.author, 'MsKingBean89');
  assert.equal(novel.chapters.length, 188);
  assert.match(novel.chapters[0].path, /^works\/10057010\/chapters\//);
});

test('stats and summary come from the right containers', async () => {
  const plugin = await loadPlugin();
  serve({
    '/works/10057010': response(fixture('chapter-10057010.html')),
    '/works/10057010/navigate': response(fixture('navigate-10057010.html')),
  });

  const novel = await plugin.parseNovel('works/10057010');

  // `dd.stats li a.tag` — the selector this replaced — matches nothing.
  assert.match(
    novel.summary,
    /Stats:\nPublished: 2017-03-02, Completed: 2018-11-12, Words: 526,969/,
  );
  assert.match(novel.summary, /LONG fic charting the marauders/);
  // The second blockquote on this page is a translation note, not the summary.
  assert.doesNotMatch(novel.summary, /Traduzione Italiana/);
});

test('co-written works keep every creator', async () => {
  const plugin = await loadPlugin();
  serve({
    '/works/97039671': response(fixture('work-97039671.html')),
    '/works/97039671/navigate': emptyIndex,
  });

  const novel = await plugin.parseNovel('works/97039671');

  assert.equal(novel.author, 'InfiniteTickingClock37, Spiritmander13');
});

test('anonymous works fall back to the byline text', async () => {
  const plugin = await loadPlugin();
  serve({
    '/works/97088591': response(fixture('work-97088591.html')),
    '/works/97088591/navigate': emptyIndex,
  });

  const novel = await plugin.parseNovel('works/97088591');

  assert.equal(novel.author, 'Anonymous');
});

test('single-chapter works fall back to one chapter and default status', async () => {
  const plugin = await loadPlugin();
  serve({
    '/works/97099316': response(fixture('work-97099316.html')),
    '/works/97099316/navigate': emptyIndex,
  });

  const novel = await plugin.parseNovel('works/97099316');

  assert.equal(novel.name, 'The Body');
  assert.equal(novel.status, 'Completed');
  assert.equal(novel.chapters.length, 1);
  assert.equal(novel.chapters[0].path, 'works/97099316');
});

test('chapter body is extracted and its title link is stripped', async () => {
  const plugin = await loadPlugin();
  serve({
    '/works/10057010/chapters/22409387': response(
      fixture('chapter-10057010.html'),
    ),
  });

  const chapter = await plugin.parseChapter('works/10057010/chapters/22409387');

  assert.ok(chapter.length > 1000);
  assert.match(chapter, /Summer, 1971/);
  assert.doesNotMatch(chapter, /href="\/works\/10057010\/chapters\/22409387"/);
});

test('requests carry the adult-gate bypass', async () => {
  const plugin = await loadPlugin();
  const calls = serve({
    '/works/10057010/chapters/22409387': response(
      fixture('chapter-10057010.html'),
    ),
  });

  await plugin.parseChapter('works/10057010/chapters/22409387');

  assert.match(calls[0].url, /[?&]view_adult=true/);
  assert.equal(calls[0].init.headers.Cookie, 'view_adult=true');
});

test('a restricted work reports a login error instead of empty content', async () => {
  const plugin = await loadPlugin();
  serve({
    '/works/29870862': response(fixture('restricted-29870862.html'), {
      url: `${SITE}users/login?restricted=true`,
    }),
    '/works/29870862/navigate': response(fixture('restricted-29870862.html'), {
      url: `${SITE}users/login?restricted=true`,
    }),
  });

  await assert.rejects(plugin.parseNovel('works/29870862'), error => {
    assert.equal(error.name, 'PluginError');
    assert.equal(
      error.code,
      'Authentication required. Please log in via WebView.',
    );
    assert.match(error.message, /restricted to registered AO3 users/);
    return true;
  });
});

test('the adult interstitial is reported, not parsed as an empty work', async () => {
  const plugin = await loadPlugin();
  serve({
    '/works/10057010/chapters/22409387': response(
      fixture('adult-gate-10057010.html'),
    ),
  });

  await assert.rejects(
    plugin.parseChapter('works/10057010/chapters/22409387'),
    /adult-content confirmation/,
  );
});

test('a page that merely links to restricted=true still parses', async () => {
  const plugin = await loadPlugin();
  const html = fixture('work-97039671.html').replace(
    '</body>',
    '<a href="/users/login?restricted=true&amp;return_to=x">log in</a></body>',
  );
  serve({ '/works/97039671': response(html) });

  const chapter = await plugin.parseChapter('works/97039671');
  assert.ok(chapter.length > 0);
});

for (const [status, code] of [
  [404, 'Chapter not found (404), it may have been removed from this source.'],
  [429, 'Too many requests (429). Please try again later.'],
  [403, 'Captcha error, please open in webview'],
  [503, 'Captcha error, please open in webview'],
]) {
  test(`HTTP ${status} maps to its plugin error`, async () => {
    const plugin = await loadPlugin();
    serve({
      '/works/10057010/chapters/22409387': response('<html></html>', {
        status,
      }),
    });

    await assert.rejects(
      plugin.parseChapter('works/10057010/chapters/22409387'),
      error => {
        assert.equal(error.code, code);
        return true;
      },
    );
  });
}

test('a served challenge page is detected even with HTTP 200', async () => {
  const plugin = await loadPlugin();
  serve({
    '/works/10057010/chapters/22409387': response(
      '<html><head><title>Just a moment...</title></head><body></body></html>',
    ),
  });

  await assert.rejects(
    plugin.parseChapter('works/10057010/chapters/22409387'),
    error => {
      assert.equal(error.code, 'Captcha error, please open in webview');
      return true;
    },
  );
});
