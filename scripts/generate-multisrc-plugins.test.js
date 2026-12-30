import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GENERATOR_ENTRYPOINT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../plugins/multisrc/generate-multisrc-plugins.js',
);

const MULTISRC_DIR = path.dirname(GENERATOR_ENTRYPOINT);

const runGeneratorIn = tmpDir =>
  spawnSync(process.execPath, [GENERATOR_ENTRYPOINT], {
    cwd: tmpDir,
    encoding: 'utf8',
  });

const withTempWorkspace = async fn => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'multisrc-gen-test-'));
  try {
    await fs.mkdir(path.join(tmpDir, 'plugins', 'multisrc'), {
      recursive: true,
    });
    await fs.mkdir(path.join(tmpDir, 'plugins', 'english'), {
      recursive: true,
    });
    await fn(tmpDir);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
};

const writeValidGenerator = async (
  tmpDir,
  name,
  sourceName = 'Free Web Novel',
) => {
  const genDir = path.join(tmpDir, 'plugins', 'multisrc', name);
  await fs.mkdir(genDir, { recursive: true });
  await fs.writeFile(
    path.join(genDir, 'sources.json'),
    JSON.stringify([{ sourceName }]),
    'utf8',
  );
  await fs.writeFile(
    path.join(genDir, 'generator.js'),
    [
      "import list from './sources.json' with { type: 'json' };",
      'export const generateAll = () => list.map(s => ({',
      "  lang: 'English',",
      '  filename: s.sourceName,',
      '  pluginScript: `// generated ${s.sourceName}`,',
      '}));',
      '',
    ].join('\n'),
    'utf8',
  );
};

const assertPluginState = async (
  tmpDir,
  langDir,
  baseName,
  generatorName,
  expectBroken,
  expectedContent,
) => {
  const activePath = path.join(
    tmpDir,
    'plugins',
    langDir,
    `${baseName}[${generatorName}].ts`,
  );
  const brokenPath = path.join(
    tmpDir,
    'plugins',
    langDir,
    `${baseName}[${generatorName}].broken.ts`,
  );
  const presentPath = expectBroken ? brokenPath : activePath;
  const absentPath = expectBroken ? activePath : brokenPath;
  if (expectedContent !== undefined) {
    assert.equal(await fs.readFile(presentPath, 'utf8'), expectedContent);
  } else {
    await fs.access(presentPath);
  }
  await assert.rejects(() => fs.access(absentPath), { code: 'ENOENT' });
};

