import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { constants, copyFile, mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getBuiltinModule } from 'node:process';
import type { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import type { DatabaseReadMode } from './types';

const JOURNAL_MAGIC = 'd9d505f920a163d7';
class SourceChanged extends Error {}

interface Fingerprint { identity: string; digest: string; size: number; header: string; }

async function fingerprint(path: string): Promise<Fingerprint | null> {
  let file;
  try { file = await open(path, 'r'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  try {
    const before = await file.stat({ bigint: true });
    const digest = createHash('sha256');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let position = 0;
    let header = '';
    for (;;) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      if (!position) header = buffer.subarray(0, Math.min(bytesRead, 8)).toString('hex');
      digest.update(buffer.subarray(0, bytesRead)); position += bytesRead;
    }
    const identify = (s: typeof before) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
    if (identify(before) !== identify(await file.stat({ bigint: true })) || identify(before) !== identify(await stat(path, { bigint: true }))) throw new SourceChanged();
    return { identity: identify(before), size: position, header, digest: digest.digest('hex') };
  } finally { await file.close(); }
}

async function sourceState(path: string) {
  const journalBefore = await fingerprint(`${path}-journal`);
  const main = await fingerprint(path);
  const wal = await fingerprint(`${path}-wal`);
  const journalAfter = await fingerprint(`${path}-journal`);
  if (JSON.stringify(journalBefore) !== JSON.stringify(journalAfter) || (journalAfter && journalAfter.size > 512 && journalAfter.header === JOURNAL_MAGIC)) throw new SourceChanged();
  if (!main) throw new Error(`Database is missing: ${path}`);
  return { main, wal, journal: journalAfter };
}

function canFallBack(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException)?.code;
  return ['ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS', 'ENOTTY'].includes(String(code));
}

export interface DatabaseSnapshot {
  database: DatabaseSync;
  mode: Exclude<DatabaseReadMode, 'auto'>;
  warnings: string[];
  close(): Promise<void>;
}

/** SQLite only ever opens our verified temporary files, never the user's database. */
export async function openSnapshot(source: string, configured: DatabaseReadMode): Promise<DatabaseSnapshot> {
  let SQLite: typeof import('node:sqlite');
  try {
    // Obsidian's evaluated CommonJS plugins have no dynamic-import callback.
    SQLite = getBuiltinModule('node:sqlite');
    if (!SQLite) throw new Error('SQLite is unavailable.');
  }
  catch { throw new Error('Database reading requires a recent Obsidian desktop installer with node:sqlite support (tested with 1.15.1). Update the installer or select the local HTTP API connection.'); }
  for (let attempt = 0; attempt < 3; attempt++) {
    const directory = await mkdtemp(join(tmpdir(), 'zan-zotero-read-'));
    const target = join(directory, 'zotero.sqlite');
    let database: DatabaseSync | undefined;
    try {
      const before = await sourceState(source);
      let mode: Exclude<DatabaseReadMode, 'auto'> = configured === 'copy' || configured === 'immutable' ? configured : 'reflink';
      const copyPair = async (reflink: boolean) => {
        // FORCE lets us report whether both files were cloned or fully copied.
        const flags = constants.COPYFILE_EXCL | (reflink ? constants.COPYFILE_FICLONE_FORCE : 0);
        await copyFile(source, target, flags);
        if (before.wal && configured !== 'immutable') await copyFile(`${source}-wal`, `${target}-wal`, flags);
      };
      try { await copyPair(mode === 'reflink'); }
      catch (error) {
        if (mode !== 'reflink' || !canFallBack(error)) throw error;
        await rm(target, { force: true }); await rm(`${target}-wal`, { force: true });
        mode = 'copy'; await copyPair(false);
      }
      const copiedMain = await fingerprint(target);
      const copiedWal = await fingerprint(`${target}-wal`);
      const after = await sourceState(source);
      if (JSON.stringify(before) !== JSON.stringify(after) || copiedMain?.digest !== before.main.digest || (configured !== 'immutable' && copiedWal?.digest !== before.wal?.digest)) throw new SourceChanged();
      const uri = pathToFileURL(target);
      uri.searchParams.set('mode', 'ro');
      if (configured === 'immutable') uri.searchParams.set('immutable', '1');
      database = new SQLite.DatabaseSync(uri.href, { readOnly: true, allowExtension: false });
      database.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF;');
      const check = database.prepare('PRAGMA integrity_check').all();
      if (check.length !== 1 || check[0]?.integrity_check !== 'ok') throw new Error('SQLite rejected the Zotero database snapshot.');
      const handle = database;
      return {
        database: handle, mode,
        warnings: configured === 'immutable' && (before.wal?.size ?? 0) > 0 ? ['Immutable snapshot mode ignores Zotero’s write-ahead log. Recent edits may be missing; select Auto or Full copy to include them.'] : [],
        close: async () => { try { handle.close(); } finally { await rm(directory, { recursive: true, force: true }); } },
      };
    } catch (error) {
      try { database?.close(); } finally { await rm(directory, { recursive: true, force: true }); }
      if (!(error instanceof SourceChanged) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (attempt === 2) throw new Error('Zotero changed while its database was being copied. Wait for Zotero to finish saving, then try again.');
      await delay(25);
    }
  }
  throw new Error('Could not prepare a Zotero database snapshot.');
}
