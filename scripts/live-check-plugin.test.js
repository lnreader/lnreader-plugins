import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  loadPluginInstance,
  parseCliArgs,
  suggestMatchingPluginPaths,
  validateParseNovelResult,
} from './live-check-plugin.js';

describe('live-check-plugin path suggestions', () => {
  it('suggests matching generated multisrc filenames when spaces differ', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'live-check-suggest-'),
    );
    try {
      await fs.writeFile(
        path.join(tmpDir, 'FreeWebNovel[readnovelfull].ts'),
        '',
        'utf8',
      );
      const matchHint = await suggestMatchingPluginPaths(
        path.join(tmpDir, 'Free Web Novel[readnovelfull].ts'),
      );
      assert.ok(matchHint.includes('FreeWebNovel[readnovelfull].ts'));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns empty string when target file already exists', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'live-check-existing-'),
    );
    try {
      const existing = path.join(tmpDir, 'FreeWebNovel[readnovelfull].ts');
      await fs.writeFile(existing, '', 'utf8');
      const hint = await suggestMatchingPluginPaths(existing);
      assert.equal(hint, '');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('suggests build:multisrc instead of unrelated same-generator files', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'live-check-sibling-'),
    );
    try {
      await fs.writeFile(
        path.join(tmpDir, 'AllNovelFull[readnovelfull].ts'),
        '',
        'utf8',
      );
      const hint = await suggestMatchingPluginPaths(
        path.join(tmpDir, 'FreeWebNovel[readnovelfull].ts'),
      );
      assert.ok(hint.includes('npm run build:multisrc'));
      assert.equal(hint.includes('AllNovelFull[readnovelfull].ts'), false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('suggests build:multisrc when directory has no matching generator files', async () => {
    const emptyDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'live-check-suggest-empty-'),
    );
    try {
      const buildHint = await suggestMatchingPluginPaths(
        path.join(emptyDir, 'Missing[readnovelfull].ts'),
      );
      assert.ok(buildHint.includes('npm run build:multisrc'));
    } finally {
      await fs.rm(emptyDir, { recursive: true, force: true });
    }
  });
});

describe('validateParseNovelResult', () => {
  it('returns null when novel path, name, and chapters are valid', () => {
    assert.equal(
      validateParseNovelResult(
        { path: '/novel/foo/', name: 'Foo' },
        '/novel/foo/',
        [{ name: 'Ch 1', path: '/novel/foo/ch/1' }],
      ),
      null,
    );
  });

  it('rejects mutated SourceNovel.path values', () => {
    const err = validateParseNovelResult(
      { path: 'novel/foo', name: 'Foo' },
      '/novel/foo/',
      [{ name: 'Ch 1', path: '/novel/foo/ch/1' }],
    );
    assert.ok(err && err.includes('path mismatch'));
  });

  it('rejects missing name or empty chapter list', () => {
    assert.equal(
      validateParseNovelResult({ path: 'novel/foo' }, 'novel/foo', [
        { name: 'Ch 1', path: 'novel/foo/ch/1' },
      ]),
      'Missing novel name',
    );
    assert.equal(
      validateParseNovelResult(
        { path: 'novel/foo', name: 'Foo' },
        'novel/foo',
        [],
      ),
      'No chapters returned',
    );
  });
});

describe('live-check-plugin parseCliArgs', () => {
  it('strips literal `--` separator forwarded by pnpm', () => {
    assert.deepEqual(parseCliArgs(['--', 'plugins/english/fenrirrealm.ts']), {
      pluginPaths: ['plugins/english/fenrirrealm.ts'],
      settings: {},
    });
    assert.deepEqual(
      parseCliArgs([
        '--',
        '--setting',
        'hideLocked=true',
        'plugins/english/foo.ts',
      ]),
      {
        pluginPaths: ['plugins/english/foo.ts'],
        settings: { hideLocked: true },
      },
    );
    assert.deepEqual(parseCliArgs(['--']), { pluginPaths: [], settings: {} });
  });

  it('parses repeatable --setting flags, coerces booleans, and preserves "=" in values', () => {
    const parsed = parseCliArgs([
      '--setting',
      'hideLocked=true',
      'plugins/english/foo.ts',
      '--setting=showAds=false',
      '--setting',
      'url=https://example.com/?a=1&b=2',
      'plugins/english/bar.ts',
    ]);
    assert.deepEqual(parsed.pluginPaths, [
      'plugins/english/foo.ts',
      'plugins/english/bar.ts',
    ]);
    assert.deepEqual(parsed.settings, {
      hideLocked: true,
      showAds: false,
      url: 'https://example.com/?a=1&b=2',
    });
  });

  it('throws on missing value, missing "=", empty key, or unknown option', () => {
    assert.throws(() => parseCliArgs(['--setting']), /requires a key=value/);
    assert.throws(() => parseCliArgs(['--setting', 'hideLocked']), /key=value/);
    assert.throws(() => parseCliArgs(['--setting', '=true']), /key=value/);
    assert.throws(() => parseCliArgs(['--unknown']), /Unknown option/);
  });
});

