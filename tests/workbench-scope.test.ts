import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { projectItemCatalog } from '../src/workbench/items';
import { projectAnnotationCatalog, projectReferenceCatalog, WorkbenchFlags } from '../src/workbench/model';
import type { ZoteroRecord } from '../src/types';
import { searchWorkbench } from '../src/workbench/query';
import { projectQueryGraph } from '../src/workbench/query-data';
import { searchQueryFilters } from '../src/workbench/query-filters';
import { projectReferences } from '../src/workbench/reference-search';
import { buildTagIndex, itemTagPredicate, matchingTagIDs, sidebarState, tagNames, TAG_SOURCES, FILTER_SCOPES } from '../src/workbench/scope';
import { filterNames } from '../src/workbench/name-search';
import { MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

async function sample(prepare?: (records: ZoteroRecord[]) => void) {
  const { records, collections, settings } = itemFixture();
  records.find(item => item.key === 'SOLONOTE')!.data.tags = [{ tag: 'Standalone note tag' }];
  prepare?.(records);
  const group = records.map(record => ({ ...structuredClone(record), library: { type: 'group' as const, id: 9, name: 'Group' } }));
  group.find(item => item.key === 'PARENT01')!.data.tags = [{ tag: 'Group tag' }];
  const catalog = buildCatalog([...records, ...group], collections, settings), templates = new Templates(new MemoryVault());
  const references = projectReferences(catalog), index = buildTagIndex(catalog);
  const rows = {
    references: await projectReferenceCatalog(catalog, settings, templates, references),
    annotations: await projectAnnotationCatalog(catalog, settings, templates, references),
    comments: await projectItemCatalog(catalog, 'comments', settings, templates, references),
    attachments: await projectItemCatalog(catalog, 'attachments', settings, templates, references),
  };
  return { catalog, references, index, rows, graph: projectQueryGraph(catalog, text => text) };
}

it('persists independent library, collection, browser, filter, and disclosure choices including empty scopes', () => {
  const state = sidebarState({ libraries: [], collection: 'group-9:COLLECT2', collectionSearch: '/Ecology/i', descendants: false, tagSources: ['notes'], filterScope: [],
    tagConditions: { ['__proto__']: 'include', 'Concept >': 'exclude', required: 'require' }, tagSearch: '/Concept/i', collapsed: ['libraries', 'filter-scope'], collectionExpansion: { 'group-9:': false } });
  expect(sidebarState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  expect(sidebarState().libraries).toBeUndefined();
  expect(sidebarState().filterScope).toEqual(['references', 'annotations', 'attachments', 'notes']);
  expect(sidebarState().tagSources).toEqual(['references', 'annotations', 'attachments', 'notes']);
  expect(TAG_SOURCES.references).toBe('Reference tags');
  expect(FILTER_SCOPES.references).toBe('Reference tags');
  expect(sidebarState({ libraries: ['user-1:', 7, 'user-1:'], tagSources: ['unknown'], filterScope: ['annotations', 'bad'], tagConditions: { tag: 'bad' } }))
    .toMatchObject({ libraries: ['user-1:'], tagSources: [], filterScope: ['annotations'], tagConditions: {} });
});

it('filters enabled child classes individually and includes parent Reference tags only when selected', async () => {
  const { rows, index } = await sample();
  const annotations = rows.annotations.filter(row => row.library === 'user-12345:');
  const comments = rows.comments.filter(row => row.library === 'user-12345:');
  const state = sidebarState({ tagConditions: { theory: 'include' } });
  const shown = () => annotations.filter(itemTagPredicate(index, state)).map(row => row.queryRecordID);
  expect(shown()).toEqual(['user-12345:ANNOT001']);
  expect(comments.filter(itemTagPredicate(index, state))).toEqual([]);
  state.filterScope = ['references', 'notes'];
  expect(shown()).toEqual(annotations.map(row => row.queryRecordID));
  state.filterScope = ['references', 'annotations', 'notes'];
  state.tagConditions = { islands: 'include' };
  expect(shown()).toEqual(annotations.map(row => row.queryRecordID));
  expect(comments.filter(itemTagPredicate(index, state))).toEqual(comments);
  state.filterScope = ['annotations', 'notes'];
  expect(shown()).toEqual([]);
  state.tagConditions = { question: 'include' };
  expect(comments.filter(itemTagPredicate(index, state)).map(row => row.id)).toEqual(['user-12345:COMMENT1']);
  state.filterScope = ['annotations'];
  expect(comments.filter(itemTagPredicate(index, state))).toEqual(comments);
  state.tagConditions = {};
  expect(shown()).toEqual(annotations.map(row => row.queryRecordID));
});

it('combines include, require, and exclude on each child without borrowing tags from siblings or another library', async () => {
  const { rows, index } = await sample();
  const state = sidebarState({ tagConditions: { theory: 'include', missing: 'include', islands: 'require' } });
  const shown = () => rows.annotations.filter(itemTagPredicate(index, state)).map(row => row.queryRecordID);
  expect(shown()).toEqual(['user-12345:ANNOT001']);
  state.tagConditions.theory = 'require'; delete state.tagConditions.missing;
  expect(shown()).toEqual(['user-12345:ANNOT001']);
  state.tagConditions.question = 'require';
  expect(shown()).toEqual([]);
  state.tagConditions = { theory: 'exclude' };
  expect(shown()).toEqual(['user-12345:ANNOT002', 'group-9:ANNOT002']);
  state.tagConditions.islands = 'exclude';
  expect(shown()).toEqual(['group-9:ANNOT002']);
});

it('discovers attachment tags and applies attachment scope without exposing embedded image tags', async () => {
  const { catalog, rows } = await sample();
  catalog.items.find(item => item.key === 'ATTACH01' && item.library?.type === 'user')!.data.tags = [{ tag: 'PDF tag' }];
  catalog.items.find(item => item.key === 'EMBED001')!.data.tags = [{ tag: 'Image asset tag' }];
  const index = buildTagIndex(catalog), state = sidebarState({ tagConditions: { 'PDF tag': 'include' } });
  expect(tagNames(index, rows.references, {}, ['attachments'])).toEqual(['PDF tag']);
  expect(matchingTagIDs(index, state, 'references')?.rows).toContain('user-12345:PARENT01');
  const attachments = rows.attachments.filter(row => row.group === 'user-12345:PARENT01');
  expect(attachments.filter(itemTagPredicate(index, state)).map(row => row.id)).toEqual(['user-12345:ATTACH01']);
  state.filterScope = ['references'];
  expect(attachments.filter(itemTagPredicate(index, state))).toEqual(attachments);
  state.filterScope.push('attachments'); state.tagConditions = { islands: 'require' };
  expect(attachments.filter(itemTagPredicate(index, state))).toEqual(attachments);
});

describe.each(['references', 'annotations', 'comments', 'attachments'] as const)('%s scope', kind => {
  it('intersects multiple libraries, collections, bounded pools, and tag conditions in both search modes', async () => {
    const { rows, references, index, graph } = await sample();
    const selected = rows[kind].filter(row => row.reference.id === 'user-12345:PARENT01').map(row => row.id);
    const state = sidebarState({ filterScope: ['references'], tagConditions: { islands: 'include' } });
    const query = { text: '', rules: [], join: 'all' as const, libraries: ['user-12345:', 'group-9:'], tagIDs: matchingTagIDs(index, state, kind) };
    for (const run of [searchWorkbench, (items: typeof rows[typeof kind], refs: typeof references, q: typeof query) => searchQueryFilters(items, refs, graph, q)]) {
      expect(run(rows[kind], references, query).matches).toEqual(selected);
      expect(run(rows[kind], references, { ...query, libraries: [] }).matches).toEqual([]);
      expect(run(rows[kind], references, { ...query, collections: [] }).matches).toEqual([]);
      expect(run(rows[kind], references, { ...query, collections: ['user-12345:COLLECT2'], pool: selected.slice(0, 1) }).matches).toEqual(selected.slice(0, 1));
    }
  });
  it('requires every = tag alongside the + group, with exclusions winning in both search modes', async () => {
    const { rows, references, index, graph } = await sample();
    const expected = rows[kind].filter(row => row.reference.id === 'user-12345:PARENT01').map(row => row.id);
    const state = sidebarState({ filterScope: ['references', 'annotations', 'notes'], tagConditions: { islands: 'require', theory: 'require' } });
    const check = (expectedIDs: string[]) => {
      const query = { text: '', join: 'all' as const, rules: [], libraries: ['user-12345:'], tagIDs: matchingTagIDs(index, state, kind) };
      expect(searchWorkbench(rows[kind], references, query).matches).toEqual(expectedIDs);
      expect(searchQueryFilters(rows[kind], references, graph, query).matches).toEqual(expectedIDs);
    };
    const individual = kind === 'annotations' ? expected.slice(0, 1) : kind === 'comments' ? [] : expected;
    check(individual);
    state.tagConditions.missing = 'require'; check([]);
    delete state.tagConditions.missing;
    state.tagConditions.question = 'include'; state.tagConditions.missing = 'include'; check(kind === 'references' || kind === 'attachments' ? expected : []);
    delete state.tagConditions.question; check([]);
    delete state.tagConditions.missing;
    state.tagConditions.question = 'exclude'; check([]);
    delete state.tagConditions.question;
    state.filterScope = ['references']; check([]);
    state.filterScope = ['annotations']; state.tagConditions = { theory: 'require' }; check(kind === 'annotations' ? expected.slice(0, 1) : expected);
    state.filterScope = []; check([]);
  });
  it('matches any selected tag in the selected Reference-family record types, with exclusions taking precedence', async () => {
    const { rows, references, index, graph } = await sample();
    const state = sidebarState({ filterScope: ['annotations'], tagConditions: { theory: 'include', missing: 'include' } });
    const run = () => searchQueryFilters(rows[kind], references, graph, { text: '', join: 'all', rules: [], libraries: ['user-12345:'], tagIDs: matchingTagIDs(index, state, kind) }).matches;
    const family = rows[kind].filter(row => row.reference.id === 'user-12345:PARENT01').map(row => row.id);
    expect(run()).toEqual(kind === 'annotations' ? family.slice(0, 1) : family);
    state.filterScope = ['references']; expect(run()).toEqual([]);
    state.filterScope = ['notes']; state.tagConditions = { question: 'include' }; expect(run().length).toBeGreaterThan(0);
    state.filterScope = ['annotations', 'notes']; state.tagConditions.theory = 'exclude'; expect(run()).toEqual([]);
    state.tagConditions = { theory: 'include' }; state.filterScope = []; expect(run()).toEqual([]);
  });
});

describe.each([
  ['annotations', 'annotations', 'ANNOT001'],
  ['comments', 'notes', 'COMMENT1'],
  ['attachments', 'attachments', 'ATTACH01'],
] as const)('%s individual tag matching', (kind, filterScope, matchingKey) => {
  it('rejects untagged siblings in both search modes and every action target, including after state restoration', async () => {
    const { rows, references, index, graph } = await sample(records => {
      records.find(item => item.key === matchingKey)!.data.tags = [{ tag: 'formalization' }];
    });
    const state = sidebarState(JSON.parse(JSON.stringify(sidebarState({ tagConditions: { formalization: 'include', islands: 'require' } }))));
    const matchingRow = rows[kind].find(row => (row.queryRecordID ?? row.id) === `user-12345:${matchingKey}`)!;
    const query = { text: '', rules: [], join: 'all' as const, libraries: ['user-12345:'], tagIDs: matchingTagIDs(index, state, kind) };
    const flags = new WorkbenchFlags(), contexts = new Map(rows[kind].map(row => [row.id, row]));
    const selected = new Set(contexts.keys()); flags.flag(selected, true);
    for (const result of [searchWorkbench(rows[kind], references, query), searchQueryFilters(rows[kind], references, graph, query)]) {
      expect(result.matches).toEqual([matchingRow.id]);
      expect(result.referenceMatches).toEqual(['user-12345:PARENT01']);
      for (const target of ['all-filtered', 'mouse-selected', 'flagged'] as const) {
        expect(flags.targets(result.matches, contexts, target, selected)).toEqual([matchingRow]);
      }
      expect(flags.targets(result.matches, contexts, 'unflagged', selected)).toEqual([]);
      const subset = new WorkbenchFlags(result.matches);
      expect(subset.visible(rows[kind].map(row => row.id), 'all')).toEqual([matchingRow.id]);
    }
    expect(searchWorkbench(rows[kind], references, { ...query, text: 'island' }).matches).toEqual([matchingRow.id]);
    expect(searchWorkbench(rows[kind], references, { ...query, text: 'island', engine: 'zotero', referenceIDs: ['user-12345:PARENT01'] }).matches).toEqual([matchingRow.id]);
    expect(searchQueryFilters(rows[kind], references, graph, { ...query, text: 'reference.title:island' }).matches).toEqual([matchingRow.id]);
    flags.flag(selected, false);
    expect(flags.targets([matchingRow.id], contexts, 'unflagged', selected)).toEqual([matchingRow]);
    expect(rows[kind].filter(row => row.library === 'user-12345:').filter(itemTagPredicate(index, state))).toEqual([matchingRow]);
    state.filterScope = state.filterScope.filter(scope => scope !== filterScope);
    // Keep the family qualified through its Reference tag while disabling the individual check.
    state.tagConditions = { islands: 'include' };
    const all = rows[kind].filter(row => row.reference.id === 'user-12345:PARENT01').map(row => row.id);
    expect(searchWorkbench(rows[kind], references, { ...query, tagIDs: matchingTagIDs(index, state, kind) }).matches).toEqual(all);
  });
});

it('keeps split required tags on the Reference without admitting individual rows, and excludes whole families', async () => {
  const { rows, references, index, graph } = await sample();
  const state = sidebarState({ tagConditions: { theory: 'require', question: 'require' } });
  for (const kind of ['references', 'annotations', 'comments', 'attachments'] as const) {
    const run = () => {
      const query = { text: '', rules: [], join: 'all' as const, libraries: ['user-12345:'], tagIDs: matchingTagIDs(index, state, kind) };
      return [searchWorkbench(rows[kind], references, query), searchQueryFilters(rows[kind], references, graph, query)];
    };
    for (const result of run()) expect(result.matches).toEqual(kind === 'references' ? ['user-12345:PARENT01'] : []);
    state.tagConditions = { islands: 'include', theory: 'exclude' };
    for (const result of run()) { expect(result.matches).toEqual([]); expect(result.referenceMatches).toEqual([]); }
    state.tagConditions = { theory: 'require', question: 'require' };
  }
});

it('checks standalone attachments as items while retaining their Reference matches and disabled-class behavior', async () => {
  const { rows, references, index, graph } = await sample(records => {
    records.find(item => item.key === 'SOLOFILE')!.data.tags = [{ tag: 'standalone-tag' }];
    const annotation = structuredClone(records.find(item => item.key === 'ANNOT001')!);
    annotation.key = 'SOLOANN1'; annotation.data.key = annotation.key; annotation.data.parentItem = 'SOLOFILE'; records.push(annotation);
  });
  const state = sidebarState({ tagConditions: { theory: 'include' } });
  const query = () => ({ text: '', rules: [], join: 'all' as const, libraries: ['user-12345:'], tagIDs: matchingTagIDs(index, state, 'attachments') });
  for (const result of [searchWorkbench(rows.attachments, references, query()), searchQueryFilters(rows.attachments, references, graph, query())]) {
    expect(result.matches).toEqual([]);
    expect(result.referenceMatches).toContain('user-12345:SOLOFILE');
  }
  expect(matchingTagIDs(index, state, 'references')?.rows).toContain('user-12345:SOLOFILE');
  state.tagConditions = { 'standalone-tag': 'include' };
  for (const result of [searchWorkbench(rows.attachments, references, query()), searchQueryFilters(rows.attachments, references, graph, query())]) {
    expect(result.matches).toEqual(['user-12345:SOLOFILE']);
  }
  state.tagConditions = { theory: 'include' };
  state.filterScope = ['annotations'];
  expect(searchWorkbench(rows.attachments, references, { ...query(), text: 'Standalone file' }).matches).toEqual(['user-12345:SOLOFILE']);
  expect(searchQueryFilters(rows.attachments, references, graph, { ...query(), text: 'reference.title:"Standalone file"' }).matches).toEqual(['user-12345:SOLOFILE']);
  state.filterScope = []; state.tagConditions = { theory: 'exclude' };
  expect(searchWorkbench(rows.attachments, references, query()).matches).toEqual(rows.attachments.filter(row => row.library === 'user-12345:').map(row => row.id));
  state.tagConditions = {};
  expect(matchingTagIDs(index, state, 'attachments')).toBeUndefined();
});

it('keeps tag discovery independent of filter scope and tag conditions, while respecting the library, collection, and pool', async () => {
  const { rows, index } = await sample();
  const names = tagNames(index, rows.annotations.slice(0, 1), { libraries: ['user-12345:'] }, ['references', 'notes']);
  expect(names).toEqual(['evolution', 'islands', 'question']);
  expect(tagNames(index, rows.references, { libraries: [] }, ['references'])).toEqual([]);
  expect(tagNames(index, rows.references, { collections: [] }, ['references'])).toEqual([]);
  expect(tagNames(index, rows.annotations, { libraries: ['group-9:'] }, ['references'])).toEqual(['Group tag']);
  const state = sidebarState({ tagSources: [], filterScope: ['annotations'], tagConditions: { theory: 'include' } });
  expect(matchingTagIDs(index, state, 'comments')?.rows).toContain('user-12345:COMMENT2');
});

it('includes standalone note tags as Reference tags, and excludes them from Child notes filter scope', async () => {
  const { index, rows } = await sample();
  expect(tagNames(index, rows.references.filter(row => row.id === 'user-12345:SOLONOTE'), {}, ['notes'])).toContain('Standalone note tag');
  const state = sidebarState({ filterScope: ['notes'], tagConditions: { 'Standalone note tag': 'include' } });
  expect(matchingTagIDs(index, state, 'references')?.rows).not.toContain('user-12345:SOLONOTE');
  state.filterScope = ['references']; expect(matchingTagIDs(index, state, 'references')?.rows).toContain('user-12345:SOLONOTE');
});

it('omits deleted families, orphaned records, and embedded images from tag discovery and matching', () => {
  const { catalog } = itemFixture();
  catalog.items.find(item => item.key === 'PARENT01')!.data.deleted = true;
  const index = buildTagIndex(catalog);
  expect(index.owners.has('user-12345:ANNOT001')).toBe(false);
  expect(index.owners.has('user-12345:COMMENT1')).toBe(false);
  expect(index.owners.has('user-12345:EMBED001')).toBe(false);
});

it('searches tag names fuzzily or by regex without changing literal tag identities', () => {
  const names = ['Concept > Population biology', 'Concept > Ecology', 'Café methods', '<b>literal</b>', '__proto__'];
  expect(filterNames(names, 'cncpt > ecl')).toEqual(['Concept > Ecology']);
  expect(filterNames(names, 'cafe')).toEqual(['Café methods']);
  expect(filterNames(names, '/^Concept >.*biology$/')).toEqual([names[0]]);
  expect(filterNames(names, '/CONCEPT/i')).toEqual(names.slice(0, 2));
  expect(filterNames(names, '__proto__')).toEqual(['__proto__']);
  expect(() => filterNames(names, '/[/')).toThrow();
  expect(() => filterNames(names, '/Concept/ OR /Café/')).toThrow('one regular expression');
});


it('searches collection names by literal text or regex, without fuzzy subsequences', () => {
  const names = ['Ecology', 'Island biogeography', 'Nested collection', 'Café methods'];
  expect(filterNames(names, 'ISLAND', 'text')).toEqual(['Island biogeography']);
  expect(filterNames(names, 'islnd', 'text')).toEqual([]);
  expect(filterNames(names, 'cafe', 'text')).toEqual(['Café methods']);
  expect(filterNames(names, '/^(Island|Nested)/', 'text')).toEqual(names.slice(1, 3));
  expect(() => filterNames(names, '/[/', 'text')).toThrow();
});

it('loads and validates the shared maximum default sidebar width', () => {
  expect(defaultSettings().maximumDefaultSidebarWidth).toBe(320);
  for (const width of [180, 260, 600]) expect(loadSettings({ maximumDefaultSidebarWidth: width }).maximumDefaultSidebarWidth).toBe(width);
  for (const width of [0, 179, 601, NaN, Infinity, 250.5]) expect(loadSettings({ maximumDefaultSidebarWidth: width }).maximumDefaultSidebarWidth).toBe(320);
});
