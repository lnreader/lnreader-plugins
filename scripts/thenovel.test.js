// Run offline with: node --test scripts/thenovel.test.js

import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

/** A page whose data is split across two flight pushes, as Next.js does. */
function page(data) {
  const half = Math.floor(data.length / 2);
  const pushes = [data.slice(0, half), data.slice(half)]
    .map(
      part =>
        `<script>self.__next_f.push([1,${JSON.stringify(part)}])</script>`,
    )
    .join('');
  return `<!doctype html><html><head><title>TheNovel</title></head><body>${pushes}</body></html>`;
}

/** A `$<id>` string row: `<id>:T<hex byte length>,<text>`. */
const textRow = (id, text) =>
  `${id}:T${Buffer.byteLength(text).toString(16)},${text}`;

const chapterPage = content =>
  page(
    `5:["$",{"initialChapterData":{"chapterNumber":1,"content":"$1f"}}]\n` +
      `${textRow('1f', content)}6:["$",{}]`,
  );

const chapter = (chapterNumber, canonicalTitle, publishedAt) => ({
  chapterNumber,
  canonicalTitle,
  releases: [{ publishedAt }],
});

const novelPage = novel =>
  page(
    `7:["$","$L1c",null,${JSON.stringify({
      novel: {
        id: '9',
        slug: 'a-novel',
        title: 'A  Novel',
        cover: '/covers/9.webp',
        author: 'Someone',
        status: 'completed',
        genres: ['Action', 'Fantasy'],
        synopsis: 'About a {brace} and a "quote".',
        ...novel,
      },
    })}]\n`,
  );

const browsePage = total =>
  page(
    `8:["$","$L2",null,${JSON.stringify({
      initialMovies: [
        { title: 'First', href: '/novel/first', poster: '/covers/1.webp' },
        { title: 'Second', href: '/novel/second', poster: 'none' },
      ],
      initialTotal: total,
    })}]\n`,
  );

let plugin;
let tmpFile;
let requests;
let respond;
const originalFetch = globalThis.fetch;

before(async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, 'plugins/english/thenovel.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    write: false,
    logLevel: 'silent',
    alias: {
      '@libs': path.join(REPO_ROOT, 'src/libs'),
      '@': path.join(REPO_ROOT, 'src'),
    },
  });
  tmpFile = path.join(os.tmpdir(), `thenovel-test-${process.pid}.cjs`);
  await fs.writeFile(tmpFile, result.outputFiles[0].text, 'utf8');
  plugin = require(tmpFile).default;
  globalThis.fetch = async url => {
    requests.push(String(url));
    const { status = 200, body } = respond(String(url));
    return new Response(body, { status });
  };
});

beforeEach(() => {
  requests = [];
});

after(async () => {
  globalThis.fetch = originalFetch;
  await fs.unlink(tmpFile).catch(() => undefined);
});

describe('TheNovel lists', () => {
  it('reads novels and asks for plain /browse first', async () => {
    respond = () => ({ body: browsePage(40) });
    const novels = await plugin.popularNovels(1, {
      filters: plugin.filters,
    });
    assert.deepEqual(requests, ['https://thenovel.net/browse']);
    assert.deepEqual(novels, [
      {
        name: 'First',
        path: 'novel/first',
        cover: 'https://thenovel.net/covers/1.webp',
      },
      { name: 'Second', path: 'novel/second', cover: undefined },
    ]);
  });

  it('sends chosen filters, latest order and the page number', async () => {
    respond = () => ({ body: browsePage(400) });
    await plugin.popularNovels(2, {
      showLatestNovels: true,
      filters: { ...plugin.filters, genre: { value: 'action' } },
    });
    assert.deepEqual(requests, [
      'https://thenovel.net/browse?sort=latest&genre=action&page=2',
    ]);
  });

  it('stops after the last page instead of repeating it', async () => {
    respond = () => ({ body: browsePage(30) });
    assert.equal((await plugin.searchNovels('a b', 2)).length, 2);
    assert.deepEqual(await plugin.searchNovels('a b', 3), []);
    assert.match(requests[0], /browse\?q=a%20b&page=2$/);
  });

  it('raises instead of returning nothing for an unexpected page', async () => {
    respond = () => ({ body: page('1:["$",{}]\n') });
    await assert.rejects(plugin.searchNovels('x', 1), /unexpected page/);
  });
});

