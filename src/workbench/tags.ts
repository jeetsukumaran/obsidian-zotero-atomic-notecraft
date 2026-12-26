import { setTimeout as delay } from 'node:timers/promises';
import { renderTemplateColumn, type ColumnValue } from './columns';
import { referenceOwners } from '../reference-records';
import { filterRecords } from '../catalog-filters';
import { isObject, libraryKey, type Catalog, type Settings, type TagColor, type TagViewExpression, type ZoteroRecord } from '../types';
import type { Templates } from '../templates';
import { RECORD_WORKBENCH_DEFINITIONS, type WorkbenchKind } from './configuration';
import { tagExpressionActive, type TagRegexEvaluator } from './tag-expression';

export type TagIdentity = { name: string; library: NonNullable<ZoteroRecord['library']> };
export interface TagRecord extends TagIdentity {
  id: string;
  color: string;
  records: Record<WorkbenchKind, string[]>;
  availableRecords: Record<WorkbenchKind, string[]>;
  owners: string[];
}
export interface TagRow {
  id: string; name: string; names: string[]; color: string; library: string; group: string;
  members: TagRecord[]; records: Record<WorkbenchKind, string[]>; owners: string[];
  availableRecords: Record<WorkbenchKind, string[]>;
  counts: Record<WorkbenchKind, number>; columns: ColumnValue[];
}
export const tagID = (tag: TagIdentity): string => JSON.stringify([libraryKey(tag.library, ''), tag.name]);
const kinds = Object.keys(RECORD_WORKBENCH_DEFINITIONS) as WorkbenchKind[];
const emptyRecords = (): Record<WorkbenchKind, string[]> => ({ references: [], comments: [], attachments: [], annotations: [] });
const unique = (values: string[]): string[] => [...new Set(values)];
export function tagMembers(rows: readonly TagRow[]): TagRecord[] {
  return [...new Map(rows.flatMap(row => row.members).map(tag => [tag.id, tag])).values()];
}
export function tagRecordIDs(rows: readonly TagRow[], kind: WorkbenchKind): string[] {
  return unique(rows.flatMap(row => row.records[kind]));
}

/** Index direct assignments once. Reference membership never comes from a child's tags. */
export function buildTagRecords(catalog: Catalog, settings: Settings, ownerScope?: ReadonlySet<string>, assignment: 'all' | 'manual' | 'automatic' = 'all', owners = referenceOwners(catalog.items)): TagRecord[] {
  const result = new Map<string, TagRecord>();
  if (ownerScope) return scopeTagRecords(buildTagRecords(catalog, settings, undefined, assignment, owners), ownerScope, owners);
  const libraries = catalog.tagLibraries ?? [];
  const colorsFor = (library: TagIdentity['library']): TagColor[] | undefined => libraries.find(entry => entry.library.type === library.type
    && (entry.library.id === library.id || library.type === 'user' && (entry.library.id === 0 || library.id === 0)))?.colors;
  const add = (tag: TagIdentity): TagRecord => {
    const id = tagID(tag);
    let record = result.get(id);
    if (!record) {
      const colors = colorsFor(tag.library);
      const records = emptyRecords();
      record = { ...tag, id, color: colors ? colors.find(color => color.name === tag.name)?.color ?? '' : 'Unavailable',
        records, availableRecords: records, owners: [] };
      result.set(id, record);
    }
    return record;
  };
  for (const item of catalog.items) {
    const id = libraryKey(item.library, item.key), owner = owners.get(id);
    if (!owner || item.data.linkMode === 'embedded_image') continue;
    for (const tag of Array.isArray(item.data.tags) ? item.data.tags : []) {
      if (!isObject(tag) || typeof tag.tag !== 'string' || !tag.tag || assignment === 'manual' && tag.type === 1 || assignment === 'automatic' && tag.type !== 1) continue;
      const entry = add({ name: tag.tag, library: item.library ?? { type: 'user', id: 0 } });
      const assigned: WorkbenchKind[] = [];
      if (id === owner) assigned.push('references');
      if (item.data.itemType === 'attachment') assigned.push('attachments');
      if (item.data.itemType === 'note' && id !== owner) assigned.push('comments');
      if (item.data.itemType === 'annotation') assigned.push('annotations');
      for (const kind of assigned) entry.records[kind].push(id);
      entry.owners.push(owner);
    }
  }
  // Colored names can remain in Zotero without any live assignments. Apply the tag ingestion policy to them too.
  if (!ownerScope && assignment === 'all') for (const { library, colors } of libraries) for (const color of colors ?? []) {
    const probe: ZoteroRecord = { key: 'TAGCOLOR', version: 0, library, data: { itemType: 'book', tags: [{ tag: color.name }] } };
    const filtered = filterRecords([probe], { ...settings.globalFilters, references: { inclusions: { enabled: false, rules: [] }, exclusions: { enabled: false, rules: [] } } });
    if (filtered[0]?.data.tags && (filtered[0].data.tags as unknown[]).length) {
      const actual = catalog.items.find(item => item.library?.type === library.type && (item.library.id === library.id || library.type === 'user' && library.id === 0))?.library ?? library;
      add({ name: color.name, library: actual });
    }
  }
  return [...result.values()].map(tag => {
    const records = Object.fromEntries(kinds.map(kind => [kind, unique(tag.records[kind])])) as TagRecord['records'];
    tag.owners = unique(tag.owners); tag.records = records; tag.availableRecords = records;
    return tag;
  });
}

