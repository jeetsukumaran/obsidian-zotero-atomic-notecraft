import { writeAPI, isWriteCall } from './write-api-fixture';
import { ZoteroWriteClient } from '../src/workbench/write-client';
import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings, loadSettings } from '../src/defaults';
import { Templates } from '../src/templates';
import { buildCatalog } from '../src/catalog';
import { projectAnnotationCatalog, WorkbenchFlags, type WorkbenchRow } from '../src/workbench/model';
import { queryRows, type WorkbenchQuery } from '../src/workbench/query';
import { AnnotationWriter } from '../src/workbench/writes';
import { WorkbenchSession, type WorkbenchSnapshot } from '../src/workbench/session';
import { defaultFormatting, exportDocument, renderDocument } from '../src/workbench/documents';
import { renderTabular } from '../src/workbench/tabular';
import { AnnotationExporter } from '../src/exporter';
import type { WorkbenchColumn } from '../src/types';
import type { HttpOptions, HttpRequest } from '../src/zotero';
import { fixture, MemoryVault, png } from './fixtures';

describe('workbench query and selection', () => {
  it('retains per-column width and wrapping across saved settings, reordering and custom templates', () => {
    const columns = defaultSettings().annotationWorkbenchColumns;
    columns[0]!.widthPreference = 'long'; columns[0]!.wrap = true;
    const order = columns.pop()!;
    order.widthPreference = 'short'; order.wrap = true; columns.unshift(order);
    expect(loadSettings({ annotationWorkbenchColumns: columns }).annotationWorkbenchColumns).toEqual(columns);
    const custom = [{ name: 'Renamed', template: '{{ annotation.annotationSortIndex }}', widthPreference: 'long' as const, wrap: true },
      { name: 'Order', template: '{{ reference.title }}', widthPreference: 'compact' as const, wrap: false }];
    expect(loadSettings({ annotationWorkbenchColumns: custom }).annotationWorkbenchColumns).toEqual(custom);
    const legacy = [{ name: 'Order', template: '{{ annotation.annotationSortIndex }}' }];
    expect(loadSettings({ annotationWorkbenchColumns: legacy }).annotationWorkbenchColumns[0]).toEqual({ ...legacy[0], widthPreference: 'default', wrap: false });
    expect(loadSettings({ annotationWorkbenchColumns: [] }).annotationWorkbenchColumns).toEqual([]);
    const malformed = JSON.parse('{"annotationWorkbenchColumns":[{"name":"Custom","template":"text","widthPreference":"huge","wrap":"true"}]}');
    expect(loadSettings(malformed).annotationWorkbenchColumns[0]).toEqual({ name: 'Custom', template: 'text', widthPreference: 'default', wrap: false });
  });
  it('renames only the former built-in Tags column while preserving presentation', () => {
    const columns: WorkbenchColumn[] = [{ name: 'Keywords', template: '{{ annotation.tagsCombined.string }}', widthPreference: 'default' as const, wrap: false }];
    const tags: WorkbenchColumn = columns[0]!;
    tags.name = 'Tags'; tags.template = '{{ annotation.tagsCombined.string }}'; delete tags.content; tags.widthPreference = 'long'; tags.wrap = true;
    const custom = { name: 'Tags', template: '{{ annotation.tags.string }}', widthPreference: 'short' as const, wrap: false };
    columns.push(custom);
    const loaded = loadSettings({ annotationWorkbenchColumns: columns }).annotationWorkbenchColumns;
    expect(loaded[0]).toEqual({ ...tags, name: 'Keywords', template: '{{ annotation.tagsCombined.list }}', content: 'list' });
    expect(loaded.at(-1)).toEqual(custom);
  });
  it('defaults new and migrated settings to no grouping, preserving an explicit preference', () => {
    expect(defaultSettings().annotationWorkbenchDefaultGroup).toBe('none');
    expect(loadSettings({ annotationsBase: 'existing' }).annotationWorkbenchDefaultGroup).toBe('none');
    expect(loadSettings({ annotationWorkbenchDefaultGroup: 'reference' }).annotationWorkbenchDefaultGroup).toBe('reference');
  });
  it('does not combine fuzzy characters from unrelated fields', async () => {
    const settings = defaultSettings(); settings.annotationWorkbenchSearchReference = false;
    settings.annotationWorkbenchColumns = [{ name: 'First', template: 'ab' }, { name: 'Second', template: 'cd' }];
    const rows = await projectAnnotationCatalog(fixture().catalog, settings, new Templates(new MemoryVault()));
    expect(queryRows(rows, { target: 'custom', text: 'abcd', rules: [], join: 'all' })).toEqual([]);
    expect(queryRows(rows, { target: 'custom', text: 'ab cd', rules: [], join: 'all' })).toHaveLength(2);
  });
  it('queries full text, hidden computed fields and normalized native fields independently of displayed columns', async () => {
    const settings = defaultSettings();
    settings.annotationWorkbenchColumns = [{ name: 'Short', template: '{{ annotation.highlight | clip: 5 }}' }];
    settings.annotationWorkbenchSearchFields = [{ name: 'Extra', template: '{{ annotation.comment | upcase }}' }];
    const rows = await projectAnnotationCatalog(fixture().catalog, settings, new Templates(new MemoryVault()));
    expect(rows[0]!.fields['reference.authors']).toBe('Ada Lovelace');
    expect(Object.keys(rows[0]!.fields).some(key => key.startsWith('reference.authors.'))).toBe(false);
    const query: WorkbenchQuery = { text: 'Lovelace', join: 'all', rules: [] };
    expect(queryRows(rows, query)).toHaveLength(2);
    expect(queryRows(rows, { ...query, target: 'annotations', text: 'dispersal' })).toEqual([rows[0]!.id]);
    expect(queryRows(rows, { ...query, text: '', rules: [{ field: 'annotation.highlight', mode: 'contains', value: 'second influence', negate: false }] })).toEqual([rows[0]!.id]);
    const rules = [{ field: 'annotation.highlight', mode: 'regex' as const, value: '^Diversity', negate: false }, { field: 'annotation.comment', mode: 'contains' as const, value: 'richness', negate: false }];
    expect(queryRows(rows, { ...query, text: '', rules, join: 'any' })).toHaveLength(2);
    expect(queryRows(rows, { ...query, text: '', rules, join: 'all' })).toHaveLength(0);
    expect(() => queryRows(rows, { ...query, rules: [{ ...rules[0]!, value: '[' }] })).toThrow();
    expect(queryRows(rows, { ...query, text: '', rules: [{ ...rules[0]!, negate: true }] })).toEqual([rows[1]!.id]);
  });

  it('matches missing, blank and whitespace-only fields without requiring a value', async () => {
    const base = (await projectAnnotationCatalog(fixture().catalog, defaultSettings(), new Templates(new MemoryVault())))[0]!;
    const values: Record<string, string>[] = [{}, { field: '' }, { field: ' \n\t' }, { field: '0' }, { field: 'value' }];
    const rows = values.map((fields, i): WorkbenchRow => ({ ...base, id: String(i), fields }));
    const query: WorkbenchQuery = { text: '', join: 'all', rules: [{ field: 'field', mode: 'empty', value: '', negate: false }] };
    expect(queryRows(rows, query)).toEqual(['0', '1', '2']);
    query.rules[0]!.mode = 'not-empty';
    expect(queryRows(rows, query)).toEqual(['3', '4']);
    query.rules[0]!.negate = true;
    expect(queryRows(rows, query)).toEqual(['0', '1', '2']);
  });

  it('derives image presence from image and ink annotations without accessing cached files', async () => {
    const { catalog } = fixture();
    const project = () => projectAnnotationCatalog(catalog, defaultSettings(), new Templates(new MemoryVault()));
    const rows = await project();
    const query: WorkbenchQuery = { text: '', join: 'all', rules: [{ field: 'annotation.hasImage', mode: 'is-true', value: '', negate: false }] };
    expect(queryRows(rows, query)).toEqual([rows[1]!.id]);
    query.rules[0]!.mode = 'is-false';
    expect(queryRows(rows, query)).toEqual([rows[0]!.id]);
    catalog.annotations[1]!.annotation.annotationType = 'ink';
    expect((await project())[1]!.fields['annotation.hasImage']).toBe('true');
  });

  it('compares whole local calendar days across timestamp formats, excluding the chosen day', async () => {
    const base = (await projectAnnotationCatalog(fixture().catalog, defaultSettings(), new Templates(new MemoryVault())))[0]!;
    const dates = ['2024-05-01T23:59:59', '2024-05-02 00:00:00', '2024-05-02T23:59:59', '2024-05-03', '2024-05-03T01:30:00', '', 'invalid', '2024-02-30', '2024-05-03T25:00:00Z'];
    const rows = dates.map((date, i) => ({ ...base, id: String(i), fields: { date } }));
    const query: WorkbenchQuery = { text: '', join: 'all', rules: [{ field: 'date', mode: 'before', value: '2024-05-02', negate: false }] };
    expect(queryRows(rows, query)).toEqual(['0']);
    query.rules[0]!.mode = 'after';
    expect(queryRows(rows, query)).toEqual(['3', '4']);
    query.rules[0]!.value = '2024-02-30';
    expect(() => queryRows(rows, query)).toThrow('valid date');
    query.rules[0]!.value = '2024-02-29';
    expect(queryRows(rows, query)).toEqual(['0', '1', '2', '3', '4']);
  });

  it('negates only one rule, respecting all/any joins and collection and pool bounds', async () => {
    const rows = await projectAnnotationCatalog(fixture().catalog, defaultSettings(), new Templates(new MemoryVault()));
    const query: WorkbenchQuery = { text: '', join: 'all', rules: [
      { field: 'annotation.hasImage', mode: 'is-true', value: '', negate: true },
      { field: 'annotation.highlight', mode: 'empty', value: '', negate: false },
    ] };
    expect(queryRows(rows, query)).toEqual([]);
    query.join = 'any';
    expect(queryRows(rows, query)).toEqual(rows.map(row => row.id));
    expect(queryRows(rows, { ...query, pool: [rows[0]!.id] })).toEqual([rows[0]!.id]);
    expect(queryRows(rows, { ...query, collections: ['nonexistent'] })).toEqual([]);
  });

  it('filters entire libraries including uncollected annotations while retaining query and subset bounds', async () => {
    const { records, collections } = fixture();
    const groupLibrary = { type: 'group' as const, id: 12345, name: 'Research group' };
    const groupRecords = records.map(record => ({ ...structuredClone(record), library: groupLibrary }));
    records[0]!.data.collections = [];
    const settings = defaultSettings();
    const catalog = buildCatalog([...records, ...groupRecords], [...collections, ...collections.map(record => ({ ...record, library: groupLibrary }))], settings);
    const rows = await projectAnnotationCatalog(catalog, settings, new Templates(new MemoryVault()));
    const personal = rows.filter(row => row.library === 'user-12345:').map(row => row.id);
    const group = rows.filter(row => row.library === 'group-12345:').map(row => row.id);
    const query: WorkbenchQuery = { text: '', join: 'all', rules: [], libraries: ['user-12345:'] };
    expect(personal).toHaveLength(2); expect(group).toHaveLength(2);
    expect(rows.filter(row => personal.includes(row.id)).every(row => !row.collections.length)).toBe(true);
    expect(queryRows(rows, query)).toEqual(personal);
    expect(queryRows(rows, { ...query, libraries: ['group-12345:'] })).toEqual(group);
    expect(queryRows(rows, { ...query, target: 'annotations', text: 'dispersal' })).toEqual(['zotero-user-12345-ANNOT001']);
    expect(queryRows(rows, { ...query, pool: [personal[0]!, group[0]!] })).toEqual([personal[0]!]);
    expect(queryRows(rows, { ...query, pool: group })).toEqual([]);
    expect(queryRows(rows, { ...query, collections: ['group-12345:COLLECT2'] })).toEqual([]);
  });

  it('starts unflagged and targets all filtered rows without expanding a child pool', () => {
    const { catalog } = fixture(); const [first, second] = catalog.annotations;
    const contexts = new Map(catalog.annotations.map(context => [context.zt.stableID, context]));
    const flags = new WorkbenchFlags([first!.zt.stableID]);
    expect(flags.flagged(first!.zt.stableID)).toBe(false);
    expect(flags.flagged(second!.zt.stableID)).toBe(false);
    expect(flags.targets(contexts.keys(), contexts)).toEqual([first]);
    expect(flags.targets(contexts.keys(), contexts, 'flagged')).toEqual([]);
    flags.flag([second!.zt.stableID], true);
    expect(flags.flaggedIDs.size).toBe(0);
    flags.flag([first!.zt.stableID], true);
    expect(flags.targets(contexts.keys(), contexts, 'flagged')).toEqual([first]);
    expect(flags.targets([second!.zt.stableID], contexts)).toEqual([]);
    flags.flag([first!.zt.stableID], false);
    expect(flags.targets(contexts.keys(), contexts, 'flagged')).toEqual([]);
    contexts.delete(first!.zt.stableID); expect(flags.targets([first!.zt.stableID], contexts)).toEqual([]);
    const unbounded = new WorkbenchFlags(); unbounded.flag(['existing'], true);
    expect(unbounded.flagged('newly-loaded')).toBe(false);
  });

  it('keeps flags independent of mouse selection and bounds every action target by the filtered pool', () => {
    const contexts = fixture().catalog.annotations;
    const [first, second] = contexts.map(context => context.zt.stableID) as [string, string];
    const lookup = new Map(contexts.map(context => [context.zt.stableID, context]));
    const flags = new WorkbenchFlags(); flags.flag([second], true);
    const mouseSelected = new Set([first]);
    expect(flags.targets([second, first], lookup, 'flagged').map(context => context.zt.stableID)).toEqual([second]);
    expect(flags.targets([second, first], lookup, 'unflagged', mouseSelected)).toEqual([contexts[0]]);
    expect(flags.targets([second, first], lookup, 'mouse-selected', mouseSelected)).toEqual([contexts[0]]);
    expect(flags.targets([second, first], lookup, 'all-filtered', mouseSelected)).toEqual([...contexts].reverse());
    expect(flags.visible([first, second], 'unflagged')).toEqual([first]);
    expect(flags.visible([first, second], 'flagged')).toEqual([second]);
    expect(flags.visible([first, second], 'all')).toEqual([first, second]);
    expect(flags.targets([second], lookup, 'mouse-selected', mouseSelected)).toEqual([]);
    const child = new WorkbenchFlags([first]);
    for (const target of ['flagged', 'unflagged', 'mouse-selected', 'all-filtered'] as const) {
      expect(child.targets([second, first, 'missing'], lookup, target, new Set([first, second])).every(context => context.zt.stableID === first)).toBe(true);
    }
  });

  it('publishes complete snapshots and serializes operations across views', async () => {
    let release!: () => void;
    const session = new WorkbenchSession(async () => { await new Promise<void>(resolve => { release = resolve; }); return {} as WorkbenchSnapshot; }, async () => []);
    const refresh = session.refresh();
    expect(session.snapshot).toBeUndefined();
    await expect(session.run(async () => undefined)).rejects.toThrow('running');
    release(); await refresh; expect(session.snapshot).toEqual({});
    await session.run(async () => { await expect(session.run(async () => undefined)).rejects.toThrow('running'); });
    expect(session.busy).toBe(false);
  });

  it('blocks further operations if a refresh after a write fails', async () => {
    let fail = false;
    const session = new WorkbenchSession(async () => { if (fail) throw new Error('offline'); return {} as WorkbenchSnapshot; }, async () => []);
    await session.refresh(); await session.run(async () => session.invalidate());
    fail = true; await expect(session.refresh()).rejects.toThrow('offline');
    await expect(session.run(async () => undefined)).rejects.toThrow('Refresh');
    fail = false; await session.refresh(); await session.run(async () => undefined);
    expect(session.needsRefresh).toBe(false);
  });
});

