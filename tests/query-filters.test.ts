import { expect, it } from 'vitest';
import { defaultSettings } from '../src/defaults';
import { buildCatalog } from '../src/catalog';
import { Templates } from '../src/templates';
import { libraryKey, type ZoteroRecord } from '../src/types';
import { projectAnnotationCatalog, projectReferenceCatalog } from '../src/workbench/model';
import { projectReferences } from '../src/workbench/reference-search';
import { projectQueryGraph } from '../src/workbench/query-data';
import { searchQueryFilters } from '../src/workbench/query-filters';
import { applyQueryContent, loadQueryContent } from '../src/workbench/query-content';
import { ZoteroClient } from '../src/zotero';
import { fixture, MemoryVault } from './fixtures';

async function sample() {
  const settings = defaultSettings(), { records, collections } = fixture();
  records[0]!.data.title = 'Café ecology';
  records[1]!.data.note = '<p>Attachment memorandum</p>';
  records.push({ key: 'SOLOPDF1', version: 1, library: records[0]!.library, data: { itemType: 'attachment', title: 'Standalone report', tags: [], collections: [] } });
  records.push({ key: 'SOLONOTE', version: 1, library: records[0]!.library, data: { itemType: 'note', note: '<p>Independent notebook</p>', tags: [], collections: [] } });
  settings.annotationWorkbenchSearchFields = [{ name: 'topic', template: '{{ annotation.comment }}' }];
  settings.referenceWorkbenchSearchFields = [{ name: 'topic', template: '{{ reference.title }}' }];
  const catalog = buildCatalog(records, collections, settings), references = projectReferences(catalog);
  const templates = new Templates(new MemoryVault());
  const annotations = await projectAnnotationCatalog(catalog, settings, templates, references);
  const rows = await projectReferenceCatalog(catalog, settings, templates, references);
  const graph = projectQueryGraph(catalog, html => html.replace(/<[^>]+>/g, ''));
  const search = (text: string, annotation = false) => searchQueryFilters(annotation ? annotations : rows, references, graph, { syntax: 'filters', text, rules: [], join: 'all' });
  return { settings, catalog, graph, references, rows, annotations, records, search };
}
it('defaults both workbenches to query filters', () => {
  const settings = defaultSettings();
  expect(settings.annotationWorkbenchSearchSyntax).toBe('filters');
  expect(settings.referenceWorkbenchSearchSyntax).toBe('filters');
});
it('queries native fields, computed fields, and standalone Reference membership', async () => {
  const { search } = await sample();
  expect(search('title:cafe').matches).toEqual(['user-12345:PARENT01']);
  expect(search('computed.topic:cafe').matches).toEqual(['user-12345:PARENT01']);
  expect(search('PARENT01').matches).toEqual(['user-12345:PARENT01']);
  expect(search('PARENT0').matches).toEqual([]);
  expect(search('memorandum').matches).toEqual(['user-12345:PARENT01']);
  expect(search('note:memorandum').matches).toEqual(['user-12345:PARENT01']);
  expect(search('standalone').matches).toEqual(['user-12345:SOLOPDF1']);
  expect(search('notebook').matches).toEqual(['user-12345:SOLONOTE']);
  expect(() => search('computed.vaultonly:yes')).toThrow('Unknown or unavailable field');
});
it('annotation queries bind to the displayed annotation, including nested parent queries', async () => {
  const { search, annotations } = await sample();
  expect(search('annotation:(text:Diversity comment:dispersal)', true).matches).toEqual([annotations[0]!.id]);
  expect(search('reference:(annotation:dispersal)', true).matches).toEqual([annotations[0]!.id]);
  expect(search('reference:title:cafe', true).matches).toEqual(annotations.map(row => row.id));
  expect(search('cafe', true).matches).toEqual([]);
  expect(search('computed.topic:dispersal', true).matches).toEqual([annotations[0]!.id]);
  expect(search('annotation:(text:Diversity comment:richness)').matches).toEqual([]);
});
it('graphical rules and typed clauses share validation, matching, and evidence', async () => {
  const { graph, rows, references } = await sample();
  const result = searchQueryFilters(rows, references, graph, { text: 'title:cafe', syntax: 'filters', join: 'all', rules: [{ field: 'reference.title', mode: 'contains', value: 'ecology', negate: false }] });
  expect(result.matches).toEqual(['user-12345:PARENT01']);
  expect(result.evidence[result.matches[0]!]!.details?.map(item => item.query)).toEqual(['cafe', 'ecology']);
  expect(() => searchQueryFilters(rows, references, graph, { text: '', join: 'all', rules: [{ field: 'dateAdded', mode: 'before', value: '2024-02-30', negate: false }] })).toThrow('Use YYYY');
});
it('partial and unavailable full text cannot produce false negative matches', async () => {
  const { graph, catalog, rows, references } = await sample();
  const attachment = catalog.items.find(item => item.key === 'ATTACH01')!;
  const run = (content: string | undefined, indexState: 'indexed' | 'partial' | 'unavailable', text: string) => searchQueryFilters(rows, references,
    applyQueryContent(graph, [{ item: attachment, content, indexState }]), { text, join: 'all', rules: [] });
  expect(run(undefined, 'unavailable', '-content:entropy').matches).not.toContain('user-12345:PARENT01');
  expect(run('entropy', 'partial', 'content:entropy').matches).toContain('user-12345:PARENT01');
  expect(run('entropy', 'partial', '-content:missing').matches).not.toContain('user-12345:PARENT01');
  expect(run('entropy', 'indexed', '-content:missing').matches).toContain('user-12345:PARENT01');
});
it('rejects deleted ancestors and keeps library identities separate', async () => {
  const { catalog } = await sample();
  const copy = structuredClone(catalog.items.find(item => item.key === 'PARENT01')!) as ZoteroRecord;
  copy.library = { type: 'group', id: 7 }; copy.data.title = 'Other library';
  catalog.items.push(copy);
  catalog.items.find(item => item.key === 'PARENT01')!.data.deleted = true;
  const graph = projectQueryGraph(catalog, text => text);
  expect(graph.nodes.some(node => node.id === 'user-12345:ANNOT001')).toBe(false);
  expect(graph.nodes.some(node => node.id === libraryKey(copy.library, copy.key))).toBe(true);
  const requests: string[] = [];
  const source = new ZoteroClient(defaultSettings(), async url => { requests.push(url); return { status: 404, text: '', headers: {} }; });
  await loadQueryContent(graph, catalog, source);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toContain('/items/SOLOPDF1/fulltext');
});
it('uses the native fulltext endpoint and keeps 404 distinct from empty content', async () => {
  const { records } = fixture(); const requests: string[] = [];
  const client = new ZoteroClient(defaultSettings(), async url => { requests.push(url); return { status: 404, text: '', headers: {} }; });
  expect(await client.queryContent([records[1]!])).toEqual([{ item: records[1], indexState: 'unavailable' }]);
  expect(requests[0]).toContain('/api/users/12345/items/ATTACH01/fulltext');
});
it('uses host field applicability and base mappings, including legal dates', async () => {
  const { catalog } = await sample();
  const item = catalog.items.find(item => item.key === 'PARENT01')!;
  item.data = { itemType: 'case', caseName: 'Island law', dateDecided: '2020-00-00 Case decision', tags: [], collections: [] };
  catalog.queryFieldsByType = { case: ['caseName', 'dateDecided', 'abstractNote'] };
  catalog.queryFieldMappings = { case: { caseName: 'title', dateDecided: 'date' } };
  const graph = projectQueryGraph(catalog, value => value);
  const { parseQuery, validateQuery, evaluateQuery } = await import('../packages/query-filters/src');
  const result = evaluateQuery(validateQuery(parseQuery('title:island date:2020 [abstractNote:null]'), graph.fields), graph.nodes);
  expect(result.ids).toEqual(['user-12345:PARENT01']);
  expect(evaluateQuery(parseQuery('date:after:2020-06'), graph.nodes).ids).toEqual([]);
});
it('graphical regexes preserve escaped slashes without introducing query syntax', async () => {
  const { rows, references, graph } = await sample();
  rows[0]!.fields['search.url'] = 'https://example.org/a';
  const result = searchQueryFilters(rows, references, graph, { text: '', join: 'all', rules: [{ field: 'search.url', mode: 'regex', value: 'https:\\/\\/example\\.org', negate: false }] });
  expect(result.matches).toEqual([rows[0]!.id]);
});
