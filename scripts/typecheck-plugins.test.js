import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  filterCheckablePlugins,
  resolveTscEntrypoint,
  typecheckPlugins,
} from './typecheck-plugins.js';

describe('typecheck-plugins', () => {
  it('filters out broken, multisrc, and generated plugin paths', () => {
    const filtered = filterCheckablePlugins([
      'plugins/english/novellunar.ts',
      'plugins/english/old.broken.ts',
      'plugins/english/BrokenSite[madara].broken.ts',
      'plugins/multisrc/madara/template.ts',
      'plugins/english/FreeWebNovel[readnovelfull].ts',
      'scripts/live-check-plugin.js',
    ]);
    assert.deepEqual(filtered, ['plugins/english/novellunar.ts']);
  });

  it('resolves TypeScript JS entrypoint instead of .cmd wrapper', () => {
    const entry = resolveTscEntrypoint().replace(/\\/g, '/');
    assert.ok(
      entry.endsWith('/typescript/bin/tsc'),
      `Expected typescript/bin/tsc entrypoint, got: ${entry}`,
    );
    assert.equal(entry.toLowerCase().endsWith('.cmd'), false);
  });

  it('skips cleanly when no checkable plugins are provided', () => {
    const res = typecheckPlugins([
      'plugins/english/old.broken.ts',
      'plugins/english/BrokenSite[madara].broken.ts',
      'plugins/multisrc/madara/template.ts',
    ]);
    assert.equal(res.ok, true);
    assert.equal(res.skipped, true);
    assert.equal(res.status, 0);
  });

  it('passes on a valid standalone plugin', () => {
    const res = typecheckPlugins(['plugins/english/novellunar.ts']);
    assert.equal(res.ok, true, res.output);
    assert.equal(res.status, 0);
    assert.equal(res.skipped, false);
  });

  it('fails with TS2322 and TS2339 on invalid return type and property access', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lnreader-bad-'));
    const pluginDir = path.join(tmpDir, 'plugins', 'english');
    const badPlugin = path.join(pluginDir, 'bad-plugin.ts');
    try {
      await fs.mkdir(pluginDir, { recursive: true });
      await fs.writeFile(
        badPlugin,
        `import { Plugin } from '@/types/plugin';
class BadPlugin implements Plugin.PluginBase {
  id = 'bad';
  name = 'Bad';
  icon = 'src/en/bad/icon.png';
  site = 'https://example.com/';
  version = '1.0.0';
  async popularNovels(): Promise<Plugin.NovelItem[]> {
    return 123;
  }
  async parseNovel(p: string): Promise<Plugin.SourceNovel> {
    const x: Plugin.SourceNovel = { path: p, name: 'x' };
    console.log(x.nonExistentProp);
    return x;
  }
  async parseChapter(): Promise<string> {
    return '';
  }
  async searchNovels(): Promise<Plugin.NovelItem[]> {
    return [];
  }
}
export default new BadPlugin();
`,
        'utf8',
      );
      const res = typecheckPlugins([badPlugin]);
      assert.equal(res.ok, false, 'Expected typecheckPlugins to fail');
      assert.notEqual(res.status, 0);
      assert.match(res.output, /TS2322/);
      assert.match(res.output, /TS2339/);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
