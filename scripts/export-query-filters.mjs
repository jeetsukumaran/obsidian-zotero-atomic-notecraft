import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const root = resolve(new URL('..', import.meta.url).pathname);
const engine = join(root, 'packages/query-filters');
execFileSync('npm', ['run', 'build'], { cwd: engine, stdio: 'inherit' });
execFileSync('npm', ['test'], { cwd: engine, stdio: 'inherit' });
const stage = await mkdtemp(join(tmpdir(), 'query-filters-export-'));
try {
  for (const name of ['src', 'test', 'dist', 'package.json', 'package-lock.json', 'tsconfig.json', 'build.mjs', 'LICENSE', 'README.md']) await cp(join(engine, name), join(stage, name), { recursive: true });
  const files = {};
  async function hash(directory, prefix = '') {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name), name = prefix + entry.name;
      if (entry.isDirectory()) await hash(path, name + '/');
      else files[name] = createHash('sha256').update(await readFile(path)).digest('hex');
    }
  }
  await hash(stage);
  const { version } = JSON.parse(await readFile(join(engine, 'package.json'), 'utf8'));
  await writeFile(join(stage, 'provenance.json'), JSON.stringify({ version, repository: 'https://github.com/jeetsukumaran/obsidian-zotero-atomic-notecraft', path: 'packages/query-filters', contentSHA256: createHash('sha256').update(JSON.stringify(files)).digest('hex'), files }, null, 2) + '\n');
  await mkdir(join(root, 'dist'), { recursive: true });
  const destination = join(root, `dist/query-filters-${version}.tgz`);
  execFileSync('tar', ['-czf', destination, '-C', stage, '.'], { stdio: 'inherit' });
  console.log(destination);
} finally { await rm(stage, { recursive: true, force: true }); }
