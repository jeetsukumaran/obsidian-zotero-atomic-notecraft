import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../src/catalog';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { projectItemCatalog, projectItemContexts } from '../src/workbench/items';
import { projectReferences } from '../src/workbench/reference-search';
import { queryRows } from '../src/workbench/query';
import { projectAnnotationCatalog, projectReferenceCatalog } from '../src/workbench/model';
import { projectQueryGraph } from '../src/workbench/query-data';
import { applyQueryContent } from '../src/workbench/query-content';
import { searchQueryFilters } from '../src/workbench/query-filters';
import { WorkbenchSession, workbenchRows, type WorkbenchSnapshot } from '../src/workbench/session';
import { RECORD_WORKBENCH_DEFINITIONS, workbenchSearchTargets, workbenchConfiguration, type WorkbenchKind } from '../src/workbench/configuration';
import { MemoryVault } from './fixtures';
import { itemFixture } from './item-fixtures';

it('matches bare tag text and quoted tag phrases in all four workbenches', async () => {
  const { records, collections, settings } = itemFixture();
  for (const key of ['PARENT01', 'ANNOT001', 'COMMENT1', 'ATTACH01', 'SOLONOTE']) {
    records.find(item => item.key === key)!.data.tags = [{ tag: 'Concept > Population biology' }];
  }
  const catalog = buildCatalog(records, collections, settings), templates = new Templates(new MemoryVault());
  const references = projectReferences(catalog), graph = projectQueryGraph(catalog, html => html.replace(/<[^>]+>/g, ' '));
  const cases = [
    [await projectReferenceCatalog(catalog, settings, templates), ['user-12345:PARENT01', 'user-12345:SOLONOTE']],
    [await projectAnnotationCatalog(catalog, settings, templates), ['zotero-user-12345-ANNOT001']],
    [await projectItemCatalog(catalog, 'comments', settings, templates), ['user-12345:COMMENT1']],
    [await projectItemCatalog(catalog, 'attachments', settings, templates), ['user-12345:ATTACH01']],
  ] as const;
  for (const [rows, expected] of cases) for (const text of ['Concept >', '"Concept >"', '/concept >/i']) {
    expect(searchQueryFilters(rows, references, graph, { text, rules: [], join: 'all' }).matches).toEqual(expected);
  }
});

it('projects real Comment items and all ordinary attachments with stable library-qualified identities', () => {
  const { comments, attachments, catalog, records, collections, settings } = itemFixture();
  expect(comments.map(item => item.zt.itemKey)).toEqual(['COMMENT1', 'COMMENT2']);
  expect(attachments.map(item => item.zt.itemKey)).toEqual(['ATTACH01', 'ATTACH02', 'URLATT01', 'SOLOFILE']);
  expect(catalog.references.map(item => item.zt.referenceKey)).toEqual(['PARENT01', 'SOLONOTE', 'SOLOFILE']);
  expect(catalog.annotations).toHaveLength(2);
  expect(comments[0]!.comment.tags.list).toEqual(['question']);
  expect(comments[0]!.comment.tagsCombined.list).toEqual(['question', 'islands', 'evolution']);
  const group = records.map(record => ({ ...record, library: { type: 'group' as const, id: 9 } }));
  const projected = projectItemContexts(buildCatalog([...records, ...group], collections, settings), settings);
  expect(new Set(projected.comments.map(item => item.zt.stableID)).size).toBe(4);
  expect(projected.comments[2]!.zt.itemURI).toBe('zotero://select/groups/9/items/COMMENT1');
});

it('excludes deleted ancestors, broken ownership, and embedded images', () => {
  const { records, collections, settings } = itemFixture();
  records[0]!.data.deleted = true;
  const items = projectItemContexts(buildCatalog(records, collections, settings), settings);
  expect(items.comments).toHaveLength(0); expect(items.attachments.map(item => item.zt.itemKey)).toEqual(['SOLOFILE']);
});

it('prepares only selected kinds and embedded subsets, without annotation template evaluation', async () => {
  const { catalog, settings } = itemFixture();
  settings.headingTemplate = '{% invalid %}';
  settings.commentTitleTemplate = '{{ comment.note | strip_html }}';
  settings.commentWorkbenchColumns = [{ name: 'Title', template: '{{ comment.title }}' }];
  const rows = await projectItemCatalog(catalog, 'comments', settings, new Templates(new MemoryVault()), undefined, new Set(['user-12345:COMMENT1']));
  expect(rows.map(row => row.columns)).toEqual([['First research question']]);
  expect(catalog.annotations[0]!.annotation.heading).toBe(''); expect(catalog.comments).toHaveLength(1); expect(catalog.attachments).toBeUndefined();
});

