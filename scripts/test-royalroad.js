// Run offline with: node --test scripts/test-royalroad.js
// Exercise the actual plugin compiled to ES5, with isolated app/network stubs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync(
  new URL('../plugins/english/royalroad.ts', import.meta.url),
  'utf8',
);
// Expose the private hash search only in this in-memory test compilation.
const code = ts.transpileModule(source + '\nexport { nonceSearch };', {
  compilerOptions: {
    target: ts.ScriptTarget.ES5,
    module: ts.ModuleKind.CommonJS,
  },
}).outputText;
const botError = /bot check could not be passed/;
const url = 'https://www.royalroad.com/fiction/1';
const response = (body, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  text: async () => body,
});
const challenge = (difficulty = 0, algorithm = 'fast') =>
  '<script id="anubis_challenge" type="application/json">' +
  JSON.stringify({
    rules: { difficulty, algorithm },
    challenge: { id: 'offline-example', randomData: 'a'.repeat(128) },
  }) +
  '</script>';

function loadPlugin(fetchApi) {
  const exports = {};
  const stubs = {
    '@libs/fetch': { fetchApi },
    '@libs/storage': { storage: { get: () => undefined } },
    '@libs/filterInputs': { FilterTypes: {} },
    '@libs/novelStatus': {
      NovelStatus: {
        Unknown: 'Unknown',
        Ongoing: 'Ongoing',
        Completed: 'Completed',
      },
    },
    '@libs/isAbsoluteUrl': { isUrlAbsolute: value => /^https?:/.test(value) },
    '@libs/pluginError': {
      PluginError: { InvalidResponse: 'InvalidResponse' },
      createPluginError: (code, { message }) =>
        Object.assign(new Error(message), { code }),
    },
  };
  runInNewContext(code, {
    exports,
    require: name => stubs[name] || require(name),
    URLSearchParams,
    setTimeout,
  });
  return { plugin: exports.default, nonceSearch: exports.nonceSearch };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => (resolve = done));
  return { promise, resolve };
}

test('hashes match Node SHA-256 across padding, block and nonce boundaries', () => {
  const { nonceSearch } = loadPlugin(() => assert.fail('unexpected request'));
  for (const length of [
    0, 1, 53, 54, 55, 56, 62, 63, 64, 65, 119, 120, 127, 128,
  ]) {
    for (const nonce of [0, 9, 10, 99, 100, 4095, 4096, 65536]) {
      const data = 'a'.repeat(length);
      const found = nonceSearch(data, 0)(nonce, nonce + 1);
      assert.equal(found.nonce, nonce);
      assert.equal(
        found.hash,
        createHash('sha256')
          .update(data + nonce)
          .digest('hex'),
      );
    }
  }
});

test('difficulty checks and search batches produce a valid proof', () => {
  const { nonceSearch } = loadPlugin();
  for (const difficulty of [1, 2, 3, 4]) {
    const search = nonceSearch('offline', difficulty);
    let found;
    for (let from = 0; from < 1000000 && !found; from += 4096) {
      found = search(from, from + 4096);
    }
    assert.ok(found);
    assert.ok(found.hash.startsWith('0'.repeat(difficulty)));
    assert.equal(
      found.hash,
      createHash('sha256')
        .update('offline' + found.nonce)
        .digest('hex'),
    );
  }
});

for (const status of [403, 500]) {
  test(`initial HTTP ${status} rejects instead of parsing empty content`, async () => {
    const { plugin } = loadPlugin(async () =>
      response('<h1>Error</h1>', status),
    );
    await assert.rejects(
      plugin.parseChapter('fiction/1'),
      new RegExp(`HTTP ${status}`),
    );
    await assert.rejects(plugin.fetchHtml(url), new RegExp(`HTTP ${status}`));
  });
  test(`pass HTTP ${status} rejects and the next request can recover`, async () => {
    let fail = true;
    let passes = 0;
    const { plugin } = loadPlugin(async request => {
      if (!request.includes('/pass-challenge?')) return response(challenge());
      passes++;
      return response(fail ? '<h1>Error</h1>' : 'content', fail ? status : 200);
    });
    await assert.rejects(plugin.fetchHtml(url), botError);
    fail = false;
    assert.equal(await plugin.fetchHtml(url), 'content');
    assert.equal(passes, 2);
  });
}

