import { searchRunningZotero } from '../src/workbench/zotero-search';
import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog } from '../src/workbench/model';
import { searchWorkbench, type WorkbenchQuery } from '../src/workbench/query';
import { projectReferences } from '../src/workbench/reference-search';
import { matchText, parseSearch } from '../src/workbench/text-search';
import { ZoteroClient, type HttpResponse } from '../src/zotero';
import { fixture, MemoryVault } from './fixtures';

const query: WorkbenchQuery = { text: 'lewis', rules: [], join: 'all' };
const response = (items: unknown): HttpResponse => ({ status: 200, headers: {}, text: JSON.stringify(items) });

async function sample() {
  const settings = defaultSettings();
  const { records, collections } = fixture();
  records[0]!.data.creators = [{ firstName: 'Émilie', lastName: 'Lewis', creatorType: 'author' }];
  records[0]!.data.title = 'Information theory';
  records[0]!.data.abstractNote = 'An abstract about trees';
  records.push({ ...structuredClone(records[0]!), key: 'NOANNOT1', data: { ...structuredClone(records[0]!.data), collections: [] } });
  records.push({ ...structuredClone(records[0]!), key: 'UNRELATE', data: { title: 'Long-term evolution with isolated species', itemType: 'book', creators: [] } });
  const catalog = buildCatalog(records, collections, settings);
  const references = projectReferences(catalog);
  const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()), references);
  const search = (overrides: Partial<WorkbenchQuery> = {}) => searchWorkbench(rows, references, { ...query, ...overrides });
  return { settings, catalog, references, rows, records, collections, search };
}

