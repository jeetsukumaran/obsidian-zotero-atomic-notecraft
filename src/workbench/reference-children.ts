import { referenceOwners } from '../reference-records';
import { libraryKey, stringValue, type AnnotationContext, type Catalog, type ZoteroRecord } from '../types';

export interface Comment { id: string; record: ZoteroRecord; attachment?: ZoteroRecord; }
export interface ReferenceChildren { attachments: ZoteroRecord[]; annotations: AnnotationContext[]; notes: Comment[]; }

/** Resolve every child to its live top-level Reference, including standalone attachments. */
export function projectReferenceChildren(catalog: Catalog): Map<string, ReferenceChildren> {
  const owners = referenceOwners(catalog.items), records = new Map(catalog.items.map(item => [libraryKey(item.library, item.key), item]));
  const result = new Map<string, ReferenceChildren>();
  const children = (id: string): ReferenceChildren => {
    let value = result.get(id);
    if (!value) { value = { attachments: [], annotations: [], notes: [] }; result.set(id, value); }
    return value;
  };
  for (const item of catalog.items) {
    const id = libraryKey(item.library, item.key), owner = owners.get(id);
    if (!owner || item.data.linkMode === 'embedded_image') continue;
    if (item.data.itemType === 'attachment') {
      if (owner !== id) children(owner).attachments.push(item);
    } else if (item.data.itemType === 'note' && owner !== id) {
      const parent = records.get(libraryKey(item.library, stringValue(item.data.parentItem)));
      children(owner).notes.push({ id, record: item, ...(parent?.data.itemType === 'attachment' ? { attachment: parent } : {}) });
    }
  }
  for (const context of catalog.annotations) {
    const owner = owners.get(libraryKey(context.raw.annotation.library, context.zt.itemKey));
    if (owner) children(owner).annotations.push(context);
  }
  return result;
}
