import { setTimeout as delay } from 'node:timers/promises';
import { scalarText } from '../scalar-text';
import { Templates } from '../templates';
import { isObject, libraryKey, type Catalog, type Settings, type ZoteroRecord } from '../types';
import { projectReferences, type SearchReference } from './reference-search';
import { columnText, renderTemplateColumn, type ColumnValue } from './columns';

export interface WorkbenchRow {
  queryRecordID?: string;
  id: string;
  /** Original instants for chronological sorting, including repeated local times at DST changes. */
  dateAdded?: string;
  dateModified?: string;
  library: string;
  group: string;
  groupLabel: string;
  columns: ColumnValue[];
  fields: Record<string, string>;
  reference: SearchReference;
  itemSearch: Record<string, string>;
  itemSearchDocuments?: Record<string, string>[];
  annotationCount?: number;
  customSearch: Record<string, string>;
  /** Raw metadata lets the search worker resolve citation fields only when queried. */
  citationSource?: ZoteroRecord;
  searchCitationFields?: boolean;
  collections: string[];
}

/** The query surface uses readable values, independently of Liquid's structured values. */
export function flattenFields(value: unknown, prefix = '', output: Record<string, string> = Object.create(null) as Record<string, string>): Record<string, string> {
  if (value == null) return output;
  if (isObject(value) && typeof value.string === 'string') output[prefix] = value.string;
  else if (Array.isArray(value)) output[prefix] = value.map(item => typeof item === 'object' ? JSON.stringify(item) : String(item)).join(', ');
  else if (isObject(value)) {
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      if (!descriptor.enumerable) continue;
      const path = prefix ? `${prefix}.${key}` : key;
      if (descriptor.get) Object.defineProperty(output, path, { enumerable: true, get: () => scalarText(value[key] ?? '') });
      else flattenFields(descriptor.value, path, output);
    }
  } else output[prefix] = scalarText(value);
  return output;
}

/** Retain deferred fields when including reference values in custom searches. */
function withReferenceFields(custom: Record<string, string>, fields: Record<string, string>, include: boolean): Record<string, string> {
  if (include) for (const key of Object.keys(fields)) {
    if (key.startsWith('reference.')) Object.defineProperty(custom, key, Object.getOwnPropertyDescriptor(fields, key)!);
  }
  return custom;
}

export async function projectAnnotationCatalog(catalog: Catalog, settings: Settings, templates: Templates, searchReferences = projectReferences(catalog)): Promise<WorkbenchRow[]> {
  for (const fields of [settings.annotationWorkbenchColumns, settings.annotationWorkbenchSearchFields]) {
    const names = fields.map(field => field.name.trim().toLowerCase());
    if (names.some(name => !name) || new Set(names).size !== names.length) throw new Error('Workbench field names must be nonempty and unique within each list.');
  }
  const rows: WorkbenchRow[] = [];
  const references = new Map(searchReferences.map(reference => [reference.id, reference]));
  catalog.annotations = await templates.prepareAll(catalog.annotations, settings);
  for (const context of catalog.annotations) {
    const columns = await Promise.all(settings.annotationWorkbenchColumns.map(async field =>
      field.content === 'image' || field.content === 'has-image' ? context.annotation.hasImage ? 'Y' : 'N'
        : field.content === 'highlight-or-image' ? context.annotation.hasImage ? '' : context.annotation.highlight
        : renderTemplateColumn(field, context, settings, templates)));
    const hidden = await Promise.all(settings.annotationWorkbenchSearchFields.map(field => templates.renderText(field.template, context, settings)));
    const fields = flattenFields({ annotation: context.annotation, reference: context.reference, attachment: context.attachment, zt: context.zt });
    const reference = references.get(libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.referenceKey || context.zt.attachmentKey));
    if (!reference) throw new Error(`Annotation ${context.zt.itemKey}: searchable reference is unavailable. Refresh the catalog.`);
    settings.annotationWorkbenchColumns.forEach((field, i) => { fields[`column.${field.name}`] = columnText(columns[i]!); });
    settings.annotationWorkbenchSearchFields.forEach((field, i) => { fields[`search.${field.name}`] = hidden[i]!; });
    const customSearch = withReferenceFields(Object.fromEntries<string>([
      ...(settings.annotationWorkbenchSearchColumns ? settings.annotationWorkbenchColumns.flatMap((field, i) => field.content === 'image' ? [] : [[`Column ${field.name}`, columnText(columns[i]!)] as const]) : []),
      ...settings.annotationWorkbenchSearchFields.map((field, i) => [`Custom ${field.name}`, hidden[i]!] as const),
    ]), fields, settings.annotationWorkbenchSearchReference);
    rows.push({
      id: context.zt.stableID, queryRecordID: libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.itemKey),
      dateAdded: scalarText(context.raw.annotation.data.dateAdded ?? ''), dateModified: scalarText(context.raw.annotation.data.dateModified ?? ''),
      library: libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, ''),
      group: `${context.zt.libraryIdentity}:${context.zt.referenceKey || context.zt.attachmentKey}`,
      groupLabel: scalarText(context.reference.citationKey || context.reference.title || context.attachment.title || context.zt.attachmentKey),
      columns, fields,
      customSearch,
      citationSource: context.raw.reference, searchCitationFields: settings.annotationWorkbenchSearchReference,
      itemSearch: { 'Annotation highlight': context.annotation.highlight, 'Annotation comment': context.annotation.comment },
      reference, collections: reference.collections,
    });
    // Large catalogs must yield to Obsidian while projecting Liquid fields.
    if (rows.length % 100 === 0) await delay(0);
  }
  return rows;
}

