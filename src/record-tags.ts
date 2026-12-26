import { scalarText } from './scalar-text';
import { createHash } from 'node:crypto';
import { isObject, type ZoteroRecord } from './types';

/** Opaque comparison value: excluded names never need to survive in catalog records. */
export function recordTagDigest(record: ZoteroRecord): string {
  const tags = (Array.isArray(record.data.tags) ? record.data.tags : []).flatMap(tag =>
    isObject(tag) ? [[scalarText(tag.tag), Number(tag.type ?? 0)]] : [])
    .sort((a, b) => a[0] === b[0] ? Number(a[1]) - Number(b[1]) : String(a[0]) < String(b[0]) ? -1 : 1);
  return createHash('sha256').update(JSON.stringify(tags)).digest('hex');
}
