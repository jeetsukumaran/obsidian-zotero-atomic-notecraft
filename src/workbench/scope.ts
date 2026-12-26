import { scalarText } from '../scalar-text';
import { referenceOwners } from '../reference-records';
import { isObject, libraryKey, type Catalog } from '../types';
import type { WorkbenchKind } from './configuration';

export const TAG_SOURCES = { references: 'Reference tags', annotations: 'Annotations', attachments: 'Attachments', notes: 'Notes' } as const;
export const FILTER_SCOPES = { references: 'Reference tags', annotations: 'Annotations', attachments: 'Attachments', notes: 'Child notes' } as const;
export type TagSource = keyof typeof TAG_SOURCES;
export const TAG_CONDITIONS = ['include', 'require', 'exclude'] as const;
export type TagCondition = typeof TAG_CONDITIONS[number];
/** A standalone attachment can match as a Reference without matching as an attachment row. */
export interface TagMatches { references: string[]; rows: string[]; }
export interface WorkbenchScope { libraries?: string[]; collections?: string[]; tagIDs?: TagMatches; }
export interface ScopeItem { id: string; queryRecordID?: string; library: string; collections: string[]; }
export interface WorkbenchSidebarState {
  libraries?: string[];
  collection: string;
  collectionSearch: string;
  descendants: boolean;
  tagSources: TagSource[];
  filterScope: TagSource[];
  tagConditions: Record<string, TagCondition>;
  tagSearch: string;
  collapsed: string[];
  collectionExpansion: Record<string, boolean>;
}
export function sidebarState(value: unknown = {}): WorkbenchSidebarState {
  const state = isObject(value) ? value : {};
  const strings = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : [];
  return {
    libraries: Array.isArray(state.libraries) ? strings(state.libraries) : undefined,
    collection: typeof state.collection === 'string' ? state.collection : '', descendants: state.descendants !== false,
    tagSources: Array.isArray(state.tagSources) ? strings(state.tagSources).filter((key): key is TagSource => Object.hasOwn(TAG_SOURCES, key)) : Object.keys(TAG_SOURCES) as TagSource[],
    filterScope: Array.isArray(state.filterScope) ? strings(state.filterScope).filter((key): key is TagSource => Object.hasOwn(FILTER_SCOPES, key)) : Object.keys(FILTER_SCOPES) as TagSource[],
    tagConditions: Object.assign(Object.create(null) as Record<string, TagCondition>, Object.fromEntries(isObject(state.tagConditions) ? Object.entries(state.tagConditions).filter((entry): entry is [string, TagCondition] => TAG_CONDITIONS.some(condition => condition === entry[1])) : [])),
    collectionSearch: typeof state.collectionSearch === 'string' ? state.collectionSearch : '',
    tagSearch: typeof state.tagSearch === 'string' ? state.tagSearch : '', collapsed: strings(state.collapsed),
    collectionExpansion: Object.fromEntries(isObject(state.collectionExpansion) ? Object.entries(state.collectionExpansion).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean') : []),
  };
}

/** Both search modes apply the same intersection of sidebar scopes and the query. */
export function scopePredicate(scope: WorkbenchScope, target: keyof TagMatches = 'rows'): (item: ScopeItem) => boolean {
  const libraries = scope.libraries && new Set(scope.libraries), collections = scope.collections && new Set(scope.collections), tags = scope.tagIDs && new Set(scope.tagIDs[target]);
  return item => (!libraries || libraries.has(item.library)) && (!collections || item.collections.some(id => collections.has(id)))
    && (!tags || tags.has(item.queryRecordID ?? item.id));
}

type SourceTags = Record<TagSource, Set<string>>;
interface ReferenceTags extends SourceTags { childNotes: Set<string>; }
type TagFilterState = Pick<WorkbenchSidebarState, 'filterScope' | 'tagConditions'>;
export interface TagIndex {
  families: Map<string, ReferenceTags>;
  owners: Map<string, string>;
  items: Map<string, { scope: Exclude<TagSource, 'references'>; tags: Set<string> }>;
}

/** Index native tags by Reference family once; standalone notes differ from child notes. */
export function buildTagIndex(catalog: Catalog, resolved = referenceOwners(catalog.items)): TagIndex {
  const owners = new Map<string, string>(), families = new Map<string, ReferenceTags>();
  const items: TagIndex['items'] = new Map();
  for (const item of catalog.items) {
    const id = libraryKey(item.library, item.key), owner = resolved.get(id);
    if (!owner || item.data.linkMode === 'embedded_image') continue;
    owners.set(id, owner);
    const family = families.get(owner) ?? { references: new Set<string>(), annotations: new Set<string>(), attachments: new Set<string>(), notes: new Set<string>(), childNotes: new Set<string>() };
    families.set(owner, family);
    const tags = new Set<string>();
    for (const tag of Array.isArray(item.data.tags) ? item.data.tags : []) {
      if (!isObject(tag) || typeof tag.tag !== 'string' || !tag.tag) continue;
      tags.add(tag.tag);
      if (id === owner) family.references.add(tag.tag);
      if (item.data.itemType === 'annotation') family.annotations.add(tag.tag);
      if (item.data.itemType === 'attachment') family.attachments.add(tag.tag);
      if (item.data.itemType === 'note') {
        family.notes.add(tag.tag);
        if (id !== owner) family.childNotes.add(tag.tag);
      }
    }
    if (item.data.itemType === 'attachment' || id !== owner && ['annotation', 'note'].includes(scalarText(item.data.itemType))) {
      items.set(id, { scope: item.data.itemType === 'annotation' ? 'annotations' : item.data.itemType === 'attachment' ? 'attachments' : 'notes', tags });
    }
  }
  return { families, owners, items };
}
function tagConditionPredicate(conditions: Record<string, TagCondition>): (tags: ReadonlySet<string>) => boolean {
  const entries = Object.entries(conditions);
  const include = entries.filter(([, condition]) => condition === 'include').map(([name]) => name);
  const require = entries.filter(([, condition]) => condition === 'require').map(([name]) => name);
  const exclude = entries.filter(([, condition]) => condition === 'exclude').map(([name]) => name);
  return tags => require.every(name => tags.has(name)) && (!include.length || include.some(name => tags.has(name))) && !exclude.some(name => tags.has(name));
}
export function matchingTagIDs(index: TagIndex, state: TagFilterState, kind: WorkbenchKind): TagMatches | undefined {
  if (!Object.keys(state.tagConditions).length) return undefined;
  const matches = tagConditionPredicate(state.tagConditions);
  const families = new Set([...index.families].filter(([, family]) => {
    const tags = new Set(state.filterScope.flatMap(source => [...family[source === 'notes' ? 'childNotes' : source]]));
    return matches(tags);
  }).map(([id]) => id));
  const references = [...families], matchesItem = itemTagPredicate(index, state);
  const rows = kind === 'references' ? references : [...index.items.keys()].filter(id => families.has(index.owners.get(id)!) && matchesItem({ id }));
  return { references, rows };
}

/** Enabled item classes match their own tags, plus Reference tags when enabled, in every table. */
export function itemTagPredicate(index: TagIndex, state: TagFilterState): (item: Pick<ScopeItem, 'id' | 'queryRecordID'>) => boolean {
  const matches = tagConditionPredicate(state.tagConditions), scopes = new Set(state.filterScope);
  return item => {
    const id = item.queryRecordID ?? item.id, record = index.items.get(id);
    if (!record || !scopes.has(record.scope)) return true;
    const parent = scopes.has('references') ? index.families.get(index.owners.get(id) ?? '')?.references : undefined;
    return matches(parent?.size ? new Set([...record.tags, ...parent]) : record.tags);
  };
}
export function tagNames(index: TagIndex, rows: readonly ScopeItem[], scope: WorkbenchScope, sources: readonly TagSource[]): string[] {
  const matches = scopePredicate(scope), names = new Set<string>();
  const families = new Set(rows.filter(matches).map(row => index.owners.get(row.queryRecordID ?? row.id) ?? row.id));
  for (const id of families) {
    const family = index.families.get(id);
    if (family) for (const source of sources) for (const name of family[source]) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}
