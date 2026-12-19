import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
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