export function scopeTagRecords(tags: TagRecord[], scope: ReadonlySet<string>, owners: ReadonlyMap<string, string>): TagRecord[] {
  return tags.filter(tag => tag.owners.some(owner => scope.has(owner))).map(tag => ({ ...tag,
    owners: tag.owners.filter(owner => scope.has(owner)),
    records: Object.fromEntries(kinds.map(kind => [kind, tag.records[kind].filter(id => scope.has(owners.get(id)!))])) as TagRecord['records'],
  }));
}

function combine(members: TagRecord[], name: string, id: string): TagRow {
  const records = members.length === 1 ? members[0]!.records : Object.fromEntries(kinds.map(kind => [kind, unique(members.flatMap(tag => tag.records[kind]))])) as TagRecord['records'];
  const availableRecords = members.every(tag => tag.records === tag.availableRecords) ? records : members.length === 1 ? members[0]!.availableRecords : Object.fromEntries(kinds.map(kind => [kind, unique(members.flatMap(tag => tag.availableRecords[kind]))])) as TagRecord['availableRecords'];
  const colors = unique(members.map(tag => tag.color));
  return { id, name, names: unique(members.map(tag => tag.name)), color: colors.length === 1 ? colors[0]! : 'Mixed',
    library: unique(members.map(tag => tag.library.name || libraryKey(tag.library, '').slice(0, -1))).join(', '),
    members, records, availableRecords, owners: unique(members.flatMap(tag => tag.owners)), group: '', columns: [],
    counts: Object.fromEntries(kinds.map(kind => [kind, records[kind].length])) as TagRow['counts'] };
}
export function tagScope(row: TagRow): object {
  return { tag: { name: row.name, names: row.names, color: row.color, library: row.library, counts: row.counts,
    libraries: unique(row.members.map(tag => libraryKey(tag.library, '').slice(0, -1))),
    members: row.members.map(tag => ({ name: tag.name, color: tag.color, library: tag.library })) } };
}

export interface TagProjectionOptions {
  conflate?: TagViewExpression;
  group?: TagViewExpression;
  regex?: TagRegexEvaluator;
  signal?: AbortSignal;
}

/** Conflation and grouping render labels only; original identities and assignments remain explicit. */
export async function projectTags(tags: TagRecord[], templates: Templates, settings: Settings, options: TagProjectionOptions = {}): Promise<TagRow[]> {
  const labels = async (rows: TagRow[], expression?: TagViewExpression): Promise<string[]> => {
    options.signal?.throwIfAborted();
    if (!expression || !tagExpressionActive(expression)) return rows.map(row => row.name);
    if (expression.mode === 'regex') {
      if (!options.regex) throw new Error('Tag regular expressions require a worker evaluator.');
      return options.regex(rows.map(row => row.name), expression);
    }
    const values: string[] = [];
    for (const [index, row] of rows.entries()) {
      options.signal?.throwIfAborted();
      values.push((await templates.renderText(expression.template, tagScope(row), settings)).trim());
      if (index % 100 === 99) await delay(0);
    }
    return values;
  };
  const unions = new Map<string, { name: string; members: TagRecord[] }>();
  const names = settings.tagWorkbenchColumns.map(column => column.name.trim().toLowerCase());
  if (names.some(name => !name) || new Set(names).size !== names.length) throw new Error('Tag column names must be nonempty and unique.');
  const conflated = tagExpressionActive(options.conflate) ? await labels(tags.map(tag => combine([tag], tag.name, tag.id)), options.conflate) : tags.map(tag => tag.name);
  for (const [index, tag] of tags.entries()) {
    options.signal?.throwIfAborted();
    const name = conflated[index]!;
    // Empty expression results stay separate, preventing accidental union of unrelated tags.
    const id = tagExpressionActive(options.conflate) && name ? `union:${JSON.stringify([libraryKey(tag.library, ''), name])}` : tag.id;
    const group = unions.get(id) ?? { name: name || tag.name, members: [] };
    group.members.push(tag); unions.set(id, group);
    if (index % 100 === 99) await delay(0);
  }
  const rows = [...unions].map(([id, entry]) => combine(entry.members, entry.name, id));
  const groups = await labels(rows, options.group);
  for (const [index, row] of rows.entries()) {
    options.signal?.throwIfAborted();
    const scope = tagScope(row);
    row.group = tagExpressionActive(options.group) ? groups[index] || 'Ungrouped' : '';
    row.columns = await Promise.all(settings.tagWorkbenchColumns.map(column => renderTemplateColumn(column, scope, settings, templates)));
    if (index % 100 === 99) await delay(0);
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name) || a.library.localeCompare(b.library));
}
