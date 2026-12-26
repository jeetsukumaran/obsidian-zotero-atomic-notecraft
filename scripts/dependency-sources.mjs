import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

/** Fetch build-time source archives only; the installed plugin never runs this. */
export async function dependencySources(root, lock) {
  const entries = JSON.parse(await readFile(join(root, 'DEPENDENCY_SOURCES.json'), 'utf8'));
  const runtime = Object.entries(lock.packages).filter(([path, pkg]) => path.startsWith('node_modules/') && !pkg.dev);
  if (entries.length !== runtime.length || new Set(entries.map(entry => entry.path)).size !== entries.length) {
    throw new Error('Update DEPENDENCY_SOURCES.json to cover each locked runtime dependency exactly once.');
  }
  const directory = join(root, 'dist/dependency-sources');
  await mkdir(directory, { recursive: true });
  const archives = new Map();
  for (const entry of entries) {
    if (!runtime.some(([path, pkg]) => path === entry.path && pkg.version === entry.version)
      || entry.manifestVersion !== entry.version || !/^[a-f0-9]{40}$/.test(entry.revision)
      || !/^[\w.-]+\.tar\.gz$/.test(entry.filename) || !/^[a-f0-9]{64}$/.test(entry.sha256)
      || entry.url !== `https://codeload.github.com/${entry.repository}/tar.gz/${entry.revision}`) {
      throw new Error(`Review the pinned source entry for ${entry.name}.`);
    }
    if (archives.has(entry.filename)) {
      if (archives.get(entry.filename).sha256 !== entry.sha256) throw new Error(`Conflicting source checksums: ${entry.filename}`);
      continue;
    }
    const path = join(directory, entry.filename);
    let bytes;
    try { bytes = await readFile(path); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const response = await fetch(entry.url, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(`Cannot download ${entry.name} source: HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
    }
    if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error(`Source archive checksum differs: ${entry.name}`);
    await writeFile(path, bytes);
    archives.set(entry.filename, { path, sha256: entry.sha256 });
  }
  return [...archives.values()].map(archive => archive.path);
}
