import { scalarText } from './scalar-text';
import { libraryKey, type NoteLinkContext, type ZoteroRecord } from './types';

/** Every live top-level Zotero item is a reference; annotations must have a parent. */
export function isReference(item: ZoteroRecord): boolean {
  return !!item.data.itemType && item.data.itemType !== 'annotation' && !item.data.deleted && !item.data.parentItem;
}

/** Resolve each record to its top-level reference; reject missing/deleted ancestors and cycles. */
export function referenceOwners(items: ZoteroRecord[]): Map<string, string> {
  const recordID = (item: ZoteroRecord): string => libraryKey(item.library, item.key);
  const byID = new Map(items.map(item => [recordID(item), item]));
  const owners = new Map<string, string>();
  for (const item of items) {
    let current: ZoteroRecord | undefined = item;
    const visited = new Set<string>();
    while (current && !current.data.deleted && !visited.has(recordID(current))) {
      visited.add(recordID(current));
      if (isReference(current)) {
        owners.set(recordID(item), recordID(current));
        break;
      }
      if (!current.data.parentItem) break;
      current = byID.get(libraryKey(current.library, scalarText(current.data.parentItem)));
    }
  }
  return owners;
}

export function referenceIdentity(context: NoteLinkContext): string {
  return `${context.zt.libraryIdentity}:${context.zt.referenceKey}`;
}