describe('TheNovel novel', () => {
  it('uses the page alone when it holds every chapter', async () => {
    respond = () => ({
      body: novelPage({
        chapterCount: 2,
        groupedChapters: [
          chapter(2, 'Chapter 2', '27d ago'),
          chapter(1, 'Chapter 1:  Start', 'Nov 19, 2026'),
        ],
      }),
    });
    const novel = await plugin.parseNovel('novel/a-novel');
    assert.equal(requests.length, 1);
    assert.equal(novel.totalPages, 1);
    assert.equal(novel.name, 'A Novel');
    assert.equal(novel.summary, 'About a {brace} and a "quote".');
    assert.equal(novel.status, 'Completed');
    assert.equal(novel.genres, 'Action, Fantasy');
    assert.deepEqual(novel.chapters[0], {
      name: 'Chapter 1: Start',
      path: 'novel/a-novel/chapter/1',
      chapterNumber: 1,
      releaseTime: '2026-11-19T00:00:00.000Z',
    });
    const age = Date.now() - Date.parse(novel.chapters[1].releaseTime);
    assert.ok(Math.abs(age - 27 * 86400000) < 60000);
  });

  it('lists a long novel one page at a time, within the site rate limit', async () => {
    // Seen on the live site: 200 chapters per list page at most, and HTTP 429
    // after about 28 requests in a row.
    respond = url => {
      if (requests.length > 28) return { status: 429, body: '' };
      const match = url.match(/api\/novel\/9\/chapters\?page=(\d+)/);
      if (!match) {
        return {
          body: novelPage({
            chapterCount: 12806,
            groupedChapters: [chapter(12806, '')],
          }),
        };
      }
      const first = (match[1] - 1) * 200 + 1;
      const chapters = [];
      for (let n = first; n < first + 200 && n <= 12806; n++) {
        chapters.push(chapter(n, ''));
      }
      return { body: JSON.stringify({ chapters, totalPages: 65 }) };
    };
    const novel = await plugin.parseNovel('novel/a-novel');
    assert.equal(novel.totalPages, 65);
    assert.equal(novel.chapters.length, 200);
    assert.equal(novel.chapters[0].chapterNumber, 1);
    const last = await plugin.parsePage('novel/a-novel', '65');
    assert.equal(last.chapters.length, 6);
    assert.deepEqual(last.chapters[5], {
      name: 'Chapter 12806',
      path: 'novel/a-novel/chapter/12806',
      chapterNumber: 12806,
      releaseTime: undefined,
    });
  });

  it('orders a list page by number, without duplicates', async () => {
    respond = url => ({
      body: url.includes('/api/')
        ? JSON.stringify({
            chapters: [
              chapter(1, 'Chapter 0'),
              chapter(0, 'Chapter 0'),
              chapter(1, 'Chapter 0'),
            ],
            totalPages: 1,
          })
        : novelPage({ chapterCount: 60, groupedChapters: [] }),
    });
    const novel = await plugin.parseNovel('novel/a-novel');
    assert.deepEqual(
      novel.chapters.map(c => [c.chapterNumber, c.name]),
      [
        [0, 'Chapter 0'],
        [1, 'Chapter 0'],
      ],
    );
  });

  it('raises when the page lacks the chapter count or list', async () => {
    for (const fields of [{ groupedChapters: [] }, { chapterCount: 60 }]) {
      respond = () => ({ body: novelPage(fields) });
      await assert.rejects(
        plugin.parseNovel('novel/a-novel'),
        /unexpected page/,
      );
    }
  });

  it('raises when a list page has no chapters', async () => {
    respond = url => ({
      body: url.includes('/api/')
        ? '{"chapters":[]}'
        : novelPage({ chapterCount: 60, groupedChapters: [] }),
    });
    await assert.rejects(plugin.parseNovel('novel/a-novel'), /unexpected page/);
  });
});

describe('TheNovel chapter', () => {
  it('keeps the story and drops adverts and links', async () => {
    respond = () => ({
      body: chapterPage(
        '<p>“Story” — <a href="https://example.com">kept words</a>.</p>' +
          '<div data-ad-slot="mid"><ins class="slot"></ins></div>' +
          '<p>I found it on NovelFull.com last night.</p>' +
          '<p>The end.</p>',
      ),
    });
    assert.equal(
      await plugin.parseChapter('novel/a-novel/chapter/1'),
      '<p>“Story” — kept words.</p>' +
        '<p>I found it on NovelFull.com last night.</p>' +
        '<p>The end.</p>',
    );
  });

  it('strips anything in the chapter HTML that could run script', async () => {
    respond = () => ({
      body: chapterPage(
        '<p onclick="steal()" style="x">Story</p>' +
          '<img src="https://example.com/a.png" alt="map" onerror="steal()">' +
          '<img src="javascript:steal()">' +
          '<svg onload="steal()"></svg><object data="x.swf"></object>',
      ),
    });
    assert.equal(
      await plugin.parseChapter('novel/a-novel/chapter/1'),
      '<p>Story</p><img src="https://example.com/a.png" alt="map"><img>',
    );
  });

  it('turns plain text into paragraphs', async () => {
    respond = () => ({ body: chapterPage('One.\n\nTwo.') });
    assert.equal(
      await plugin.parseChapter('novel/a-novel/chapter/1'),
      '<p>One.</p><p>Two.</p>',
    );
  });

  it('keeps angle brackets and ampersands of plain text visible', async () => {
    respond = () => ({ body: chapterPage('<Level Up!>\n\nHP &lt; MP & more') });
    assert.equal(
      await plugin.parseChapter('novel/a-novel/chapter/1'),
      '<p>&lt;Level Up!&gt;</p><p>HP &amp;lt; MP &amp; more</p>',
    );
  });

  it('finds a text row that directly follows one ending in hex', async () => {
    respond = () => ({
      body: page(
        '5:{"initialChapterData":{"content":"$1f"}}\n' +
          textRow('1e', 'é then\n1f:T3,no, the end') +
          textRow('1f', '<p>Found.</p>'),
      ),
    });
    assert.equal(
      await plugin.parseChapter('novel/a-novel/chapter/1'),
      '<p>Found.</p>',
    );
  });

  it('asks for WebView when Cloudflare blocks the chapter', async () => {
    respond = () => ({ status: 403, body: 'blocked' });
    await assert.rejects(
      plugin.parseChapter('novel/a-novel/chapter/1'),
      /open in WebView/,
    );
  });

  it('asks for WebView on a challenge page served as 200', async () => {
    respond = () => ({ body: '<title>Just a moment...</title>' });
    await assert.rejects(
      plugin.parseChapter('novel/a-novel/chapter/1'),
      /open in WebView/,
    );
  });

  it('raises when there is no text', async () => {
    respond = () => ({ body: page('5:{"initialChapterData":null}\n') });
    await assert.rejects(
      plugin.parseChapter('novel/a-novel/chapter/1'),
      /no text/,
    );
  });
});