describe('live-check-plugin --setting storage seeding and overrides', () => {
  it('seeds storage before plugin module evaluation and leaves it empty by default', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'live-check-settings-'),
    );
    const pluginFile = path.join(tmpDir, 'seeded.ts');
    try {
      await fs.writeFile(
        pluginFile,
        [
          "import { storage } from '@libs/storage';",
          'class SeededPlugin {',
          "  initHideLocked = storage.get('hideLocked');",
          '  read(key: string) {',
          '    return storage.get(key);',
          '  }',
          '}',
          'export default new SeededPlugin();',
          '',
        ].join('\n'),
        'utf8',
      );

      const defaultPlugin = await loadPluginInstance(pluginFile);
      assert.equal(defaultPlugin.initHideLocked, undefined);
      assert.equal(defaultPlugin.read('hideLocked'), undefined);
      assert.equal(defaultPlugin.read('token'), undefined);

      const seededPlugin = await loadPluginInstance(pluginFile, {
        settings: {
          hideLocked: true,
          token: 'abc=123',
        },
      });
      assert.equal(seededPlugin.initHideLocked, true);
      assert.equal(seededPlugin.read('hideLocked'), true);
      assert.equal(seededPlugin.read('token'), 'abc=123');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('preserves dollar replacement sequences in setting keys and values', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'live-check-dollar-'),
    );
    const pluginFile = path.join(tmpDir, 'dollar.ts');
    try {
      await fs.writeFile(
        pluginFile,
        [
          "import { storage } from '@libs/storage';",
          'class DollarPlugin {',
          '  read(key: string) {',
          '    return storage.get(key);',
          '  }',
          '}',
          'export default new DollarPlugin();',
          '',
        ].join('\n'),
        'utf8',
      );

      const seededPlugin = await loadPluginInstance(pluginFile, {
        settings: {
          token: 'abc$&123',
          after: "x$'y",
          before: 'a$`b',
          literal: 'p$$q',
          'key$&': 'val$$1',
        },
      });
      assert.equal(seededPlugin.read('token'), 'abc$&123');
      assert.equal(seededPlugin.read('after'), "x$'y");
      assert.equal(seededPlugin.read('before'), 'a$`b');
      assert.equal(seededPlugin.read('literal'), 'p$$q');
      assert.equal(seededPlugin.read('key$&'), 'val$$1');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('loads a TypeScript plugin with mocked @libs overrides', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'live-check-load-'));
    try {
      const pluginFile = path.join(tmpDir, 'sample.ts');
      await fs.writeFile(
        pluginFile,
        [
          "import { fetchApi } from '@libs/fetch';",
          'export default {',
          "  id: 'sample',",
          '  async ping() { return fetchApi("https://example.com"); },',
          '};',
        ].join('\n'),
        'utf8',
      );
      const plugin = await loadPluginInstance(pluginFile, {
        overrides: {
          '@libs/fetch': { fetchApi: async url => `mock:${url}` },
        },
      });
      assert.equal(plugin.id, 'sample');
      assert.equal(await plugin.ping(), 'mock:https://example.com');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports combining storage settings and @libs overrides', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'live-check-combined-'),
    );
    try {
      const pluginFile = path.join(tmpDir, 'combined.ts');
      await fs.writeFile(
        pluginFile,
        [
          "import { fetchApi } from '@libs/fetch';",
          "import { storage } from '@libs/storage';",
          'export default {',
          "  flag: storage.get('hideLocked'),",
          '  async ping() { return fetchApi("https://example.com"); },',
          '};',
        ].join('\n'),
        'utf8',
      );
      const plugin = await loadPluginInstance(pluginFile, {
        settings: { hideLocked: true },
        overrides: {
          '@libs/fetch': { fetchApi: async url => `mock:${url}` },
        },
      });
      assert.equal(plugin.flag, true);
      assert.equal(await plugin.ping(), 'mock:https://example.com');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
