import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dependencySources } from './dependency-sources.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const command = promisify(execFile);
const json = async path => JSON.parse(await readFile(join(root, path), 'utf8'));
const manifest = await json('manifest.json'), pkg = await json('package.json'), lock = await json('package-lock.json');
if (!/^\d+\.\d+\.\d+$/.test(manifest.version) || manifest.version !== pkg.version || pkg.version !== lock.version) {
  throw new Error('Manifest, package, and lockfile must share a plain x.y.z release version.');
}
if ((await json('versions.json'))[manifest.version] !== manifest.minAppVersion) {
  throw new Error('versions.json must record the candidate manifest minimum.');
}
const install = join(root, 'dist', manifest.id), destination = join(root, 'dist/release', manifest.version);
const assets = ['main.js', 'manifest.json', 'styles.css', 'LICENSE', 'THIRD_PARTY_NOTICES.md'];
const main = await readFile(join(install, 'main.js'), 'utf8');
const css = await readFile(join(install, 'styles.css'), 'utf8');
if (main.includes('sourceMappingURL=data:')) throw new Error('Rebuild in production mode before packaging.');
if (!main.includes('SPDX-License-Identifier: AGPL-3.0-or-later') || !main.includes(await readFile(join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8'))) {
  throw new Error('The release bundle must retain its complete license and dependency notices.');
}
if (!css.includes('.zan-rich-content .katex') || /^\.katex\b/m.test(css) || !css.includes('ZanKaTeX_Math')) {
  throw new Error('Release math styles must be scoped and use isolated font names.');
}
for (const asset of assets.filter(name => name !== 'main.js')) {
  if (!(await readFile(join(root, asset))).equals(await readFile(join(install, asset)))) throw new Error(`Rebuild stale asset: ${asset}`);
}
const stage = await mkdtemp(join(tmpdir(), 'zan-release-'));
try {
  const upstream = await dependencySources(root, lock);
  await mkdir(destination, { recursive: true });
  for (const asset of assets) await cp(join(install, asset), join(destination, asset));
  await mkdir(join(stage, manifest.id));
  for (const asset of assets) await cp(join(install, asset), join(stage, manifest.id, asset));
  const zip = join(destination, `${manifest.id}-${manifest.version}.zip`);
  await rm(zip, { force: true });
  await command('zip', ['-q', '-r', zip, manifest.id], { cwd: stage });

  const source = join(stage, 'source');
  await mkdir(source);
  // Explicit source inputs exclude local settings, .git, credentials, and audit scratch files.
  for (const name of ['src', 'tests', 'scripts', 'package.json', 'package-lock.json', 'tsconfig.json', 'vitest.config.ts',
    'esbuild.config.mjs', 'eslint.config.mjs', 'stylelint.config.mjs', 'manifest.json', 'versions.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'README.md',
    'docs',
    'README.query-filters-export-and-integration.md', 'CONTRIBUTING.md', 'AGENTS.md', 'CHANGELOG.md', 'RELEASING.md', '.node-version',
    'DEPENDENCY_SOURCES.json', '.github', '.gitignore', '.obsidian-plugin-release.json']) {
    await cp(join(root, name), join(source, name), { recursive: true });
  }
  await cp(join(root, 'packages/query-filters'), join(source, 'packages/query-filters'), {
    recursive: true, filter: path => !['node_modules', 'dist'].includes(basename(path)),
  });
  const dependencies = [];
  for (const [path, dependency] of Object.entries(lock.packages)) {
    if (!path.startsWith('node_modules/') || dependency.dev) continue;
    const installed = await json(`${path}/package.json`);
    if (installed.version !== dependency.version) throw new Error(`Installed dependency differs from lockfile: ${path}`);
    await cp(join(root, path), join(source, path), {
      recursive: true, filter: entry => entry === join(root, path) || basename(entry) !== 'node_modules',
    });
    dependencies.push({ path, name: installed.name, version: installed.version, archive: dependency.resolved,
      integrity: dependency.integrity, repository: installed.repository ?? null });
  }
  await writeFile(join(source, 'DEPENDENCY_PACKAGES.json'), JSON.stringify(dependencies, null, 2) + '\n');
  await mkdir(join(source, 'upstream'));
  for (const path of upstream) await cp(path, join(source, 'upstream', basename(path)));
  await writeFile(join(source, 'SOURCE_STATUS.md'), '# Release candidate source bundle\n\nContains plugin source, build/test inputs, lockfiles, notices, exact installed runtime dependency packages, and matching upstream authoring-source archives with build inputs. DEPENDENCY_SOURCES.json records the npm-published Git revisions, matching package versions, and archive checksums. Extract the relevant archive under upstream/ to inspect or rebuild a dependency. Follow RELEASING.md before publishing this candidate.\n');
  const sourceArchive = join(destination, `${manifest.id}-${manifest.version}-source.tar.gz`);
  await rm(join(destination, `${manifest.id}-${manifest.version}-source-draft.tar.gz`), { force: true });
  await command('tar', ['-czf', sourceArchive, '-C', stage, 'source']);
  const commit = (await command('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
  const dirty = !!(await command('git', ['status', '--porcelain'], { cwd: root })).stdout.trim();
  await writeFile(join(destination, 'release-status.json'), JSON.stringify({ version: manifest.version, commit, workingTreeDirty: dirty,
    draft: true, node: process.version, publicationApproved: false, releaseGates: 'RELEASING.md' }, null, 2) + '\n');
  await cp(join(root, 'CHANGELOG.md'), join(destination, 'CHANGELOG.md'));
  const hashes = [];
  for (const name of (await readdir(destination)).filter(name => name !== 'SHA256SUMS').sort()) {
    hashes.push(`${createHash('sha256').update(await readFile(join(destination, name))).digest('hex')}  ${name}`);
  }
  await writeFile(join(destination, 'SHA256SUMS'), hashes.join('\n') + '\n');
  console.log(`Draft review assets: ${resolve(destination)}\nApplication testing and publication approval remain separate gates.`);
} finally { await rm(stage, { recursive: true, force: true }); }