export type FlagVisibility = 'all' | 'flagged' | 'unflagged';

export function flagVisibility(value: unknown): FlagVisibility {
  return value === 'flagged' || value === 'unflagged' ? value : 'all';
}

export type ActionTarget = 'all-filtered' | 'mouse-selected' | 'flagged' | 'unflagged';
export const DEFAULT_ACTION_TARGET: ActionTarget = 'all-filtered';

/** Flags persist independently of mouse selection; a child pool can never expand. */
export class WorkbenchFlags {
  readonly flaggedIDs = new Set<string>();
  readonly pool?: ReadonlySet<string>;
  constructor(pool?: Iterable<string>) { this.pool = pool === undefined ? undefined : new Set(pool); }
  contains(id: string): boolean { return !this.pool || this.pool.has(id); }
  flagged(id: string): boolean { return this.contains(id) && this.flaggedIDs.has(id); }
  flag(ids: Iterable<string>, flagged: boolean): void {
    for (const id of ids) if (this.contains(id)) { if (flagged) this.flaggedIDs.add(id); else this.flaggedIDs.delete(id); }
  }
  visible(matches: Iterable<string>, visibility: FlagVisibility): string[] {
    return [...matches].filter(id => this.contains(id) && (visibility === 'all' || this.flagged(id) === (visibility === 'flagged')));
  }
  targets<T>(matches: Iterable<string>, contexts: ReadonlyMap<string, T>, target: ActionTarget = DEFAULT_ACTION_TARGET, mouseSelected: ReadonlySet<string> = new Set()): T[] {
    return [...matches].filter(id => this.contains(id) && (target === 'all-filtered' || (target === 'mouse-selected' ? mouseSelected.has(id) : this.flagged(id) === (target === 'flagged'))))
      .flatMap(id => { const context = contexts.get(id); return context ? [context] : []; });
  }
}

/** Reference rows never depend on an annotation being present. */
export async function projectReferenceCatalog(catalog: Catalog, settings: Settings, templates: Templates, searchReferences = projectReferences(catalog)): Promise<WorkbenchRow[]> {
  const columns = settings.referenceWorkbenchColumns, hidden = settings.referenceWorkbenchSearchFields;
  for (const fields of [columns, hidden]) {
    const names = fields.map(field => field.name.trim().toLowerCase());
    if (names.some(name => !name) || new Set(names).size !== names.length) throw new Error('Reference workbench field names must be nonempty and unique within each list.');
  }
  const searchable = new Map(searchReferences.map(reference => [reference.id, reference]));
  const annotations = new Map<string, Record<string, string>[]>();
  for (const context of catalog.annotations) {
    const id = libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.referenceKey);
    const documents = annotations.get(id) ?? [];
    documents.push({ 'Annotation highlight': context.annotation.highlight, 'Annotation comment': context.annotation.comment });
    annotations.set(id, documents);
  }
  const rows: WorkbenchRow[] = [];
  for (const context of catalog.references) {
    const id = libraryKey({ type: context.zt.libraryType, id: context.zt.libraryID }, context.zt.referenceKey);
    const reference = searchable.get(id);
    if (!reference) throw new Error(`Reference ${id} is unavailable in search. Refresh the catalog.`);
    const displayed = await Promise.all(columns.map(field => renderTemplateColumn(field, context, settings, templates)));
    const additional = await Promise.all(hidden.map(field => templates.renderText(field.template, context, settings)));
    const fields = flattenFields({ reference: context.reference, zt: context.zt });
    columns.forEach((field, index) => { fields[`column.${field.name}`] = columnText(displayed[index]!); });
    hidden.forEach((field, index) => { fields[`search.${field.name}`] = additional[index]!; });
    const documents = annotations.get(id) ?? [];
    rows.push({ id, library: reference.library, group: id,
      dateAdded: scalarText(context.raw.reference.data.dateAdded ?? ''), dateModified: scalarText(context.raw.reference.data.dateModified ?? ''),
      groupLabel: scalarText(context.reference.title || context.reference.citationKey || context.zt.referenceKey),
      columns: displayed, fields, reference, collections: reference.collections, itemSearch: {},
      itemSearchDocuments: documents, annotationCount: documents.length,
      citationSource: context.raw.reference, searchCitationFields: settings.referenceWorkbenchSearchReference,
      customSearch: withReferenceFields(Object.fromEntries<string>([
        ...(settings.referenceWorkbenchSearchColumns ? columns.map((field, index) => [`Column ${field.name}`, columnText(displayed[index]!)] as const) : []),
        ...hidden.map((field, index) => [`Custom ${field.name}`, additional[index]!] as const),
      ]), fields, settings.referenceWorkbenchSearchReference),
    });
    if (rows.length % 100 === 0) await delay(0);
  }
  return rows;
}

export const TARGET_LABELS: Record<ActionTarget, string> = { 'all-filtered': 'All filtered', 'mouse-selected': 'Mouse-selected', flagged: 'Flagged', unflagged: 'Unflagged' };
