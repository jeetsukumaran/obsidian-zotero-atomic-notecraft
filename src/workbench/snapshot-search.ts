import { SearchEngine, type QueryCatalog } from './search-engine';
import { workbenchIndexes } from './indexes';
import { queryGraphFields } from './query-data';
import { libraryKey, type QueryContent } from '../types';
import type { WorkbenchSnapshot } from './session';

class SnapshotSearch {
  readonly engine;
  readonly annotated;
  readonly fields;
  private loading?: Promise<QueryContent[] | undefined>;
  constructor(private readonly snapshot: WorkbenchSnapshot) {
    const { catalog, references } = snapshot;
    this.fields = queryGraphFields(catalog);
    const index = workbenchIndexes(snapshot);
    this.annotated = new Set(catalog.annotations.map(context => index.owners.get(libraryKey(context.raw.annotation.library, context.raw.annotation.key)) ?? ''));
    this.engine = new SearchEngine(references, undefined, () => {
      const plainText = (html: string): string => new DOMParser().parseFromString(html.replace(/<br\s*\/?\s*>|<\/(p|div|li|h[1-6])>/gi, ' '), 'text/html').body.textContent ?? '';
      const data: QueryCatalog = { items: catalog.items.map(item => typeof item.data.note === 'string' && item.data.note ? { ...item, data: { ...item.data, note: plainText(item.data.note) } } : item),
        collections: catalog.collections, queryFields: catalog.queryFields, queryFieldsByType: catalog.queryFieldsByType, queryFieldMappings: catalog.queryFieldMappings };
      return data;
    });
  }
  content = (): Promise<QueryContent[] | undefined> => {
    this.loading ??= (this.snapshot.source.queryContent?.(this.snapshot.catalog.items.filter(item => item.data.itemType === 'attachment' && item.data.linkMode !== 'embedded_image' && workbenchIndexes(this.snapshot).owners.has(libraryKey(item.library, item.key)))) ?? Promise.resolve(undefined))
      .catch(error => { this.loading = undefined; throw error; });
    return this.loading;
  };
}
const searches = new WeakMap<WorkbenchSnapshot, SnapshotSearch>();
export function snapshotSearch(snapshot: WorkbenchSnapshot): SnapshotSearch {
  let search = searches.get(snapshot);
  if (!search) { search = new SnapshotSearch(snapshot); searches.set(snapshot, search); }
  return search;
}