describe('generate-multisrc-plugins CLI', () => {
  it('exits 1 when a generator imports malformed sources.json', async () => {
    await withTempWorkspace(async tmpDir => {
      const genDir = path.join(tmpDir, 'plugins', 'multisrc', 'badsrc');
      await fs.mkdir(genDir, { recursive: true });
      await fs.writeFile(
        path.join(genDir, 'sources.json'),
        '{\n  "a": 1\n  "b": 2\n}\n',
        'utf8',
      );
      await fs.writeFile(
        path.join(genDir, 'generator.js'),
        "import list from './sources.json' with { type: 'json' };\nexport const generateAll = () => list;\n",
        'utf8',
      );

      const res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 1);
      assert.match(res.stdout + res.stderr, /badsrc is broken!/);
    });
  });

  it('exits 0 and writes generated plugin files for valid generators', async () => {
    await withTempWorkspace(async tmpDir => {
      await writeValidGenerator(tmpDir, 'goodsrc', 'Free Web Novel');

      const res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /\[goodsrc\] OK/);

      const outPath = path.join(
        tmpDir,
        'plugins',
        'english',
        'FreeWebNovel[goodsrc].ts',
      );
      const content = await fs.readFile(outPath, 'utf8');
      assert.equal(content, '// generated Free Web Novel');
    });
  });

  it('skips *.broken multisrc directories and exits 0 when valid generators succeed', async () => {
    await withTempWorkspace(async tmpDir => {
      await writeValidGenerator(tmpDir, 'goodsrc', 'Sample Source');
      const brokenDir = path.join(tmpDir, 'plugins', 'multisrc', 'foo.broken');
      await fs.mkdir(brokenDir, { recursive: true });
      await fs.writeFile(
        path.join(brokenDir, 'generator.js'),
        'this is invalid javascript syntax ???',
        'utf8',
      );

      const res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /\[goodsrc\] OK/);
    });
  });

  it('exits 1 when a generator does not export a generateAll function', async () => {
    await withTempWorkspace(async tmpDir => {
      const genDir = path.join(tmpDir, 'plugins', 'multisrc', 'noexport');
      await fs.mkdir(genDir, { recursive: true });
      await fs.writeFile(
        path.join(genDir, 'generator.js'),
        'export const notGenerateAll = () => [];\n',
        'utf8',
      );

      const res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 1);
      assert.match(res.stdout + res.stderr, /noexport is broken!/);
    });
  });

  it('exits 1 when a generator emits a source missing required output fields', async () => {
    await withTempWorkspace(async tmpDir => {
      const genDir = path.join(tmpDir, 'plugins', 'multisrc', 'skippedsrc');
      await fs.mkdir(genDir, { recursive: true });
      await fs.writeFile(
        path.join(genDir, 'generator.js'),
        [
          'export const generateAll = () => [',
          "  { lang: 'English', filename: '', pluginScript: '// missing filename' },",
          '];',
          '',
        ].join('\n'),
        'utf8',
      );

      const res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 1);
      assert.match(
        res.stdout + res.stderr,
        /lang, filename, pluginScript are required!/,
      );
    });
  });

  it('writes *.broken.ts when broken is true without emitting "is broken!"', async () => {
    await withTempWorkspace(async tmpDir => {
      const genDir = path.join(tmpDir, 'plugins', 'multisrc', 'brokensrc');
      await fs.mkdir(genDir, { recursive: true });
      await fs.writeFile(
        path.join(genDir, 'generator.js'),
        [
          'export const generateAll = () => [',
          "  { lang: 'English', filename: 'Dead Source', pluginScript: '// dead', broken: true },",
          '];',
          '',
        ].join('\n'),
        'utf8',
      );

      const res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 0);
      assert.doesNotMatch(res.stdout + res.stderr, /is broken!/);
      assert.match(res.stdout, /\[brokensrc\] OK/);

      await assertPluginState(
        tmpDir,
        'english',
        'DeadSource',
        'brokensrc',
        true,
        '// dead',
      );
    });
  });

  it('removes stale counterpart files when toggling broken status', async () => {
    await withTempWorkspace(async tmpDir => {
      const genDir = path.join(tmpDir, 'plugins', 'multisrc', 'flakysrc');
      await fs.mkdir(genDir, { recursive: true });
      const activePath = path.join(
        tmpDir,
        'plugins',
        'english',
        'FlakySite[flakysrc].ts',
      );

      await fs.writeFile(activePath, '// stale active', 'utf8');
      await fs.writeFile(
        path.join(genDir, 'generator.js'),
        [
          'export const generateAll = () => [',
          "  { lang: 'English', filename: 'Flaky Site', pluginScript: '// parked', broken: true },",
          '];',
          '',
        ].join('\n'),
        'utf8',
      );

      let res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 0);
      assert.doesNotMatch(res.stdout + res.stderr, /is broken!/);
      await assertPluginState(
        tmpDir,
        'english',
        'FlakySite',
        'flakysrc',
        true,
        '// parked',
      );

      await fs.writeFile(
        path.join(genDir, 'generator.js'),
        [
          'export const generateAll = () => [',
          "  { lang: 'English', filename: 'Flaky Site', pluginScript: '// recovered', broken: false },",
          '];',
          '',
        ].join('\n'),
        'utf8',
      );

      res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 0);
      await assertPluginState(
        tmpDir,
        'english',
        'FlakySite',
        'flakysrc',
        false,
        '// recovered',
      );
    });
  });

  it('treats omitted, false, and non-boolean broken values as active', async () => {
    await withTempWorkspace(async tmpDir => {
      const genDir = path.join(tmpDir, 'plugins', 'multisrc', 'boolsrc');
      await fs.mkdir(genDir, { recursive: true });
      await fs.writeFile(
        path.join(genDir, 'generator.js'),
        [
          'export const generateAll = () => [',
          "  { lang: 'English', filename: 'Omitted One', pluginScript: '// omitted' },",
          "  { lang: 'English', filename: 'False One', pluginScript: '// false', broken: false },",
          "  { lang: 'English', filename: 'String One', pluginScript: '// string', broken: 'false' },",
          '];',
          '',
        ].join('\n'),
        'utf8',
      );

      const res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 0);
      for (const name of ['OmittedOne', 'FalseOne', 'StringOne']) {
        await assertPluginState(tmpDir, 'english', name, 'boolsrc', false);
      }
    });
  });

  it('forwards broken cleanly across all real multisrc generators', async () => {
    const entries = await fs.readdir(MULTISRC_DIR, { withFileTypes: true });
    const generators = entries
      .filter(entry => entry.isDirectory() && !entry.name.endsWith('.broken'))
      .map(entry => entry.name)
      .sort();

    assert.ok(generators.length > 0, 'Expected at least one real generator');

    await withTempWorkspace(async tmpDir => {
      await fs.mkdir(path.join(tmpDir, 'plugins', 'russian'), {
        recursive: true,
      });

      const syntheticSources = [
        {
          id: 'active-src',
          sourceName: 'Active Src',
          sourceSite: 'https://active.example/',
          options: { lang: 'English' },
        },
        {
          id: 'top-broken',
          sourceName: 'Top Broken',
          sourceSite: 'https://top-broken.example/',
          broken: true,
          options: { lang: 'English' },
        },
        {
          id: 'opt-broken',
          sourceName: 'Opt Broken',
          sourceSite: 'https://opt-broken.example/',
          options: { lang: 'English', broken: true },
        },
        {
          id: 'down-only',
          sourceName: 'Down Only',
          sourceSite: 'https://down-only.example/',
          options: { lang: 'English', down: true },
        },
        {
          id: 'override-false',
          sourceName: 'Override False',
          sourceSite: 'https://override-false.example/',
          broken: false,
          options: { lang: 'English', broken: true },
        },
      ];

      for (const name of generators) {
        const srcDir = path.join(MULTISRC_DIR, name);
        const dstDir = path.join(tmpDir, 'plugins', 'multisrc', name);
        await fs.mkdir(dstDir, { recursive: true });
        await fs.copyFile(
          path.join(srcDir, 'generator.js'),
          path.join(dstDir, 'generator.js'),
        );
        await fs.copyFile(
          path.join(srcDir, 'template.ts'),
          path.join(dstDir, 'template.ts'),
        );
        try {
          await fs.copyFile(
            path.join(srcDir, 'settings.json'),
            path.join(dstDir, 'settings.json'),
          );
        } catch (err) {
          if (err?.code !== 'ENOENT') throw err;
        }
        await fs.writeFile(
          path.join(dstDir, 'sources.json'),
          JSON.stringify(syntheticSources, null, 2),
          'utf8',
        );
      }

      const res = runGeneratorIn(tmpDir);
      assert.equal(res.status, 0, res.stdout + res.stderr);
      assert.doesNotMatch(res.stdout + res.stderr, /is broken!/);

      const russianGenerators = new Set(['ifreedom', 'rulate']);
      const expectations = [
        ['ActiveSrc', false],
        ['TopBroken', true],
        ['OptBroken', true],
        ['DownOnly', false],
        ['OverrideFalse', false],
      ];

      for (const name of generators) {
        const langDir = russianGenerators.has(name) ? 'russian' : 'english';
        for (const [base, expectBroken] of expectations) {
          await assertPluginState(tmpDir, langDir, base, name, expectBroken);
        }
      }
    });
  });
});
