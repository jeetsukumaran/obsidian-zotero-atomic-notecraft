import { isObject, libraryKey } from '../types';
import { parseRecord } from '../zotero';
import { recordTagNames, type TaggedItem } from './tag-replacement';
import { responseHeader, ZoteroWriteClient, type WriteProgress } from './write-client';

type Library = TaggedItem['zt'];
const READ_BATCH_SIZE = 50;

/** Editor opening reads current selected records and tag names, never every library item. */
export class RecordEditorData {
  constructor(private readonly client: ZoteroWriteClient) {}

  private prefix(library: Library): string {
    return `${this.client.origin}/api/${library.libraryType === 'group' ? 'groups' : 'users'}/${library.libraryID}`;
  }

  private libraries(items: TaggedItem[]): Library[] {
    return [...new Map(items.map(item => [this.prefix(item.zt), item.zt])).values()];
  }

  private async connect(signal: AbortSignal, progress: WriteProgress): Promise<void> {
    progress('Connecting to Zotero…');
    const response = await this.client.read(`${this.client.origin}/api/`, signal, progress, true);
    if (response.status !== 200) throw new Error(`Cannot connect to Zotero (HTTP ${response.status}).`);
  }

  private async records(library: Library, keys: string[], signal: AbortSignal, progress: WriteProgress, version?: string): Promise<TaggedItem[]> {
    if (keys.some(key => !/^[A-Z0-9]{8}$/.test(key))) throw new Error('Invalid Zotero item key.');
    const items: TaggedItem[] = [];
    for (let start = 0; start < keys.length; start += READ_BATCH_SIZE) {
      progress(`Loading items: ${start} of ${keys.length}…`);
      const batch = keys.slice(start, start + READ_BATCH_SIZE);
      // Local API lists are unlimited by default. itemKey restricts this to a small batch.
      const query = new URLSearchParams({ itemKey: batch.join(','), format: 'json' });
      const response = await this.client.read(`${this.prefix(library)}/items?${query}`, signal, progress);
      if (response.status !== 200) throw new Error(`Cannot load Zotero items (HTTP ${response.status}).`);
      const current = responseHeader(response, 'Last-Modified-Version');
      if (version && current && version !== current) throw new Error('Zotero changed while loading. Reopen the editor and try again.');
      version = current;
      const data: unknown = JSON.parse(response.text);
      if (!Array.isArray(data)) throw new Error('Zotero returned an invalid item list.');
      const byKey = new Map(data.map(value => { const record = parseRecord(value); return [record.key, record]; }));
      for (const key of batch) {
        const record = byKey.get(key);
        if (!record || record.data.deleted) throw new Error(`${key} is no longer available. Refresh the workbench.`);
        if (record.library && (record.library.type !== library.libraryType
          || record.library.id !== library.libraryID && !(library.libraryType === 'user' && library.libraryID === 0))) throw new Error('Zotero returned an item from a different library.');
        items.push({ record: { ...record, library: { ...record.library, type: library.libraryType, id: library.libraryID } },
          zt: { libraryType: library.libraryType, libraryID: library.libraryID,
            stableID: libraryKey({ type: library.libraryType, id: library.libraryID }, key) } });
      }
    }
    this.client.checkCancelled(signal);
    return items;
  }

  async open(targets: TaggedItem[], includeTags: boolean, signal: AbortSignal, progress: WriteProgress): Promise<{ selected: TaggedItem[]; names: string[] }> {
    return this.client.exclusive(async () => {
      await this.connect(signal, progress);
      const selected: TaggedItem[] = [], names = new Set<string>();
      for (const library of this.libraries(targets)) {
        const expected = targets.filter(item => this.prefix(item.zt) === this.prefix(library));
        const captured = await this.records(library, [...new Set(expected.map(item => item.record.key))], signal, progress);
        const original = new Map(expected.map(item => [item.record.key, item.record]));
        for (const item of captured) {
          const before = original.get(item.record.key)!;
          if (item.record.data.linkMode === 'embedded_image' || item.record.data.itemType !== before.data.itemType || (item.record.data.parentItem || '') !== (before.data.parentItem || '')) {
            throw new Error(`${item.record.key} moved or changed type. Refresh the workbench.`);
          }
          selected.push(item);
        }
        if (includeTags) {
          progress('Loading tag names…');
          const response = await this.client.read(`${this.prefix(library)}/tags?format=json`, signal, progress);
          if (response.status !== 200) throw new Error(`Cannot load Zotero tags (HTTP ${response.status}).`);
          const tags: unknown = JSON.parse(response.text);
          if (!Array.isArray(tags) || tags.some(tag => !isObject(tag) || typeof tag.tag !== 'string')) throw new Error('Zotero returned an invalid tag list.');
          const total = responseHeader(response, 'Total-Results');
          if (total && Number(total) !== tags.length) throw new Error('Zotero returned an incomplete tag list.');
          for (const tag of tags as unknown[]) {
            if (!isObject(tag) || typeof tag.tag !== 'string') throw new Error('Zotero returned an invalid tag list.');
            names.add(tag.tag);
          }
        }
      }
      this.client.checkCancelled(signal);
      return { selected, names: [...names] };
    });
  }

  /** Load only this tag's native records when a counted rename/delete scope is requested. */
  async tagItems(selected: TaggedItem[], name: string, signal: AbortSignal, progress: WriteProgress): Promise<TaggedItem[]> {
    return this.client.exclusive(async () => {
      await this.connect(signal, progress);
      const items: TaggedItem[] = [];
      for (const library of this.libraries(selected)) {
        progress('Finding items with this tag…');
        const query = new URLSearchParams({ format: 'keys' });
        // The API treats || as OR and cannot escape it; exact-match those rare names after reading.
        if (!name.includes('||') && !name.startsWith('\\-')) query.set('tag', name.startsWith('-') ? `\\${name}` : name);
        const response = await this.client.read(`${this.prefix(library)}/items?${query}`, signal, progress);
        if (response.status !== 200) throw new Error(`Cannot find tagged items (HTTP ${response.status}).`);
        const keys = response.text.trim() ? response.text.trim().split(/\s+/) : [];
        const total = responseHeader(response, 'Total-Results');
        if (new Set(keys).size !== keys.length || total && Number(total) !== keys.length) throw new Error('Zotero returned an incomplete item list.');
        const found = await this.records(library, keys, signal, progress, responseHeader(response, 'Last-Modified-Version'));
        items.push(...found.filter(item => item.record.data.linkMode !== 'embedded_image' && recordTagNames(item.record).includes(name)));
      }
      return items;
    });
  }
}
