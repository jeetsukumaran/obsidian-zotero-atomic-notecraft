import { hasActiveGlobalFilters } from '../filters';
import { referenceOwners } from '../reference-records';
import { libraryKey, stringValue, type Catalog, type Settings, type ZoteroRecord } from '../types';
import { ZoteroClient, type HttpRequest } from '../zotero';
import type { ReferenceMode } from './reference-search';

function recordID(item: ZoteroRecord): string { return libraryKey(item.library, item.key); }

/** Use Zotero's own quick search, then map its item keys into the loaded catalog. */
export async function searchRunningZotero(catalog: Catalog, settings: Settings, http: HttpRequest, text: string, mode: ReferenceMode, library?: string): Promise<string[]> {
  if (hasActiveGlobalFilters(settings.globalFilters)) throw new Error('Running Zotero search can match excluded content. Use Library snapshot or Query filters while global filter rules are enabled.');
  const libraries = new Map(catalog.items.filter(item => item.library && (!library || libraryKey(item.library, '') === library)).map(item => [libraryKey(item.library, ''), item.library!]));
  const owners = referenceOwners(catalog.items);
  const loaded = new Map(catalog.items.map(item => [recordID(item), item]));
  const results = await Promise.all([...libraries.values()].map(async selected => {
    const client = new ZoteroClient({ ...settings, libraryType: selected.type, libraryID: String(selected.id) }, http);
    const items = await client.searchItems(text, mode);
    return items.flatMap(item => {
      if (item.library && libraryKey(item.library, '') !== libraryKey(selected, '')) throw new Error('Zotero search returned a different library. Refresh the connection before continuing.');
      const id = libraryKey(selected, item.key);
      const previous = loaded.get(id);
      // Local API clientVersion and SQLite sync version are different domains.
      // Database snapshots use modification times and parent identity instead.
      const modified = (record: ZoteroRecord): number => Date.parse(stringValue(record.data.dateModified));
      const changed = previous && (previous.local
        ? Number.isFinite(modified(previous)) && Number.isFinite(modified(item)) && modified(previous) !== modified(item)
        : previous.version !== item.version);
      if (!previous || changed || previous.data.itemType !== item.data.itemType
        || stringValue(previous.data.parentItem) !== stringValue(item.data.parentItem)
        || !!previous.data.deleted !== !!item.data.deleted) throw new Error('Zotero search found changed items. Refresh the workbench and search again.');
      const owner = owners.get(id);
      return owner ? [owner] : [];
    });
  }));
  return [...new Set(results.flat())];
}
