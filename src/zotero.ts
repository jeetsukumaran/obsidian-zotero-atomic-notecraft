import timers from 'node:timers';
import { scalarText } from './scalar-text';
import { parseTagColors } from './tag-colors';
import { buildCatalog } from './catalog';
import { errorMessage, isObject, type Catalog, type Settings, type ZoteroRecord, type QueryContent } from './types';

export interface HttpResponse { status: number; text: string; headers: Record<string, string>; }
export interface HttpOptions { method: string; body?: string; headers?: Record<string, string>; }
export type HttpRequest = (url: string, options?: HttpOptions) => Promise<HttpResponse>;

export function localEndpoint(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash || !['', '/', '/api', '/api/'].includes(url.pathname)) {
    throw new Error('Zotero URL must be a local HTTP address, such as http://127.0.0.1:23119.');
  }
  return url.origin;
}

export function parseRecord(value: unknown): ZoteroRecord {
  if (!isObject(value) || typeof value.key !== 'string' || !/^[A-Z0-9]{8}$/.test(value.key) || !isObject(value.data) || typeof value.version !== 'number') {
    throw new Error('Zotero returned an invalid item or collection record.');
  }
  if (value.library !== undefined && (!isObject(value.library) || !['user', 'group'].includes(String(value.library.type)) || typeof value.library.id !== 'number')) {
    throw new Error('Zotero returned an invalid library record.');
  }
  return value as unknown as ZoteroRecord;
}

export class ZoteroClient {
  readonly origin: string;
  readonly prefix: string;

  constructor(private readonly settings: Settings, private readonly request: HttpRequest, readonly dataDirectory?: string) {
    this.origin = localEndpoint(settings.endpoint);
    if (!/^\d+$/.test(settings.libraryID) || (settings.libraryType === 'group' && Number(settings.libraryID) === 0)) {
      throw new Error('Enter a numeric Zotero library ID. Personal libraries may use 0; groups need their group ID.');
    }
    this.prefix = `${this.origin}/api/${settings.libraryType === 'user' ? 'users' : 'groups'}/${settings.libraryID}`;
  }

  private async send(url: string, options?: HttpOptions, allowMissing = false): Promise<HttpResponse> {
    let timer: ReturnType<typeof timers.setTimeout> | undefined;
    try {
      const response = await Promise.race([
        this.request(url, options),
        new Promise<never>((_, reject) => { timer = timers.setTimeout(() => reject(new Error('Zotero did not respond within 30 seconds.')), 30_000); }),
      ]);
      if (!(allowMissing && response.status === 404) && (response.status < 200 || response.status >= 300)) {
        throw new Error(`Zotero returned HTTP ${response.status}. Open Zotero and enable “Allow other applications on this computer to communicate with Zotero” in Settings → Advanced.`);
      }
      return response;
    } catch (error) {
      throw new Error(`Cannot read Zotero: ${errorMessage(error)}`);
    } finally {
      timers.clearTimeout(timer);
    }
  }

