import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Cite } from '@citation-js/core';
import { buildCatalog } from '../src/catalog';
import { defaultSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { projectAnnotationCatalog, projectReferenceCatalog } from '../src/workbench/model';
import { queryRows } from '../src/workbench/query';
import { projectReferences } from '../src/workbench/reference-search';
import { prepareSearchRows, restoreSearchRows, serializeSearchRows } from '../src/workbench/search-data';
import { WorkbenchSession, type WorkbenchSnapshot } from '../src/workbench/session';
import { renderTabular } from '../src/workbench/tabular';
import { fixture, MemoryVault } from './fixtures';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('workbench startup', () => {
  it('opens both default row sets and transfers search data without formatting any citations', async () => {
    const format = vi.spyOn(Cite.prototype, 'format');
    const settings = defaultSettings(), { catalog } = fixture(settings), templates = new Templates(new MemoryVault());
    const references = projectReferences(catalog);
    const annotationRows = await projectAnnotationCatalog(catalog, settings, templates, references);
    const referenceRows = await projectReferenceCatalog(catalog, settings, templates, references);
    const workerRows = restoreSearchRows(structuredClone(serializeSearchRows([...annotationRows, ...referenceRows])));
    await prepareSearchRows(workerRows, { text: 'Lovelace', rules: [], join: 'all' }, vi.fn());
    expect(queryRows(workerRows, { text: '', rules: [], join: 'all' })).toHaveLength(3);
    expect(queryRows(workerRows, { text: 'Lovelace', rules: [], join: 'all' })).toHaveLength(3);
    expect(Object.keys(referenceRows[0]!.fields)).toContain('reference.citation.apaLong');
    expect(format).not.toHaveBeenCalled();
  });

  it('keeps citation filters and custom searches working in the worker, caching each requested form per reference', async () => {
    const format = vi.spyOn(Cite.prototype, 'format');
    const settings = defaultSettings(), { catalog } = fixture(settings);
    const rows = restoreSearchRows(structuredClone(serializeSearchRows(await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault())))));
    const filter = { text: '', rules: [{ field: 'reference.citation.apaLong', mode: 'contains' as const, value: 'Lovelace, A.', negate: false }], join: 'all' as const };
    await prepareSearchRows(rows, filter, vi.fn());
    expect(queryRows(rows, filter)).toHaveLength(2);
    expect(format).toHaveBeenCalledTimes(1);
    expect(queryRows(rows, filter)).toHaveLength(2);
    expect(format).toHaveBeenCalledTimes(1);
    expect(queryRows(rows, { ...filter, rules: [], text: '"(Lovelace, 2024)"', target: 'custom' })).toHaveLength(2);
    expect(format).toHaveBeenCalledTimes(3);
  });

  it('prepares citation searches in yielding batches and respects library, collection and pool scope', async () => {
    const format = vi.spyOn(Cite.prototype, 'format');
    const settings = defaultSettings(), { catalog } = fixture(settings);
    const rows = restoreSearchRows(structuredClone(serializeSearchRows(await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault())))));
    const filter = { text: '', rules: [{ field: 'reference.citation.apaShort', mode: 'not-empty' as const, value: '', negate: false }], join: 'all' as const };
    await prepareSearchRows(rows, { ...filter, libraries: ['group-2:'] }, vi.fn());
    await prepareSearchRows(rows, { ...filter, collections: ['user:OTHER'] }, vi.fn());
    await prepareSearchRows(rows, { ...filter, pool: [] }, vi.fn());
    expect(format).not.toHaveBeenCalled();
    const progress = vi.fn(), yielded = vi.fn();
    setTimeout(yielded, 0);
    await prepareSearchRows(Array.from({ length: 51 }, () => rows[0]!), filter, progress);
    expect(yielded).toHaveBeenCalledOnce();
    expect(progress).toHaveBeenCalledTimes(4);
    expect(format).toHaveBeenCalledTimes(1);
    expect(queryRows(rows, filter)).toHaveLength(2);
  });

  it('restores and caches BibTeX fields in the search worker', async () => {
    const format = vi.spyOn(Cite.prototype, 'format');
    const settings = defaultSettings(), { catalog } = fixture(settings);
    const rows = restoreSearchRows(structuredClone(serializeSearchRows(await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault())))));
    const query = { text: '', rules: [{ field: 'reference.citation.bibtex', mode: 'contains' as const, value: '@article{lovelace2024,', negate: false }], join: 'all' as const };
    expect(format).not.toHaveBeenCalled();
    await prepareSearchRows(rows, query, vi.fn());
    expect(queryRows(rows, query)).toHaveLength(2);
    expect(queryRows(rows, query)).toHaveLength(2);
    expect(format).toHaveBeenCalledTimes(1);
  });

  it('formats configured citation columns, templates, previews and exported fields on demand', async () => {
    const format = vi.spyOn(Cite.prototype, 'format');
    const settings = defaultSettings(), { catalog } = fixture(settings), templates = new Templates(new MemoryVault());
    const context = catalog.references[0]!;
    const rows = await projectReferenceCatalog(catalog, settings, templates);
    expect(format).not.toHaveBeenCalled();
    expect(await templates.renderText('{{ reference.citation.apaShort }}', context, settings)).toBe('(Lovelace, 2024)');
    expect(format).toHaveBeenCalledTimes(1);
    expect(renderTabular(rows.map(row => row.fields), ['reference.citation.apaShort'], 'csv')).toContain('(Lovelace, 2024)');
    expect(format).toHaveBeenCalledTimes(1);
    expect(context.reference.citation!.apaLong).toContain('Lovelace, A. (2024).');
    expect(format).toHaveBeenCalledTimes(2);
    settings.referenceWorkbenchColumns = [{ name: 'Citation', template: '{{ reference.citation.apaLong }}' }];
    expect((await projectReferenceCatalog(catalog, settings, templates))[0]!.columns[0]).toContain('Lovelace, A.');
    expect(structuredClone(context).reference.citation).toEqual({ apaLong: context.reference.citation!.apaLong, apaShort: '(Lovelace, 2024)', bibtex: expect.stringContaining('@article{lovelace2024,') });
    expect(format).toHaveBeenCalledTimes(3);
  });

  it('keeps worker citation caches separate for equal item keys in different libraries and refreshes', async () => {
    const settings = defaultSettings(), { records, collections } = fixture(settings);
    const other = structuredClone(records);
    for (const record of other) record.library = { type: 'group', id: 2 };
    other[0]!.data.date = '2025';
    const project = async () => restoreSearchRows(structuredClone(serializeSearchRows(await projectReferenceCatalog(
      buildCatalog([...records, ...other], collections, settings), settings, new Templates(new MemoryVault())))));
    const rule = { text: '', rules: [{ field: 'reference.citation.apaShort', mode: 'contains' as const, value: '2025', negate: false }], join: 'all' as const };
    expect(queryRows(await project(), rule)).toEqual(['group-2:PARENT01']);
    other[0]!.data.date = '2026';
    expect(queryRows(await project(), rule)).toEqual([]);
  });

  it('prepares reference rows without evaluating annotation templates, then prepares annotations when requested', async () => {
    const settings = defaultSettings();
    settings.headingTemplate = '{% invalid %}';
    const { catalog } = fixture(settings);
    const load = vi.fn(async () => ({ catalog, settings, references: projectReferences(catalog) } as WorkbenchSnapshot));
    const project = vi.fn((snapshot: WorkbenchSnapshot, kind: import('../src/workbench/configuration').WorkbenchKind) =>
      (kind === 'references' ? projectReferenceCatalog : projectAnnotationCatalog)(snapshot.catalog, settings, new Templates(new MemoryVault()), snapshot.references));
    const session = new WorkbenchSession(load, project);
    await session.ensure('references');
    expect(session.snapshot!.referenceRows).toHaveLength(1);
    expect(session.snapshot!.annotationRows).toBeUndefined();
    expect(catalog.annotations[0]!.annotation.heading).toBe('');
    await session.ensure('references');
    expect(load).toHaveBeenCalledTimes(1); expect(project).toHaveBeenCalledTimes(1);
    await expect(session.ensure('annotations')).rejects.toThrow();
  });

  it('shares concurrent openings and atomically refreshes every requested row set', async () => {
    const load = vi.fn(async () => ({}) as WorkbenchSnapshot);
    let release!: () => void;
    const pause = new Promise<void>(resolve => { release = resolve; });
    const project = vi.fn(async (_snapshot: WorkbenchSnapshot, _kind: import('../src/workbench/configuration').WorkbenchKind) => { await pause; return []; });
    const session = new WorkbenchSession(load, project);
    const first = session.ensure('references'), second = session.ensure('annotations'), third = session.ensure('references');
    expect(session.snapshot).toBeUndefined();
    release(); await Promise.all([first, second, third]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(project.mock.calls.map(call => call[1])).toEqual(['references', 'annotations']);
    const previous = session.snapshot;
    await session.refresh();
    expect(session.snapshot).not.toBe(previous);
    expect(session.snapshot).toMatchObject({ annotationRows: [], referenceRows: [] });
    expect(project.mock.calls.map(call => call[1])).toEqual(['references', 'annotations', 'references', 'annotations']);
  });
});


