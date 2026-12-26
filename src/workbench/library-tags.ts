import { scalarText } from '../scalar-text';
import { parseTagColors } from '../tag-colors';
import { errorMessage, isObject, libraryKey, type TagColor, type ZoteroRecord } from '../types';
import { parseRecord, type HttpOptions, type HttpResponse } from '../zotero';
import { executeWriteBatches, itemBatches, type WriteBatch } from './write-batches';
import { recordTagNames, replaceRecordTags } from './tag-replacement';
import { tagID, type TagIdentity } from './tags';
import { responseHeader, WriteCancelled, ZoteroWriteClient, type WriteProgress } from './write-client';

export interface LibraryTagChange { tag: TagIdentity; kind: 'rename' | 'delete' | 'color'; name?: string; color?: string | null; }
export interface TagColorChoice { name: string; candidates: string[]; color?: string | null; }
export interface LibraryTagPlan {
  library: TagIdentity['library']; version?: string;
  changes: LibraryTagChange[];
  colors?: { version: number; before: TagColor[]; choices: TagColorChoice[] };
  items: { record: ZoteroRecord; tags: unknown[] }[];
}
export interface LibraryTagReview { server: string; libraries: LibraryTagPlan[]; }
export interface LibraryTagResult { library: string; item: string; status: 'changed' | 'unchanged' | 'failed' | 'unknown' | 'not-attempted'; detail: string; }

/** A choice is needed only when distinct colors converge on the same name in one library. */
export function changedLibraryColors(colors: TagColor[], changes: LibraryTagChange[]): TagColorChoice[] {
  const byName = new Map(changes.map(change => [change.tag.name, change]));
  const candidates = new Map<string, Set<string>>();
  for (const original of colors) {
    const change = byName.get(original.name);
    if (change?.kind === 'delete' || change?.kind === 'color' && !change.color) continue;
    const name = change?.kind === 'rename' ? change.name! : original.name;
    const entries = candidates.get(name) ?? new Set<string>();
    entries.add(change?.kind === 'color' ? change.color! : original.color);
    candidates.set(name, entries);
  }
  for (const change of changes) if (change.kind === 'color' && change.color && !candidates.has(change.tag.name)) {
    candidates.set(change.tag.name, new Set([change.color]));
  }
  if (candidates.size > 9) throw new Error('Zotero supports nine colored tags per library. Clear a color before assigning another.');
  return [...candidates].map(([name, values]) => {
    const candidates = [...values];
    return { name, candidates, color: candidates.length === 1 ? candidates[0] : undefined };
  });
}

export function resolvedTagColors(choices: TagColorChoice[]): TagColor[] {
  return choices.flatMap(choice => {
    if (choice.color === undefined) throw new Error(`Choose a color for “${choice.name}” in the preview.`);
    if (choice.color === null) return [];
    if (!choice.candidates.includes(choice.color)) throw new Error('Invalid tag color choice.');
    return [{ name: choice.name, color: choice.color }];
  });
}

/** The local API returns every match when limit is omitted. Batch OR terms to keep URLs bounded. */
function tagQueries(names: string[]): URLSearchParams[] {
  const queries: URLSearchParams[] = [];
  let batch: string[] = [];
  const flush = (): void => {
    if (!batch.length) return;
    let tag = batch.join(' || ');
    if (tag.startsWith('-')) tag = `\\${tag}`;
    queries.push(new URLSearchParams({ tag })); batch = [];
  };
  const special = new Set<string>();
  for (const name of names) {
    // Zotero splits || before matching and strips an initial \-; neither is escapable.
    // Field search supplies candidates for those names; exact membership is checked below.
    if (name.includes('||')) { special.add('||'); continue; }
    if (name.startsWith('\\-')) { special.add('\\-'); continue; }
    if (batch.length >= 50 || encodeURIComponent([...batch, name].join(' || ')).length > 6000) flush();
    batch.push(name);
  }
  flush();
  for (const term of special) queries.push(new URLSearchParams({ q: `"${term}"`, qmode: 'fields' }));
  return queries;
}

export function libraryTagPlan(records: ZoteroRecord[], changes: LibraryTagChange[]): Pick<LibraryTagPlan, 'items'> {
  const replacements = changes.filter(change => change.kind === 'rename').map(change => ({ before: change.tag.name, after: change.name!.trim().normalize() }));
  const removed = new Set(changes.filter(change => change.kind === 'delete').map(change => change.tag.name));
  const changedNames = new Set([...removed, ...replacements.filter(row => row.before !== row.after).map(row => row.before)]);
  const items = records.filter(record => record.data.linkMode !== 'embedded_image' && Array.isArray(record.data.tags)
    && record.data.tags.some(tag => isObject(tag) && changedNames.has(scalarText(tag.tag)))).flatMap(record => {
    const filtered = { ...record, data: { ...record.data, tags: (Array.isArray(record.data.tags) ? record.data.tags : []).filter(tag => !isObject(tag) || !removed.has(scalarText(tag.tag))) } };
    const tags = replaceRecordTags(filtered, replacements);
    return JSON.stringify(tags) === JSON.stringify(record.data.tags ?? []) ? [] : [{ record, tags }];
  });
  return { items };
}