  private async list(resource: 'items' | 'collections', search?: { text: string; mode: string }): Promise<ZoteroRecord[]> {
    const records: ZoteroRecord[] = [];
    const seen = new Set<string>();
    let version: string | undefined;
    for (let start = 0; ; start += 100) {
      const parameters = new URLSearchParams({ format: 'json', limit: '100', start: String(start), sort: 'dateAdded', direction: 'asc' });
      if (search) { parameters.set('q', search.text); parameters.set('qmode', search.mode); }
      const response = await this.send(`${this.prefix}/${resource}?${parameters}`);
      const currentVersion = Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'last-modified-version')?.[1];
      if (version && currentVersion && version !== currentVersion) throw new Error('Zotero changed during loading. Run the command again for a consistent selection.');
      version = currentVersion;
      const payload: unknown = JSON.parse(response.text);
      if (!Array.isArray(payload)) throw new Error('Zotero did not return an array of records.');
      for (const value of payload) {
        const record = parseRecord(value);
        if (seen.has(record.key)) throw new Error('Zotero returned duplicate records during pagination. Run the command again.');
        seen.add(record.key);
        records.push(record);
      }
      if (payload.length < 100) return records;
    }
  }

  searchItems(text: string, mode: 'titleCreatorYear' | 'fields' | 'everything'): Promise<ZoteroRecord[]> {
    return this.list('items', { text, mode });
  }

  async loadCatalog(): Promise<Catalog> {
    const [items, collections] = await Promise.all([this.list('items'), this.list('collections')]);
    const queryFields = new Set<string>();
    const queryFieldsByType: Record<string, string[]> = {};
    const queryFieldMappings: Record<string, Record<string, string>> = {};
    const regularItems = items.filter(item => !['annotation', 'attachment', 'note'].includes(scalarText(item.data.itemType)));
    {
      const schema: unknown = JSON.parse((await this.send(`${this.origin}/api/schema`)).text);
      if (!isObject(schema) || !Array.isArray(schema.itemTypes)) throw new Error('Zotero returned an invalid item-type schema.');
      const primaryRoles = new Map<string, string | null>();
      for (const type of schema.itemTypes) {
        if (isObject(type) && typeof type.itemType === 'string' && Array.isArray(type.fields)) {
          queryFieldsByType[type.itemType] = []; queryFieldMappings[type.itemType] = {};
          for (const field of type.fields) if (isObject(field) && typeof field.field === 'string') {
            queryFields.add(field.field); queryFieldsByType[type.itemType]!.push(field.field);
            if (typeof field.baseField === 'string') { queryFields.add(field.baseField); queryFieldMappings[type.itemType]![field.field] = field.baseField; }
          }
        }
        if (!isObject(type) || typeof type.itemType !== 'string' || !Array.isArray(type.creatorTypes)) continue;
        for (const role of type.creatorTypes) if (isObject(role) && typeof role.creatorType === 'string') queryFields.add(role.creatorType);
        const primary: unknown = type.creatorTypes.find((creator: unknown) => isObject(creator) && creator.primary === true);
        primaryRoles.set(type.itemType, isObject(primary) && typeof primary.creatorType === 'string' ? primary.creatorType : null);
      }
      for (const item of regularItems) item.primaryCreatorType = primaryRoles.get(scalarText(item.data.itemType)) ?? null;
    }
    const warnings: string[] = [];
    if (this.settings.betterBibtex) {
      try { await this.addCitationKeys(items); }
      catch (error) { warnings.push(`Better BibTeX: ${errorMessage(error)} Citation Key fields in Extra and filename fallbacks remain available.`); }
    }
    const catalog = buildCatalog(items, collections, this.settings);
    catalog.queryFields = [...queryFields];
    catalog.queryFieldsByType = queryFieldsByType; catalog.queryFieldMappings = queryFieldMappings;
    catalog.warnings.unshift(...warnings);
    return catalog;
  }

  async loadTagLibraries(): Promise<import('./types').TagLibrary[]> {
    const response = await this.send(`${this.prefix}/settings/tagColors`, undefined, true);
    const library = { type: this.settings.libraryType, id: Number(this.settings.libraryID) };
    if (response.status === 404) return [{ library, ...(Object.keys(response.headers).some(key => key.toLowerCase() === 'zotero-server-id') ? { colors: [] } : {}) }];
    const data: unknown = JSON.parse(response.text);
    if (!isObject(data)) throw new Error('Zotero returned invalid tag color settings.');
    return [{ library, colors: parseTagColors(data.value) }];
  }

  private async addCitationKeys(items: ZoteroRecord[]): Promise<void> {
    if (this.settings.libraryType === 'group' && !/^\d+$/.test(this.settings.betterBibtexLibraryID)) {
      throw new Error('Set the group’s local Better BibTeX library ID to retrieve citation keys.');
    }
    const parents = items.filter(item => !['annotation', 'attachment', 'note'].includes(scalarText(item.data.itemType)));
    for (let start = 0; start < parents.length; start += 100) {
      const batch = parents.slice(start, start + 100);
      const keys = batch.map(item => this.settings.betterBibtexLibraryID ? `${this.settings.betterBibtexLibraryID}:${item.key}` : item.key);
      const response = await this.send(`${this.origin}/better-bibtex/json-rpc`, {
        method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'item.citationkey', params: [keys] }),
      });
      const payload: unknown = JSON.parse(response.text);
      if (!isObject(payload) || payload.error || !isObject(payload.result)) throw new Error('Citation key lookup failed. Check that Better BibTeX is installed and enabled.');
      for (const item of batch) {
        const matches = Object.entries(payload.result).filter(([key, value]) => (key === item.key || key.endsWith(`:${item.key}`)) && typeof value === 'string');
        if (matches.length === 1) item.citationKey = matches[0]![1] as string;
      }
    }
  }

  async queryContent(items: ZoteroRecord[]): Promise<QueryContent[]> {
    const results: QueryContent[] = [];
    for (const item of items) {
      if (!/^[A-Z0-9]{8}$/.test(item.key)) throw new Error('Invalid attachment key.');
      const library = item.library;
      const prefix = library ? `${this.origin}/api/${library.type === 'group' ? 'groups' : 'users'}/${library.id}` : this.prefix;
      const response = await this.send(`${prefix}/items/${item.key}/fulltext`, undefined, true);
      if (response.status === 404) { results.push({ item, indexState: 'unavailable' }); continue; }
      const data: unknown = JSON.parse(response.text);
      if (!isObject(data) || typeof data.content !== 'string') throw new Error('Zotero returned invalid attachment full text.');
      const partial = Number(data.totalPages) > Number(data.indexedPages) || Number(data.totalChars) > Number(data.indexedChars);
      results.push({ item, content: data.content, indexState: partial ? 'partial' : 'indexed' });
    }
    return results;
  }

  async attachmentFileURL(item: ZoteroRecord): Promise<string> {
    const key = item.key;
    if (item.data.itemType !== 'attachment' || !/^[A-Z0-9]{8}$/.test(key)) throw new Error('Invalid attachment key.');
    const prefix = item.library ? `${this.origin}/api/${item.library.type === 'group' ? 'groups' : 'users'}/${item.library.id}` : this.prefix;
    return (await this.send(`${prefix}/items/${key}/file/view/url`)).text.trim();
  }
}
