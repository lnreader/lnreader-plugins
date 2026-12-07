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
});