/** Library operations read native data, including trash, independently of every workbench filter. */
export class LibraryTagWriter {
  constructor(private readonly client: ZoteroWriteClient) {}
  private prefix(library: TagIdentity['library']): string {
    if (!Number.isSafeInteger(library.id) || library.id < 0 || !['user', 'group'].includes(library.type)) throw new Error('Invalid Zotero library.');
    return `${this.client.origin}/api/${library.type === 'group' ? 'groups' : 'users'}/${library.id}`;
  }
  private version(response: HttpResponse): string {
    const version = responseHeader(response, 'Last-Modified-Version');
    if (response.status !== 200) throw new Error(`Cannot read Zotero tag assignments (HTTP ${response.status}): ${response.text}`);
    if (!version || !/^\d+$/.test(version)) throw new Error('Cannot verify the Zotero library version. Refresh and review again.');
    return version;
  }
  private async currentVersion(prefix: string, key: string, signal?: AbortSignal, progress?: WriteProgress): Promise<string> {
    // A filtered multi-item response carries the library version, even if the item was removed.
    return this.version(await this.client.read(`${prefix}/items?format=versions&includeTrashed=1&itemKey=${encodeURIComponent(key)}`, signal, progress));
  }
  async tags(libraries: TagIdentity['library'][], signal?: AbortSignal): Promise<TagIdentity[]> {
    return this.client.exclusive(async () => {
      const root = await this.client.read(`${this.client.origin}/api/`, signal, undefined, true);
      if (root.status !== 200) throw new Error(`Cannot connect to Zotero (HTTP ${root.status}).`);
      const tags = new Map<string, TagIdentity>();
      // /users/0 is an alias for the signed-in user, not a second library.
      const uniqueLibraries = new Map<string, TagIdentity['library']>();
      for (const library of libraries) {
        const key = library.type === 'user' ? 'user' : libraryKey(library, '');
        if (!uniqueLibraries.has(key) || library.id !== 0) uniqueLibraries.set(key, library);
      }
      for (const library of uniqueLibraries.values()) {
        const response = await this.client.read(`${this.prefix(library)}/tags`, signal);
        if (response.status !== 200) throw new Error(`Cannot read Zotero tags (HTTP ${response.status}).`);
        const values: unknown = JSON.parse(response.text);
        if (!Array.isArray(values)) throw new Error('Zotero returned an invalid tag list.');
        for (const value of values) {
          if (!isObject(value) || typeof value.tag !== 'string') throw new Error('Zotero returned an invalid tag.');
          const tag = { library, name: value.tag }; tags.set(tagID(tag), tag);
        }
      }
      return [...tags.values()];
    });
  }
  async review(input: LibraryTagChange[], signal?: AbortSignal, progress?: WriteProgress): Promise<LibraryTagReview> {
    return this.client.exclusive(async () => {
      const changes = structuredClone(input);
      if (!changes.length || new Set(changes.map(change => tagID(change.tag))).size !== changes.length) throw new Error('Select distinct Zotero tags.');
      for (const change of changes) {
        if (change.kind === 'rename') {
          change.name = change.name?.trim().normalize();
          if (!change.name) throw new Error('Tag names cannot be empty.');
        }
        if (change.kind === 'color' && change.color && !/^#[0-9a-f]{6}$/i.test(change.color)) throw new Error('Use a six-digit hex color, such as #ff8800.');
        if (change.color) change.color = change.color.toLowerCase();
      }
      const root = await this.client.read(`${this.client.origin}/api/`, signal, progress, true);
      if (root.status !== 200) throw new Error(`Cannot connect to Zotero (HTTP ${root.status}).`);
      const libraries: LibraryTagPlan[] = [];
      const groups = new Map<string, LibraryTagChange[]>();
      for (const change of changes) { const key = libraryKey(change.tag.library, ''); const group = groups.get(key) ?? []; group.push(change); groups.set(key, group); }
      for (const group of groups.values()) {
        const library = group[0]!.tag.library, prefix = this.prefix(library);
        progress?.(`Checking tag colors in ${library.name || libraryKey(library, '')}…`);
        const response = await this.client.read(`${prefix}/settings/tagColors`, signal, progress);
        const unavailable = response.status === 404 && !responseHeader(response, 'Zotero-Server-ID');
        if (response.status !== 200 && response.status !== 404) throw new Error(`Cannot read Zotero tag colors (HTTP ${response.status}): ${response.text}`);
        if (unavailable && group.some(change => change.kind === 'color')) {
          throw new Error('This Zotero instance does not provide the tag-color settings endpoint (HTTP 404). Set or clear colors in Zotero. Tag renaming and deletion remain available.');
        }
        let colors: LibraryTagPlan['colors'];
        if (!unavailable) {
          const data: unknown = response.status === 404 ? { value: [], version: 0 } : JSON.parse(response.text);
          if (!isObject(data) || !Number.isSafeInteger(data.version) || Number(data.version) < 0) throw new Error('Invalid Zotero tag color version.');
          const before = parseTagColors(data.value);
          colors = { version: Number(data.version), before, choices: changedLibraryColors(before, group) };
        }
        const names = new Set(group.filter(change => change.kind === 'delete' || change.kind === 'rename' && change.name !== change.tag.name).map(change => change.tag.name));
        const records = new Map<string, ZoteroRecord>();
        let version: string | undefined;
        for (const query of tagQueries([...names])) {
          progress?.(`Reading records assigned to the selected tags in ${library.name || libraryKey(library, '')}…`);
          query.set('format', 'json'); query.set('includeTrashed', '1');
          const response = await this.client.read(`${prefix}/items?${query}`, signal, progress);
          const current = this.version(response);
          if (version !== undefined && current !== version) throw new Error('Zotero changed while preparing the preview. Preview again.');
          version = current;
          const values: unknown = JSON.parse(response.text);
          if (!Array.isArray(values)) throw new Error('Zotero returned an invalid item list.');
          const total = responseHeader(response, 'Total-Results');
          if (total && Number(total) !== values.length) throw new Error('Zotero returned an incomplete tag search.');
          const keys = new Set<string>();
          for (const value of values) {
            const record = parseRecord(value);
            if (keys.has(record.key) || record.library && (record.library.type !== library.type || record.library.id !== library.id && !(library.type === 'user' && library.id === 0))) throw new Error('Zotero returned duplicate items or a different library.');
            keys.add(record.key);
            if (recordTagNames(record).some(name => names.has(name))) records.set(record.key, record);
          }
        }
        const items = libraryTagPlan([...records.values()], group).items;
        if (items.length && await this.currentVersion(prefix, items[0]!.record.key, signal, progress) !== version) throw new Error('Zotero changed while preparing the preview. Preview again.');
        libraries.push({ library, version, changes: group, colors, items });
      }
      return { server: this.client.server, libraries };
    });
  }

  async apply(review: LibraryTagReview, signal?: AbortSignal, progress?: WriteProgress): Promise<LibraryTagResult[]> {
    // Resolve every conflict before scheduling the first write.
    for (const plan of review.libraries) if (plan.colors) resolvedTagColors(plan.colors.choices);
    const results: LibraryTagResult[] = [];
    const batches: WriteBatch[] = review.libraries.flatMap(plan => {
      const library = plan.library.name || libraryKey(plan.library, '').slice(0, -1), prefix = this.prefix(plan.library);
      let version = plan.version;
      const tasks: { label: string; keys: string[]; url: string; options: HttpOptions }[] = itemBatches(plan.items).map(batch => ({
        label: 'Tag assignments', keys: batch.map(item => item.record.key), url: `${prefix}/items`,
        options: { method: 'POST', body: JSON.stringify(batch.map(({ record, tags }) => ({ key: record.key, version: record.version, tags }))) },
      }));
      const colorsAfter = plan.colors && resolvedTagColors(plan.colors.choices);
      if (plan.colors && JSON.stringify(plan.colors.before) !== JSON.stringify(colorsAfter)) tasks.push({ label: 'Tag colors', keys: [], url: `${prefix}/settings/tagColors`, options: colorsAfter!.length
        ? { method: 'PUT', body: JSON.stringify({ version: plan.colors.version, value: colorsAfter }) }
        : { method: 'DELETE', headers: { 'If-Unmodified-Since-Version': String(plan.colors.version) } } });
      if (!tasks.length) results.push({ library, item: plan.changes.map(change => change.tag.name).join(', '), status: 'unchanged', detail: 'No assignments or colors need changing.' });
      return tasks.map((task): WriteBatch => {
        const report = (status: LibraryTagResult['status'], detail: string): void => {
          for (const item of task.keys.length ? task.keys : [task.label]) results.push({ library, item, status, detail });
        };
        return {
          label: `${library} · ${task.label}`,
          skipped: () => report('not-attempted', 'Stopped before this change.'),
          failed: (error, uncertain) => report(uncertain ? 'unknown' : error instanceof WriteCancelled ? 'not-attempted' : 'failed', errorMessage(error)),
          prepare: async (signal, progress) => {
            if (task.keys.length && await this.currentVersion(prefix, task.keys[0]!, signal, progress) !== version) throw new Error('The library changed since review. Review the remaining changes again.');
            return {
              url: task.url, options: { ...task.options, headers: task.keys.length ? { 'If-Unmodified-Since-Version': version! } : task.options.headers },
              keys: task.keys.length ? task.keys : undefined,
              complete: (response, outcomes) => {
                if (task.keys.length) outcomes.forEach((result, index) => results.push({ library, item: task.keys[index]!, ...result }));
                else report('changed', 'Tag colors updated.');
                const nextVersion = responseHeader(response, 'Last-Modified-Version');
                if (!nextVersion || !/^\d+$/.test(nextVersion)) { progress?.('Zotero omitted the new library version. Review remaining changes again.'); return false; }
                version = nextVersion;
                return outcomes.every(outcome => outcome.status === 'changed' || outcome.status === 'unchanged');
              },
            };
          },
        };
      });
    });
    await executeWriteBatches(this.client, review.server, batches, signal, progress);
    return results;
  }
}