describe('global filter policy refresh', () => {
  it('locks changes, clears stale records on refresh failure, and rejects captured actions', async () => {
    const settings = defaultSettings();
    const load = vi.fn(async () => ({ settings: structuredClone(settings), catalog: fixture(settings).catalog, references: [] } as unknown as WorkbenchSnapshot));
    const session = new WorkbenchSession(load, async () => []);
    await session.ensure('references');
    const previous = session.snapshot!;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const change = session.reconfigure(async () => { await pending; settings.globalFilters.tags.exclusions.rules = [{ field: 'tag', predicate: 'equals', value: 'theory' }]; });
    await expect(session.run(async () => {})).rejects.toThrow('running');
    await expect(session.reconfigure(async () => {})).rejects.toThrow('Wait');
    load.mockRejectedValueOnce(new Error('offline'));
    release(); await expect(change).rejects.toThrow('offline');
    expect(session.snapshot).toBeUndefined();
    await expect(session.run(async () => {})).rejects.toThrow('Refresh');
    await session.refresh();
    expect(() => session.assertGlobalFilters(previous.settings)).toThrow('Global filters changed');
    expect(() => session.assertGlobalFilters(settings)).not.toThrow();
    expect(session.snapshot!.referenceRows).toEqual([]);
    const current = session.snapshot;
    await expect(session.reconfigure(async () => { throw new Error('save failed'); })).rejects.toThrow('save failed');
    expect(session.snapshot).toBe(current);
    expect(session.busy).toBe(false);
  });
});

// Match the browser worker that executes this service in Obsidian.
beforeEach(() => { vi.stubGlobal('self', globalThis); });