function localAPI() {
  const { records, catalog } = fixture();
  const api = writeAPI(records, 'instance-A');
  return { ...api, contexts: structuredClone(catalog.annotations), writer: new AnnotationWriter(api.client), failWrite: () => api.fail() };
}

describe('reviewed annotation writes', () => {
  it('explains a failed review connection without attempting a write or retrying', async () => {
    const calls: string[] = [];
    const writer = new AnnotationWriter(new ZoteroWriteClient('http://127.0.0.1:23119', async (url, options) => {
      calls.push(`${options?.method} ${url}`);
      throw new Error('net::ERR_EMPTY_RESPONSE');
    }));
    const review = writer.review(fixture().catalog.annotations, { kind: 'delete' });
    await expect(review).rejects.toThrow('Could not communicate with Zotero at http://127.0.0.1:23119');
    await expect(review).rejects.toThrow('Zotero Settings → Advanced');
    await expect(review).rejects.toThrow('Details: net::ERR_EMPTY_RESPONSE');
    expect(calls).toEqual(['GET http://127.0.0.1:23119/api/']);
  });
  it('accepts equivalent database/API tag representations without ignoring tag changes', async () => {
    const api = localAPI(); api.contexts[0]!.raw.annotation.data.tags = [{ type: 0, tag: 'theory' }];
    await expect(api.writer.review([api.contexts[0]!], { kind: 'delete' })).resolves.toHaveProperty('items.length', 1);
    api.contexts[0]!.raw.annotation.data.tags = [{ type: 1, tag: 'theory' }];
    await expect(api.writer.review([api.contexts[0]!], { kind: 'delete' })).rejects.toThrow('changed');
  });
  it('stops after authorization is denied without prompting for every target', async () => {
    const { catalog, records } = fixture(); const calls: string[] = [];
    const writer = new AnnotationWriter(new ZoteroWriteClient('http://127.0.0.1:23119', async (url, options) => {
      calls.push(`${options?.method ?? 'GET'} ${url}`);
      return { status: url.endsWith('/authorize') ? 403 : 200, text: JSON.stringify(records.find(record => url.endsWith(record.key)) ?? {}), headers: { 'Zotero-Server-ID': 'instance-A' } };
    }));
    const review = await writer.review(catalog.annotations, { kind: 'delete' });
    const results = await writer.apply(review, () => {});
    expect(results).toHaveLength(1); expect(results[0]!.status).toBe('failed');
    expect(calls.filter(call => call.includes('/authorize'))).toHaveLength(1);
    expect(calls.some(call => call.startsWith('DELETE'))).toBe(false);
  });
  it('preserves unrelated tags, keeps local versions separate from database versions, and reuses remembered authorization', async () => {
    const api = localAPI(); api.contexts[0]!.raw.annotation.version = 999;
    const review = await api.writer.review(api.contexts, { kind: 'add-tags', tags: ['new', 'theory'] });
    expect(api.calls.every(call => !isWriteCall(call))).toBe(true);
    const results = await api.writer.apply(review, () => {});
    expect(results.map(result => result.status)).toEqual(['changed', 'changed']);
    expect(api.records[2]!.data.tags).toEqual([{ tag: 'theory' }, { tag: 'new' }]);
    expect(api.calls.filter(call => call.url.endsWith('/authorize'))).toHaveLength(1);
  });
  it('refuses mismatched items and skips edits made after review', async () => {
    const api = localAPI();
    const review = await api.writer.review([api.contexts[0]!], { kind: 'delete' });
    api.records[2]!.version++;
    expect((await api.writer.apply(review, () => {}))[0]!.status).toBe('failed');
    expect(api.calls.some(call => call.options?.method === 'DELETE')).toBe(false);
    api.records[2]!.data.itemType = 'attachment';
    await expect(api.writer.review([api.contexts[0]!], { kind: 'delete' })).rejects.toThrow('does not match');
  });
  it('does not retry an uncertain write, stops subsequent writes, and rejects an instance change', async () => {
    const api = localAPI(); const review = await api.writer.review(api.contexts, { kind: 'delete' }); api.failWrite();
    const outcomes = await api.writer.apply(review, () => {});
    expect(outcomes).toHaveLength(2); expect(outcomes.every(outcome => outcome.status === 'unknown')).toBe(true);
    expect(api.calls.filter(call => call.options?.method === 'DELETE')).toHaveLength(1);
    const other = localAPI(); const otherReview = await other.writer.review(other.contexts, { kind: 'delete' }); other.changeServer();
    expect((await other.writer.apply(otherReview, () => {})).every(outcome => outcome.status === 'failed')).toBe(true);
    expect(other.calls.some(call => call.options?.method === 'DELETE')).toBe(false);
  });
  it('removes only requested annotation tags and deletes only the reviewed annotation', async () => {
    const api = localAPI();
    const tags = await api.writer.review([api.contexts[0]!], { kind: 'remove-tags', tags: ['theory'] });
    await api.writer.apply(tags, () => {}); expect(api.records[2]!.data.tags).toEqual([]);
    const deletion = await api.writer.review([api.contexts[1]!], { kind: 'delete' });
    await api.writer.apply(deletion, () => {});
    expect(api.records.map(record => record.key)).toEqual(['PARENT01', 'ATTACH01', 'ANNOT001']);
  });
});

