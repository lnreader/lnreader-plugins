// Run offline with: node --test scripts/novelupdates.test.js

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

async function loadPlugin() {
  const result = await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, 'plugins/english/novelupdates.ts')],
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'novelupdates-test-'));
  const file = path.join(dir, 'plugin.cjs');
  try {
    await fs.writeFile(file, result.outputFiles[0].text, 'utf8');
    return require(file).default;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const CHALLENGE = '<script>window._cf_chl_opt = {};</script>';
const SERIES = `<body><div class="seriestitlenu">Sample Novel</div>
  <input type="hidden" id="mypostid" value="77"></body>`;

const row = id => `<li class="sp_li_chp odd">
  <a title="Go to chapter page" href="//www.novelupdates.com/nu_goto_chapter.php?sid=77&rid=${id}"><i class="fa"></i></a>
  <a href="//www.novelupdates.com/extnu/${id}/" data-id="${id}"><span title="c${id}">c${id}</span></a></li>`;
// The site lists the newest release first and WordPress appends a "0".
const list = ids =>
  `<ol class="sp_chp">${[...ids]
    .sort((a, b) => b - a)
    .map(row)
    .join('')}</ol>0`;
const groupList = groups =>
  `${groups
    .map(
      ({ id, name }) =>
        `<div class="checkbox"><label><input type="checkbox" class="grp-filter-attr" value="${id}"> ${name}\n</label></div>`,
    )
    .join('')}0`;

describe('Novel Updates translation groups', () => {
  let plugin;
  let originalFetch;
  let originalLog;
  let site;
  let calls;
  let traffic;

  beforeEach(async () => {
    originalFetch = globalThis.fetch;
    originalLog = console.log;
    console.log = () => undefined; // fetchApi logs every request
    calls = [];
    // A request may outlive its test, so it keeps its own test's counters.
    const current = (traffic = { running: 0, peak: 0 });
    site = { releases: [1, 2, 3, 4], groups: [], answers: {} };
    // Every request is answered here, so the tests never reach the network.
    globalThis.fetch = async (url, init) => {
      if (!init?.body) return new Response(SERIES);
      const form = Object.fromEntries(init.body.entries());
      const group = form.mygrpfilter;
      const key =
        form.action === 'nd_getgroupnovel' ? 'groups' : group ?? 'list';
      calls.push(key);
      current.running++;
      current.peak = Math.max(current.peak, current.running);
      await new Promise(resolve => setImmediate(resolve));
      current.running--;
      if (site.answers[key]) return site.answers[key]();
      if (key === 'groups') return new Response(groupList(site.groups));
      if (key === 'list') return new Response(list(site.releases));
      return new Response(list(site.groups.find(g => g.id === group).releases));
    };
    plugin = await loadPlugin();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
  });

  const parse = async () =>
    (await plugin.parseNovel('series/sample/')).chapters;
  const labels = chapters =>
    chapters.map(chapter => chapter.scanlator?.join(', '));
  const assertFullList = chapters =>
    assert.deepEqual(
      chapters.map(({ name, path: chapterPath }) => [name, chapterPath]),
      site.releases.map(id => [
        `Chapter ${id}`,
        `https://www.novelupdates.com/extnu/${id}/`.replace(plugin.site, ''),
      ]),
    );

  it('labels every chapter without a lookup per group when there is one group', async () => {
    site.groups = [{ id: '5', name: 'Lantern  Works', releases: [] }];
    const chapters = await parse();
    assertFullList(chapters);
    assert.deepEqual(labels(chapters), Array(4).fill('Lantern Works'));
    assert.deepEqual(calls, ['list', 'groups']);
  });

  it('labels releases by group and keeps shared releases in a stable order', async () => {
    site.groups = [
      { id: '9', name: 'Paper Moon', releases: [2, 3, 99] },
      { id: '5', name: 'Lantern Works', releases: [1, 2] },
    ];
    const expected = [
      'Lantern Works',
      'Lantern Works, Paper Moon',
      'Paper Moon',
      undefined,
    ];
    const chapters = await parse();
    assertFullList(chapters);
    assert.deepEqual(labels(chapters), expected);

    site.groups.reverse();
    assert.deepEqual(labels(await parse()), expected);
  });

  for (const [name, answer] of Object.entries({
    'answers 0': () => new Response('0'),
    'is blocked': () => new Response(CHALLENGE, { status: 403 }),
    'is blocked with HTTP 200': () => new Response(CHALLENGE),
    'returns a server error': () => new Response('', { status: 500 }),
    'throws': () => {
      throw new TypeError('Network request failed');
    },
  })) {
    it(`returns the plain chapter list when the group list ${name}`, async () => {
      site.answers.groups = answer;
      const chapters = await parse();
      assertFullList(chapters);
      assert.ok(chapters.every(chapter => !('scanlator' in chapter)));
      assert.deepEqual(calls, ['list', 'groups']);
    });
  }

  for (const [name, answer] of Object.entries({
    'is blocked': () => new Response(CHALLENGE, { status: 403 }),
    'answers 0': () => new Response('0'),
    'answers an empty body': () => new Response(''),
    'answers a page without a list': () => new Response('<p>Error</p>'),
  })) {
    it(`labels no chapter when one group of a joint release ${name}`, async () => {
      site.groups = [
        { id: '5', name: 'Lantern Works', releases: [1, 2] },
        { id: '9', name: 'Paper Moon', releases: [2, 3] },
      ];
      site.answers['9'] = answer;
      const chapters = await parse();
      assertFullList(chapters);
      assert.ok(chapters.every(chapter => !('scanlator' in chapter)));
    });
  }

  it('keeps the other labels when one group has an empty list', async () => {
    site.groups = [
      { id: '5', name: 'Lantern Works', releases: [1, 2] },
      { id: '9', name: 'Paper Moon', releases: [] },
    ];
    assert.deepEqual(labels(await parse()), [
      'Lantern Works',
      'Lantern Works',
      undefined,
      undefined,
    ]);
  });

  it('returns the chapters without groups when a lookup stalls', async t => {
    site.groups = Array.from({ length: 5 }, (_, i) => ({
      id: String(10 + i),
      name: `Group ${i}`,
      releases: [1 + (i % 4)],
    }));
    let answerLate;
    let stalled;
    const reached = new Promise(resolve => (stalled = resolve));
    site.answers['10'] = () =>
      new Promise(resolve => {
        answerLate = () => resolve(new Response(list([1])));
        stalled();
      });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const result = parse();
    await reached;
    t.mock.timers.tick(30000);
    const chapters = await result;
    assertFullList(chapters);
    answerLate();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(chapters.every(chapter => !('scanlator' in chapter)));
  });

  it('does not wait for a stalled lookup once another one failed', async () => {
    site.groups = [
      { id: '5', name: 'Lantern Works', releases: [1, 2] },
      { id: '9', name: 'Paper Moon', releases: [2, 3] },
    ];
    site.answers['5'] = () => new Promise(() => undefined);
    site.answers['9'] = () => new Response(CHALLENGE, { status: 403 });
    const chapters = await parse();
    assertFullList(chapters);
    assert.ok(chapters.every(chapter => !('scanlator' in chapter)));
  });

  it('starts no further lookups after a failed one', async () => {
    site.groups = Array.from({ length: 10 }, (_, i) => ({
      id: String(10 + i),
      name: `Group ${i}`,
      releases: [1 + (i % 4)],
    }));
    site.answers['11'] = () => new Response(CHALLENGE, { status: 403 });
    const chapters = await parse();
    assertFullList(chapters);
    assert.ok(chapters.every(chapter => !('scanlator' in chapter)));
    assert.ok(calls.length < 2 + 10, `${calls.length} requests`);
  });

  it('caps the lookups and runs at most three at a time', async () => {
    site.releases = Array.from({ length: 60 }, (_, i) => i + 1);
    site.groups = site.releases.map(id => ({
      id: String(100 + id),
      name: `Group ${String(id).padStart(2, '0')}`,
      releases: [id],
    }));
    const chapters = await parse();
    assertFullList(chapters);
    assert.equal(calls.length, 2 + 20);
    assert.equal(traffic.peak, 3);
    assert.equal(chapters.filter(chapter => chapter.scanlator).length, 20);
    assert.deepEqual(chapters[19].scanlator, ['Group 20']);
  });

  it('still reports a blocked chapter list and asks for no groups', async () => {
    site.answers.list = () => new Response(CHALLENGE, { status: 403 });
    await assert.rejects(parse(), /Cloudflare protection detected/);
    assert.deepEqual(calls, ['list']);
  });
});
