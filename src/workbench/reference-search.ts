import { scalarText } from '../scalar-text';
import { referenceOwners } from '../reference-records';
import { isObject, libraryKey, stringValue, type Catalog, type ZoteroRecord } from '../types';

export const SEARCH_SYNTAX = { filters: 'Query filters', text: 'Text search' } as const;
export type SearchSyntax = keyof typeof SEARCH_SYNTAX;
export const SEARCH_TARGETS = { items: 'This item', references: 'References', annotations: 'Annotation text/comments', both: 'References or annotations', custom: 'Custom fields' } as const;
export const REFERENCE_MODES = { titleCreatorYear: 'Title, creator, year', fields: 'All fields & tags', everything: 'Everything (Zotero full text)' } as const;
export const SEARCH_ENGINES = { snapshot: 'Library snapshot', zotero: 'Running Zotero' } as const;
export type SearchTarget = keyof typeof SEARCH_TARGETS;
export type ReferenceMode = keyof typeof REFERENCE_MODES;
export type SearchEngine = keyof typeof SEARCH_ENGINES;

export function referenceSearchEngine(mode: ReferenceMode, requested: SearchEngine): SearchEngine {
  return mode === 'everything' ? 'zotero' : requested;
}

export interface SearchReference {
  id: string;
  library: string;
  collections: string[];
  basic: Record<string, string>;
  metadata: Record<string, string>;
}

function recordID(item: ZoteroRecord): string { return libraryKey(item.library, item.key); }

/** Native fields only: template/display changes cannot change the default search corpus. */
export function projectReferences(catalog: Catalog): SearchReference[] {
  const owners = referenceOwners(catalog.items);
  const references = new Map<string, SearchReference>();
  for (const item of catalog.items) {
    const id = recordID(item);
    if (owners.get(id) !== id) continue;
    const basic: Record<string, string> = {};
    for (const key of ['title', 'publicationTitle', 'bookTitle', 'proceedingsTitle', 'shortTitle', 'court']) {
      if (item.data[key]) basic[`Reference ${key}`] = stringValue(item.data[key]);
    }
    if (Array.isArray(item.data.creators)) item.data.creators.forEach((creator, index) => {
      if (!isObject(creator)) return;
      basic[`Reference creator ${index + 1}`] = stringValue(creator.name) || [creator.firstName, creator.lastName].filter(Boolean).map(scalarText).join(' ');
    });
    basic['Reference year'] = /\b\d{4}\b/u.exec(stringValue(item.meta?.parsedDate) || stringValue(item.data.date))?.[0] ?? '';
    basic['Reference citation key'] = stringValue(item.data.citationKey) || item.citationKey || /^Citation Key:\s*(.+)$/im.exec(stringValue(item.data.extra))?.[1]?.trim() || '';
    // Keys require a complete key; handled separately by the query owner.
    const collections = Array.isArray(item.data.collections) ? item.data.collections.map(key => libraryKey(item.library, scalarText(key))) : [];
    references.set(id, { id, library: libraryKey(item.library, ''), collections, basic, metadata: { ...basic } });
  }
  const excluded = new Set(['key', 'version', 'itemType', 'parentItem', 'dateAdded', 'dateModified', 'deleted', 'filename', 'path', 'linkMode', 'contentType', 'charset', 'md5', 'mtime', 'annotationPosition', 'annotationSortIndex', 'annotationColor', 'annotationType']);
  for (const item of catalog.items) {
    const reference = references.get(owners.get(recordID(item)) ?? '');
    if (!reference) continue;
    const prefix = recordID(item) === reference.id ? 'Reference' : `${scalarText(item.data.itemType)} ${item.key}`;
    for (const [key, value] of Object.entries(item.data)) {
      if (!excluded.has(key) && typeof value === 'string') reference.metadata[`${prefix} ${key}`] = value;
    }
    if (Array.isArray(item.data.tags)) item.data.tags.forEach((tag, index) => {
      if (!isObject(tag)) return;
      reference.metadata[`${prefix} tag ${index + 1}`] = stringValue(tag.tag);
    });
  }
  return [...references.values()];
}
