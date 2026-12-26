import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { parseNote } from '../src/note';
import { stringify } from 'yaml';
import type { Settings, VaultStore, ZoteroRecord } from '../src/types';

export class MemoryVault implements VaultStore {
  readonly files = new Map<string, string | Uint8Array>();
  writes = 0;
  exists(path: string): boolean { return this.files.has(path); }
  async read(path: string): Promise<string> {
    const value = this.files.get(path);
    if (typeof value !== 'string') throw new Error(`Missing text: ${path}`);
    return value;
  }
  async readBinary(path: string): Promise<Uint8Array> {
    const value = this.files.get(path);
    if (value === undefined) throw new Error(`Missing bytes: ${path}`);
    return typeof value === 'string' ? new TextEncoder().encode(value) : value;
  }
  async create(path: string, text: string): Promise<void> {
    if (this.exists(path)) throw new Error(`Already exists: ${path}`);
    this.files.set(path, text); this.writes++;
  }
  async createBinary(path: string, bytes: Uint8Array): Promise<void> {
    if (this.exists(path)) throw new Error(`Already exists: ${path}`);
    this.files.set(path, bytes); this.writes++;
  }
  async writeBinary(path: string, bytes: Uint8Array): Promise<void> {
    if (!this.exists(path)) throw new Error(`Missing bytes: ${path}`);
    this.files.set(path, bytes); this.writes++;
  }
  async process(path: string, update: (text: string) => string): Promise<void> {
    this.files.set(path, update(await this.read(path))); this.writes++;
  }
  async processFrontMatter(path: string, update: (properties: Record<string, unknown>) => void): Promise<void> {
    const { document, body, hasFrontmatter } = parseNote(await this.read(path));
    const properties = (document.toJS({ maxAliasCount: 50 }) ?? {}) as Record<string, unknown>;
    update(properties);
    this.files.set(path, `---\n${stringify(properties)}---\n${hasFrontmatter ? body : `\n${body}`}`); this.writes++;
  }
}

export function fixture(settings: Settings = defaultSettings()) {
  const library = { type: 'user' as const, id: 12345, name: 'My library' };
  const records: ZoteroRecord[] = [
    { key: 'PARENT01', version: 1, library, primaryCreatorType: 'author', data: { key: 'PARENT01', itemType: 'journalArticle', title: 'The evolution of island diversity', date: '2024-05-01', creators: [{ creatorType: 'author', firstName: 'Ada', lastName: 'Lovelace' }], extra: 'Citation Key: lovelace2024', tags: [{ tag: 'islands' }, { tag: 'evolution' }], collections: ['COLLECT2'] } },
    { key: 'ATTACH01', version: 1, library, data: { key: 'ATTACH01', itemType: 'attachment', parentItem: 'PARENT01', title: 'Article PDF', contentType: 'application/pdf' } },
    { key: 'ANNOT001', version: 1, library, data: { key: 'ANNOT001', itemType: 'annotation', parentItem: 'ATTACH01', annotationType: 'highlight', annotationText: 'Diversity depends on isolation.\nColonization provides a second influence.', annotationComment: 'Connect this to dispersal models.', annotationPageLabel: '12', annotationSortIndex: '00012|000001', annotationColor: '#ffd400', annotationPosition: '{"pageIndex":11}', tags: [{ tag: 'theory' }] } },
    { key: 'ANNOT002', version: 1, library, data: { key: 'ANNOT002', itemType: 'annotation', parentItem: 'ATTACH01', annotationType: 'image', annotationComment: 'Species richness across islands', annotationPageLabel: '14', annotationSortIndex: '00014|000001', annotationPosition: '{"pageIndex":13}' } },
  ];
  const collections: ZoteroRecord[] = [
    { key: 'COLLECT1', version: 1, library, data: { key: 'COLLECT1', name: 'Ecology', parentCollection: false } },
    { key: 'COLLECT2', version: 1, library, data: { key: 'COLLECT2', name: 'Island biogeography', parentCollection: 'COLLECT1' } },
  ];
  return { records, collections, catalog: buildCatalog(records, collections, settings) };
}

export const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'));

export const schema = { itemTypes: [
  { itemType: 'journalArticle', fields: ['title', 'abstractNote', 'publicationTitle', 'date', 'url', 'extra'].map(field => ({ field })), creatorTypes: [{ creatorType: 'author', primary: true }, { creatorType: 'editor' }] },
  { itemType: 'book', fields: ['title', 'date', 'url', 'extra'].map(field => ({ field })), creatorTypes: [{ creatorType: 'author', primary: true }] },
  { itemType: 'film', creatorTypes: [{ creatorType: 'director', primary: true }, { creatorType: 'producer' }] },
] };