describe('selection documents', () => {
  it('exports captured CSV and JSON fields in view order without reading images or rendering notes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'annotation-table-test-'));
    try {
      const settings = defaultSettings(), vault = new MemoryVault(), contexts = fixture().catalog.annotations;
      // A data export must not depend on note templates or missing image assets.
      settings.annotationsBase = '{% broken'; settings.bodyTemplate = '{% broken';
      const exporter = new AnnotationExporter(vault, settings, async () => { throw new Error('Must not load assets'); });
      const fields = ['column.Comment', 'zt.stableID', 'missing'];
      const rows = [
        { 'column.Comment': 'α, "quoted"\r\nnext line', 'zt.stableID': contexts[1]!.zt.stableID, extra: 'omitted' },
        { 'column.Comment': '', 'zt.stableID': contexts[0]!.zt.stableID, extra: 'omitted' },
      ];
      for (const format of ['csv', 'json'] as const) {
        const options = { format, fields, title: 'Data', base: directory, filename: `data.${format}`, destination: 'file' as const };
        const result = await exportDocument(vault, exporter, settings, [...contexts].reverse(), options, async () => { throw new Error('Must not print'); }, undefined, rows);
        const content = await readFile(result.path, 'utf8');
        if (format === 'json') expect(JSON.parse(content)).toEqual(rows.map(row => ({ 'column.Comment': row['column.Comment'], 'zt.stableID': row['zt.stableID'], missing: '' })));
        else expect(content).toBe(`"column.Comment","zt.stableID","missing"\r\n"α, ""quoted""\r\nnext line","${contexts[1]!.zt.stableID}",""\r\n"","${contexts[0]!.zt.stableID}",""\r\n`);
        await expect(exportDocument(vault, exporter, settings, contexts, options, async () => new Uint8Array(), undefined, rows)).rejects.toThrow('already exists');
        expect(await readFile(result.path, 'utf8')).toBe(content);
      }
      expect(vault.files.size).toBe(0);
      expect(() => renderTabular(rows, [], 'csv')).toThrow('at least one field');
      expect(() => renderTabular(rows, ['missing', 'missing'], 'json')).toThrow('unique');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  it('exports literal filenames outside the vault and never replaces an existing file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'annotation-file-test-'));
    try {
      const vault = new MemoryVault(), settings = defaultSettings(), contexts = fixture().catalog.annotations;
      const exporter = new AnnotationExporter(vault, settings, async () => []);
      const options = { title: 'Selected', base: join(directory, 'nested'), filename: '{{literal}}.html', format: 'html' as const, destination: 'file' as const,
        formatting: { ...defaultFormatting(), includeComments: false, includeTags: false, includeReference: false, fontSize: 22 } };
      const result = await exportDocument(vault, exporter, settings, contexts, options, async () => new Uint8Array());
      expect(result.path).toBe(join(directory, 'nested', '{{literal}}.html'));
      const html = await readFile(result.path, 'utf8');
      expect(html).toContain('Diversity depends on isolation.');
      expect(html).toContain('font:22px');
      expect(html).not.toContain('Connect this to dispersal models.');
      expect(html).not.toContain('<p class="tags">'); expect(html).not.toContain('<p class="reference">');
      expect(vault.files.size).toBe(0);
      await expect(exportDocument(vault, exporter, settings, contexts, options, async () => new Uint8Array())).rejects.toThrow();
      expect(await readFile(result.path, 'utf8')).toBe(html);
      for (const filename of ['../escaped.html', '/absolute.html', 'wrong.pdf']) {
        await expect(exportDocument(vault, exporter, settings, contexts, { ...options, filename }, async () => new Uint8Array())).rejects.toThrow();
      }
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('prints PDF slides with slide dimensions and page breaks, while RevealJS remains interactive', async () => {
    const vault = new MemoryVault(), settings = defaultSettings(), contexts = fixture().catalog.annotations;
    const exporter = new AnnotationExporter(vault, settings, async () => []);
    let printed = '';
    const result = await exportDocument(vault, exporter, settings, contexts, { title: 'Slides', base: 'exports', filename: 'slides', format: 'pdf-slides', formatting: { ...defaultFormatting(), slideRatio: '4:3' } }, async html => { printed = html; return new TextEncoder().encode('%PDF test'); });
    expect(result.path).toBe('exports/slides.pdf');
    expect(printed).toContain('@page{size:10in 7.5in;margin:0}');
    expect(printed).toContain('break-after:page');
    expect(printed).not.toContain('<script>');
    expect(printed.match(/<section>/g)).toHaveLength(2);
    const slides = renderDocument('Slides', ['<section>Example</section>'], 'slides');
    expect(slides).toContain('Reveal.initialize'); expect(slides).toContain('width:1280,height:720');
    expect(() => renderDocument('Bad size', [], 'html', { ...defaultFormatting(), fontSize: NaN })).toThrow('Font size');
  });
  it('creates one aggregate note without intermediary atomic notes and refuses to replace it', async () => {
    const vault = new MemoryVault(), settings = defaultSettings(), contexts = fixture().catalog.annotations;
    const exporter = new AnnotationExporter(vault, settings, async context => context.zt.itemKey === 'ANNOT002' ? [{ key: 'image', kind: 'image', extension: 'png', bytes: png }] : []);
    const options = { title: 'Collected annotations', base: 'exports/{{ document.count }}', filename: '{{ document.title | sanitizeFilepath }}', format: 'markdown' as const };
    const result = await exportDocument(vault, exporter, settings, contexts, options, async () => new Uint8Array());
    expect(result.path).toBe('exports/2/Collected annotations.md');
    expect([...vault.files.keys()].filter(path => path.endsWith('.md'))).toEqual([result.path]);
    expect(await vault.read(result.path)).toContain('Diversity depends on isolation.');
    expect(await vault.read(result.path)).toContain('Species richness across islands');
    await expect(exportDocument(vault, exporter, settings, contexts, options, async () => new Uint8Array())).rejects.toThrow('already exists');
  });
  it('embeds images in standalone HTML and escapes annotation markup', async () => {
    const vault = new MemoryVault(), settings = defaultSettings(), contexts = fixture().catalog.annotations;
    contexts[0]!.annotation.highlight = '<script>bad()</script>';
    const exporter = new AnnotationExporter(vault, settings, async () => [{ key: 'image', kind: 'image', extension: 'png', bytes: png }]);
    const { path } = await exportDocument(vault, exporter, settings, contexts, { title: '<title>', base: 'exports', filename: 'safe', format: 'html' }, async () => new Uint8Array());
    const html = await vault.read(path);
    expect(html).toContain('data:image/png;base64,'); expect(html).not.toContain('<script>bad()'); expect(html).toContain('&lt;script&gt;bad()');
    expect([...vault.files.keys()]).toEqual([path]);
  });
});
