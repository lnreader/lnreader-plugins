import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

export function resolveTscEntrypoint(repoRoot = REPO_ROOT) {
  const req = createRequire(path.join(repoRoot, 'package.json'));
  return req.resolve('typescript/bin/tsc');
}

export function filterCheckablePlugins(paths) {
  return paths.filter(rawPath => {
    const normalized = String(rawPath || '').replace(/\\/g, '/');
    if (!/(?:^|\/)plugins\/.+\.ts$/.test(normalized)) return false;
    if (normalized.endsWith('.broken.ts')) return false;
    if (/(?:^|\/)plugins\/multisrc\//.test(normalized)) return false;
    if (/\[[^\]]*\]\.ts$/.test(normalized)) return false;
    return true;
  });
}

export function typecheckPlugins(inputPaths, { repoRoot = REPO_ROOT } = {}) {
  const plugins = filterCheckablePlugins(inputPaths);
  if (plugins.length === 0) {
    return { ok: true, status: 0, output: '', skipped: true };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lnreader-tsc-'));
  try {
    const cfgPath = path.join(tmpDir, 'tsconfig.typecheck.json');
    const cfg = {
      extends: path.join(repoRoot, 'tsconfig.json'),
      compilerOptions: {
        noEmit: true,
        noCheck: false,
        noResolve: false,
        typeRoots: [path.join(repoRoot, 'node_modules/@types')],
      },
      files: plugins.map(p => path.resolve(repoRoot, p)),
      include: [],
    };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');

    const tscEntrypoint = resolveTscEntrypoint(repoRoot);
    const res = spawnSync(process.execPath, [tscEntrypoint, '-p', cfgPath], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    const errorText = res.error ? `${res.error.message}\n` : '';
    const output = `${errorText}${res.stdout || ''}${res.stderr || ''}`.trim();
    const status = res.error || res.status === null ? 1 : res.status;
    return { ok: !res.error && status === 0, status, output, skipped: false };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const rawArgs = process.argv.slice(2);
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;
  const result = typecheckPlugins(args);
  if (result.output) {
    process.stderr.write(result.output + '\n');
  }
  process.exit(result.status);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
