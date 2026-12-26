import { constants, copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';
import { build } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openSnapshot } from '../src/database-snapshot';
import { createDatabaseFixture } from './database-fixture';

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, copyFile: vi.fn(fs.copyFile) };
});
const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
const directories: string[] = [];
beforeEach(() => { vi.mocked(copyFile).mockImplementation(fs.copyFile); });
afterEach(async () => { for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true }); });

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'zan-snapshot-test-'));
  directories.push(directory);
  const path = join(directory, 'zotero.sqlite');
  return { path, writer: createDatabaseFixture(path) };
}

// Obsidian evaluates plugin CommonJS without a dynamic-import callback.
async function evaluatedSnapshot(sqliteAvailable = true) {
  const { outputFiles } = await build({
    entryPoints: ['src/database-snapshot.ts'], bundle: true, platform: 'node',
    format: 'cjs', target: 'es2022', write: false,
  });
  const nativeRequire = createRequire(import.meta.url);
  const load = (id: string) => id === 'node:process' && !sqliteAvailable
    ? { getBuiltinModule: () => undefined } : nativeRequire(id);
  const module = { exports: {} as { openSnapshot: typeof openSnapshot } };
  compileFunction(outputFiles[0]!.text, ['require', 'module', 'exports'])(load, module, module.exports);
  return module.exports.openSnapshot;
}

describe('database snapshots in evaluated plugin code', () => {
  it('loads SQLite and committed WAL data without an ESM loader', async () => {
    const { path, writer } = await fixture();
    try {
      const load = await evaluatedSnapshot();
      const snapshot = await load(path, 'copy');
      try {
        expect(snapshot.database.prepare('SELECT text FROM itemAnnotations WHERE itemID = 3').get()?.text).toBe('Committed in WAL');
      } finally { await snapshot.close(); }
    } finally { writer.close(); }
  });

  it('keeps the module loadable and explains the HTTP alternative when SQLite is unavailable', async () => {
    const load = await evaluatedSnapshot(false);
    await expect(load('unused.sqlite', 'auto')).rejects.toThrow('select the local HTTP API connection');
  });
});

describe('database snapshot copy fallback', () => {
  it.each([
    { mode: 'auto', code: 'ENOSYS' },
    { mode: 'reflink', code: 'ENOTSUP' },
    { mode: 'auto', code: 'EXDEV' },
  ] as const)('$mode falls back after a partial WAL clone fails with $code', async ({ mode, code }) => {
    const { path, writer } = await fixture();
    try {
      const originals = await Promise.all([readFile(path), readFile(`${path}-wal`)]);
      vi.mocked(copyFile).mockImplementation(async (from, to, flags = 0) => {
        // Model a supported main-file clone followed by an unsupported WAL clone.
        await fs.copyFile(from, to, constants.COPYFILE_EXCL);
        if ((flags & constants.COPYFILE_FICLONE_FORCE) && String(from).endsWith('-wal')) {
          throw Object.assign(new Error('Clone unavailable'), { code });
        }
      });
      const snapshot = await openSnapshot(path, mode);
      const directory = dirname(snapshot.database.location()!);
      try {
        expect(snapshot.mode).toBe('copy');
        expect(snapshot.database.prepare('SELECT text FROM itemAnnotations WHERE itemID = 3').get()?.text).toBe('Committed in WAL');
        expect(() => snapshot.database.exec('DELETE FROM items')).toThrow();
      } finally { await snapshot.close(); }
      await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await Promise.all([readFile(path), readFile(`${path}-wal`)])).toEqual(originals);
    } finally { writer.close(); }
  });

  it.each(['EACCES', 'EIO'])('propagates %s and removes partial temporary files', async code => {
    const { path, writer } = await fixture();
    let directory = '';
    const failure = Object.assign(new Error('Copy failed'), { code });
    vi.mocked(copyFile).mockImplementation(async (_from, to) => {
      directory = dirname(String(to));
      await writeFile(to, 'partial copy');
      throw failure;
    });
    try {
      await expect(openSnapshot(path, 'auto')).rejects.toBe(failure);
      await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally { writer.close(); }
  });

  it('rejects mismatched copied bytes before exposing a database', async () => {
    const { path, writer } = await fixture();
    const copies = new Set<string>();
    vi.mocked(copyFile).mockImplementation(async (from, to) => {
      copies.add(dirname(String(to)));
      await fs.copyFile(from, to, constants.COPYFILE_EXCL);
      if (!String(from).endsWith('-wal')) await writeFile(to, 'corrupt copy');
    });
    try {
      await expect(openSnapshot(path, 'auto')).rejects.toThrow('Zotero changed');
      for (const directory of copies) await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally { writer.close(); }
  });
});