for (const [difficulty, algorithm] of [
  [5, 'fast'],
  [1, 'unknown'],
]) {
  test(`unsupported challenge ${algorithm}/${difficulty} stops before submitting`, async () => {
    let calls = 0;
    const { plugin } = loadPlugin(async () => {
      calls++;
      return response(challenge(difficulty, algorithm));
    });
    await assert.rejects(plugin.fetchHtml(url), botError);
    assert.equal(calls, 1);
  });
}

test('repeated challenge after passing stops without a loop', async () => {
  let calls = 0;
  const { plugin } = loadPlugin(async () => {
    calls++;
    return response(challenge());
  });
  await assert.rejects(plugin.fetchHtml(url), botError);
  assert.equal(calls, 2);
});

for (const retryStatus of [200, 403, 500]) {
  test(`concurrent pages share a solve and check retry status ${retryStatus}`, async () => {
    const started = deferred();
    const finish = deferred();
    let passes = 0;
    let passed = false;
    const { plugin } = loadPlugin(async request => {
      if (request.includes('/pass-challenge?')) {
        passes++;
        const params = new URL(request).searchParams;
        assert.equal(
          params.get('response'),
          createHash('sha256')
            .update('a'.repeat(128) + params.get('nonce'))
            .digest('hex'),
        );
        started.resolve();
        await finish.promise;
        passed = true;
        return response(params.get('redir'));
      }
      return passed ? response(request, retryStatus) : response(challenge());
    });
    const first = plugin.fetchHtml(url);
    const second = plugin.fetchHtml(url + '/chapter/2');
    const results = Promise.allSettled([first, second]);
    await started.promise;
    // Also cover a request arriving while the solve is already in progress.
    const late = plugin.fetchHtml(url + '/chapter/3');
    const lateResult = Promise.allSettled([late]);
    finish.resolve();
    const [a, b] = await results;
    const [c] = await lateResult;
    assert.equal(a.value, url);
    for (const [result, suffix] of [
      [b, '/chapter/2'],
      [c, '/chapter/3'],
    ]) {
      if (retryStatus === 200) assert.equal(result.value, url + suffix);
      else {
        assert.equal(result.status, 'rejected');
        assert.match(result.reason.message, new RegExp(`HTTP ${retryStatus}`));
      }
    }
    assert.equal(passes, 1);
  });
}

test('network rejection clears the shared solve for a later request', async () => {
  let failed = false;
  const { plugin } = loadPlugin(async request => {
    if (!request.includes('/pass-challenge?'))
      return response(challenge(0, 'slow'));
    if (!failed) {
      failed = true;
      throw new Error('offline network failure');
    }
    return response('recovered');
  });
  await assert.rejects(plugin.fetchHtml(url), /offline network failure/);
  assert.equal(await plugin.fetchHtml(url), 'recovered');
});

for (const difficulty of [-1, 0.5, null, '4']) {
  test(`malformed difficulty ${JSON.stringify(difficulty)} fails before hashing`, async () => {
    let calls = 0;
    const { plugin } = loadPlugin(async () => {
      calls++;
      return response(challenge(difficulty));
    });
    await assert.rejects(plugin.fetchHtml(url), botError);
    assert.equal(calls, 1);
  });
}

test('a failed shared submission rejects all waiting pages and permits recovery', async () => {
  const started = deferred();
  const finish = deferred();
  let fail = true;
  let passes = 0;
  const { plugin } = loadPlugin(async request => {
    if (!request.includes('/pass-challenge?')) return response(challenge());
    passes++;
    started.resolve();
    await finish.promise;
    return response('content', fail ? 500 : 200);
  });
  const results = Promise.allSettled([
    plugin.fetchHtml(url),
    plugin.fetchHtml(url + '/chapter/2'),
  ]);
  await started.promise;
  finish.resolve();
  for (const result of await results) {
    assert.equal(result.status, 'rejected');
    assert.match(result.reason.message, botError);
  }
  assert.equal(passes, 1);
  fail = false;
  assert.equal(await plugin.fetchHtml(url), 'content');
  assert.equal(passes, 2);
});

