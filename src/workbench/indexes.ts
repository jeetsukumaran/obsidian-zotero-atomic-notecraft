import { referenceOwners } from '../reference-records';
import { libraryKey, type Catalog } from '../types';
import { contextID } from './items';
import { buildTagIndex } from './scope';
import { projectReferenceChildren } from './reference-children';
import { buildTagRecords, scopeTagRecords, type TagRecord } from './tags';
import type { WorkbenchSnapshot } from './session';

/** Index lifetime is an immutable session snapshot, never a mutable caller-owned catalog. */
export class WorkbenchIndexes {
  readonly owners;
  readonly items;
  readonly references;
  readonly annotations;
  private tagIndex?: ReturnType<typeof buildTagIndex>;
  private childIndex?: ReturnType<typeof projectReferenceChildren>;
  private readonly assignments = new Map<string, TagRecord[]>();
  constructor(private readonly catalog: Catalog) {
    this.owners = referenceOwners(catalog.items);
    this.items = new Map(catalog.items.map(item => [libraryKey(item.library, item.key), item]));
    this.references = new Map(catalog.references.map(context => [contextID(context), context]));
    this.annotations = new Map(catalog.annotations.map(context => [libraryKey(context.raw.annotation.library, context.raw.annotation.key), context]));
  }
  get tags() { return this.tagIndex ??= buildTagIndex(this.catalog, this.owners); }
  get children() { return this.childIndex ??= projectReferenceChildren(this.catalog, this.owners, this.items); }
  tagRecords(settings: WorkbenchSnapshot['settings'], scope?: ReadonlySet<string>, assignment: 'all' | 'manual' | 'automatic' = 'all'): TagRecord[] {
    let records = this.assignments.get(assignment);
    if (!records) { records = buildTagRecords(this.catalog, settings, undefined, assignment, this.owners); this.assignments.set(assignment, records); }
    return scope ? scopeTagRecords(records, scope, this.owners) : records;
  }
}
const indexes = new WeakMap<WorkbenchSnapshot, WorkbenchIndexes>();
export function workbenchIndexes(snapshot: WorkbenchSnapshot): WorkbenchIndexes {
  let index = indexes.get(snapshot);
  if (!index) { index = new WorkbenchIndexes(snapshot.catalog); indexes.set(snapshot, index); }
  return index;
}
