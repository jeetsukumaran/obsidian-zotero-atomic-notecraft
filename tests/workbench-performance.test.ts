import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkbenchSession, type WorkbenchSnapshot } from '../src/workbench/session';
import { snapshotSearch } from '../src/workbench/snapshot-search';
import { workbenchIndexes } from '../src/workbench/indexes';
import { projectItemCatalog } from '../src/workbench/items';
import { projectReferences } from '../src/workbench/reference-search';
import { projectReferenceCatalog } from '../src/workbench/model';
import { projectQueryGraph } from '../src/workbench/query-data';
import { searchQueryFilters } from '../src/workbench/query-filters';
import { WorkbenchSearch } from '../src/workbench/search';
import { SearchEngine, type SearchInput } from '../src/workbench/search-engine';
import { Templates } from '../src/templates';
import { itemFixture } from './item-fixtures';
import { MemoryVault } from './fixtures';

vi.mock('../src/workbench/search-worker.ts?worker', () => ({ default: '' }));
beforeEach(() => { vi.stubGlobal('window', globalThis); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const query = { syntax: 'filters' as const, text: '', rules: [], join: 'all' as const };

it('refreshes live kinds only, with independent leases for multiple views of the same kind', async () => {
  const load = vi.fn(async () => ({}) as WorkbenchSnapshot), project = vi.fn(async () => []);
  const session = new WorkbenchSession(load, project);
  const closeFirst = session.retain('references'), closeSecond = session.retain('references'), closeAnnotations = session.retain('annotations');
  await Promise.all([session.ensure('references'), session.ensure('annotations')]);
  closeFirst(); closeFirst(); closeAnnotations(); project.mockClear();
  await session.refresh();
  expect(project).toHaveBeenCalledTimes(1);
  expect(project.mock.calls[0]).toEqual([session.snapshot, 'references']);
  expect(session.snapshot!.annotationRows).toBeUndefined();
  closeSecond(); project.mockClear(); await session.refresh();
  expect(project).not.toHaveBeenCalled();
  await session.ensure('annotations');
  expect(project).toHaveBeenCalledWith(session.snapshot, 'annotations');
});

it('projects a child pool without reading unrelated items and reuses snapshot tag memberships', async () => {
  const { catalog, settings, source } = itemFixture();
  const snapshot = { catalog, settings, source, references: projectReferences(catalog) }, index = workbenchIndexes(snapshot);
  expect(workbenchIndexes(snapshot)).toBe(index);
  const tags = index.tagRecords(settings);
  expect(index.tagRecords(settings)).toBe(tags);
  const scoped = index.tagRecords(settings, new Set(['user-12345:PARENT01']));
  for (const tag of scoped) expect(tag.availableRecords).toBe(tags.find(original => original.id === tag.id)!.records);
  Object.defineProperty(index.items.get('user-12345:COMMENT2')!.data, 'itemType', { get() { throw new Error('Unrelated item was scanned'); } });
  const rows = await projectItemCatalog({ ...catalog }, 'comments', settings, new Templates(new MemoryVault()), snapshot.references,
    new Set(['user-12345:COMMENT1']), index);
  expect(rows.map(row => row.id)).toEqual(['user-12345:COMMENT1']);
});

it('applies empty-query scopes and pools without creating a search worker', async () => {
  const worker = vi.fn(); vi.stubGlobal('Worker', worker);
  const { catalog, settings } = itemFixture(), references = projectReferences(catalog);
  const rows = await projectReferenceCatalog(catalog, settings, new Templates(new MemoryVault()), references);
  const search = new WorkbenchSearch(rows, references, vi.fn());
  expect((await search.run({ ...query, pool: [rows[0]!.id] })).matches).toEqual([rows[0]!.id]);
  expect((await search.run({ ...query, libraries: ['group-99:'] })).matches).toEqual([]);
  expect((await search.run({ ...query, tagIDs: { rows: [], references: [] } })).matches).toEqual([]);
  expect(worker).not.toHaveBeenCalled(); search.dispose();
});

it('shares one worker and graph, bounds transfers, and keeps each view query independent', async () => {
  const messages: { id?: number; input?: SearchInput }[] = [], workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage?: (event: { data: unknown }) => void;
    terminate = vi.fn();
    constructor() { workers.push(this); }
    postMessage(message: { id?: number; input?: SearchInput }): void {
      messages.push(message);
      if (message.id !== undefined) queueMicrotask(() => this.onmessage?.({ data: { id: message.id,
        result: { matches: message.input?.query ? [message.input.query.text] : [], evidence: {}, referenceMatches: [], referencesWithoutAnnotations: [] } } }));
    }
  }
  vi.stubGlobal('Worker', FakeWorker);
  const { catalog, settings } = itemFixture(), references = projectReferences(catalog);
  const rows = await projectReferenceCatalog(catalog, settings, new Templates(new MemoryVault()), references);
  const graph = vi.fn(() => projectQueryGraph(catalog, text => text)), engine = new SearchEngine(references, graph);
  const shared = { engine, annotated: new Set<string>(), content: async () => [] };
  const first = new WorkbenchSearch(Array.from({ length: 1201 }, () => rows[0]!), references, vi.fn(), shared);
  const second = new WorkbenchSearch(rows, references, vi.fn(), shared);
  const [one, two] = await Promise.all([first.run({ ...query, text: 'first' }), second.run({ ...query, text: 'second' })]);
  expect(one.matches).toEqual(['first']); expect(two.matches).toEqual(['second']);
  expect(workers).toHaveLength(1); expect(graph).toHaveBeenCalledOnce();
  expect(messages.filter(message => message.input?.rows).map(message => message.input!.rows!.length)).toEqual([500, 500, 201, rows.length]);
  const transferred = messages.length;
  await first.run({ ...query, text: 'again' });
  expect(messages.slice(transferred)).toHaveLength(1);
  first.dispose(); expect(workers[0]!.terminate).not.toHaveBeenCalled();
  second.dispose(); expect(workers[0]!.terminate).toHaveBeenCalledOnce();
});

it('reuses query field overlays without changing the native graph or leaking computed values between row sets', async () => {
  const { catalog, settings } = itemFixture(), references = projectReferences(catalog);
  const rows = await projectReferenceCatalog(catalog, settings, new Templates(new MemoryVault()), references);
  const graph = projectQueryGraph(catalog, text => text), before = JSON.stringify(graph);
  const keys = vi.fn(Reflect.ownKeys);
  rows[0]!.fields = new Proxy({ ...rows[0]!.fields, 'search.marker': 'one' }, { ownKeys: target => keys(target) });
  const other = [{ ...rows[0]!, fields: { 'search.marker': 'two' } }];
  expect(searchQueryFilters(rows, references, graph, { ...query, text: 'computed.marker:one' }).matches).toEqual([rows[0]!.id]);
  expect(searchQueryFilters(other, references, graph, { ...query, text: 'computed.marker:two' }).matches).toEqual([rows[0]!.id]);
  expect(searchQueryFilters(rows, references, graph, { ...query, text: 'computed.marker:one' }).matches).toEqual([rows[0]!.id]);
  expect(keys).toHaveBeenCalledOnce(); expect(JSON.stringify(graph)).toBe(before);
});

it('cancels only the superseded view and recovers queued searches after worker termination', async () => {
  const workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage?: (event: { data: unknown }) => void;
    id?: number;
    terminate = vi.fn();
    constructor() { workers.push(this); }
    postMessage(message: { id?: number }): void { if (message.id !== undefined) this.id = message.id; }
    reply(): void { this.onmessage?.({ data: { id: this.id, result: { matches: [], evidence: {}, referenceMatches: [], referencesWithoutAnnotations: [] } } }); }
  }
  vi.stubGlobal('Worker', FakeWorker);
  const engine = new SearchEngine([]), shared = { engine, annotated: new Set<string>(), content: async () => undefined };
  const first = new WorkbenchSearch([], [], vi.fn(), shared), second = new WorkbenchSearch([], [], vi.fn(), shared);
  const abandoned = expect(first.run({ ...query, text: 'first' })).rejects.toThrow('cancelled');
  await vi.waitFor(() => expect(workers).toHaveLength(1));
  const waiting = second.run({ ...query, text: 'second' });
  first.dispose(); await abandoned;
  await vi.waitFor(() => expect(workers).toHaveLength(2));
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  workers[1]!.reply(); await expect(waiting).resolves.toMatchObject({ matches: [] });
  second.dispose();
});


it('shares full-text loading only within a snapshot and requests only live owned attachments', async () => {
  const { catalog, settings, source } = itemFixture();
  catalog.items.push(
    { key: 'ORPHAN01', version: 1, data: { itemType: 'attachment', parentItem: 'MISSING1' } },
    { key: 'TRASH001', version: 1, data: { itemType: 'attachment', deleted: true } },
  );
  const queryContent = vi.fn(async () => []);
  const snapshot = { catalog, settings, source: { ...source, queryContent }, references: projectReferences(catalog) };
  const search = snapshotSearch(snapshot);
  await Promise.all([search.content(), search.content()]);
  expect(queryContent).toHaveBeenCalledOnce();
  const requested = queryContent.mock.calls[0] as unknown as [typeof catalog.items];
  expect(requested[0].map(item => item.key).sort()).toEqual(['ATTACH01', 'ATTACH02', 'SOLOFILE', 'URLATT01']);
  expect(search.annotated).toEqual(new Set(['user-12345:PARENT01']));
  await snapshotSearch({ ...snapshot }).content();
  expect(queryContent).toHaveBeenCalledTimes(2);
  await expect(snapshotSearch({ ...snapshot, source }).content()).resolves.toBeUndefined();
});