test('successful pages bypass the solver and reach the chapter parser', async () => {
  let calls = 0;
  const { plugin } = loadPlugin(async () => {
    calls++;
    return response(
      '<div class="chapter-content"><p>Offline chapter.</p></div>',
    );
  });
  assert.match(await plugin.parseChapter('fiction/1'), /Offline chapter\./);
  assert.equal(calls, 1);
});

for (const status of [200, 403]) {
  for (const stage of ['initial', 'submission', 'retry']) {
    test(`Cloudflare HTTP ${status} during ${stage} rejects with response metadata`, async () => {
      const started = deferred();
      const finish = deferred();
      let passed = false;
      let submissions = 0;
      const blocked = response('<h1>Just a moment...</h1>', status, {
        'cf-mitigated': 'challenge',
      });

      const { plugin } = loadPlugin(async request => {
        if (request.includes('/pass-challenge?')) {
          submissions++;
          started.resolve();
          await finish.promise;
          passed = true;
          return stage === 'submission' ? blocked : response('content');
        }
        if (stage === 'initial' || passed) return blocked;
        return response(challenge());
      });

      const results = Promise.allSettled([
        plugin.fetchHtml(url),
        plugin.fetchHtml(url + '/chapter/2'),
      ]);

      if (stage !== 'initial') {
        await started.promise;
        finish.resolve();
      }

      const settled = await results;
      if (stage === 'retry') {
        assert.equal(settled[0].status, 'fulfilled');
        assert.equal(settled[0].value, 'content');
      }

      const rejected = stage === 'retry' ? settled.slice(1) : settled;
      for (const result of rejected) {
        assert.equal(result.status, 'rejected');
        assert.match(result.reason.message, botError);
        assert.equal(result.reason.response, blocked);
        assert.equal(result.reason.response.status, status);
        assert.equal(
          result.reason.response.headers.get('cf-mitigated'),
          'challenge',
        );
      }
      assert.equal(submissions, stage === 'initial' ? 0 : 1);
    });
  }
}

for (const status of [403, 503, 500]) {
  test(`ordinary HTTP ${status} preserves its status and message`, async () => {
    const failed = response('<h1>Request failed</h1>', status);
    const { plugin } = loadPlugin(async () => failed);

    await assert.rejects(plugin.fetchHtml(url), error => {
      assert.match(error.message, new RegExp(`HTTP ${status}`));
      assert.equal(error.response, failed);
      return true;
    });
  });
}

// Royal Road serves a legacy design and a redesign of the same pages. These
// are cut down from the pages it sent on 2026-12-23.
const chaptersScript =
  '<script>window.chapters = [{"id":7,"volumeId":null,"title":"One","date":"2018-10-28T21:34:43Z","order":0,"url":"/fiction/1/a-book/chapter/7/one"}];' +
  'window.volumes = [];</script>';