describe('shared workbench search contract', () => {
  it('preserves quoted phrases and apostrophes while accepting unfinished quotes', () => {
    expect(parseSearch('one "two three" "four')).toEqual([
      { text: 'one', phrase: false }, { text: 'two three', phrase: true }, { text: 'four', phrase: false },
    ]);
    expect(parseSearch('"\'word\'"')).toEqual([{ text: "'word'", phrase: true }]);
  });
  it('matches reference keys once, maps their annotations, and reports references without annotations', async () => {
    const { search, rows } = await sample();
    const result = search();
    expect(result.referenceMatches).toEqual(['user-12345:PARENT01', 'user-12345:NOANNOT1']);
    expect(result.referencesWithoutAnnotations).toEqual(['user-12345:NOANNOT1']);
    expect(result.matches).toEqual(rows.map(row => row.id));
    expect(result.evidence[rows[0]!.id]).toEqual({ kind: 'literal', reasons: ['Reference creator 1: “lewis”'] });
    expect(search({ text: 'informationssasasasastheory', similar: true }).matches).toEqual([]);
    expect(search({ text: '"informationssasasasastheory"', similar: true }).matches).toEqual([]);
  });

  it('uses literal words across fields and phrases within one field, with case and accent folding', async () => {
    const { search, rows } = await sample();
    for (const text of ['EMILIE 2024', 'lewis theory', '"information theory"', 'PARENT01']) {
      expect(search({ text }).matches).toEqual(rows.map(row => row.id));
    }
    expect(search({ text: '"theory lewis"' }).matches).toEqual([]);
    expect(search({ text: 'PARENT0' }).matches).toEqual([]);
    expect(search({ text: 'abstract' }).matches).toEqual([]);
    expect(search({ text: 'abstract', referenceMode: 'fields' }).matches).toHaveLength(2);
  });

  it('keeps annotation, reference, both and custom scopes explicit', async () => {
    const { search, rows } = await sample();
    expect(search({ text: 'dispersal' }).matches).toEqual([]);
    expect(search({ text: 'dispersal', target: 'annotations' }).matches).toEqual([rows[0]!.id]);
    expect(search({ text: 'lewis', target: 'annotations' }).matches).toEqual([]);
    expect(search({ text: 'lewis', target: 'both' }).matches).toHaveLength(2);
    expect(search({ text: 'dispersal', target: 'both' }).matches).toEqual([rows[0]!.id]);
    // Both means either complete query, not words scattered between parent and annotation.
    expect(search({ text: 'lewis dispersal', target: 'both' }).matches).toEqual([]);
    expect(search({ text: 'lewis dispersal', referenceMode: 'fields' }).matches).toHaveLength(2);
    expect(search({ text: 'dispersal', target: 'custom' }).matches).toEqual([rows[0]!.id]);
  });

  it('does not change baseline membership when display templates or compiled fields change', async () => {
    const { settings, catalog, references } = await sample();
    settings.annotationWorkbenchColumns = [{ name: 'Injected', template: 'inventedterm' }];
    settings.annotationWorkbenchSearchFields = [{ name: 'Compiled', template: '{{ reference.compiledTitleAbstractTags }} inventedterm' }];
    settings.annotationWorkbenchSearchReference = false;
    const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()), references);
    expect(searchWorkbench(rows, references, query).matches).toHaveLength(2);
    expect(searchWorkbench(rows, references, { ...query, text: 'inventedterm' }).matches).toEqual([]);
    expect(searchWorkbench(rows, references, { ...query, text: 'inventedterm', target: 'custom' }).matches).toHaveLength(2);
    expect(searchWorkbench(rows, references, { ...query, text: 'islands', referenceMode: 'fields' }).matches).toHaveLength(2);
  });

  it('adds bounded spelling matches only when requested and never fuzzes quoted phrases', async () => {
    const { search, rows } = await sample();
    expect(search({ text: 'lewis informaton' }).matches).toEqual([]);
    const result = search({ text: 'lewis informaton', similar: true });
    expect(result.matches).toHaveLength(2);
    expect(result.evidence[rows[0]!.id]?.kind).toBe('similar');
    expect(result.evidence[rows[0]!.id]?.reasons).toContain('Reference title: “informaton” → “information”');
    expect(search({ text: '"informaton"', similar: true }).matches).toEqual([]);
    expect(matchText({ title: 'Long-term evolution with isolated species' }, parseSearch('lewis'), true)).toBeUndefined();
    expect(matchText({ title: 'Lovelace' }, parseSearch('lvce'), true)).toBeUndefined();
    expect(matchText({ title: 'the' }, parseSearch('teh'), true)).toBeUndefined();
  });

  it('keeps library, collection, pool and field-rule boundaries when expanding references', async () => {
    const { search, rows } = await sample();
    expect(search({ libraries: ['group-12345:'] }).matches).toEqual([]);
    const scoped = search({ collections: ['user-12345:COLLECT2'] });
    expect(scoped.referenceMatches).toEqual(['user-12345:PARENT01']);
    expect(scoped.referencesWithoutAnnotations).toEqual([]);
    expect(search({ pool: [rows[0]!.id] }).matches).toEqual([rows[0]!.id]);
    expect(search({ pool: [] }).referenceMatches).toEqual([]);
    expect(search({ rules: [{ field: 'annotation.hasImage', mode: 'is-true', value: '', negate: false }] }).matches).toEqual([rows[1]!.id]);
  });

  it('isolates duplicate keys across libraries and excludes deleted ancestors', async () => {
    const { settings, records, collections } = await sample();
    const group = records.map(record => ({ ...structuredClone(record), library: { type: 'group' as const, id: 12345 } }));
    records[0]!.data.deleted = true;
    const catalog = buildCatalog([...records, ...group], collections, settings);
    const references = projectReferences(catalog);
    const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()), references);
    const result = searchWorkbench(rows, references, { ...query, libraries: ['group-12345:'] });
    expect(result.matches).toEqual(['zotero-group-12345-ANNOT001', 'zotero-group-12345-ANNOT002']);
    expect(references.some(reference => reference.id === 'user-12345:PARENT01')).toBe(false);
  });

  it('retains standalone attachment collection membership', async () => {
    const { settings, records, collections } = await sample();
    delete records[1]!.data.parentItem;
    records[1]!.data.collections = ['COLLECT2'];
    const catalog = buildCatalog(records, collections, settings);
    const references = projectReferences(catalog);
    const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()), references);
    expect(searchWorkbench(rows, references, { ...query, text: 'Article PDF', collections: ['user-12345:COLLECT2'] }).matches).toHaveLength(2);
  });

  it('treats Zotero key sets as authoritative, including an empty set, and rejects unavailable full text', async () => {
    const { search } = await sample();
    expect(search({ engine: 'zotero', referenceIDs: [] }).matches).toEqual([]);
    const result = search({ text: 'indexed-only', engine: 'zotero', referenceMode: 'everything', referenceIDs: ['user-12345:PARENT01'] });
    expect(result.matches).toHaveLength(2);
    expect(Object.values(result.evidence).every(match => match.kind === 'zotero')).toBe(true);
    expect(() => search({ referenceMode: 'everything' })).toThrow('Running Zotero');
    expect(() => search({ engine: 'zotero' })).toThrow('Waiting');
  });

  it('migrates old settings to stable reference searches while preserving custom fields', () => {
    const fields = [{ name: 'Legacy', template: '{{ annotation.compiledText }}' }];
    const settings = loadSettings({ annotationWorkbenchSearchFields: fields, annotationWorkbenchSearchColumns: true });
    expect(settings.annotationWorkbenchSearchTarget).toBe('references');
    expect(settings.annotationWorkbenchSearchEngine).toBe('snapshot');
    expect(settings.annotationWorkbenchReferenceMode).toBe('titleCreatorYear');
    expect(settings.annotationWorkbenchSearchFields).toEqual(fields);
    expect(loadSettings({ annotationWorkbenchReferenceMode: 'everything' }).annotationWorkbenchSearchEngine).toBe('zotero');
  });
});

