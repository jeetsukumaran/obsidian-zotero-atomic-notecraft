import { scalarText } from './scalar-text';
import { matchText, parseSearch } from './workbench/text-search';
import { isObject, libraryKey, type AnnotationContext, type ZoteroRecord } from './types';

export type SelectionScope = 'annotation' | 'reference' | 'collection';
export type MatchMode = 'fuzzy' | 'regexp';

export function fieldValue(record: unknown, field: string): unknown {
  if (!field) return record;
  return field.split('.').reduce<unknown>((value, segment) => {
    if (Array.isArray(value)) {
      if (/^\d+$/.test(segment)) return value[Number(segment)];
      return value.map(item => isObject(item) && Object.hasOwn(item, segment) ? item[segment] : undefined);
    }
    return isObject(value) && Object.hasOwn(value, segment) ? value[segment] : undefined;
  }, record);
}

export function searchableValues(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.flatMap(searchableValues);
  if (isObject(value)) return Object.values(value).flatMap(searchableValues);
  return [scalarText(value)];
}

export function matcher(query: string, mode: MatchMode, field = ''): (record: unknown) => boolean {
  if (!query.trim()) return () => true;
  if (mode === 'regexp') {
    let regexp: RegExp;
    try { regexp = new RegExp(query, 'iu'); }
    catch (error) { throw new Error(`Invalid regular expression: ${error instanceof Error ? error.message : String(error)}`); }
    return record => searchableValues(fieldValue(record, field)).some(value => regexp.test(value));
  }
  const terms = parseSearch(query);
  return record => matchText(Object.fromEntries(searchableValues(fieldValue(record, field)).map((value, index) => [String(index), value])), terms, true) !== undefined;
}

export function collectionClosure(selected: Set<string>, collections: ZoteroRecord[]): Set<string> {
  const result = new Set(selected);
  let previousSize = -1;
  while (previousSize !== result.size) {
    previousSize = result.size;
    for (const collection of collections) if (result.has(libraryKey(collection.library, scalarText(collection.data.parentCollection)))) result.add(libraryKey(collection.library, collection.key));
  }
  return result;
}

export function selectAnnotations(annotations: AnnotationContext[], scope: SelectionScope, selected: Set<string>, collections: ZoteroRecord[], descendants: boolean): AnnotationContext[] {
  const collectionKeys = scope === 'collection' && descendants ? collectionClosure(selected, collections) : selected;
  return annotations.filter(context => scope === 'annotation' ? selected.has(context.zt.stableID)
    : scope === 'reference' ? selected.has(libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.referenceKey))
    : context.collections.some(collection => collectionKeys.has(libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, scalarText(collection.key)))));
}

export interface SelectionRow { key: string; label: string; detail: string; fields: unknown; }

export function selectionRows(annotations: AnnotationContext[], collections: ZoteroRecord[], scope: SelectionScope): SelectionRow[] {
  if (scope === 'collection') return collections.map(record => ({ key: libraryKey(record.library, record.key), label: scalarText(record.data.name ?? record.key), detail: `${record.library?.name || record.library?.type || 'Library'} · Collection ${record.key}`, fields: { ...record.data, key: record.key, library: record.library, meta: record.meta } }));
  if (scope === 'annotation') return annotations.map(context => ({
    key: context.zt.stableID, label: context.annotation.heading,
    detail: `${context.reference.citationKey ?? context.zt.attachmentKey} · p. ${scalarText(context.annotation.annotationPageLabel ?? '—')} · ${context.zt.itemKey}`,
    fields: { ...context.annotation, zt: context.zt, library: context.zt.library, meta: context.raw.annotation.meta },
  }));
  const rows = new Map<string, SelectionRow>();
  for (const context of annotations.filter(context => context.zt.referenceKey)) rows.set(libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.referenceKey), {
    key: libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.referenceKey), label: scalarText(context.reference.title ?? context.zt.referenceKey),
    detail: `${scalarText(context.zt.library.name || context.zt.libraryType)} · ${context.reference.citationKey ?? context.zt.attachmentKey} · ${context.reference.creators?.string ?? ''} · ${context.reference.date?.year ?? ''}`,
    fields: { ...context.reference, library: context.zt.library, meta: context.raw.reference?.meta },
  });
  return [...rows.values()];
}

export function availableFields(rows: SelectionRow[]): string[] {
  const fields = new Set<string>();
  const visit = (value: unknown, prefix: string): void => {
    if (!isObject(value)) return;
    for (const [key, child] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${key}` : key;
      fields.add(path);
      if (Array.isArray(child)) for (const item of child) visit(item, path);
      else visit(child, path);
    }
  };
  for (const row of rows) visit(row.fields, '');
  return [...fields].sort();
}