const cover = size => `https://www.royalroadcdn.com/public/${size}/1.webp`;
const pages = {
  legacy: {
    size: 'covers-full',
    list: `<div class="row fiction-list-item"><figure class="text-center"><a href="/fiction/1/a-book">
      <img data-type="cover" alt="A Book" src="${cover('covers-full')}"></img></a></figure>
      <h2 class="fiction-title"><a href="/fiction/1/a-book">A Book</a></h2></div>
      <div class="row fiction-list-item"><figure class="text-center"><a href="/fiction/2/b-book">
      <img data-type="cover" alt="B Book" src="/dist/img/nocover-new-min.png"></img></a></figure></div>`,
    empty:
      '<div class="search-item"><h4>No results matching these criteria were found</h4></div>',
    novel: `<img class="thumbnail inline-block" data-type="cover" src="${cover('covers-full')}">
      <h1 class="font-white">A Book</h1><a href="/profile/9">Someone</a>
      <span class="label label-default label-sm">Original</span>
      <span class="label label-default label-sm"> COMPLETED </span>
      <span class="tags"><a class="label" href="/fictions/search?tagsAdd=loop">Time Loop</a>
      <a class="label" href="/fictions/search?tagsAdd=magic">Magic</a></span>
      <div class="description"><div class="hidden-content"><p>First.</p><p>Second.</p></div></div>
      <span>Statistics</span>${chaptersScript}`,
    chapter: `<div class="chapter-inner chapter-content"><p>Text.</p></div>
      <div class="portlet solid author-note-portlet"><div class="author-note"><p>A note.</p></div></div>`,
  },
  redesign: {
    size: 'covers-large',
    list: [
      ['1/a-book', 'A Book', cover('covers-large')],
      ['2/b-book', 'B Book', '/dist/img/nocover-new-min.png'],
    ]
      .map(
        ([path, name, src]) =>
          `<div class="fiction-card-expanded" data-rr-expanded-fic-card>${`<a href="/fiction/${path}?utm_source=search&amp;utm_medium=fiction-search"><img data-type="cover" alt="${name}" src="${src}" /></a>`.repeat(2)}
          <h2><a href="/fiction/${path}?utm_source=search">${name}</a></h2><a href="/profile/9">by Someone</a></div>`,
      )
      .join(''),
    empty:
      '<h3>No results found</h3><p>No results matching these criteria were found. Try adjusting your search parameters.</p>',
    novel: `${chaptersScript}<img data-type="cover" src="${cover('covers-large')}" />
      <h1 class="inline">A Book</h1><span>by</span><a href="/profile/9">Someone</a>
      <div><span class="rounded-full">Original</span><span class="rounded-full">COMPLETED</span>
      <a href="/fictions/search?tagsAdd=loop">Time Loop</a><label><input type="checkbox" /></label>
      <a href="/fictions/search?tagsAdd=magic">Magic</a></div>
      <div data-rr-accordion-trigger>About Fiction</div>
      <div><div data-rr-show-more-content="true"><p>First.</p><p>Second.</p></div></div>
      <div data-rr-accordion-trigger>Reviews</div><img data-type="cover" src="/other.png" />
      <div data-rr-show-more-content="true"><p>A review.</p></div>`,
    chapter: `<div class="chapter-inner chapter-content text-on-surface"><p>Text.</p></div>
      <div class="rounded-sm author-note-card p-4"><div class="author-note"><p>A note.</p></div></div>`,
  },
};
const pluginFor = html => loadPlugin(async () => response(html)).plugin;
// Values made inside the VM have other prototypes, which deepEqual rejects.
const plain = value => JSON.parse(JSON.stringify(value));
const unreadable = { code: 'InvalidResponse' };

for (const [design, page] of Object.entries(pages)) {
  test(`${design} design: list and search give each novel once, in order`, async () => {
    const expected = [
      { path: 'fiction/1', name: 'A Book', cover: cover(page.size) },
      {
        path: 'fiction/2',
        name: 'B Book',
        cover: 'https://www.royalroad.com/dist/img/nocover-new-min.png',
      },
    ];
    const plugin = pluginFor(page.list);
    assert.deepEqual(plain(await plugin.searchNovels('book', 1)), expected);
    assert.deepEqual(
      plain(await plugin.popularNovels(1, { filters: {} })),
      expected,
    );
  });

  test(`${design} design: a search without matches is an empty list`, async () => {
    const plugin = pluginFor(page.empty);
    assert.deepEqual(plain(await plugin.searchNovels('zz', 1)), []);
  });

  test(`${design} design: a novel keeps its details and chapters`, async () => {
    const chapters = [
      {
        name: 'One',
        path: 'fiction/1/chapter/7',
        releaseTime: '2018-10-28T21:34:43Z',
        chapterNumber: 0,
      },
    ];
    const plugin = pluginFor(page.novel);
    assert.deepEqual(plain(await plugin.parseNovel('fiction/1')), {
      path: 'fiction/1',
      name: 'A Book',
      author: 'Someone',
      cover: cover(page.size),
      genres: 'Time Loop, Magic',
      summary: 'First.\n\nSecond.',
      status: 'Completed',
      chapters,
      totalPages: 1,
    });
    assert.deepEqual(plain(await plugin.parsePage('fiction/1', '1')), {
      chapters,
    });
  });

  test(`${design} design: a novel without a cover opens with the site's placeholder`, async () => {
    const placeholder = '/dist/img/nocover-new-min.png';
    const html = page.novel.replace(cover(page.size), placeholder);
    assert.notEqual(html, page.novel);
    const novel = await pluginFor(html).parseNovel('fiction/1');
    assert.equal(novel.cover, 'https://www.royalroad.com' + placeholder);
    assert.equal(novel.summary, 'First.\n\nSecond.');
  });

  test(`${design} design: a chapter has its text and the author's note`, async () => {
    const text = await pluginFor(page.chapter).parseChapter('fiction/1');
    assert.match(text, /<p>Text\.<\/p>/);
    assert.match(text, /author-note-after.*A note\./s);
  });

  test(`${design} design: a novel page missing a detail is refused`, async () => {
    for (const [part, name] of [
      [/<h1.*?<\/h1>/, 'title'],
      [/<img[^>]*>/g, 'cover'],
      [/<span[^>]*>\s*(Original|COMPLETED)\s*<\/span>/g, 'status'],
      [/class="description"|data-rr-show-more-content="true"/g, 'summary'],
      [/window\.chapters/, 'chapter list'],
    ]) {
      const html = page.novel.replace(part, '');
      assert.notEqual(html, page.novel);
      await assert.rejects(pluginFor(html).parseNovel('fiction/1'), error => {
        assert.equal(error.code, unreadable.code);
        assert.ok(error.message.includes(name), error.message);
        return true;
      });
    }
  });
}