describe('running Zotero search adapter', () => {
  it('encodes the original query and native mode and reads every result page', async () => {
    const urls: URL[] = [];
    const items = Array.from({ length: 101 }, (_, index) => ({ key: `K${String(index).padStart(7, '0')}`, version: 1, data: { itemType: 'book' } }));
    const client = new ZoteroClient(defaultSettings(), async value => {
      const url = new URL(value); urls.push(url);
      const start = Number(url.searchParams.get('start'));
      return response(items.slice(start, start + 100));
    });
    expect(await client.searchItems('Lewis "a & b"', 'fields')).toHaveLength(101);
    expect(urls.map(url => url.searchParams.get('start'))).toEqual(['0', '100']);
    expect(urls.every(url => url.searchParams.get('q') === 'Lewis "a & b"' && url.searchParams.get('qmode') === 'fields')).toBe(true);
  });

  it('maps annotation/attachment hits to a single reference and keeps no-annotation references', async () => {
    const { catalog, settings, records } = await sample();
    const keys = await searchRunningZotero(catalog, settings, async () => response([records[2], records[1], records[0], records[4]]), 'lewis', 'fields');
    expect(keys).toEqual(['user-12345:PARENT01', 'user-12345:NOANNOT1']);
  });

  it('does not silently fall back when Zotero is unavailable, returns unknown items or has changed', async () => {
    const { catalog, settings, records } = await sample();
    await expect(searchRunningZotero(catalog, settings, async () => ({ status: 500, headers: {}, text: '' }), 'lewis', 'titleCreatorYear')).rejects.toThrow('HTTP 500');
    await expect(searchRunningZotero(catalog, settings, async () => response([{ ...records[0], version: 99 }]), 'lewis', 'titleCreatorYear')).rejects.toThrow('Refresh');
    await expect(searchRunningZotero(catalog, settings, async () => response([{ ...records[0], key: 'UNKNOWN1' }]), 'lewis', 'titleCreatorYear')).rejects.toThrow('Refresh');
  });

  it('queries only the requested library and rejects a response from another library', async () => {
    const { catalog, settings, records } = await sample();
    const other = { ...structuredClone(records[0]!), library: { type: 'group' as const, id: 12345 } };
    catalog.items.push(other);
    const urls: string[] = [];
    expect(await searchRunningZotero(catalog, settings, async url => { urls.push(url); return response([other]); }, 'lewis', 'titleCreatorYear', 'group-12345:')).toEqual(['group-12345:PARENT01']);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/groups/12345/items?');
    await expect(searchRunningZotero(catalog, settings, async () => response([records[0]]), 'lewis', 'titleCreatorYear', 'group-12345:')).rejects.toThrow('different library');
  });

  it('does not compare database sync versions with local API versions, but detects changed dates and parents', async () => {
    const { catalog, settings, records } = await sample();
    const parent = records[0]!;
    parent.local = { itemID: 1, libraryID: 1, libraryIdentity: 'user-12345' };
    parent.data.dateModified = '2024-05-01T00:00:00Z';
    const native = { ...structuredClone(parent), version: 900 };
    delete native.local;
    expect(await searchRunningZotero(catalog, settings, async () => response([native]), 'lewis', 'titleCreatorYear')).toEqual(['user-12345:PARENT01']);
    native.data.dateModified = '2024-05-02T00:00:00Z';
    await expect(searchRunningZotero(catalog, settings, async () => response([native]), 'lewis', 'titleCreatorYear')).rejects.toThrow('Refresh');
    native.data.dateModified = parent.data.dateModified;
    native.data.parentItem = 'OTHER001';
    await expect(searchRunningZotero(catalog, settings, async () => response([native]), 'lewis', 'titleCreatorYear')).rejects.toThrow('Refresh');
  });
});


it('blocks native search before transport when exclusions could affect matches', async () => {
  const { settings, catalog } = await sample();
  settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'equals', value: 'secret' }];
  let requests = 0;
  await expect(searchRunningZotero(catalog, settings, async () => { requests++; return response([]); }, 'secret', 'fields')).rejects.toThrow('excluded content');
  expect(requests).toBe(0);
  settings.globalFilters.enabled = false;
  expect(await searchRunningZotero(catalog, settings, async () => response([]), 'secret', 'fields')).toEqual([]);
});
