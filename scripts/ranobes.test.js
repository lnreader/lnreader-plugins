// Run offline with: node --test scripts/ranobes.test.js

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateAll } from '../plugins/multisrc/ranobes/generator.js';
import { loadPluginInstance } from './live-check-plugin.js';

const englishSite = 'https://ranobes.net';
const russianSite = 'https://ranobes.com';

const card = (path, title, cover = '') => `
  <div class="short-cont">
    <h2 class="title"><a href="${path}">${title}</a></h2>
    ${cover}
  </div>`;

describe('Ranobes browse and search', () => {
  let directory;
  let english;
  let russian;
  let fetchPage;

  before(async () => {
    const prefix = fileURLToPath(
      new URL('../node_modules/ranobes-test-', import.meta.url),
    );
    directory = await mkdtemp(prefix);
    const plugins = {};
    for (const { lang, pluginScript } of generateAll()) {
      const entry = join(directory, `${lang}.ts`);
      await writeFile(entry, pluginScript);
      plugins[lang] = await loadPluginInstance(entry, {
        overrides: {
          '@libs/fetch': { fetchApi: (...args) => fetchPage(...args) },
        },
      });
    }
    ({ English: english, Russian: russian } = plugins);
  });

  after(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  function respond(url, html, { method = 'GET', responseUrl = url } = {}) {
    fetchPage = async (requestedUrl, init) => {
      assert.equal(requestedUrl, url);
      assert.equal(init?.method ?? 'GET', method);
      return {
        ok: true,
        status: 200,
        url: responseUrl,
        text: async () => html,
      };
    };
  }

  it('browses modern image covers and resolves relative URLs against the response', async () => {
    const html = card(
      './123-sample.html',
      'Sample',
      '<figure class="cover"><img src="../covers/sample.webp"></figure>',
    );
    respond(`${englishSite}/novels/page/1/`, html, {
      responseUrl: `${englishSite}/novels/`,
    });
    assert.deepEqual(await english.popularNovels(1), [
      {
        name: 'Sample',
        path: '/novels/123-sample.html',
        cover: `${englishSite}/covers/sample.webp`,
      },
    ]);
  });

  it('searches legacy figure styles with an absolute cover URL', async () => {
    const path = '/novels/123-sample.html';
    const cover = 'https://covers.example/sample.jpg';
    const html = card(
      englishSite + path,
      'Sample',
      `<figure style="background-image: url('${cover}');"></figure>`,
    );
    respond(`${englishSite}/search/Sample/page/1`, html);
    assert.deepEqual(await english.searchNovels('Sample', 1), [
      { name: 'Sample', path, cover },
    ]);
  });

  it('returns valid novels without covers alongside a malformed card', async () => {
    const malformed = `<div class="short-cont">
      <h2 class="title"><a>Broken link</a></h2>
      <figure><img src="/unrelated.jpg"></figure>
    </div>`;
    const html =
      card('/novels/1-first.html', 'First', '<figure><img></figure>') +
      malformed +
      card('/novels/2-last.html', 'Last');
    respond(`${englishSite}/novels/page/1/`, html);
    assert.deepEqual(await english.popularNovels(1), [
      { name: 'First', path: '/novels/1-first.html' },
      { name: 'Last', path: '/novels/2-last.html' },
    ]);
  });

  it('preserves the exact saved path in Russian browse and form search', async () => {
    const path = '/ranobe/123-роман.html?edition=новая%2F#часть';
    const html = card(russianSite + path, 'Роман', '<figure></figure>');
    const expected = [{ name: 'Роман', path }];
    respond(`${russianSite}/ranobe/page/1/`, html);
    assert.deepEqual(await russian.popularNovels(1), expected);
    respond(`${russianSite}/index.php?do=search`, html, { method: 'POST' });
    assert.deepEqual(await russian.searchNovels('Роман', 1), expected);
  });
});