test('a page with none of the expected content is refused everywhere', async () => {
  const plugin = pluginFor('<h1>Royal Road</h1><p>Be right back.</p>');
  await assert.rejects(plugin.popularNovels(1, { filters: {} }), unreadable);
  await assert.rejects(plugin.searchNovels('book', 1), unreadable);
  await assert.rejects(plugin.parseNovel('fiction/1'), unreadable);
  await assert.rejects(plugin.parsePage('fiction/1', '1'), unreadable);
  await assert.rejects(plugin.parseChapter('fiction/1'), unreadable);
});

const summaries = {
  legacy: body =>
    `<div class="description">
      <input type="checkbox" id="showMore">
      <div class="hidden-content">${body}</div>
      <label for="showMore">Show more</label></div>`,
  redesign: body => `<div data-rr-show-more-content="true">${body}</div>`,
};
const containers = {
  legacy: /<div class="description">.*?<\/div><\/div>/,
  redesign: /<div data-rr-show-more-content="true">.*?<\/div>/,
};

for (const [design, page] of Object.entries(pages)) {
  test(`${design} design: a summary with nested divs is kept whole`, async () => {
    for (const [body, summary] of [
      [
        '<p>Intro.</p><div><div>Spoiler.</div></div><p>Rest.</p>',
        'Intro.\n\nSpoiler.\n\nRest.',
      ],
      ['Intro.<div>Spoiler.</div>Rest.', 'Intro.\n\nSpoiler.\n\nRest.'],
      ['<div></div><p>Rest.</p>', 'Rest.'],
    ]) {
      const html = page.novel.replace(containers[design], () =>
        summaries[design](body),
      );
      assert.notEqual(html, page.novel);
      const novel = await pluginFor(html).parseNovel('fiction/1');
      assert.equal(novel.summary, summary);
    }
  });

  test(`${design} design: a chapter needs text or an image`, async () => {
    const hidden = '<style>\n  .x1{\n  display: none;\n  }</style>';
    const chapter = body =>
      pluginFor(
        hidden + page.chapter.replace('<p>Text.</p>', body),
      ).parseChapter('fiction/1');
    for (const body of [
      '',
      ' <p> &nbsp; </p><div><br></div> ',
      '<p class="x1">Stolen from Royal Road.</p>',
      '<style>.a { color: red; }</style><script>var a = 1;</script>',
    ]) {
      await assert.rejects(chapter(body), error => {
        assert.equal(error.code, unreadable.code);
        assert.match(error.message, /chapter text/);
        return true;
      });
    }
    assert.match(
      await chapter('<p><img src="/map.png"></p>'),
      /<img src="\/map\.png">/,
    );
    assert.match(
      await chapter('<style>.a { color: red; }</style><p>Text.</p>'),
      /<p>Text\.<\/p>/,
    );
  });
}
