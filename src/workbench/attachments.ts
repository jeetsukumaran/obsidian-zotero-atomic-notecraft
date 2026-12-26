import { copyFile, link, lstat, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeFilepath } from '../paths';
import { errorMessage, stringValue, type AttachmentContext, type ZoteroRecord, type ZoteroSource } from '../types';

export async function attachmentPath(source: ZoteroSource, item: ZoteroRecord): Promise<string> {
  if (item.data.linkMode === 'linked_url') throw new Error('This attachment is a URL link, with no local file.');
  const url = new URL(await source.attachmentFileURL(item));
  if (url.protocol !== 'file:' || url.hostname && url.hostname !== 'localhost') throw new Error('Zotero did not return a local file.');
  return fileURLToPath(url);
}

export async function attachmentAvailability(source: ZoteroSource, item: ZoteroRecord): Promise<string> {
  if (item.data.linkMode === 'linked_url') return 'URL attachment';
  try {
    const path = await attachmentPath(source, item), stat = await lstat(path);
    return stat.isFile() ? `Available locally · ${stat.size.toLocaleString()} bytes · ${path}` : `Not a regular file · ${path}`;
  } catch (error) { return `Unavailable locally · ${errorMessage(error)}`; }
}

export async function copyAttachments(source: ZoteroSource, contexts: AttachmentContext[], directory: string, signal?: AbortSignal) {
  if (!isAbsolute(directory)) throw new Error('Choose an absolute destination directory.');
  const copied: string[] = [], errors: string[] = [];
  for (const context of contexts) {
    if (signal?.aborted) break;
    try {
      const path = await attachmentPath(source, context.raw.attachment), destination = join(directory, basename(path));
      await copyFile(path, destination, constants.COPYFILE_EXCL); copied.push(destination);
    } catch (error) { errors.push(`${context.zt.itemKey}: ${errorMessage(error)}`); }
  }
  return { copied, errors };
}

export interface PreparedFileRename { patch: { filename?: string; path?: string }; commit(): Promise<void>; rollback(): Promise<void>; }

export function attachmentRenameFilename(path: string, title: string): string {
  const extension = extname(path), stem = title.trim().toLowerCase().endsWith(extension.toLowerCase()) && extension ? title.trim().slice(0, -extension.length) : title.trim();
  return sanitizeFilepath(stem, 240 - Buffer.byteLength(extension)) + extension;
}

/** Keep the original until Zotero confirms its new path. Unknown writes leave both names intact. */
export async function prepareAttachmentRename(source: ZoteroSource, item: ZoteroRecord, title: string): Promise<PreparedFileRename> {
  const path = await attachmentPath(source, item), info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Renaming requires a regular local file.');
  const filename = attachmentRenameFilename(path, title);
  const destination = join(dirname(path), filename);
  if (destination === path) return { patch: {}, commit: async () => {}, rollback: async () => {} };
  // An exclusive hard link cannot overwrite another file, and keeps both paths on the same filesystem.
  await link(path, destination);
  const unchanged = async (candidate: string) => { const current = await lstat(candidate); return current.ino === info.ino && current.dev === info.dev; };
  const remove = async (candidate: string) => {
    if (!await unchanged(candidate)) throw new Error(`File identity changed; kept ${candidate}.`);
    await unlink(candidate);
  };
  const mode = stringValue(item.data.linkMode);
  return { patch: mode === 'linked_file' ? { path: destination } : { filename },
    commit: () => remove(path), rollback: () => remove(destination) };
}
