import { referenceOwners } from '../reference-records';
import { isObject, libraryKey, type Fields, type Json, type ZoteroRecord } from '../types';

export interface TagReplacementInput { pattern: string; replacement: string; flags: string; }
export interface TagReplacement { before: string; after: string; }
export interface TagReplacementPreview extends TagReplacement { matched: boolean; }
export interface TaggedItem {
  zt: { libraryType: 'user' | 'group'; libraryID: number; stableID: string };
  record: ZoteroRecord;
}

/** Includes native tags on every live item, independently of workbench row filters. */
export function taggedItems(records: ZoteroRecord[], libraries?: readonly string[]): TaggedItem[] {
  const owners = referenceOwners(records);
  return [...new Map(records.filter(record => owners.has(libraryKey(record.library, record.key))
    && record.data.linkMode !== 'embedded_image'
    && (!libraries || libraries.includes(libraryKey(record.library, ''))))
    .map(record => [libraryKey(record.library, record.key), record])).values()]
    .map(record => ({ record, zt: { libraryType: record.library?.type ?? 'user', libraryID: record.library?.id ?? 0,
      stableID: libraryKey(record.library, record.key) } }));
}

export function recordTagNames(record: ZoteroRecord): string[] {
  return (Array.isArray(record.data.tags) ? record.data.tags : []).flatMap(tag =>
    isObject(tag) && typeof tag.tag === 'string' && tag.tag ? [tag.tag] : []);
}

export function tagReplacementInput(name: string): TagReplacementInput {
  return { pattern: `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, flags: '',
    replacement: name.replace(/\$/g, '$$$$') };
}

/** Uses JavaScript replacement strings, including numbered and named captures. */
export function previewTagReplacement(names: string[], input: TagReplacementInput): TagReplacementPreview[] {
  let regex: RegExp;
  try { regex = new RegExp(input.pattern, input.flags); }
  catch (error) { throw new Error(`Invalid regular expression or flags: ${error instanceof Error ? error.message : String(error)}`); }
  return [...new Set(names)].sort((a, b) => a.localeCompare(b)).map(before => {
    regex.lastIndex = 0;
    const matched = input.pattern !== '' && regex.test(before);
    // Testing global or sticky patterns advances lastIndex; replacement starts from the original tag.
    regex.lastIndex = 0;
    const replaced = matched ? before.replace(regex, input.replacement) : before;
    // Match Zotero.Tags.cleanData for new names so the preview shows the stored value.
    const after = replaced === before ? before : replaced.trim().normalize();
    if (!after) throw new Error(`Replacement makes tag “${before}” empty. Enter a nonempty tag name.`);
    return { before, after, matched };
  });
}

/** Apply the reviewed mapping simultaneously; merged tags retain manual status if either was manual. */
export function replaceRecordTags(record: ZoteroRecord, replacements: TagReplacement[]): Json[] {
  const mapping = new Map(replacements.filter(row => row.before !== row.after).map(row => [row.before, row.after]));
  const tags = Array.isArray(record.data.tags) ? record.data.tags : [];
  const merged = new Map<string, Fields>(), result: Json[] = [];
  for (const original of tags) {
    if (!isObject(original) || typeof original.tag !== 'string') { result.push(original); continue; }
    const after = mapping.get(original.tag) ?? original.tag;
    if (!after.trim()) throw new Error('A replacement tag cannot be empty.');
    const tag = { ...original, tag: after } as Fields;
    const existing = merged.get(after);
    if (existing) {
      if (original.type !== 1) delete existing.type;
    } else { merged.set(after, tag); result.push(tag); }
  }
  return result;
}