it('searches the current Comment or Attachment independently of siblings and parent fields', async () => {
  const { catalog, settings } = itemFixture(), templates = new Templates(new MemoryVault());
  const comments = await projectItemCatalog(catalog, 'comments', settings, templates);
  const attachments = await projectItemCatalog(catalog, 'attachments', settings, templates);
  const query = { rules: [], join: 'all' as const, target: 'items' as const };
  expect(queryRows(comments, { ...query, text: 'research' })).toEqual(['user-12345:COMMENT1']);
  expect(queryRows(comments, { ...query, text: 'diversity' })).toEqual([]);
  expect(queryRows(comments, { ...query, target: 'references', text: 'diversity' })).toHaveLength(2);
  expect(queryRows(attachments, { ...query, text: 'memo' })).toEqual(['user-12345:ATTACH01']);
  const graph = projectQueryGraph(catalog, html => html.replace(/<[^>]+>/g, ' ')), references = projectReferences(catalog);
  const search = (rows: typeof comments, text: string) => searchQueryFilters(rows, references, graph, { text, rules: [], join: 'all' }).matches;
  expect(search(comments, 'research')).toEqual(['user-12345:COMMENT1']);
  expect(search(comments, 'note:research')).toEqual(['user-12345:COMMENT1']);
  expect(search(comments, 'comment:research')).toEqual(['user-12345:COMMENT1']);
  expect(search(comments, 'reference:(note:research)')).toEqual(['user-12345:COMMENT1']);
  expect(search(comments, 'reference:(comment:research)')).toEqual(['user-12345:COMMENT1']);
  expect(search(attachments, 'reference:(attachment:filename:paper.pdf)')).toEqual(['user-12345:ATTACH01']);
  expect(search(attachments, 'attachment:filename:paper.pdf')).toEqual(['user-12345:ATTACH01']);
  expect(search(comments, 'annotation:dispersal')).toEqual([]);
});

it('keeps missing and partial attachment full text unknown under negation', async () => {
  const { catalog, settings } = itemFixture();
  const rows = await projectItemCatalog(catalog, 'attachments', settings, new Templates(new MemoryVault()));
  const graph = projectQueryGraph(catalog, html => html), references = projectReferences(catalog);
  const query = { text: '-content:absent', rules: [], join: 'all' as const };
  expect(searchQueryFilters(rows, references, graph, query).matches).toEqual([]);
  const loaded = applyQueryContent(graph, [{ item: catalog.items.find(item => item.key === 'ATTACH01')!, content: 'available text', indexState: 'partial' }]);
  expect(searchQueryFilters(rows, references, loaded, query).matches).toEqual([]);
});

it('shares catalog loading and atomically refreshes all four requested workbenches', async () => {
  const requested: WorkbenchKind[] = []; let loads = 0;
  const session = new WorkbenchSession(async () => { loads++; return {} as WorkbenchSnapshot; }, async (_snapshot, kind) => { requested.push(kind); return []; });
  const kinds = Object.keys(RECORD_WORKBENCH_DEFINITIONS) as WorkbenchKind[];
  await Promise.all(kinds.map(kind => session.ensure(kind)));
  expect(loads).toBe(1); kinds.forEach(kind => expect(workbenchRows(session.snapshot!, kind)).toEqual([]));
  await session.refresh(); expect(loads).toBe(2); expect(requested).toHaveLength(8);
});

it('has independent persisted defaults for both new workbenches and file-renaming choice', () => {
  const settings = defaultSettings(); expect(settings.attachmentRenameFile).toBe(true);
  const loaded = loadSettings({ attachmentRenameFile: false, commentWorkbenchSearchTarget: 'custom', commentWorkbenchDefaultGroup: 'reference' });
  expect(loaded.attachmentRenameFile).toBe(false); expect(loaded.commentWorkbenchSearchTarget).toBe('custom');
  expect(loaded.attachmentWorkbenchSearchTarget).toBe('items');
  expect(workbenchConfiguration(loaded, 'comments').group).toBe('reference');
  expect(workbenchConfiguration(loaded, 'attachments').group).toBe('none');
  expect(workbenchSearchTargets('annotations')).not.toHaveProperty('items');
  expect(workbenchSearchTargets('comments')).not.toHaveProperty('annotations'); expect(loaded.annotationWorkbenchColumns).toEqual(settings.annotationWorkbenchColumns);
});

it('opens a newly requested workbench after an output operation releases the shared lock', async () => {
  const session = new WorkbenchSession(async () => ({} as WorkbenchSnapshot), async () => []);
  await session.ensure('annotations');
  let finish!: () => void;
  const running = session.run(() => new Promise<void>(resolve => { finish = resolve; }));
  let ready = false;
  const opening = session.ensure('comments').then(() => { ready = true; });
  await Promise.resolve(); expect(ready).toBe(false);
  finish(); await running; await opening;
  expect(ready).toBe(true); expect(session.snapshot!.commentRows).toEqual([]);
});
